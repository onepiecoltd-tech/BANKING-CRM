"""Last observed provider outcome by account and operation, without message contents."""

from datetime import datetime, timezone

from sqlalchemy import Column, DateTime, String
from sqlalchemy.dialects.sqlite import insert
from src.database import Base


class Observation(Base):
    __tablename__ = "channel_health"
    provider = Column(String, primary_key=True)
    account = Column(String, primary_key=True)
    operation = Column(String, primary_key=True)
    status = Column(String, nullable=False)
    success_at = Column(DateTime)
    error_at = Column(DateTime)


def record(db, provider, account, operation, status):
    stamp = "success_at" if status == "ok" else "error_at"
    values = {"status": status, stamp: datetime.utcnow()}
    db.execute(
        insert(Observation)
        .values(provider=provider, account=account, operation=operation, **values)
        .on_conflict_do_update(
            index_elements=["provider", "account", "operation"], set_=values
        )
    )


def error_status(exc):
    return "reauth" if getattr(exc, "status", None) in (401, 403) else "error"


def observations(db, provider, account):
    def iso(dt):
        return dt.replace(tzinfo=timezone.utc).isoformat() if dt else None

    return {
        r.operation: dict(
            status=r.status, success_at=iso(r.success_at), error_at=iso(r.error_at)
        )
        for r in db.query(Observation).filter_by(provider=provider, account=account)
    }
