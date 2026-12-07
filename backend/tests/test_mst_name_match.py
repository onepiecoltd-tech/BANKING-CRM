from types import SimpleNamespace

import pytest

from src.corporate.lookup import ResultIn, validate_result


@pytest.mark.parametrize("source_name", ["Tên đăng ký hoàn toàn mới", None])
@pytest.mark.parametrize("code", ["0301234567", "0301234567-001"])
def test_match_only_requires_exact_tax_code_from_registry(code, source_name):
    customer = SimpleNamespace(tax_code=code, name="Tên cũ trong CRM")
    result = ResultIn(status="matched", name=source_name, taxCode=code,
                      sourceURL=f"https://masothue.com/{code}-doanh-nghiep")
    matched = validate_result(customer, result)
    assert matched["status"] == "matched"
    assert matched["profile"]["name"] == (source_name or "")


@pytest.mark.parametrize("expected,table,url_code", [
    ("0301234567", "0301234568", "0301234567"),
    ("0301234567", "0301234567", "0301234567-001"),
    ("0301234567-001", "0301234567", "0301234567"),
    ("0301234567-001", "0301234567-002", "0301234567-001"),
    ("0301234567", None, "0301234567"),
])
def test_same_name_cannot_override_different_tax_code(expected, table, url_code):
    customer = SimpleNamespace(name="Tên trùng", tax_code=expected)
    result = ResultIn(status="matched", name=customer.name, taxCode=table,
                      sourceURL=f"https://masothue.com/{url_code}-doanh-nghiep")
    assert validate_result(customer, result)["status"] == "not_found"
