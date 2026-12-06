from types import SimpleNamespace

from src.corporate.lookup import ResultIn, same_name, validate_result


def test_legal_names_and_inclusive_threshold():
    assert same_name("CTY CP 28 HƯNG PHÚ", "Công ty cổ phần 28 Hưng Phú")
    assert same_name("CTY TNHH Sơn Hà", "Công ty trách nhiệm hữu hạn Sơn Hà")
    assert same_name("An Phú CTY CP", "An Phú Công ty Cổ phần")
    assert same_name("ABCDE", "ABCDF")
    assert not same_name("ABCDE", "ABCXY")
    assert not same_name("", "")


def test_fuzzy_name_requires_exact_tax_code():
    customer = SimpleNamespace(name="CTY CP 28 HUNG PHUC", tax_code="0301234567")
    result = ResultIn(status="matched", name="Công ty cổ phần 28 Hưng Phú",
                      taxCode=customer.tax_code, sourceURL="https://masothue.com/0301234567-hung-phu")
    assert validate_result(customer, result)["status"] == "matched"
    result.taxCode += "-001"
    assert validate_result(customer, result)["status"] == "not_found"


def test_registered_name_and_business_type_aliases():
    assert same_name("CTY CP Bột Giặt LIX", "Công ty Cổ phần LIX")
    assert same_name("CTY TNHH Hùng Phú", "CTY CP Hùng Phú")
    assert not same_name("CTY CP Bột Giặt LIXA", "Công ty Cổ phần LIX")
    assert not same_name("CTY TNHH Hùng Phú", "CTY CP Hưng Thành")
