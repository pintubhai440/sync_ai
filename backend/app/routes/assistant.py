from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.schemas import AssistantAnalyzeRequest, AssistantAnalyzeResponse, AssistantCommitRequest
from app.services.assistant_service import analyze_screen_text, commit_assistant_proposal

router = APIRouter(prefix="/api/assistant", tags=["floating-assistant"])


@router.post("/analyze", response_model=AssistantAnalyzeResponse)
def analyze_assistant_screen(payload: AssistantAnalyzeRequest, db: Session = Depends(get_db)):
    return analyze_screen_text(db, payload)


@router.post("/commit")
def commit_assistant_action(payload: AssistantCommitRequest, db: Session = Depends(get_db)):
    try:
        return commit_assistant_proposal(db, payload)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
