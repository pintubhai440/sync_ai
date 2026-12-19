import base64
import hashlib
import hmac
import html as html_lib
import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlencode

import httpx
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import OAuthConnection, ScheduleEvent, TaskItem, User

GOOGLE_SCOPES = [
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/tasks",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/userinfo.email",
]

_GMAIL_READONLY_SCOPES = (
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://mail.google.com/",
    "https://www.googleapis.com/auth/gmail.modify",
)

_CACHE_TTL_SECONDS = 90.0
_CACHE_LOCK = threading.Lock()
_GOOGLE_CTX_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}


def invalidate_google_context_cache(user_id: str) -> None:
    with _CACHE_LOCK:
        _GOOGLE_CTX_CACHE.pop(user_id, None)


def is_google_oauth_configured() -> bool:
    settings = get_settings()
    return bool(settings.google_client_id.strip() and settings.google_client_secret.strip())


def has_gmail_scope(scopes_str: str | None) -> bool:
    if not scopes_str:
        return False
    granted = set(scopes_str.split())
    return any(scope in granted for scope in _GMAIL_READONLY_SCOPES)


def sign_oauth_state(user_id: str, return_url: str = "") -> str:
    settings = get_settings()
    payload = {
        "uid": user_id,
        "ret": return_url,
        "ts": int(time.time()),
    }
    encoded = base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("utf-8")
    sig = hmac.new(
        settings.resolved_secret_key().encode("utf-8"),
        encoded.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"{encoded}.{sig}"


def verify_oauth_state(state: str, max_age_seconds: int = 900) -> dict[str, Any]:
    settings = get_settings()
    if "." not in state:
        raise ValueError("Malformed OAuth state parameter")
    encoded, sig = state.rsplit(".", 1)
    expected_sig = hmac.new(
        settings.resolved_secret_key().encode("utf-8"),
        encoded.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(sig, expected_sig):
        raise ValueError("Invalid OAuth state signature")

    payload = json.loads(base64.urlsafe_b64decode(encoded.encode("utf-8")).decode("utf-8"))
    if int(time.time()) - int(payload.get("ts", 0)) > max_age_seconds:
        raise ValueError("OAuth state expired")
    return payload


def build_google_auth_url(user_id: str, return_url: str = "") -> str:
    settings = get_settings()
    if not is_google_oauth_configured():
        raise RuntimeError(
            "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured on the backend."
        )
    state = sign_oauth_state(user_id=user_id, return_url=return_url)
    params = {
        "client_id": settings.google_client_id.strip(),
        "redirect_uri": settings.google_redirect_uri.strip(),
        "response_type": "code",
        "scope": " ".join(GOOGLE_SCOPES),
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "state": state,
    }
    return f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}"


async def exchange_code_and_store(db: Session, code: str, user_id: str) -> OAuthConnection:
    settings = get_settings()
    async with httpx.AsyncClient(timeout=20.0) as client:
        token_resp = await client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": settings.google_client_id.strip(),
                "client_secret": settings.google_client_secret.strip(),
                "redirect_uri": settings.google_redirect_uri.strip(),
                "grant_type": "authorization_code",
            },
        )
        token_resp.raise_for_status()
        tokens = token_resp.json()

        access_token = tokens["access_token"]
        userinfo_resp = await client.get(
            "https://www.googleapis.com/oauth2/v2/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        connected_email = None
        if userinfo_resp.status_code == 200:
            connected_email = userinfo_resp.json().get("email")

    expires_in = int(tokens.get("expires_in", 3600))
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=expires_in)

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        user = User(id=user_id, email=connected_email or f"{user_id}@workspace.local")
        db.add(user)
        db.flush()

    existing = (
        db.query(OAuthConnection)
        .filter(OAuthConnection.user_id == user_id, OAuthConnection.provider == "google")
        .first()
    )
    if existing:
        existing.access_token = access_token
        if tokens.get("refresh_token"):
            existing.refresh_token = tokens["refresh_token"]
        existing.scopes = tokens.get("scope", " ".join(GOOGLE_SCOPES))
        existing.expires_at = expires_at
        if connected_email:
            existing.connected_email = connected_email
        conn = existing
    else:
        conn = OAuthConnection(
            user_id=user_id,
            provider="google",
            access_token=access_token,
            refresh_token=tokens.get("refresh_token"),
            scopes=tokens.get("scope", " ".join(GOOGLE_SCOPES)),
            expires_at=expires_at,
            connected_email=connected_email,
        )
        db.add(conn)

    db.commit()
    db.refresh(conn)
    invalidate_google_context_cache(user_id)
    return conn


