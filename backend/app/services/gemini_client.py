import json
from typing import Any
from google import genai
from google.genai import types
from app.config import get_settings


class GeminiNotConfiguredError(RuntimeError):
    pass


def get_gemini_client() -> genai.Client:
    settings = get_settings()
    if not settings.gemini_api_key.strip():
        raise GeminiNotConfiguredError(
            "GEMINI_API_KEY is not configured on the backend server. Set it in Railway / .env before running agents."
        )
    return genai.Client(api_key=settings.gemini_api_key.strip())


def generate_structured_json(
    system_instruction: str,
    prompt: str,
    model_override: str | None = None,
) -> dict[str, Any]:
    settings = get_settings()
    client = get_gemini_client()
    model_name = model_override or settings.gemini_model

    response = client.models.generate_content(
        model=model_name,
        contents=prompt,
        config=types.GenerateContentConfig(
            system_instruction=system_instruction,
            response_mime_type="application/json",
        ),
    )
    raw_text = (response.text or "").strip()
    if not raw_text:
        return {}
    try:
        return json.loads(raw_text)
    except json.JSONDecodeError:
        start = raw_text.find("{")
        end = raw_text.rfind("}")
        if start != -1 and end != -1 and end > start:
            return json.loads(raw_text[start : end + 1])
        raise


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
