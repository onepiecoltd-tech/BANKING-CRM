"""REST API for the corporate edition — mounted at /api/corp."""
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Depends, Request
from pydantic import BaseModel, Field

from src.database import SessionLocal
from .models import CorpCustomer, CorpMonthly, CorpInteraction, CorpOpportunity, CorpAgentRun, customer_dict
from .catalog import PRODUCTS, STAGES, STAGE_PROB, INDUSTRIES, TITLES, LANG_NAMES, LIFECYCLES
from . import scoring, messages, agent
from .seed import ensure_seed
from .lookup import MST_RE, CorpLookup
from sqlalchemy import and_, func
from .access import rm_filter, visible_ids, get_customer_or_403, get_settings, is_admin, rm_accounts, NO_RM
from src.accounts.deps import current_user, require_admin, client_ip
from src.accounts.service import audit
from src.branch.ai import Provider
from src.branch.ledger import digest

router = APIRouter(prefix="/api/corp", tags=["corporate"])


# ── helpers ──────────────────────────────────────────────────────────────────
def _status_join(query):
    return query.outerjoin(CorpLookup, and_(CorpLookup.customer_id == CorpCustomer.customer_id,
                                            CorpLookup.tax_code == func.trim(CorpCustomer.tax_code),
                                            CorpLookup.source_url.isnot(None)))


def _load_all(db, user):
    query = _status_join(db.query(CorpCustomer, CorpLookup.operating_status))
    custs = [dict(customer_dict(c), operating_status=status) for c, status in rm_filter(query, user)]
    ids = {c["customer_id"] for c in custs}
    monthly = defaultdict(list)
    for r in db.query(CorpMonthly).all():
        if r.customer_id not in ids:
            continue
        monthly[r.customer_id].append({k: getattr(r, k) for k in ("month", "inflow_bn", "outflow_bn", "trade_usd_m", "avg_balance_bn")})
    return custs, monthly


def _items(db, user):
    custs, monthly = _load_all(db, user)
    return [{"c": c, "a": scoring.analyze(c, monthly[c["customer_id"]])} for c in custs]


def _summary(c, a):
    top = a["top_opportunities"][0] if a["top_opportunities"] else None
    headline = None
    if top:
        headline = f"{top['name']} (điểm {top['score']}) — {top['reasons'][0]}"
    elif a["risk_flags"]:
        headline = a["risk_flags"][0]["text"]
    return {
        "customer_id": c["customer_id"], "name": c["name"], "name_zh": c["name_zh"], "segment": c["segment"],
        "ownership": c["ownership"], "investor_country": c["investor_country"], "industry": c["industry"],
        "province": c["province"], "industrial_zone": c["industrial_zone"], "employees": c["employees"],
        "annual_revenue_bn": c["annual_revenue_bn"], "loan_outstanding_bn": c["loan_outstanding_bn"],
        "casa_balance_bn": c["casa_balance_bn"], "debt_group": c["debt_group"], "tier": a["tier"],
        "priority_score": a["priority_score"], "products_held": c["products_held"],
        "preferred_language": c["preferred_language"], "contact_name": c["contact_name"],
        "lifecycle": c.get("lifecycle") or "prospect", "rm_name": c["rm_name"], "risk_flags": a["risk_flags"], "top_opportunities": a["top_opportunities"],
        "next_best_action": a["next_best_action"], "headline": headline,
        "import_usd_m": c["import_usd_m"], "export_usd_m": c["export_usd_m"],
    }


def _get_one(db, cid, user):
    c = get_customer_or_403(db, user, cid)
    cd = customer_dict(c)
    ms = sorted(({k: getattr(r, k) for k in ("month", "inflow_bn", "outflow_bn", "trade_usd_m", "avg_balance_bn")}
                 for r in db.query(CorpMonthly).filter_by(customer_id=cid)), key=lambda r: r["month"])
    return cd, ms