def _to_naive_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


def _refresh_conn_token(db: Session, conn: OAuthConnection) -> tuple[str | None, str | None]:
    settings = get_settings()
    if not conn.refresh_token:
        return None, "Google access token expired and no refresh token is stored. Please Disconnect & reconnect Google in Settings."
    if not settings.google_client_id.strip() or not settings.google_client_secret.strip():
        return None, "Server missing Google OAuth client credentials to refresh token."

    try:
        with httpx.Client(timeout=10.0) as client:
            resp = client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "client_id": settings.google_client_id.strip(),
                    "client_secret": settings.google_client_secret.strip(),
                    "refresh_token": conn.refresh_token,
                    "grant_type": "refresh_token",
                },
            )
            resp.raise_for_status()
            data = resp.json()
        new_token = data["access_token"]
        expires_in = int(data.get("expires_in", 3600))
        conn.access_token = new_token
        conn.expires_at = datetime.now(timezone.utc) + timedelta(seconds=expires_in)
        if data.get("scope"):
            conn.scopes = data["scope"]
        db.commit()
        return new_token, None
    except Exception as exc:
        return None, f"Google token refresh failed ({exc}). Please Disconnect & reconnect Google in Settings."


def _credentials_for_user(db: Session, user_id: str) -> Credentials | None:
    settings = get_settings()
    conn = (
        db.query(OAuthConnection)
        .filter(OAuthConnection.user_id == user_id, OAuthConnection.provider == "google")
        .first()
    )
    if not conn:
        return None

    expiry_naive = _to_naive_utc(conn.expires_at)
    creds = Credentials(
        token=conn.access_token,
        refresh_token=conn.refresh_token,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=settings.google_client_id.strip() or None,
        client_secret=settings.google_client_secret.strip() or None,
        scopes=conn.scopes.split() if conn.scopes else GOOGLE_SCOPES,
        expiry=expiry_naive,
    )
    now_naive_utc = datetime.now(timezone.utc).replace(tzinfo=None)
    needs_refresh = bool(
        creds.expired
        or (expiry_naive is not None and expiry_naive <= now_naive_utc + timedelta(minutes=2))
    )
    if needs_refresh and conn.refresh_token and settings.google_client_id.strip():
        try:
            creds.refresh(Request())
            conn.access_token = creds.token
            if creds.expiry:
                conn.expires_at = creds.expiry.replace(tzinfo=timezone.utc)
            db.commit()
        except Exception:
            new_token, _ = _refresh_conn_token(db, conn)
            if new_token:
                creds = Credentials(
                    token=new_token,
                    refresh_token=conn.refresh_token,
                    token_uri="https://oauth2.googleapis.com/token",
                    client_id=settings.google_client_id.strip() or None,
                    client_secret=settings.google_client_secret.strip() or None,
                    scopes=conn.scopes.split() if conn.scopes else GOOGLE_SCOPES,
                    expiry=_to_naive_utc(conn.expires_at),
                )
    return creds


