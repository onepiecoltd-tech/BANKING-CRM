"""Confirmed outcomes for a single company in a campaign, including the evidence behind a KPI."""

from datetime import date, datetime, timezone
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, StringConstraints, Field
from sqlalchemy import Column, Date, Integer, String, UniqueConstraint, or_, func
from sqlalchemy.exc import IntegrityError

from src.accounts.deps import current_user
from src.accounts.models import AppUser
from src.branch.ledger import append_receipt
from src.database import Base, get_db
from .models import CorpCampaign, CorpCampaignTarget, CorpCustomer
from .access import get_customer_or_403

router = APIRouter(prefix="/api/corp/campaigns", tags=["campaign-results"])
EventKind = Literal["meeting", "proposal", "signed", "payroll"]
Text = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=2, max_length=240)
]
VN = ZoneInfo("Asia/Ho_Chi_Minh")


class Outcome(Base):
    __tablename__ = "corp_campaign_outcomes"
    id = Column(Integer, primary_key=True)
    target_id = Column(Integer, nullable=False)
    campaign_id = Column(Integer, nullable=False, index=True)
    customer_id = Column(String, nullable=False)
    owner_id = Column(Integer, nullable=False, index=True)
    kind = Column(String, nullable=False)
    occurred = Column(Date, nullable=False)
    reference = Column(String(240), nullable=False)
    __table_args__ = (UniqueConstraint("campaign_id", "customer_id", "kind"),)


class FollowUp(Base):
    __tablename__ = "corp_campaign_followups"
    target_id = Column(Integer, primary_key=True)
    campaign_id = Column(Integer, nullable=False, index=True)
    customer_id = Column(String, nullable=False)
    due = Column(Date, nullable=False)
    action = Column(String(240), nullable=False)
    version = Column(Integer, nullable=False, default=1)


def participating(query, db, user):
    if user.is_admin:
        return query
    ids = (
        db.query(CorpCampaignTarget.campaign_id)
        .join(CorpCustomer, CorpCustomer.customer_id == CorpCampaignTarget.customer_id)
        .filter(CorpCustomer.rm_name == user.rm_name)
    )
    return query.filter(
        or_(CorpCampaign.owner == user.username, CorpCampaign.id.in_(ids))
    )


def target_record(db, cid, tid, user):
    target = db.query(CorpCampaignTarget).filter_by(id=tid, campaign_id=cid).first()
    if not target:
        raise HTTPException(404, "Không tìm thấy doanh nghiệp trong chiến dịch")
    customer = get_customer_or_403(db, user, target.customer_id)
    campaign = db.get(CorpCampaign, cid)
    if not campaign or campaign.status != "Đang chạy":
        raise HTTPException(409, "Chiến dịch đã đóng")
    return target, customer, campaign


class OutcomeForm(BaseModel):
    kind: EventKind
    occurred: date
    reference: Text


def event_data(event):
    return {
        "id": event.id,
        "kind": event.kind,
        "occurred": event.occurred,
        "reference": event.reference,
    }


@router.post("/{cid}/targets/{tid}/results", status_code=201)
def record(
    cid: int,
    tid: int,
    body: OutcomeForm,
    user=Depends(current_user),
    db=Depends(get_db),
):
    target, customer, campaign = target_record(db, cid, tid, user)
    first = campaign.created_at.replace(tzinfo=timezone.utc).astimezone(VN).date()
    if not first <= body.occurred <= datetime.now(VN).date():
        raise HTTPException(
            422, "Ngày thực hiện phải từ ngày mở chiến dịch đến hôm nay"
        )
    if body.kind == "payroll" and campaign.product != "LUONG":
        raise HTTPException(422, "Chọn chiến dịch trả lương để ghi nhận kỳ lương đầu")
    if body.kind == "payroll":
        signed = (
            db.query(Outcome)
            .filter_by(campaign_id=cid, customer_id=customer.customer_id, kind="signed")
            .first()
        )
        if not signed or signed.occurred > body.occurred:
            raise HTTPException(
                422, "Cần ghi nhận ngày ký hợp đồng trước hoặc cùng ngày chạy lương"
            )
    owners = (
        db.query(AppUser)
        .filter(
            AppUser.is_active.is_(True),
            func.coalesce(func.nullif(AppUser.rm_name, ""), AppUser.full_name)
            == customer.rm_name,
        )
        .limit(2)
        .all()
    )
    if len(owners) != 1:
        raise HTTPException(
            409, "Cần phân công doanh nghiệp cho một cán bộ đang hoạt động"
        )
    event = Outcome(
        target_id=tid,
        campaign_id=cid,
        customer_id=customer.customer_id,
        owner_id=owners[0].id,
        **body.model_dump(),
    )
    db.add(event)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Doanh nghiệp đã có kết quả này trong chiến dịch")
    append_receipt(
        db,
        user,
        "campaign.result",
        {
            **event_data(event),
            "campaign": cid,
            "customer": customer.customer_id,
            "owner": event.owner_id,
        },
    )
    db.commit()
    return event_data(event)


class NextAction(BaseModel):
    version: int = Field(default=0, ge=0)
    due: date
    action: Text


@router.put("/{cid}/targets/{tid}/follow-up")
def followup(
    cid: int, tid: int, body: NextAction, user=Depends(current_user), db=Depends(get_db)
):
    target, customer, campaign = target_record(db, cid, tid, user)
    plan = db.get(FollowUp, tid)
    before = {"due": plan.due, "action": plan.action} if plan else None
    if plan is None and body.version == 0:
        plan = FollowUp(
            target_id=tid,
            campaign_id=cid,
            customer_id=customer.customer_id,
            action=body.action,
            due=body.due,
        )
        db.add(plan)
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "Lịch hẹn vừa thay đổi, hãy tải lại")
    elif (
        not db.query(FollowUp)
        .filter_by(target_id=tid, campaign_id=cid, version=body.version)
        .update(
            {
                FollowUp.action: body.action,
                FollowUp.due: body.due,
                FollowUp.version: body.version + 1,
            },
            synchronize_session=False,
        )
    ):
        raise HTTPException(409, "Lịch hẹn vừa thay đổi, hãy tải lại")
    append_receipt(
        db,
        user,
        "campaign.follow_up",
        {
            "campaign": cid,
            "customer": customer.customer_id,
            "before": before,
            "after": body.model_dump(),
        },
    )
    db.commit()
    return {"due": plan.due, "action": plan.action, "version": plan.version}


@router.delete("/{cid}/targets/{tid}/follow-up")
def close_followup(
    cid: int, tid: int, version: int, user=Depends(current_user), db=Depends(get_db)
):
    target, customer, campaign = target_record(db, cid, tid, user)
    n = (
        db.query(FollowUp)
        .filter_by(target_id=tid, campaign_id=cid, version=version)
        .delete(synchronize_session=False)
    )
    if not n:
        raise HTTPException(409, "Lịch hẹn vừa thay đổi")
    append_receipt(
        db,
        user,
        "campaign.follow_up_done",
        {"campaign": cid, "customer": customer.customer_id, "version": version},
    )
    db.commit()
    return {"ok": True}


def group_results(db, cid):
    events = {}
    for row in (
        db.query(Outcome)
        .filter_by(campaign_id=cid)
        .order_by(Outcome.occurred, Outcome.id)
    ):
        events.setdefault((row.target_id, row.customer_id), []).append(event_data(row))
    plans = {
        (p.target_id, p.customer_id): {
            "due": p.due,
            "action": p.action,
            "version": p.version,
        }
        for p in db.query(FollowUp).filter_by(campaign_id=cid)
    }
    return events, plans