# ── meta / KPIs ──────────────────────────────────────────────────────────────
@router.get("/meta")
def meta(user=Depends(current_user)):
    db = SessionLocal()
    try:
        cs = db.query(CorpCustomer).all()
        return {
            "products": [{"code": k, **v} for k, v in PRODUCTS.items()],
            "stages": STAGES,
            "segments": ["SME", "Middle", "Large"],
            "industries": sorted({c.industry for c in cs}),
            "provinces": sorted({c.province for c in cs}),
            "operating_statuses": sorted(status for (status,) in rm_filter(
                _status_join(db.query(CorpLookup.operating_status).select_from(CorpCustomer)), user
            ).distinct() if status),
            "countries": sorted({c.investor_country for c in cs if c.investor_country}),
            "languages": LANG_NAMES,
            "lifecycles": [{"code": k, "name": v} for k, v in LIFECYCLES.items()],
            "bank_name": get_settings(db)["bank_name"],
            "rm_names": sorted({c.rm_name for c in cs if c.rm_name}) if is_admin(user) else [user.rm_name],
            # CBBH có tài khoản đang hoạt động: danh sách hợp lệ để gán khách hàng (chỉ Admin)
            "rm_options": [a for a in rm_accounts(db) if a["is_active"]] if is_admin(user) else [],
        }
    finally:
        db.close()


@router.get("/kpis")
def kpis(user=Depends(current_user)):
    db = SessionLocal()
    try:
        items = _items(db, user)
        vis = {it["c"]["customer_id"] for it in items}
        opps = [o for o in db.query(CorpOpportunity).all() if o.customer_id in vis]
        n = len(items)
        cross = Counter()
        for it in items:
            for code, p in it["a"]["propensities"].items():
                if p["score"] >= 60:
                    cross[code] += 1
        flags = Counter(f["code"] for it in items for f in it["a"]["risk_flags"])
        active = [o for o in opps if o.stage not in ("Thất bại", "Triển khai")]
        return {
            "total": n,
            "prospects": sum(1 for it in items if (it["c"].get("lifecycle") or "prospect") == "prospect"),
            "existing": sum(1 for it in items if it["c"].get("lifecycle") == "existing"),
            "fdi": sum(1 for it in items if it["c"]["ownership"] == "FDI"),
            "loans_bn": round(sum(it["c"]["loan_outstanding_bn"] for it in items), 1),
            "casa_bn": round(sum(it["c"]["casa_balance_bn"] for it in items), 1),
            "deposit_bn": round(sum(it["c"]["deposit_bn"] for it in items), 1),
            "trade_usd_m": round(sum(it["c"]["export_usd_m"] + it["c"]["import_usd_m"] for it in items), 1),
            "tier": dict(Counter(it["a"]["tier"] for it in items)),
            "segments": dict(Counter(it["c"]["segment"] for it in items)),
            "countries": dict(Counter(it["c"]["investor_country"] or "Nội địa" for it in items)),
            "industries": dict(Counter(it["c"]["industry"] for it in items).most_common()),
            "provinces": dict(Counter(it["c"]["province"] for it in items).most_common()),
            "crosssell": [{"code": k, "name": PRODUCTS[k]["vi"], "count": v} for k, v in cross.most_common()],
            "flags": dict(flags),
            "pipeline_count": len(active),
            "pipeline_value_bn": round(sum(o.expected_amount_bn for o in active), 1),
            "pipeline_weighted_bn": round(sum(o.expected_amount_bn * o.probability / 100 for o in active), 1),
        }
    finally:
        db.close()


@router.get("/signals")
def signals(limit: int = 8, user=Depends(current_user)):
    """Việc cần làm hôm nay: hạn mức sắp hết hạn, doanh số giảm, nợ nhóm ≥2, sử dụng hạn mức cao."""
    db = SessionLocal()
    try:
        items = _items(db, user)
        out = {}
        for code, key in [("HET_HAN_MUC", "limit_expiry"), ("DOANH_SO_GIAM", "inflow_drop"),
                          ("NHOM_NO", "debt"), ("SU_DUNG_CAO", "high_util"), ("CASA_GIAM", "casa_drop")]:
            rows = []
            for it in items:
                fl = next((f for f in it["a"]["risk_flags"] if f["code"] == code), None)
                if fl:
                    rows.append({"customer_id": it["c"]["customer_id"], "name": it["c"]["name"], "tier": it["a"]["tier"],
                                 "severity": fl["severity"], "text": fl["text"], "rm_name": it["c"]["rm_name"]})
            rows.sort(key=lambda r: (r["severity"] != "high", r["tier"]))
            out[key] = {"count": len(rows), "items": rows[:limit]}
        return out
    finally:
        db.close()


# ── customers ────────────────────────────────────────────────────────────────
FILTER_KEYS = ("q", "segment", "ownership", "country", "industry", "province", "tier", "product", "risk", "rm", "lifecycle", "contact", "operating_status")


