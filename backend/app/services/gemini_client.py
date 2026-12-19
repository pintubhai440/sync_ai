import json
from functools import lru_cache
from typing import Any
from google import genai
from google.genai import types
from app.config import get_settings


class GeminiNotConfiguredError(RuntimeError):
    pass


@lru_cache(maxsize=4)
def _cached_client(api_key: str) -> genai.Client:
    return genai.Client(api_key=api_key)


def get_gemini_client() -> genai.Client:
    settings = get_settings()
    api_key = settings.gemini_api_key.strip()
    if not api_key:
        raise GeminiNotConfiguredError(
            "GEMINI_API_KEY is not configured on the backend server. Set it in Railway / .env before running agents."
        )
    return _cached_client(api_key)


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


def generate_structured_json(
    system_instruction: str,
    prompt: str,
    model_override: str | None = None,
    fast_mode: bool = True,
) -> dict[str, Any]:
    settings = get_settings()
    client = get_gemini_client()
    model_name = model_override or settings.gemini_model

    if fast_mode:
        try:
            config = types.GenerateContentConfig(
                system_instruction=system_instruction,
                response_mime_type="application/json",
                thinking_config=types.ThinkingConfig(thinking_level="minimal"),
            )
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=config,
            )
            return _extract_json(response.text or "")
        except Exception:
            pass

    fallback_config = types.GenerateContentConfig(
        system_instruction=system_instruction,
        response_mime_type="application/json",
    )
    response = client.models.generate_content(
        model=model_name,
        contents=prompt,
        config=fallback_config,
    )
    return _extract_json(response.text or "")


def transcribe_audio_bytes(audio_bytes: bytes, mime_type: str) -> str:
    settings = get_settings()
    client = get_gemini_client()

    response = client.models.generate_content(
        model=settings.gemini_transcribe_model,
        contents=[
            types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
            (
                "Transcribe this spoken user instruction cleanly into plain text. "
                "Preserve exact dates, times, names, and locations. Return only the transcript text."
            ),
        ],
    )
    return (response.text or "").strip()
