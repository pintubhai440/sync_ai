from collections.abc import Generator
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from app.config import get_settings


settings = get_settings()
engine = create_engine(
    settings.resolved_database_url(),
    pool_pre_ping=True,
    pool_size=5,
    max_overflow=10,
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def ensure_schema_columns(target_engine: Engine) -> None:
    """Safely adds new columns to existing PostgreSQL/SQLite tables on startup."""
    inspector = inspect(target_engine)
    table_names = set(inspector.get_table_names())

    alter_statements: list[str] = []
    if "schedule_events" in table_names:
        ev_cols = {c["name"] for c in inspector.get_columns("schedule_events")}
        if "status" not in ev_cols:
            alter_statements.append(
                "ALTER TABLE schedule_events ADD COLUMN status VARCHAR(32) NOT NULL DEFAULT 'confirmed'"
            )

    if "pending_approvals" in table_names:
        app_cols = {c["name"] for c in inspector.get_columns("pending_approvals")}
        if "raw_text" not in app_cols:
            alter_statements.append(
                "ALTER TABLE pending_approvals ADD COLUMN raw_text TEXT NOT NULL DEFAULT ''"
            )
        if "conflict_event_id" not in app_cols:
            alter_statements.append(
                "ALTER TABLE pending_approvals ADD COLUMN conflict_event_id INTEGER NULL"
            )

    if alter_statements:
        with target_engine.begin() as conn:
            for stmt in alter_statements:
                conn.execute(text(stmt))


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