def apply_filters(items, f: dict):
    """Lọc danh sách khách hàng theo các điều kiện của màn hình danh sách (dùng chung với phân công hàng loạt)."""
    q, segment, ownership = f.get("q"), f.get("segment"), f.get("ownership")
    country, industry, province = f.get("country"), f.get("industry"), f.get("province")
    tier, product, risk, rm, lifecycle = f.get("tier"), f.get("product"), f.get("risk"), f.get("rm"), f.get("lifecycle")
    contact = f.get("contact")
    status = f.get("operating_status")
    ql = (q or "").lower()
    res = []
    for it in items:
        c, a = it["c"], it["a"]
        if ql and not any(ql in (c[field] or "").lower() for field in ("name", "name_zh", "tax_code", "customer_id")):
            continue
        if rm == NO_RM:
            if (c["rm_name"] or "").strip(): continue
        elif rm and c["rm_name"] != rm: continue
        if lifecycle and (c.get("lifecycle") or "prospect") != lifecycle: continue
        has_contact = bool((c.get("contact_name") or "").strip())
        if (contact == "none" and has_contact) or (contact == "has" and not has_contact):
            continue
        if status and (c.get("operating_status") or "__unknown__") != status: continue
        if segment and c["segment"] != segment: continue
        if ownership and c["ownership"] != ownership: continue
        if country and c["investor_country"] != country: continue
        if industry and c["industry"] != industry: continue
        if province and c["province"] != province: continue
        if tier and a["tier"] != tier: continue
        if product and a["propensities"].get(product, {}).get("score", 0) < 60: continue
        if risk and not any(f_["code"] == risk for f_ in a["risk_flags"]): continue
        res.append(it)
    return res


@router.get("/customers")
def list_customers(
    q: Optional[str] = None, segment: Optional[str] = None, ownership: Optional[str] = None,
    country: Optional[str] = None, industry: Optional[str] = None, province: Optional[str] = None,
    tier: Optional[str] = None, product: Optional[str] = None, risk: Optional[str] = None,
    sort: str = "priority", limit: int = Query(50, le=500), offset: int = 0, rm: Optional[str] = None,
    lifecycle: Optional[str] = None, contact: Optional[str] = None, operating_status: Optional[str] = None,
    user=Depends(current_user),
):
    db = SessionLocal()
    try:
        items = _items(db, user)
        res = apply_filters(items, dict(q=q, segment=segment, ownership=ownership, country=country, industry=industry,
                                        province=province, tier=tier, product=product, risk=risk, rm=rm, lifecycle=lifecycle,
                                        contact=contact, operating_status=operating_status))
        sort_customers(res, sort)
        return {"total": len(res), "limit": limit, "offset": offset,
                "items": [_summary(it["c"], it["a"]) for it in res[offset:offset + limit]]}
    finally:
        db.close()


_SORTS = {
    "priority": lambda it: -it["a"]["priority_score"],
    "revenue": lambda it: -it["c"]["annual_revenue_bn"],
    "loan": lambda it: -it["c"]["loan_outstanding_bn"],
    "name": lambda it: it["c"]["name"],
}


def sort_customers(items, sort):
    key = _SORTS.get(sort, _SORTS["priority"])
    items.sort(key=lambda it: (key(it), it["c"]["customer_id"]))


class LookupSelection(BaseModel):
    filters: dict[str, str] = Field(default_factory=dict)
    sort: str = "priority"
    start_id: str | None = None
    customer_ids: list[str] | None = Field(default=None, max_length=500)


@router.post("/customers/lookup-queue")
def customer_lookup_queue(body: LookupSelection, user=Depends(current_user)):
    db = SessionLocal()
    try:
        rows = apply_filters(_items(db, user), body.filters)
        sort_customers(rows, body.sort)
        if body.start_id is not None:
            first = get_customer_or_403(db, user, body.start_id)
            if not MST_RE.fullmatch((first.tax_code or "").strip()):
                raise HTTPException(422, "Doanh nghiệp đã chọn chưa có MST hợp lệ.")
            start = next((i for i, row in enumerate(rows) if row["c"]["customer_id"] == body.start_id), None)
            rows = rows[start:] if start is not None else [{"c": customer_dict(first)}]
        selected = set(body.customer_ids) if body.customer_ids is not None else None
        items = []
        skipped = 0
        for row in rows:
            c = row["c"]
            cid = c["customer_id"]
            if selected is not None and cid not in selected:
                continue
            tax_code = (c["tax_code"] or "").strip()
            if (body.start_id is None and (c["contact_name"] or "").strip()) or not MST_RE.fullmatch(tax_code):
                skipped += 1
                continue
            items.append({"customer_id": cid, "tax_code": tax_code, "name": c["name"]})
        return {"items": items, "skipped": skipped}
    finally:
        db.close()


