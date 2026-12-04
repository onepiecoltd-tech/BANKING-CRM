"""Measurable KPI and OKR assignments, scoped to their accountable owner."""
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy import JSON, Column, Date, ForeignKey, Integer, String

from src.accounts.deps import current_user, require_admin
from src.accounts.models import AppUser
from src.database import Base, get_db
from .catalog import DEPARTMENTS, directory
from .ledger import append_receipt
from .router import validate_owner

router = APIRouter(prefix="/api/branch/goals", tags=["goals"])
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=180)]
Amount = Annotated[float, Field(allow_inf_nan=False, ge=-1e15, le=1e15)]


class Goal(Base):
    __tablename__ = "branch_goals"
    id = Column(Integer, primary_key=True)
    kind = Column(String, nullable=False)
    title = Column(String(180), nullable=False)
    department = Column(String, nullable=False)
    owner_id = Column(Integer, ForeignKey("app_users.id"), nullable=False, index=True)
    start = Column(Date, nullable=False)
    due = Column(Date, nullable=False)
    metrics = Column(JSON, nullable=False)
    version = Column(Integer, nullable=False, default=1)


class Metric(BaseModel):
    name: Label
    unit: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
    baseline: Amount
    target: Amount

    @model_validator(mode="after")
    def measurable(self):
        if self.baseline == self.target:
            raise ValueError("Mục tiêu phải khác số đầu kỳ")
        return self


class Assignment(BaseModel):
    kind: Literal["KPI", "OKR"]
    title: Label
    department: str
    owner_id: int = Field(gt=0)
    start: date
    due: date
    metrics: list[Metric] = Field(min_length=1, max_length=10)

    @model_validator(mode="after")
    def valid_assignment(self):
        if self.due < self.start:
            raise ValueError("Hạn hoàn thành phải từ ngày bắt đầu trở đi")
        if self.department not in {row[0] for row in DEPARTMENTS}:
            raise ValueError("Phòng ban không hợp lệ")
        if self.kind == "KPI" and len(self.metrics) != 1:
            raise ValueError("Mỗi KPI cần một chỉ số")
        return self


class CheckIn(BaseModel):
    version: int = Field(ge=1)
    actuals: list[Amount] = Field(min_length=1, max_length=10)


def visible(db, user):
    query = db.query(Goal)
    return query if user.is_admin else query.filter(Goal.owner_id == user.id)


def as_dict(goal):
    return {col.name: getattr(goal, col.name) for col in Goal.__table__.columns}


@router.get("")
def list_goals(user=Depends(current_user), db=Depends(get_db)):
    owners = db.query(AppUser)
    if not user.is_admin:
        owners = owners.filter_by(id=user.id)
    return {
        "departments": directory(),
        "owners": [dict(id=o.id, name=o.full_name, active=o.is_active)
                   for o in owners.order_by(AppUser.full_name)],
        "goals": [as_dict(g) for g in visible(db, user).order_by(Goal.due, Goal.id)],
    }


@router.post("", status_code=201)
def assign(body: Assignment, admin=Depends(require_admin), db=Depends(get_db)):
    validate_owner(db, admin, body.owner_id)
    metrics = [dict(**m.model_dump(), actual=m.baseline) for m in body.metrics]
    goal = Goal(**body.model_dump(exclude={"metrics"}), metrics=metrics)
    db.add(goal)
    db.flush()
    append_receipt(db, admin, "goal.assign", as_dict(goal))
    db.commit()
    return as_dict(goal)


@router.patch("/{goal_id}")
def check_in(goal_id: int, body: CheckIn, user=Depends(current_user), db=Depends(get_db)):
    query = visible(db, user).filter(Goal.id == goal_id)
    goal = query.first()
    if goal is None:
        raise HTTPException(404, "Không tìm thấy chỉ tiêu")
    if len(goal.metrics) != len(body.actuals):
        raise HTTPException(422, "Thiếu hoặc thừa kết quả")
    before = [m["actual"] for m in goal.metrics]
    metrics = [dict(m, actual=value) for m, value in zip(goal.metrics, body.actuals)]
    if not query.filter(Goal.version == body.version).update(
        {Goal.metrics: metrics, Goal.version: body.version + 1}, synchronize_session=False
    ):
        raise HTTPException(409, "Chỉ tiêu đã thay đổi. Hãy mở lại để cập nhật.")
    append_receipt(db, user, "goal.check_in", {
        "id": goal_id, "version": body.version + 1, "before": before, "after": body.actuals,
    })
    db.commit()
    db.refresh(goal)
    return as_dict(goal)