def _format_http_error(prefix: str, exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        status = exc.response.status_code
        detail = ""
        try:
            err_json = exc.response.json()
            detail = err_json.get("error", {}).get("message") or err_json.get("error_description") or ""
        except Exception:
            detail = exc.response.text[:160]
        return f"{prefix}: HTTP {status}{' - ' + detail if detail else ''}"
    return f"{prefix}: {exc}"


def _fetch_calendar_rest(token: str, time_min: str, time_max: str) -> list[dict[str, Any]]:
    try:
        with httpx.Client(timeout=8.0) as client:
            resp = client.get(
                "https://www.googleapis.com/calendar/v3/calendars/primary/events",
                headers={"Authorization": f"Bearer {token}"},
                params={
                    "timeMin": time_min,
                    "timeMax": time_max,
                    "maxResults": 20,
                    "singleEvents": "true",
                    "orderBy": "startTime",
                },
            )
            resp.raise_for_status()
            items = resp.json().get("items", [])
        out: list[dict[str, Any]] = []
        for item in items:
            start_raw = item.get("start", {}).get("dateTime") or item.get("start", {}).get("date")
            end_raw = item.get("end", {}).get("dateTime") or item.get("end", {}).get("date")
            out.append(
                {
                    "external_id": item.get("id"),
                    "title": item.get("summary", "Untitled Event"),
                    "start_time": start_raw,
                    "end_time": end_raw,
                    "location": item.get("location", ""),
                    "source_app": "google_calendar",
                }
            )
        return out
    except Exception as exc:
        return [{"error": _format_http_error("Calendar read failed", exc)}]


def _fetch_tasks_rest(token: str) -> list[dict[str, Any]]:
    try:
        with httpx.Client(timeout=8.0) as client:
            resp = client.get(
                "https://tasks.googleapis.com/tasks/v1/lists/@default/tasks",
                headers={"Authorization": f"Bearer {token}"},
                params={"maxResults": 15},
            )
            resp.raise_for_status()
            items = resp.json().get("items", [])
        return [
            {
                "external_id": item.get("id"),
                "title": item.get("title", "Untitled Task"),
                "status": "completed" if item.get("status") == "completed" else "pending",
                "due": item.get("due"),
                "notes": item.get("notes", ""),
            }
            for item in items
        ]
    except Exception as exc:
        return [{"error": _format_http_error("Tasks read failed", exc)}]


def _decode_b64url(data: str) -> str:
    if not data:
        return ""
    padded = data + "=" * ((4 - len(data) % 4) % 4)
    try:
        return base64.urlsafe_b64decode(padded.encode("utf-8")).decode("utf-8", errors="ignore")
    except Exception:
        return ""


def _strip_html(raw_html: str) -> str:
    cleaned = re.sub(r"(?is)<(script|style).*?>.*?</\1>", " ", raw_html)
    cleaned = re.sub(r"(?s)<[^>]+>", " ", cleaned)
    cleaned = html_lib.unescape(cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _extract_email_body_text(payload: dict[str, Any]) -> str:
    plain_parts: list[str] = []
    html_parts: list[str] = []

    def _walk(part: dict[str, Any]) -> None:
        mime = (part.get("mimeType") or "").lower()
        body_data = (part.get("body") or {}).get("data")
        if body_data:
            decoded = _decode_b64url(body_data)
            if mime == "text/plain":
                plain_parts.append(re.sub(r"\s+", " ", decoded).strip())
            elif mime == "text/html":
                html_parts.append(_strip_html(decoded))
        for child in part.get("parts") or []:
            _walk(child)

    _walk(payload)
    combined = " ".join(p for p in plain_parts if p).strip()
    if not combined:
        combined = " ".join(h for h in html_parts if h).strip()
    return combined[:750]


def _fetch_single_gmail_detail(token: str, msg_id: str) -> dict[str, Any] | None:
    try:
        with httpx.Client(timeout=6.0) as client:
            resp = client.get(
                f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{msg_id}",
                headers={"Authorization": f"Bearer {token}"},
                params={"format": "full"},
            )
            resp.raise_for_status()
            detail = resp.json()
        payload = detail.get("payload", {})
        headers = {
            h["name"].lower(): h["value"]
            for h in payload.get("headers", [])
            if "name" in h and "value" in h
        }
        snippet = html_lib.unescape(detail.get("snippet", ""))
        body_preview = _extract_email_body_text(payload) or snippet
        return {
            "id": msg_id,
            "subject": headers.get("subject", "(No Subject)"),
            "from": headers.get("from", ""),
            "date": headers.get("date", ""),
            "snippet": snippet,
            "body_preview": body_preview,
        }
    except Exception:
        return None


def _fetch_gmail_rest(token: str, gmail_query: str | None = None) -> list[dict[str, Any]]:
    try:
        msg_ids: list[str] = []
        seen_ids: set[str] = set()

        with httpx.Client(timeout=8.0) as client:
            if gmail_query and gmail_query.strip():
                search_resp = client.get(
                    "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                    headers={"Authorization": f"Bearer {token}"},
                    params={
                        "maxResults": 6,
                        "q": f"{gmail_query.strip()} -in:spam -in:trash",
                    },
                )
                if search_resp.status_code == 200:
                    for m in search_resp.json().get("messages", []):
                        mid = m.get("id")
                        if mid and mid not in seen_ids:
                            seen_ids.add(mid)
                            msg_ids.append(mid)

            list_resp = client.get(
                "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                headers={"Authorization": f"Bearer {token}"},
                params={
                    "maxResults": 12,
                    "q": "-in:spam -in:trash",
                },
            )
            list_resp.raise_for_status()
            for m in list_resp.json().get("messages", []):
                mid = m.get("id")
                if mid and mid not in seen_ids:
                    seen_ids.add(mid)
                    msg_ids.append(mid)

        if not msg_ids:
            return []

        selected_ids = msg_ids[:14]
        with ThreadPoolExecutor(max_workers=min(6, len(selected_ids))) as pool:
            details = list(pool.map(lambda mid: _fetch_single_gmail_detail(token, mid), selected_ids))
        return [d for d in details if d is not None]
    except Exception as exc:
        return [{"error": _format_http_error("Gmail read failed", exc)}]


def _extract_error(items: list[dict[str, Any]]) -> str | None:
    for item in items:
        if "error" in item:
            return str(item["error"])
    return None


def fetch_live_google_context(
    db: Session,
    user_id: str,
    force_refresh: bool = False,
    gmail_query: str | None = None,
) -> dict[str, Any]:
    """
    Retrieves authorized Calendar events, Google Tasks, and recent Gmail alerts
    in parallel with token refresh recovery and smart caching.
    """
    has_targeted_query = bool(gmail_query and gmail_query.strip())
    now_mono = time.monotonic()
    if not force_refresh and not has_targeted_query:
        with _CACHE_LOCK:
            cached = _GOOGLE_CTX_CACHE.get(user_id)
            if cached and cached[0] > now_mono:
                return cached[1]

    conn = (
        db.query(OAuthConnection)
        .filter(OAuthConnection.user_id == user_id, OAuthConnection.provider == "google")
        .first()
    )
    if not conn:
        return {
            "connected": False,
            "gmail_scope_ok": False,
            "gmail_error": None,
            "calendar_error": None,
            "calendar_events": [],
            "google_tasks": [],
            "gmail_highlights": [],
        }

    gmail_scope_ok = has_gmail_scope(conn.scopes)
    creds = _credentials_for_user(db, user_id)
    if not creds or not creds.token:
        return {
            "connected": False,
            "gmail_scope_ok": gmail_scope_ok,
            "gmail_error": "Google credentials missing. Please reconnect Google Account in Settings.",
            "calendar_error": None,
            "calendar_events": [],
            "google_tasks": [],
            "gmail_highlights": [],
        }

    token = creds.token
    now = datetime.now(timezone.utc)
    time_min = (now - timedelta(hours=12)).isoformat()
    time_max = (now + timedelta(days=30)).isoformat()

    def _run_parallel(tok: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
        with ThreadPoolExecutor(max_workers=3) as pool:
            cal_f = pool.submit(_fetch_calendar_rest, tok, time_min, time_max)
            tasks_f = pool.submit(_fetch_tasks_rest, tok)
            if gmail_scope_ok:
                gmail_f = pool.submit(_fetch_gmail_rest, tok, gmail_query)
            else:
                gmail_f = None
            cal_res = cal_f.result()
            tasks_res = tasks_f.result()
            gmail_res = (
                gmail_f.result()
                if gmail_f is not None
                else [
                    {
                        "error": (
                            "Gmail read permission (gmail.readonly scope) was not granted. "
                            "Please tap Disconnect and Connect Google Account again in Settings."
                        )
                    }
                ]
            )
            return cal_res, tasks_res, gmail_res

    calendar_events, google_tasks, gmail_highlights = _run_parallel(token)

    cal_err = _extract_error(calendar_events)
    gmail_err = _extract_error(gmail_highlights)
    if ((cal_err and "401" in cal_err) or (gmail_err and "401" in gmail_err)) and conn.refresh_token:
        refreshed_token, refresh_err = _refresh_conn_token(db, conn)
        if refreshed_token:
            gmail_scope_ok = has_gmail_scope(conn.scopes)
            calendar_events, google_tasks, gmail_highlights = _run_parallel(refreshed_token)
            cal_err = _extract_error(calendar_events)
            gmail_err = _extract_error(gmail_highlights)
        elif refresh_err:
            gmail_err = refresh_err

    payload = {
        "connected": True,
        "gmail_scope_ok": gmail_scope_ok,
        "gmail_error": gmail_err,
        "calendar_error": cal_err,
        "calendar_events": calendar_events,
        "google_tasks": google_tasks,
        "gmail_highlights": gmail_highlights,
    }

    has_any_error = bool(cal_err or gmail_err or _extract_error(google_tasks))
    if not has_any_error and not has_targeted_query:
        with _CACHE_LOCK:
            _GOOGLE_CTX_CACHE[user_id] = (time.monotonic() + _CACHE_TTL_SECONDS, payload)
    elif has_any_error:
        invalidate_google_context_cache(user_id)

    return payload


def sync_google_workspace_to_db(db: Session, user_id: str) -> dict[str, Any]:
    context = fetch_live_google_context(db, user_id, force_refresh=True)
    if not context["connected"]:
        return {"synced": False, "reason": "Google account not connected"}

    synced_events = 0
    for ev in context["calendar_events"]:
        if "error" in ev or not ev.get("external_id"):
            continue
        start_str = ev.get("start_time")
        end_str = ev.get("end_time")
        if not start_str or not end_str:
            continue
        if len(start_str) == 10:
            start_dt = datetime.fromisoformat(f"{start_str}T09:00:00+00:00")
            end_dt = datetime.fromisoformat(f"{end_str}T10:00:00+00:00")
        else:
            start_dt = datetime.fromisoformat(start_str.replace("Z", "+00:00"))
            end_dt = datetime.fromisoformat(end_str.replace("Z", "+00:00"))

        existing = (
            db.query(ScheduleEvent)
            .filter(
                ScheduleEvent.user_id == user_id,
                ScheduleEvent.external_id == ev["external_id"],
            )
            .first()
        )
        if not existing:
            db.add(
                ScheduleEvent(
                    user_id=user_id,
                    title=ev["title"],
                    start_time=start_dt,
                    end_time=end_dt,
                    location=ev.get("location", ""),
                    source_app="google_calendar",
                    external_id=ev["external_id"],
                )
            )
            synced_events += 1

    synced_tasks = 0
    for t in context["google_tasks"]:
        if "error" in t or not t.get("external_id"):
            continue
        existing = (
            db.query(TaskItem)
            .filter(TaskItem.user_id == user_id, TaskItem.external_id == t["external_id"])
            .first()
        )
        if not existing:
            due_dt = None
            if t.get("due"):
                due_dt = datetime.fromisoformat(t["due"].replace("Z", "+00:00"))
            db.add(
                TaskItem(
                    user_id=user_id,
                    title=t["title"],
                    description=t.get("notes", ""),
                    status=t["status"],
                    due_at=due_dt,
                    source_app="google_tasks",
                    external_id=t["external_id"],
                )
            )
            synced_tasks += 1

    db.commit()
    valid_emails = [em for em in context["gmail_highlights"] if "error" not in em]
    return {
        "synced": True,
        "synced_events": synced_events,
        "synced_tasks": synced_tasks,
        "synced_emails": len(valid_emails),
        "gmail_scope_ok": context.get("gmail_scope_ok", True),
        "gmail_error": context.get("gmail_error"),
        "gmail_highlights": valid_emails,
    }


def create_google_calendar_event(
    db: Session,
    user_id: str,
    title: str,
    start_iso: str,
    end_iso: str,
    location: str = "",
) -> str | None:
    creds = _credentials_for_user(db, user_id)
    if not creds:
        return None
    cal_service = build("calendar", "v3", credentials=creds, cache_discovery=False)
    created = (
        cal_service.events()
        .insert(
            calendarId="primary",
            body={
                "summary": title,
                "location": location,
                "start": {"dateTime": start_iso},
                "end": {"dateTime": end_iso},
            },
        )
        .execute()
    )
    invalidate_google_context_cache(user_id)
    return created.get("id")


def create_google_task(db: Session, user_id: str, title: str, notes: str = "") -> str | None:
    creds = _credentials_for_user(db, user_id)
    if not creds:
        return None
    tasks_service = build("tasks", "v1", credentials=creds, cache_discovery=False)
    created = (
        tasks_service.tasks()
        .insert(tasklist="@default", body={"title": title, "notes": notes})
        .execute()
    )
    invalidate_google_context_cache(user_id)
    return created.get("id")