@router.get("/customers/export")
def export_customers(
    q: Optional[str] = None, segment: Optional[str] = None, ownership: Optional[str] = None,
    country: Optional[str] = None, industry: Optional[str] = None, province: Optional[str] = None,
    tier: Optional[str] = None, product: Optional[str] = None, risk: Optional[str] = None,
    sort: str = "priority", rm: Optional[str] = None, lifecycle: Optional[str] = None, contact: Optional[str] = None, operating_status: Optional[str] = None,
    user=Depends(current_user),
):
    """Xuất Excel đúng danh sách đang lọc (chỉ gồm khách hàng người dùng được phép xem)."""
    import io
    from datetime import datetime
    from fastapi import Response
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Font
    except ImportError:
        raise HTTPException(500, "Thiếu thư viện openpyxl — đóng và mở lại CRM.exe để cài")
    db = SessionLocal()
    try:
        res = apply_filters(_items(db, user), dict(q=q, segment=segment, ownership=ownership, country=country, industry=industry,
                                                   province=province, tier=tier, product=product, risk=risk, rm=rm,
                                                   lifecycle=lifecycle, contact=contact, operating_status=operating_status))
        sort_customers(res, sort)
        cols = [("Mã KH", "customer_id"), ("Tên doanh nghiệp", "name"), ("Tên tiếng Trung", "name_zh"), ("Mã số thuế", "tax_code"),
                ("Loại hình", "ownership"), ("Quốc gia đầu tư", "investor_country"), ("Ngành", "industry"), ("Tỉnh/TP", "province"),
                ("Khu công nghiệp", "industrial_zone"), ("Số lao động", "employees"), ("Doanh thu (tỷ)", "annual_revenue_bn"),
                ("Dư nợ (tỷ)", "loan_outstanding_bn"), ("CASA (tỷ)", "casa_balance_bn"), ("Nhập khẩu (triệu USD)", "import_usd_m"),
                ("Xuất khẩu (triệu USD)", "export_usd_m"), ("Người liên hệ", "contact_name"), ("Chức danh", "contact_title"),
                ("SĐT", "contact_phone"), ("Email", "contact_email"), ("CBBH phụ trách", "rm_name"), ("Tình trạng hoạt động", "operating_status")]
        wb = Workbook(); ws = wb.active; ws.title = "Khách hàng"
        ws.append([h for h, _ in cols] + ["Hạng", "Điểm ưu tiên"])
        for cell in ws[1]:
            cell.font = Font(bold=True)
        for it in res:
            c, a = it["c"], it["a"]
            ws.append([c.get(k) if c.get(k) is not None else "" for _, k in cols] + [a["tier"], round(a["priority_score"])])
        ws.freeze_panes = "C2"
        for i, (h, _) in enumerate(cols + [("Hạng", ""), ("Điểm", "")], 1):
            ws.column_dimensions[ws.cell(1, i).column_letter].width = 34 if i == 2 else max(12, min(24, len(h) + 4))
        buf = io.BytesIO(); wb.save(buf)
        name = f"khach_hang_dn_{datetime.now():%Y%m%d_%H%M}.xlsx"
        return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})
    finally:
        db.close()


@router.get("/customers/{cid}")
def customer_detail(cid: str, user=Depends(current_user)):
    db = SessionLocal()
    try:
        c, ms = _get_one(db, cid, user)
        a = scoring.analyze(c, ms)
        inter = [{"date": r.date.isoformat(), "channel": r.channel, "summary": r.summary, "outcome": r.outcome}
                 for r in db.query(CorpInteraction).filter_by(customer_id=cid).order_by(CorpInteraction.date.desc())]
        opps = [_opp(o) for o in db.query(CorpOpportunity).filter_by(customer_id=cid)]
        return {"customer": {**c,"revision":digest(c)}, "monthly": ms, "analysis": a,
                "products": {k: v for k, v in PRODUCTS.items()}, "interactions": inter, "opportunities": opps}
    finally:
        db.close()


