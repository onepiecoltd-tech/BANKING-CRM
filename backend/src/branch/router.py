"""Branch operations. Each CRM installation serves one branch."""

from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import Column, Date, Integer, String

from src.accounts.deps import current_user
from src.accounts.models import AppUser
from src.accounts.service import audit
from src.corporate.access import get_settings
from src.database import Base, get_db as database
from .portfolio import CustomerLink, Reference, references, save_reference
from .ledger import append_receipt
from .catalog import DEPARTMENTS, directory

router = APIRouter(prefix="/api/branch", tags=["branch"])
Status = Literal["todo", "doing", "done"]


class WorkItem(Base):
    __tablename__ = "branch_work_items"
    id = Column(Integer, primary_key=True)
    title = Column(String(180), nullable=False)
    department = Column(String, nullable=False)
    owner_id = Column(Integer, nullable=False, index=True)
    due = Column(Date, nullable=False)
    status = Column(String, nullable=False, default="todo")
    version = Column(Integer, nullable=False, default=1)


class TaskForm(BaseModel):
    customer: Reference | None = None
    title: str = Field(min_length=2, max_length=180)
    department: str
    owner_id: int = Field(gt=0)
    due: date

    @field_validator("title", mode="before")
    @classmethod
    def trim_title(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("department")
    @classmethod
    def known_department(cls, value):
        if value not in {row[0] for row in DEPARTMENTS}:
            raise ValueError("Phòng nghiệp vụ không hợp lệ")
        return value


class StatusChange(BaseModel):
    status: Status
    version: int = Field(ge=1)


class TaskEdit(TaskForm):
    version: int = Field(ge=1)


def visible(db, user):
    q = db.query(WorkItem)
    return q if user.is_admin else q.filter(WorkItem.owner_id == user.id)


def validate_owner(db, user, owner_id):
    if not user.is_admin and owner_id != user.id:
        raise HTTPException(403, "Chỉ quản lý được giao việc cho người khác")
    if not db.query(AppUser.id).filter_by(id=owner_id, is_active=True).first():
        raise HTTPException(422, "Tài khoản phụ trách không hoạt động")


@router.get("")
def workspace(user=Depends(current_user), db=Depends(database)):
    owners = db.query(AppUser).order_by(AppUser.full_name)
    if not user.is_admin:
        owners = owners.filter_by(id=user.id)
    tasks = visible(db, user).order_by(WorkItem.due, WorkItem.id).all()
    links = references(db, user)
    return {
        "name": get_settings(db)["bank_name"],
        "departments": directory(),
        "owners": [dict(id=u.id, name=u.full_name, active=u.is_active) for u in owners],
        "tasks": [
            {
                k: getattr(w, k)
                for k in (
                    "id",
                    "title",
                    "department",
                    "owner_id",
                    "due",
                    "status",
                    "version",
                )
            }
            | {"customer": links.get(w.id)}
            for w in tasks
        ],
    }


@router.post("/tasks", status_code=201)
def create_task(body: TaskForm, user=Depends(current_user), db=Depends(database)):
    validate_owner(db, user, body.owner_id)
    task = WorkItem(**body.model_dump(exclude={"customer"}))
    db.add(task)
    db.flush()
    save_reference(db, task.id, body.customer, user)
    append_receipt(db, user, "task.create", {"id": task.id, **body.model_dump()})
    db.commit()
    audit(user, "branch.task.create", "task", task.id)
    return {"id": task.id}


def update_task(
    db, user, task_id, version, changes, reference=None, edit_reference=False
):
    q = visible(db, user).filter(WorkItem.id == task_id)
    prior = q.first()
    if not prior:
        raise HTTPException(404, "Không tìm thấy công việc")
    before = {key: getattr(prior, key) for key in changes}
    if not q.filter_by(version=version).update(
        {**changes, "version": version + 1}, synchronize_session=False
    ):
        raise HTTPException(409, "Công việc đã thay đổi. Tải lại trước khi cập nhật.")
    after = dict(changes)
    if edit_reference:
        old = db.get(CustomerLink, task_id)
        before["customer"] = (
            {"kind": "retail", "id": old.retail_id}
            if old and old.retail_id
            else {"kind": "corporate", "id": old.corporate_id}
            if old
            else None
        )
        after["customer"] = reference.model_dump() if reference else None
        save_reference(db, task_id, reference, user)
    append_receipt(
        db,
        user,
        "task.update",
        {"id": task_id, "version": version + 1, "before": before, "after": after},
    )
    db.commit()
    audit(user, "branch.task.update", "task", task_id)
    return {"id": task_id, "version": version + 1}


@router.patch("/tasks/{task_id}")
def edit_task(
    task_id: int, body: TaskEdit, user=Depends(current_user), db=Depends(database)
):
    validate_owner(db, user, body.owner_id)
    return update_task(
        db,
        user,
        task_id,
        body.version,
        body.model_dump(exclude={"version", "customer"}),
        body.customer,
        "customer" in body.model_fields_set,
    )


@router.patch("/tasks/{task_id}/status")
def change_status(
    task_id: int, body: StatusChange, user=Depends(current_user), db=Depends(database)
):
    return update_task(db, user, task_id, body.version, {"status": body.status})
