import json
import threading
import time
from functools import lru_cache
from typing import Any, Callable, TypeVar
from google import genai
from google.genai import types
from app.config import get_settings

T = TypeVar("T")


class GeminiNotConfiguredError(RuntimeError):
    pass


_pool_lock = threading.Lock()
_active_index = 0
_cooldown_until: dict[int, float] = {}


@lru_cache(maxsize=16)
def _cached_client(api_key: str) -> genai.Client:
    return genai.Client(api_key=api_key)


def _is_retryable_key_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    markers = (
        "429",
        "resource_exhausted",
        "quota",
        "rate limit",
        "ratelimit",
        "too many requests",
        "403",
        "permission_denied",
        "api_key_invalid",
        "401",
        "503",
        "unavailable",
        "overloaded",
    )
    return any(m in msg for m in markers)


def _execute_with_key_failover(fn: Callable[[genai.Client], T]) -> T:
    global _active_index
    settings = get_settings()
    keys = settings.resolved_gemini_api_keys()
    if not keys:
        raise GeminiNotConfiguredError(
            "GEMINI_API_KEY or GEMINI_API_KEYS is not configured on the backend server."
        )

    total = len(keys)
    now = time.monotonic()

    with _pool_lock:
        start_idx = _active_index % total
        ready_indices: list[int] = []
        cooling_indices: list[int] = []
        for offset in range(total):
            idx = (start_idx + offset) % total
            if _cooldown_until.get(idx, 0.0) <= now:
                ready_indices.append(idx)
            else:
                cooling_indices.append(idx)
        attempt_order = ready_indices + cooling_indices

    last_exc: Exception | None = None
    for idx in attempt_order:
        client = _cached_client(keys[idx])
        try:
            result = fn(client)
            with _pool_lock:
                _active_index = idx
                _cooldown_until.pop(idx, None)
            return result
        except Exception as exc:
            last_exc = exc
            if _is_retryable_key_error(exc):
                with _pool_lock:
                    _cooldown_until[idx] = time.monotonic() + 65.0
                    _active_index = (idx + 1) % total
                continue
            raise

    raise RuntimeError(
        f"All {total} configured Gemini API key(s) hit rate limits or errors. Last error: {last_exc}"
    )


def _extract_json(raw_text: str) -> dict[str, Any]:
    cleaned = raw_text.strip()
    if not cleaned:
        return {}
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end != -1 and end > start:
            return json.loads(cleaned[start : end + 1])
        raise


_thinking_unsupported: set[str] = set()


def generate_structured_json(
    system_instruction: str,
    prompt: str,
    model_override: str | None = None,
    fast_mode: bool = True,
) -> dict[str, Any]:
    settings = get_settings()
    model_name = model_override or settings.gemini_model

    def _call(client: genai.Client) -> dict[str, Any]:
        if fast_mode and model_name not in _thinking_unsupported:
            try:
                config = types.GenerateContentConfig(
                    system_instruction=system_instruction,
                    response_mime_type="application/json",
                    temperature=0.25,
                    max_output_tokens=1600,
                    thinking_config=types.ThinkingConfig(thinking_level="minimal"),
                )
                response = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=config,
                )
                return _extract_json(response.text or "")
            except Exception as inner_exc:
                if _is_retryable_key_error(inner_exc):
                    raise
                if "thinking" in str(inner_exc).lower():
                    _thinking_unsupported.add(model_name)

        fallback_config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            response_mime_type="application/json",
            temperature=0.25,
            max_output_tokens=1600,
        )
        response = client.models.generate_content(
            model=model_name,
            contents=prompt,
            config=fallback_config,
        )
        return _extract_json(response.text or "")

    return _execute_with_key_failover(_call)


def transcribe_audio_bytes(audio_bytes: bytes, mime_type: str) -> str:
    settings = get_settings()
    candidates: list[str] = []
    for m in (settings.gemini_transcribe_model, settings.gemini_model, "gemini-2.5-flash"):
        if m and m not in candidates:
            candidates.append(m)

    def _call(client: genai.Client) -> str:
        last_exc: Exception | None = None
        for model_name in candidates:
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=[
                        types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
                        (
                            "Transcribe this spoken user instruction cleanly into plain text. "
                            "The speaker may use English, Hindi, or Hinglish. "
                            "Preserve exact dates, times, names, and locations. Return only the transcript text."
                        ),
                    ],
                )
                return (response.text or "").strip()
            except Exception as exc:
                last_exc = exc
                if _is_retryable_key_error(exc):
                    raise
                continue
        if last_exc:
            raise last_exc
        return ""

    return _execute_with_key_failover(_call)