class InteractionIn(BaseModel):
    channel: str = "Điện thoại"
    summary: str
    outcome: Optional[str] = None


@router.post("/customers/{cid}/interactions")
def add_interaction(cid: str, body: InteractionIn, request: Request, user=Depends(current_user)):
    db = SessionLocal()
    try:
        c = get_customer_or_403(db, user, cid)
        db.add(CorpInteraction(customer_id=cid, date=date.today(), channel=body.channel, summary=body.summary, outcome=body.outcome))
        c.last_contact_date = date.today()
        db.commit()
        audit(user, "interaction.add", "customer", cid, body.channel, client_ip(request))
        return {"ok": True}
    finally:
        db.close()


class DraftIn(BaseModel):
    product: str
    channel: str = "zalo"            # zalo | email | call
    language: Optional[str] = None   # vi | zh | en (mặc định theo khách hàng)
    rm_name: str = "Chuyên viên QHKH"
    bank_name: Optional[str] = None


@router.post("/customers/{cid}/draft")
def make_draft(cid: str, body: DraftIn, user=Depends(current_user)):
    if body.product not in PRODUCTS:
        raise HTTPException(400, "Sản phẩm không hợp lệ")
    if body.channel not in ("zalo", "email", "call"):
        raise HTTPException(400, "Kênh không hợp lệ")
    db = SessionLocal()
    try:
        c, ms = _get_one(db, cid, user)
        return messages.draft(c, scoring.metrics(c, ms), body.product, body.channel, body.language,
                              body.rm_name if body.rm_name != "Chuyên viên QHKH" else user.full_name,
                              body.bank_name or get_settings(db)["bank_name"])
    finally:
        db.close()


# ── pipeline ─────────────────────────────────────────────────────────────────
def _opp(o: CorpOpportunity, name: str | None = None):
    return {"id": o.id, "customer_id": o.customer_id, "customer_name": name, "product": o.product,
            "product_name": PRODUCTS[o.product]["vi"], "stage": o.stage, "expected_amount_bn": o.expected_amount_bn,
            "probability": o.probability, "next_action": o.next_action,
            "due_date": o.due_date.isoformat() if o.due_date else None}


@router.get("/opportunities")
def list_opps(user=Depends(current_user)):
    db = SessionLocal()
    try:
        names = {c.customer_id: c.name for c in rm_filter(db.query(CorpCustomer.customer_id, CorpCustomer.name, CorpCustomer.rm_name), user)}
        rows = [_opp(o, names.get(o.customer_id)) for o in db.query(CorpOpportunity).order_by(CorpOpportunity.updated_at.desc())
                if o.customer_id in names]
        by = {s: [r for r in rows if r["stage"] == s] for s in STAGES}
        return {"stages": STAGES, "by_stage": by,
                "totals": {s: round(sum(r["expected_amount_bn"] for r in by[s]), 1) for s in STAGES}}
    finally:
        db.close()


class OppIn(BaseModel):
    customer_id: str
    product: str
    expected_amount_bn: Optional[float] = None
    next_action: Optional[str] = None


@router.post("/opportunities")
def create_opp(body: OppIn, request: Request, user=Depends(current_user)):
    if body.product not in PRODUCTS:
        raise HTTPException(400, "Sản phẩm không hợp lệ")
    db = SessionLocal()
    try:
        c, ms = _get_one(db, body.customer_id, user)
        amt = body.expected_amount_bn
        if amt is None:
            amt = scoring.expected_amount_bn(body.product, c, scoring.metrics(c, ms))
        o = CorpOpportunity(customer_id=body.customer_id, product=body.product, stage="Tiếp cận", probability=STAGE_PROB["Tiếp cận"],
                            expected_amount_bn=amt, next_action=body.next_action or "Liên hệ lần đầu",
                            due_date=date.today() + timedelta(days=7))
        db.add(o); db.commit(); db.refresh(o)
        audit(user, "opportunity.create", "customer", body.customer_id, body.product, client_ip(request))
        return _opp(o, c["name"])
    finally:
        db.close()


class OppPatch(BaseModel):
    stage: Optional[str] = None
    next_action: Optional[str] = None
    expected_amount_bn: Optional[float] = None


