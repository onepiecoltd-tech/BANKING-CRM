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
          postMessage({channel:'bankrm-crm', id, action:'mst-effective-submit-connect'}, location.origin);
          setTimeout(() => resolve(null), 2500);
        })''')
        assert port and port["version"] == "1.1.20"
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


def test_no_results():
    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            return 200, "Không có kết quả"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, registry_form()
        if u.hostname == "masothue.com" and u.path == "/Search/":
            return 200, "Không tìm thấy doanh nghiệp"
        return base(url)
    assert lookup(route)["status"] == "not_found"


def registry_form():
    return """<form action="/Search/">
      <input name="q" placeholder="Nhập mã số thuế, CMND, tên công ty">
      <input name="token" type="hidden">
      <button type="submit">Tìm</button>
    </form><script>
      document.querySelector('[name=q]').oninput = () => {
        document.querySelector('[name=token]').value = 'from-page';
      }
    </script>"""


def test_wrong_coccoc_result_uses_masothue_form():
    visited = []

    def route(url):
        u = urlsplit(url)
        visited.append((u.hostname, u.path))
        if u.hostname == "coccoc.com":
            return 200, '<p>Có 21 kết quả</p><a href="https://masothue.com/0305481192-001-van-phong">Doanh nghiệp khác</a>'
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, registry_form()
        if u.hostname == "masothue.com" and u.path == "/Search/":
            assert parse_qs(u.query) == {"q": [MST], "token": ["from-page"]}
            return 200, f'<a href="/0305481192-001-van-phong">Sai mã</a><a href="/{MST}-abc">Đúng mã</a>'
        return base(url)

    assert lookup(route)["status"] == "matched"
    assert [path for host, path in visited if host == "masothue.com"] == ["/", "/Search/", f"/{MST}-abc"]


def test_wrong_table_mst_rejected():
    def route(url):
        if urlsplit(url).hostname == "masothue.com":
            return 200, PROFILE.format(mst="9999999999")
        return base(url)
    start = time.monotonic()
    result = lookup(route)
    assert result["status"] == "error" and "90 giây" in result["message"]
    assert 88 <= time.monotonic() - start <= 101


def test_blocked_stops():
    def route(url):
        if urlsplit(url).hostname == "masothue.com":
            return 403, "<body>Sorry, you have been blocked</body>"
        return base(url)
    assert lookup(route)["status"] == "blocked"


def test_verification_stops_the_lookup():
    opened = []
    def route(url):
        if urlsplit(url).hostname == "coccoc.com":
            opened.append(time.monotonic())
            return 200, "<title>Just a moment</title><body>Verify you are human</body>"
        return base(url)
    result = lookup(route)
    assert result["status"] == "blocked" and "xác minh" in result["message"]
    assert len(opened) == 1 and 28 <= time.monotonic() - opened[0] <= 35


def test_waits_for_verification_then_fills_public_form():
    submitted = []

    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            return 200, "Không có kết quả"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, """
                <title>Just a moment</title><p id="challenge-form">Verify you are human</p>
                <script>
                  setTimeout(() => {
                    document.title = 'Tra cứu mã số thuế';
                    document.querySelector('#challenge-form').remove();
                  }, 2200);
                </script>
            """ + registry_form()
        if u.hostname == "masothue.com" and u.path == "/Search/":
            submitted.append(parse_qs(u.query))
            return 200, f'<a href="/{MST}-abc">Đúng mã</a>'
        return base(url)

    assert lookup(route)["status"] == "matched"
    assert submitted == [{"q": [MST], "token": ["from-page"]}]

def test_click_search_icon_and_read_visible_registry_fields():
    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            return 200, "Không có kết quả"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, f"""<form><input placeholder="Nhập mã số thuế, CMND, tên công ty">
              <button type="button" onclick="if(this.form.elements[0].value==='{MST}')location.href='/{MST}-abc'">
              <i class="fa fa-search"></i></button></form>"""
        if u.hostname == "masothue.com":
            html = PROFILE.format(mst=MST).replace('<a href="/p">SONG JUNHO</a>',
                'SONG JUNHO<br>Ngoài ra, còn đại diện <a href="/other">Công ty khác</a>')
            return 200, html.replace('</tbody>', """<tr><td>Giám đốc</td><td>TRẦN MINH</td></tr>
              <tr><td>Địa chỉ Thuế</td><td>Địa chỉ đăng ký thuế</td></tr>
              <tr><td>Loại hình DN</td><td>Công ty TNHH</td></tr></tbody>""")
        return base(url)
    result = lookup(route)
    assert result["status"] == "matched"
    assert result["representative"] == "SONG JUNHO" and result["director"] == "TRẦN MINH"
    assert result["phone"] == "08 62859450"
    assert result["businessType"] == "Công ty TNHH"
    assert result["fields"]["Địa chỉ Thuế"] == "Địa chỉ đăng ký thuế"
    assert result["operatingStatus"] == "Đang hoạt động"


def test_stale_search_link_recovers_via_registry():
    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            return 200, f'<a href="https://masothue.com/{MST}-old">Hồ sơ cũ</a>'
        if u.path == f"/{MST}-old":
            return 404, "Không tìm thấy trang"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, registry_form()
        if u.path == "/Search/":
            assert parse_qs(u.query)["q"] == [MST]
            return 200, f'<a href="/{MST}-abc">Hồ sơ mới</a>'
        return base(url)

    result = lookup(route)
    assert result["status"] == "matched" and result["sourceURL"].endswith(f"/{MST}-abc")

def test_abbreviations_and_approximate_company_name():
    def route(url):
        status, html = base(url)
        return status, html.replace(LEGAL_NAME, "CÔNG TY CỔ PHẦN 28 HƯNG PHÚ")
    assert lookup(route, "CTY CP 28 HUNG PHU")["status"] == "matched"
    assert lookup(route, "CTY CP 28 HUNG PHUC")["status"] == "matched"
    assert lookup(route, "CTY CP HOA BINH")["status"] == "not_found"


def test_icon_only_search_control_retries_once_and_follows_inline_result():
    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            return 200, "Không có kết quả"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, f"""<form><input placeholder="Nhập mã số thuế">
              <button type="button" aria-haspopup="listbox" onclick="location.href='/wrong'">Tìm tự động</button>
              <a class="btn-search-submit" role="button" href="#"><svg width="20" height="20"></svg></a>
              <section></section></form><script>
              let clicks = 0;
              document.querySelector('a').onclick = event => {{
                event.preventDefault();
                if (document.querySelector('input').value !== '{MST}') return;
                if (++clicks === 2) document.querySelector('section').innerHTML = '<a href="/{MST}-abc">Kết quả</a>';
              }};
              </script>"""
        return base(url)
    assert lookup(route)["status"] == "matched"


def test_manual_click_when_registry_ignores_automatic_clicks():
    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            return 200, "Không có kết quả"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, f"""<form><input placeholder="Nhập mã số thuế">
              <button type="button" aria-label="Tìm kiếm" onclick="
                if(event.isTrusted && this.form.elements[0].value === '{MST}') location.href='/{MST}-abc';
              ">⌕</button></form>"""
        return base(url)

    pw, ctx, page = session(route)
    try:
        with ctx.expect_page(timeout=15000) as opened:
            page.evaluate("""([mst, name]) => {
              window.manualResult = new Promise(resolve => addEventListener('message', event => {
                if (event.data?.channel === 'bankrm-ext' && event.data.id === 'manual') resolve(event.data.result);
              }));
              postMessage({channel:'bankrm-crm', id:'manual', action:'lookup', taxCode:mst, name}, location.origin);
            }""", [MST, NAME])
        source = opened.value
        source.get_by_role("status").filter(has_text="đã kích hoạt nút tìm").wait_for(timeout=4000)
        source.get_by_role("button", name="Tìm kiếm").click()
        source.wait_for_url(f"https://masothue.com/{MST}-abc")
        assert page.evaluate("window.manualResult")["status"] == "matched"
    finally:
        ctx.close()
        pw.stop()


def test_coccoc_registry_magnifier_inside_submit_button():
    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            return 200, "Không có kết quả"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, f"""<form action="/Search/" target="_self">
              <div class="input-group">
                <input name="q" placeholder="Nhập mã số thuế, CMND, tên công ty" required>
                <div class="input-group-addon search-categories">Tìm tự động</div>
                <div class="input-group-btn">
                  <button type="submit" class="btn btn-secondary btn-search-submit">
                    <i style="display:inline-block;width:24px;height:24px" class="ec ec-search"></i>
                  </button>
                </div>
              </div>
            </form><script>
              document.querySelector('form').addEventListener('click', event => {{
                event.preventDefault();
                if (event.target.matches('i.ec-search') && event.currentTarget.elements.q.value === '{MST}') {{
                  location.href = '/{MST}-abc?r=fixture';
                }}
              }});
            </script>"""
        return base(url)
    result = lookup(route)
    assert result["status"] == "matched"
    assert result["taxCode"] == MST


def test_registry_legal_form_and_product_descriptor_aliases():
    for crm_name, registered in [
        ("CTY CP Bột Giặt LIX", "Công ty Cổ phần LIX"),
        ("CTY TNHH Hùng Phú", "CTY CP Hùng Phú"),
    ]:
        def route(url):
            status, html = base(url)
            return status, html.replace(LEGAL_NAME, registered)
        assert lookup(route, crm_name)["status"] == "matched"


def test_search_form_with_www_destination_and_named_controls():
    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            return 200, "Không có kết quả"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, """<form action="https://www.masothue.com/Search/">
              <input name="q" placeholder="Nhập mã số thuế" required>
              <input type="hidden" name="action" value="search">
              <input type="hidden" name="target" value="company">
              <button type="submit" class="btn-search-submit"><i class="ec ec-search"></i></button>
            </form>"""
        if u.hostname == "www.masothue.com" and u.path == "/Search/":
            assert parse_qs(u.query)["q"] == [MST]
            return 200, f'<a href="https://masothue.com/{MST}-abc">Kết quả</a>'
        return base(url)
    assert lookup(route)["status"] == "matched"


def test_stuck_magnifier_then_next_code_in_same_tab():
    next_code = "0301879539"
    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            if parse_qs(u.query)["query"] == [next_code]:
                return 200, f'<a href="https://masothue.com/{next_code}-abc">Kết quả</a>'
            return 200, "Không có kết quả"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, """<form onsubmit="return false"><input placeholder="Nhập mã số thuế">
              <button type="submit" class="btn-search-submit" onclick="this.dataset.clicked='yes'">Tìm</button></form>"""
        if u.hostname == "masothue.com" and u.path == f"/{next_code}-abc":
            return 200, PROFILE.format(mst=next_code)
        return base(url)

    pw, ctx, page = session(route)
    try:
        start = time.monotonic()
        result = page.evaluate(LOOKUP_JS, [MST, NAME])
        assert result["status"] == "not_found" and "15 giây" in result["message"]
        assert time.monotonic() - start < 30
        source = next(p for p in ctx.pages if urlsplit(p.url).hostname == "masothue.com")
        assert source.locator("button").get_attribute("data-clicked") == "yes"
        result = page.evaluate(LOOKUP_JS, [next_code, NAME])
        assert result["status"] == "matched" and result["taxCode"] == next_code
        assert next_code in source.url
    finally:
        ctx.close()
        pw.stop()


def test_magnifier_uses_effective_button_action_and_target():
    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            return 200, "Không có kết quả"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, """<form action="https://example.invalid/" target="_blank">
              <input name="q" placeholder="Nhập mã số thuế">
              <button type="submit" class="btn-search-submit" formaction="/Search/" formtarget="_top"><i class="ec-search"></i></button></form>"""
        if u.path == "/Search/" and u.hostname == "masothue.com":
            assert parse_qs(u.query)["q"] == [MST]
            return 200, f'<a href="/{MST}-abc">Kết quả</a>'
        return base(url)
    assert lookup(route)["status"] == "matched"


def test_magnifier_on_script_handled_form():
    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            return 200, "Không có kết quả"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, f"""<form action="javascript:void(0);" onsubmit="event.preventDefault();
              if(this.elements.q.value === '{MST}') location.href='/{MST}-abc'">
              <input name="q" placeholder="Nhập mã số thuế">
              <button type="submit" class="btn-search-submit"><i class="ec-search"></i></button></form>"""
        return base(url)
    assert lookup(route)["status"] == "matched"


def test_magnifier_rejects_external_button_destination():
    def route(url):
        u = urlsplit(url)
        if u.hostname == "coccoc.com":
            return 200, "Không có kết quả"
        if u.hostname == "masothue.com" and u.path == "/":
            return 200, """<form action="/Search/"><input name="q" placeholder="Nhập mã số thuế">
              <button type="submit" class="btn-search-submit" formaction="https://example.invalid/">
              <i class="ec-search"></i></button></form>"""
        return base(url)
    result = lookup(route)
    assert result["status"] == "error" and "Đích gửi" in result["message"]
