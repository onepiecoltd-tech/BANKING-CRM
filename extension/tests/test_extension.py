"""Chạy tiện ích thật trong Chrome for Testing; Cốc Cốc / masothue / trang CRM được thay bằng trang mẫu (không cần mạng).
Chạy: xvfb-run -a python3 -m pytest extension/tests -q"""
import os, tempfile, pytest
from playwright.sync_api import sync_playwright

EXT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "coccoc-mst"))
CHROME = os.getenv("CHROME", "/usr/bin/google-chrome")
MST = "0313277810"
NAME = "CÔNG TY TNHH MTV DAEYOUNG ELECTRONICS VINA"
PROFILE = f"""<html><body><h1>{{mst}} - {NAME}</h1><table class="table-taxinfo"><thead><tr><th colspan=2>{NAME}</th></tr></thead><tbody>
<tr><td>Mã số thuế</td><td>{{mst}}</td></tr><tr><td>Địa chỉ</td><td>Lô HT-2-1 Đường D2</td></tr>
<tr><td>Người đại diện</td><td><a href="/p">SONG JUNHO</a></td></tr><tr><td>Điện thoại</td><td>08 62859450 Ẩn số điện thoại</td></tr>
<tr><td>Tình trạng</td><td>Đang hoạt động</td></tr></tbody></table></body></html>"""
HOME = ('<html><body><form action="/Search/"><input name="q"><input type="hidden" name="token" value=""></form>'
        '<script>setTimeout(()=>document.querySelector("[name=token]").value="TKN9",300)</script></body></html>')
CRM = "<html><body>CRM</body></html>"
LOOKUP_JS = """([mst,name]) => new Promise(res => {
  const id = 'x' + Math.random();
  addEventListener('message', e => { if (e.data?.channel === 'bankrm-ext' && e.data.type === 'response' && e.data.id === id) res(e.data.result); });
  postMessage({channel: 'bankrm-crm', id, action: 'lookup', taxCode: mst, name}, location.origin);
})"""


def coccoc(links=True):
    a = f'<a href="https://masothue.com/{MST}-cong-ty-tnhh-mtv-daeyoung-electronics-vina">x</a>' if links else ""
    return f"<html><body><p>Có {1 if links else 0} kết quả</p>{a}</body></html>"


def session(handler):
    pw = sync_playwright().start()
    ctx = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=CHROME, headless=False,
                                                args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}", "--no-sandbox"])
    def route(r):
        st, body = handler(r.request.url)
        r.fulfill(status=st, content_type="text/html; charset=utf-8", body=body)
    ctx.route("**/*", route)
    page = ctx.new_page()
    page.goto("http://127.0.0.1:5173/")
    page.wait_for_timeout(1500)
    return pw, ctx, page


def lookup(handler):
    pw, ctx, page = session(handler)
    try:
        return page.evaluate(LOOKUP_JS, [MST, NAME])
    finally:
        ctx.close(); pw.stop()


def base(u, profile_mst=MST, links=True):
    if u.startswith("http://127.0.0.1"): return 200, CRM
    if "coccoc.com" in u: return 200, coccoc(links)
    return 200, PROFILE.format(mst=profile_mst)


def test_ping_bridge():
    pw, ctx, page = session(base)
    try:
        r = page.evaluate("""() => new Promise(res => { addEventListener('message', e => { if (e.data?.type==='response') res(e.data.result); });
            postMessage({channel:'bankrm-crm', id:'p', action:'ping'}, location.origin); })""")
        assert r["ok"] is True
    finally:
        ctx.close(); pw.stop()


def test_coccoc_then_profile():
    r = lookup(base)
    assert r["status"] == "matched" and r["representative"] == "SONG JUNHO" and r["phone"] == "0862859450", r
    assert r["sourceURL"].startswith(f"https://masothue.com/{MST}-")


def test_fallback_form_with_js_token():
    def h(u):
        if "coccoc.com" in u: return 200, coccoc(False)
        if u.rstrip("/") == "https://masothue.com": return 200, HOME
        if "/Search/" in u:
            to = f"https://masothue.com/{MST}-abc" if "token=TKN9" in u else "https://masothue.com/0999999999-khac"
            return 200, f'<script>location.replace("{to}")</script>'
        return base(u, "0999999999" if "0999999999" in u else MST)
    assert lookup(h)["status"] == "matched"


def test_wrong_company_not_matched():
    assert lookup(lambda u: base(u, "0300000001"))["status"] == "not_found"


def test_cloudflare_403_stops():
    r = lookup(lambda u: (200, CRM) if u.startswith("http://127.0.0.1") else (403, "<html><body>Sorry, you have been blocked</body></html>"))
    assert r["status"] == "blocked", r
