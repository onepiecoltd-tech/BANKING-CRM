"""Business departments from Craftbyte's AI office, mapped to existing CRM routes."""

DEPARTMENTS = [
    ("khdn", "Khách hàng doanh nghiệp", "Corporate banking", "/corp/customers"),
    ("khcn", "Khách hàng cá nhân", "Retail banking", "/customers"),
    ("credit", "Hỗ trợ tín dụng & tài sản bảo đảm", "Credit support", "/corp/pipeline"),
    ("dvkh", "Dịch vụ khách hàng", "Customer service", "/corp/conversations"),
    ("finance", "Kế toán – Tài chính", "Finance", "/departments/finance"),
    ("hr", "Hành chính – Nhân sự", "Human resources", "/departments/hr"),
    ("mkt", "Truyền thông – Marketing", "Marketing", "/corp/campaigns"),
    ("tech", "Công nghệ & Ngân hàng số", "Digital banking", "/departments/tech"),
]


def directory():
    return [dict(code=code, name=name, english=english, path=path)
            for code, name, english, path in DEPARTMENTS]
