from src.corporate.director_leads import director_contact


def test_director_mobile_must_belong_to_the_named_director():
    fields = {"Giám đốc": "Nguyễn An", "Điện thoại": "0912345678"}
    assert director_contact(fields) is None
    for invalid in ("028 1234567", "0241234567", "08-37109284", "09123456789",
                    "+84912345678", "0912345678/0987654321", "09123xxxxx"):
        assert director_contact({**fields, "SĐT giám đốc": invalid}) is None
    assert director_contact({**fields, "Điện thoại của giám đốc": "0912 345 678"}) == ("Nguyễn An", "0912345678")
    assert director_contact({"Người đại diện": "Nguyễn An", "SĐT giám đốc": "0912345678"}) is None
