import os
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")

from app.db import Base, get_db
from app.main import app
from app.models import PendingApproval, ScheduleEvent, User


def _make_test_client():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    return TestClient(app), TestingSessionLocal


def test_analyze_and_commit_no_conflict():
    client, SessionLocal = _make_test_client()
    try:
        res = client.post(
            "/api/assistant/analyze",
            json={
                "user_id": "test-user-1",
                "raw_text": "Meet at the venue tomorrow at 10:40 AM",
                "current_timestamp": "2026-12-19T12:00:00+05:30",
                "timezone": "Asia/Kolkata",
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "pending"
        assert body["has_conflict"] is False
        assert body["conflict"] is None
        assert body["extracted_event"]["date"] == "2026-12-20"
        assert "10:40" in body["extracted_event"]["start_time"]

        commit_res = client.post(
            "/api/assistant/commit",
            json={
                "approval_id": body["approval_id"],
                "user_id": "test-user-1",
                "action": "add",
            },
        )
        assert commit_res.status_code == 200
        assert commit_res.json()["status"] == "approved"

        with SessionLocal() as db:
            events = db.query(ScheduleEvent).filter(ScheduleEvent.user_id == "test-user-1").all()
            assert len(events) == 1
            approval = db.get(PendingApproval, body["approval_id"])
            assert approval is not None and approval.status == "approved"
    finally:
        app.dependency_overrides.clear()


def test_analyze_detects_conflict_with_shopping_and_postpones_existing():
    client, SessionLocal = _make_test_client()
    tz = ZoneInfo("Asia/Kolkata")
    try:
        with SessionLocal() as db:
            db.add(User(id="test-user-2", email="u2@syncai.app", name="Tester"))
            tomorrow_shop_start = datetime(2026, 12, 20, 10, 30, tzinfo=tz)
            tomorrow_shop_end = tomorrow_shop_start + timedelta(hours=1)
            shop_event = ScheduleEvent(
                user_id="test-user-2",
                title="Shopping",
                start_time=tomorrow_shop_start,
                end_time=tomorrow_shop_end,
                location="City Mall",
                source_app="local_calendar",
            )
            db.add(shop_event)
            db.commit()
            db.refresh(shop_event)
            shop_id = shop_event.id

        res = client.post(
            "/api/assistant/analyze",
            json={
                "user_id": "test-user-2",
                "raw_text": "Meet at the venue tomorrow at 10:40 AM",
                "current_timestamp": "2026-12-19T12:00:00+05:30",
                "timezone": "Asia/Kolkata",
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["has_conflict"] is True
        assert body["conflict"]["event_id"] == shop_id
        assert body["conflict"]["title"] == "Shopping"
        assert body["suggested_slot"] is not None

        commit_res = client.post(
            "/api/assistant/commit",
            json={
                "approval_id": body["approval_id"],
                "user_id": "test-user-2",
                "action": "postpone_existing",
            },
        )
        assert commit_res.status_code == 200
        c_body = commit_res.json()
        assert c_body["status"] == "approved"
        assert c_body["postponed_event_id"] == shop_id

        with SessionLocal() as db:
            postponed = db.get(ScheduleEvent, shop_id)
            assert postponed is not None
            assert postponed.status == "rescheduled"
            events = db.query(ScheduleEvent).filter(ScheduleEvent.user_id == "test-user-2").all()
            assert len(events) == 2
    finally:
        app.dependency_overrides.clear()


def test_commit_dismiss_rejects_without_creating_event():
    client, SessionLocal = _make_test_client()
    try:
        res = client.post(
            "/api/assistant/analyze",
            json={
                "user_id": "test-user-3",
                "raw_text": "Lunch meeting tomorrow at 1:00 PM",
                "current_timestamp": "2026-12-19T12:00:00+05:30",
                "timezone": "Asia/Kolkata",
            },
        )
        approval_id = res.json()["approval_id"]
        dismiss_res = client.post(
            "/api/assistant/commit",
            json={"approval_id": approval_id, "user_id": "test-user-3", "action": "dismiss"},
        )
        assert dismiss_res.status_code == 200
        assert dismiss_res.json()["status"] == "rejected"

        with SessionLocal() as db:
            assert db.query(ScheduleEvent).filter(ScheduleEvent.user_id == "test-user-3").count() == 0
    finally:
        app.dependency_overrides.clear()
