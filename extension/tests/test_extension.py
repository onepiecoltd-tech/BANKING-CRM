"""Chạy tiện ích thật trong Chrome for Testing; masothue.com và trang CRM được thay bằng trang mẫu (không cần mạng).
Chạy: xvfb-run -a python3 -m pytest extension/tests -q"""
import os, time
from urllib.parse import parse_qs, urlsplit, quote
from playwright.sync_api import sync_playwright

EXT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "coccoc-mst"))
CHROME = os.getenv("CHROME")
MST = "0305338192"
NAME = "CTY TNHH PEPPERL+FUCHS (VIỆT NAM)"
LEGAL_NAME = "CÔNG TY TRÁCH NHIỆM HỮU HẠN PEPPERL+FUCHS (VIỆT NAM)"
PROFILE = f"""<html><body><h1>{{mst}} - {LEGAL_NAME}</h1><table class="table-taxinfo"><thead><tr><th colspan=2>{LEGAL_NAME}</th></tr></thead><tbody>
<tr><td>Mã số thuế</td><td>{{mst}}</td></tr><tr><td>Địa chỉ</td><td>Lô HT-2-1 Đường D2</td></tr>
<tr><td>Người đại diện</td><td><a href="/p">SONG JUNHO</a></td></tr><tr><td>Điện thoại</td><td>08 62859450 Ẩn số điện thoại</td></tr>
<tr><td>Tình trạng</td><td>Đang hoạt động</td></tr></tbody></table></body></html>"""
CRM = "<html><body>CRM</body></html>"
LOOKUP_JS = """([mst,name]) => new Promise(res => {
  const id = 'x' + Math.random();
  const timeout = setTimeout(() => res({status:'test_timeout'}), 128000);
  addEventListener('message', e => { if (e.data?.channel === 'bankrm-ext' && e.data.type === 'response' && e.data.id === id) { clearTimeout(timeout); res(e.data.result); } });
  postMessage({channel: 'bankrm-crm', id, action: 'lookup', taxCode: mst, name}, location.origin);
})"""


def session(handler):
    pw = sync_playwright().start()
    ctx = pw.chromium.launch_persistent_context("", executable_path=CHROME, channel="chromium", headless=True,
                                                ignore_default_args=["--disable-extensions"],
                                                args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}", "--no-sandbox"])
    def route(r):
        st, body = handler(r.request.url)
        r.fulfill(status=st, content_type="text/html; charset=utf-8", body=body)
    ctx.route("**/*", route)
    page = ctx.new_page()
    page.goto("http://127.0.0.1:5173/")
    page.wait_for_function("document.readyState === 'complete'")
    return pw, ctx, page


def lookup(handler, name=NAME):
    pw, ctx, page = session(handler)
    try:
        port = page.evaluate('''() => new Promise(resolve => {
          const id = 'connect';
          addEventListener('message', e => { if (e.data?.id === id && e.data.type === 'response') resolve(e.data.result); });
          postMessage({channel:'bankrm-crm', id, action:'mst-profile-only-connect'}, location.origin);
          setTimeout(() => resolve(null), 2500);
        })''')
        assert port and port["version"] == "1.1.18"
        return page.evaluate(LOOKUP_JS.replace("action: 'lookup'", "action: 'mst-lookup', extensionId: " + repr(port['extensionId'])), [MST, name])
    finally:
        ctx.close(); pw.stop()



def base(url):
    u = urlsplit(url)
    if u.hostname == "127.0.0.1":
        return 200, CRM
    if u.hostname == "coccoc.com" and u.path == "/search":
        assert parse_qs(u.query)["query"] == [MST]
        return 200, f'<a href="https://masothue.com/{MST}-abc">Kết quả</a>'
    assert u.hostname == "masothue.com" and u.path == f"/{MST}-abc", url
    return 200, PROFILE.format(mst=MST)


def test_search_then_read_exact_company():
    visited = []
    def route(url):
        visited.append(url)
        return base(url)
    result = lookup(route)
    assert result["status"] == "matched" and result["representative"] == "SONG JUNHO", result
    assert result["sourceURL"] == f"https://masothue.com/{MST}-abc"
    assert len([u for u in visited if urlsplit(u).hostname == "masothue.com"]) == 1


def test_results_skip_wrong_domain_and_branch():
    def route(url):
        if urlsplit(url).hostname == "coccoc.com":
            target = quote(quote(f"https://masothue.com/{MST}-abc", safe=""), safe="")
            return 200, f'<a href="https://masothue.com.example.org/{MST}-fake">Sai nguồn</a><a href="https://masothue.com/{MST}-001-khac">Chi nhánh</a><a href="/click?url={target}">Doanh nghiệp</a>'
        return base(url)
    assert lookup(route)["status"] == "matched"


def test_missing_result_skips_without_using_registry_form():
    def route(url):
        if urlsplit(url).hostname == "coccoc.com":
            return 200, "Không có kết quả"
        assert urlsplit(url).hostname == "127.0.0.1", url
        return base(url)
    assert lookup(route)["status"] == "not_found"


def test_wrong_table_mst_rejected():
    def route(url):
        if urlsplit(url).hostname == "masothue.com":
            return 200, PROFILE.format(mst="9999999999")
        return base(url)
    start = time.monotonic()
    result = lookup(route)
    assert result["status"] == "error"
    assert "taxCode" not in result
    assert 27 <= time.monotonic() - start <= 36


def test_blocked_stops():
    def route(url):
        if urlsplit(url).hostname == "masothue.com":
            return 403, "<body>Sorry, you have been blocked</body>"
        return base(url)
    assert lookup(route)["status"] == "blocked"


def test_abbreviations_and_approximate_company_name():
    def route(url):
        status, html = base(url)
        return status, html.replace(LEGAL_NAME, "CÔNG TY CỔ PHẦN 28 HƯNG PHÚ")
    assert lookup(route, "CTY CP 28 HUNG PHU")["status"] == "matched"
    assert lookup(route, "CTY CP 28 HUNG PHUC")["status"] == "matched"
    assert lookup(route, "CTY CP HOA BINH")["status"] == "not_found"


def test_registry_legal_form_and_product_descriptor_aliases():
    for crm_name, registered in [
        ("CTY CP Bột Giặt LIX", "Công ty Cổ phần LIX"),
        ("CTY TNHH Hùng Phú", "CTY CP Hùng Phú"),
    ]:
        def route(url):
            status, html = base(url)
            return status, html.replace(LEGAL_NAME, registered)
        assert lookup(route, crm_name)["status"] == "matched"



def test_profile_verification_is_skipped_without_form_interaction():
    def route(url):
        if urlsplit(url).hostname == "masothue.com":
            assert urlsplit(url).path == f"/{MST}-abc"
            return 200, "<title>Just a moment</title><p id='challenge-form'>Verify you are human</p>"
        return base(url)
    assert lookup(route)["status"] == "error"


def test_stale_profile_is_skipped_without_opening_homepage():
    def route(url):
        if urlsplit(url).hostname == "masothue.com":
            assert urlsplit(url).path == f"/{MST}-abc"
            return 404, "Không tìm thấy hồ sơ"
        return base(url)
    assert lookup(route)["status"] == "not_found"
