"""Import explicitly attributed director mobiles from a matched corporate registry profile."""
import re
import unicodedata
from datetime import datetime
from uuid import uuid4

import phonenumbers
from sqlalchemy import Column, DateTime, ForeignKey, String, func

from src.branch.ledger import append_receipt
from src.branch.portfolio import RetailOwner, retail_portfolio
from src.database import Base, Customer, IdentityGraph


class DirectorSource(Base):
    __tablename__ = "retail_director_sources"
    retail_id = Column(String, ForeignKey("customers.customer_id", ondelete="CASCADE"), primary_key=True)
    tax_code = Column(String, primary_key=True)
    mobile = Column(String, primary_key=True)
    company_name = Column(String, nullable=False)
    source_url = Column(String, nullable=False)
    recorded_at = Column(DateTime, default=datetime.utcnow, nullable=False)


def label(value):
    value = unicodedata.normalize("NFD", value.casefold().replace("đ", "d"))
    plain = "".join(c for c in value if not unicodedata.combining(c))
    return " ".join(re.findall(r"[a-z0-9]+", plain)).replace(" cua ", " ")


def director_contact(fields):
    values = {label(k): v.strip() for k, v in fields.items()}
    # Keep the role in the phone label: the company's main number can also be a mobile.
    contacts = set()
    for role in ("giam doc", "tong giam doc"):
        name = values.get(role)
        if not name and label(values.get("chuc vu", "")) == role:
            name = values.get("nguoi dai dien") or values.get("nguoi dai dien theo phap luat")
        if not name or not 2 <= len(name) <= 160 or not all(c.isalpha() or c in " .’'-" for c in name):
            continue
        for kind in ("dien thoai", "so dien thoai", "di dong", "so di dong", "sdt", "dt", "dtdd", "dien thoai di dong"):
            raw = values.get(f"{kind} {role}", "")
            if not re.fullmatch(r"[0-9 .()-]+", raw) or re.match(r"^\(?0[248]\)?[ .-]", raw):
                continue
            mobile = re.sub(r"[ .()-]", "", raw)
            if not re.fullmatch(r"0[35789][0-9]{8}", mobile):
                continue
            number = phonenumbers.parse(mobile, "VN")
            if phonenumbers.number_type(number) == phonenumbers.PhoneNumberType.MOBILE:
                contacts.add((name, mobile))
    return contacts.pop() if len(contacts) == 1 else None


def import_director(db, user, company, result):
    contact = director_contact(result["profile"]["fields"])
    if not contact:
        return
    name, mobile = contact
    e164 = "+84" + mobile[1:]
    normalized = IdentityGraph.identifier_value
    for separator in (" ", ".", "-", "(", ")"):
        normalized = func.replace(normalized, separator, "")
    ids = [cid for cid, in db.query(IdentityGraph.canonical_id).filter(
        IdentityGraph.identifier_type == "mobile", normalized.in_((mobile, e164, e164[1:]))
    ).distinct()]
    if ids:
        if len(ids) != 1:
            return
        person = retail_portfolio(db, user).filter(Customer.customer_id == ids[0]).first()
        if not person or person.name.strip().casefold() != name.casefold():
            return
    else:
        person = Customer(customer_id="CN-" + uuid4().hex[:16], name=name, occupation="Giám đốc",
                          segment="mass", kyc_status="pending")
        db.add(person)
        db.flush()
        db.add(RetailOwner(customer_id=person.customer_id, owner_id=user.id))
        db.add(IdentityGraph(id=uuid4().hex, identifier_type="mobile", identifier_value=e164,
                             canonical_id=person.customer_id, source="masothue.com"))
    key = (person.customer_id, company.tax_code.strip(), mobile)
    if db.get(DirectorSource, key):
        return
    db.add(DirectorSource(retail_id=key[0], tax_code=key[1], mobile=mobile,
                          company_name=result["profile"]["name"], source_url=result["source_url"]))
    append_receipt(db, user, "retail.director_import", {"retail_id": key[0], "corporate_id": company.customer_id, "tax_code": key[1]})
