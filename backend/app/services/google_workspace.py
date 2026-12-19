import base64
import hashlib
import hmac
import json
import time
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


def is_google_oauth_configured() -> bool:
    settings = get_settings()
    return bool(settings.google_client_id.strip() and settings.google_client_secret.strip())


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
    return conn


def _credentials_for_user(db: Session, user_id: str) -> Credentials | None:
    settings = get_settings()
    conn = (
        db.query(OAuthConnection)
        .filter(OAuthConnection.user_id == user_id, OAuthConnection.provider == "google")
        .first()
    )
    if not conn:
        return None

    creds = Credentials(
        token=conn.access_token,
        refresh_token=conn.refresh_token,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=settings.google_client_id.strip() or None,
        client_secret=settings.google_client_secret.strip() or None,
        scopes=conn.scopes.split() if conn.scopes else GOOGLE_SCOPES,
    )
    if creds.expired and creds.refresh_token and settings.google_client_id.strip():
        creds.refresh(Request())
        conn.access_token = creds.token
        if creds.expiry:
            conn.expires_at = creds.expiry.replace(tzinfo=timezone.utc)
        db.commit()
    return creds


def fetch_live_google_context(db: Session, user_id: str) -> dict[str, Any]:
    """
    Retrieves authorized Calendar events, Google Tasks, and recent Gmail alerts
    if the user has connected Google Workspace.
    """
    creds = _credentials_for_user(db, user_id)
    if not creds:
        return {
            "connected": False,
            "calendar_events": [],
            "google_tasks": [],
            "gmail_highlights": [],
        }

    now = datetime.now(timezone.utc)
    time_min = (now - timedelta(hours=12)).isoformat()
    time_max = (now + timedelta(days=30)).isoformat()

    calendar_events: list[dict[str, Any]] = []
    google_tasks: list[dict[str, Any]] = []
    gmail_highlights: list[dict[str, Any]] = []

    try:
        cal_service = build("calendar", "v3", credentials=creds, cache_discovery=False)
        events_result = (
            cal_service.events()
            .list(
                calendarId="primary",
                timeMin=time_min,
                timeMax=time_max,
                maxResults=25,
                singleEvents=True,
                orderBy="startTime",
            )
            .execute()
        )
        for item in events_result.get("items", []):
            start_raw = item.get("start", {}).get("dateTime") or item.get("start", {}).get("date")
            end_raw = item.get("end", {}).get("dateTime") or item.get("end", {}).get("date")
            calendar_events.append(
                {
                    "external_id": item.get("id"),
                    "title": item.get("summary", "Untitled Event"),
                    "start_time": start_raw,
                    "end_time": end_raw,
                    "location": item.get("location", ""),
                    "source_app": "google_calendar",
                }
            )
    except Exception as exc:
        calendar_events = [{"error": f"Calendar read failed: {exc}"}]

    try:
        tasks_service = build("tasks", "v1", credentials=creds, cache_discovery=False)
        tasks_result = tasks_service.tasks().list(tasklist="@default", maxResults=20).execute()
        for item in tasks_result.get("items", []):
            google_tasks.append(
                {
                    "external_id": item.get("id"),
                    "title": item.get("title", "Untitled Task"),
                    "status": "completed" if item.get("status") == "completed" else "pending",
                    "due": item.get("due"),
                    "notes": item.get("notes", ""),
                }
            )
    except Exception as exc:
        google_tasks = [{"error": f"Tasks read failed: {exc}"}]

    try:
        gmail_service = build("gmail", "v1", credentials=creds, cache_discovery=False)
        msgs = (
            gmail_service.users()
            .messages()
            .list(
                userId="me",
                maxResults=10,
                q="meeting OR flight OR trip OR travel OR hotel OR train OR ticket OR booking OR deadline OR schedule OR reminder OR appointment",
            )
            .execute()
        )
        for m in msgs.get("messages", []):
            detail = (
                gmail_service.users()
                .messages()
                .get(userId="me", id=m["id"], format="metadata", metadataHeaders=["Subject", "From", "Date"])
                .execute()
            )
            headers = {
                h["name"]: h["value"]
                for h in detail.get("payload", {}).get("headers", [])
            }
            gmail_highlights.append(
                {
                    "id": m["id"],
                    "subject": headers.get("Subject", "(No Subject)"),
                    "from": headers.get("From", ""),
                    "date": headers.get("Date", ""),
                    "snippet": detail.get("snippet", ""),
                }
            )
    except Exception as exc:
        gmail_highlights = [{"error": f"Gmail read failed: {exc}"}]

    return {
        "connected": True,
        "calendar_events": calendar_events,
        "google_tasks": google_tasks,
        "gmail_highlights": gmail_highlights,
    }


def sync_google_workspace_to_db(db: Session, user_id: str) -> dict[str, Any]:
    context = fetch_live_google_context(db, user_id)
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
    return {
        "synced": True,
        "synced_events": synced_events,
        "synced_tasks": synced_tasks,
        "gmail_highlights": context["gmail_highlights"],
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
    return created.get("id")
