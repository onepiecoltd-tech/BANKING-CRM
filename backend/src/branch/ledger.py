"""Local integrity receipts. Append inside the same transaction as each business write."""

from collections import deque
from datetime import datetime, timezone
from hashlib import sha256
import json

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import Column, Integer, String, Text, DDL, event
from src.accounts.deps import require_admin
from src.database import Base, get_db

router = APIRouter(prefix="/api/branch/ledger", tags=["integrity"])
GENESIS = "0" * 64


class Receipt(Base):
    __tablename__ = "branch_integrity_receipts"
    height = Column(Integer, primary_key=True, autoincrement=False)
    created = Column(String, nullable=False)
    actor_id = Column(Integer, nullable=False)
    action = Column(String, nullable=False)
    data_digest = Column(String(64), nullable=False)
    changes = Column(Text, nullable=False)
    previous = Column(String(64), nullable=False)
    digest = Column(String(64), nullable=False)


for operation in ("UPDATE", "DELETE"):
    event.listen(
        Receipt.__table__,
        "after_create",
        DDL(
            f"CREATE TRIGGER IF NOT EXISTS branch_receipts_no_{operation.lower()} BEFORE {operation} ON branch_integrity_receipts "
            "BEGIN SELECT RAISE(ABORT, 'Append-only audit history'); END"
        ).execute_if(dialect="sqlite"),
    )


event.listen(
    Receipt.__table__,
    "after_create",
    DDL(
        "CREATE TRIGGER IF NOT EXISTS branch_receipts_check_append BEFORE INSERT ON branch_integrity_receipts "
        "WHEN NEW.height != COALESCE((SELECT MAX(height) FROM branch_integrity_receipts),0)+1 OR "
        "NEW.previous != COALESCE((SELECT digest FROM branch_integrity_receipts ORDER BY height DESC LIMIT 1),'"
        + GENESIS
        + "') "
        "BEGIN SELECT RAISE(ABORT, 'Invalid audit sequence'); END"
    ).execute_if(dialect="sqlite"),
)


def digest(value):
    return sha256(
        json.dumps(
            value,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            default=str,
        ).encode()
    ).hexdigest()


def block_hash(row):
    return digest(
        [
            "craftbyte-branch-v1",
            row.height,
            row.created,
            row.actor_id,
            row.action,
            row.data_digest,
            row.changes,
            row.previous,
        ]
    )


def append_receipt(db, user, action, payload, changes=None):
    # The preceding SQLite write holds the writer lock until commit.
    db.flush()
    head = db.query(Receipt).order_by(Receipt.height.desc()).first()
    row = Receipt(
        height=head.height + 1 if head else 1,
        created=datetime.now(timezone.utc).isoformat(),
        actor_id=user.id,
        action=action,
        data_digest=digest(payload),
        changes=json.dumps(
            changes if changes is not None else payload,
            ensure_ascii=False,
            sort_keys=True,
            default=str,
        ),
        previous=head.digest if head else GENESIS,
    )
    row.digest = block_hash(row)
    db.add(row)


@router.get("")
def verify(
    height: int | None = Query(None, ge=1),
    checkpoint: str | None = Query(None, pattern=r"^[a-f0-9]{64}$"),
    before: int | None = Query(None, ge=1),
    admin=Depends(require_admin),
    db=Depends(get_db),
):
    if (height is None) != (checkpoint is None):
        raise HTTPException(422, "Cần cả số thứ tự và mã băm của mốc đối chiếu")
    previous, count, matched = GENESIS, 0, None if height is None else False
    recent = deque(maxlen=12)

    def entries():
        return [
            {
                "height": row.height,
                "at": row.created,
                "actor": row.actor_id,
                "action": row.action,
                "changes": json.loads(row.changes),
            }
            for row in reversed(recent)
        ]

    for row in db.query(Receipt).order_by(Receipt.height).yield_per(256):
        if (
            row.height != count + 1
            or row.previous != previous
            or row.digest != block_hash(row)
        ):
            return {
                "valid": False,
                "broken_at": count + 1,
                "height": count,
                "digest": previous,
                "matched": matched,
                "recent": entries(),
            }
        if row.height == height:
            matched = row.digest == checkpoint
        previous, count = row.digest, row.height
        if before is None or row.height < before:
            recent.append(row)
    return {
        "valid": True,
        "height": count,
        "digest": previous,
        "matched": matched,
        "recent": entries(),
    }