@router.patch("/opportunities/{oid}")
def patch_opp(oid: int, body: OppPatch, request: Request, user=Depends(current_user)):
    db = SessionLocal()
    try:
        o = db.query(CorpOpportunity).filter_by(id=oid).first()
        if not o:
            raise HTTPException(404, "Không tìm thấy cơ hội")
        get_customer_or_403(db, user, o.customer_id)
        if body.stage:
            if body.stage not in STAGES:
                raise HTTPException(400, "Giai đoạn không hợp lệ")
            o.stage = body.stage
            o.probability = STAGE_PROB[body.stage]
        if body.next_action is not None:
            o.next_action = body.next_action
        if body.expected_amount_bn is not None:
            o.expected_amount_bn = body.expected_amount_bn
        o.updated_at = datetime.utcnow()
        db.commit()
        audit(user, "opportunity.update", "opportunity", oid, f"{body.stage or ''} {body.next_action or ''}".strip(), client_ip(request))
        return _opp(o)
    finally:
        db.close()


# ── assistant ────────────────────────────────────────────────────────────────
class AgentIn(BaseModel):
    provider: Provider | None = None
    query: str
    use_llm: bool = True
    rm_name: str = "Chuyên viên QHKH"


@router.post("/agent")
def run_agent(body: AgentIn, user=Depends(current_user)):
    if not body.query.strip():
        raise HTTPException(400, "Câu hỏi trống")
    db = SessionLocal()
    try:
        cfg = get_settings(db)
        body.use_llm = body.use_llm and bool(cfg["llm_enabled"])
        if body.rm_name == "Chuyên viên QHKH":
            body.rm_name = user.full_name
        steps = []
        f = agent.parse_query(body.query)
        steps.append({"step": "Phân tích yêu cầu", "detail": "; ".join(agent.describe_filters(f))})
        items = _items(db, user)
        steps.append({"step": "Truy vấn danh mục khách hàng DN", "detail": f"{len(items)} khách hàng"})
        matched = agent.apply(f, items)
        steps.append({"step": "Lọc & xếp hạng", "detail": f"{len(matched)} khách hàng phù hợp" + (f" · xếp theo điểm {PRODUCTS[f['product']]['vi']}" if f["product"] else " · xếp theo điểm ưu tiên")})
        shown_items = matched[: f["limit"]]
        shown = []
        for it in shown_items:
            s = _summary(it["c"], it["a"])
            if f["product"]:
                p = it["a"]["propensities"][f["product"]]
                s["product_score"] = p["score"]
                s["headline"] = f"{PRODUCTS[f['product']]['vi']} — điểm {p['score']}: " + "; ".join(p["reasons"][:2])
            shown.append(s)
        drafts = []
        if f["draft"] and shown_items:
            for it in shown_items[:5]:
                code = f["product"] or (it["a"]["top_opportunities"][0]["product"] if it["a"]["top_opportunities"] else None)
                if not code:
                    continue
                try:
                    drafts.append(messages.draft(it["c"], it["a"]["metrics"], code, f["channel"], f["language"], body.rm_name, cfg["bank_name"])
                                  | {"customer_name": it["c"]["name"]})
                except KeyError:
                    continue
            steps.append({"step": "Soạn nội dung tiếp cận", "detail": f"{len(drafts)} bản nháp ({f['channel']}, {f['language'] or 'theo ngôn ngữ khách hàng'})"})
        answer = agent.template_answer(f, len(matched), shown)
        llm_used, llm_error = False, None
        if body.use_llm and shown:
            text, err = agent.llm_summary(body.query, f, len(matched), shown, body.provider)
            if text:
                answer, llm_used = text, True
            llm_error = err
            steps.append({"step": "Tổng hợp bằng LLM", "detail": "Hoàn tất" if llm_used else f"Dùng tóm tắt mặc định ({llm_error or 'không có phản hồi'})"})
        run = CorpAgentRun(username=user.username, query=body.query[:1000], filters=f, steps=steps, total_matched=len(matched),
                           llm_used=llm_used, llm_error=llm_error)
        db.add(run); db.commit()
        return {"query": body.query, "filters": f, "steps": steps, "total_matched": len(matched), "customers": shown,
                "drafts": drafts, "answer": answer, "llm_used": llm_used, "llm_error": llm_error, "run_id": run.id}
    finally:
        db.close()
