"""Chạy tiện ích thật trong Chrome for Testing; masothue.com và trang CRM được thay bằng trang mẫu (không cần mạng).
Chạy: xvfb-run -a python3 -m pytest extension/tests -q"""
import os, tempfile, time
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
  const timeout = setTimeout(() => res({status:'test_timeout'}), 36000);
  addEventListener('message', e => { if (e.data?.channel === 'bankrm-ext' && e.data.type === 'response' && e.data.id === id) { clearTimeout(timeout); res(e.data.result); } });
  postMessage({channel: 'bankrm-crm', id, action: 'lookup', taxCode: mst, name}, location.origin);
})"""


def session(handler):
    pw = sync_playwright().start()
    ctx = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=CHROME, headless=os.getenv("HEADLESS") == "1",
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


def base(u, profile_mst=MST):
    if u.startswith("http://127.0.0.1"): return 200, CRM
    if u.rstrip("/") == "https://masothue.com": return 200, HOME
    if "/Search/" in u:
        to = f"https://masothue.com/{profile_mst}-abc" if "token=TKN9" in u and f"q={MST}" in u else "https://masothue.com/0999999999-khac"
        return 200, f'<script>location.replace("{to}")</script>'
    assert u.startswith("https://masothue.com/"), u
    return 200, PROFILE.format(mst=profile_mst)


def test_ping_bridge():
    pw, ctx, page = session(base)
    try:
        r = page.evaluate("""() => new Promise(res => { addEventListener('message', e => { if (e.data?.type==='response') res(e.data.result); });
            postMessage({channel:'bankrm-crm', id:'p', action:'ping'}, location.origin); })""")
        assert r["ok"] is True
    finally:
        ctx.close(); pw.stop()


def test_search_form_then_profile():
    r = lookup(base)
    assert r["status"] == "matched" and r["representative"] == "SONG JUNHO" and r["phone"] == "0862859450", r
    assert r["sourceURL"].startswith(f"https://masothue.com/{MST}-")


def test_waits_for_manual_verification():
    def handler(url):
        if url.rstrip("/") == "https://masothue.com":
            page = HOME.replace("<body>", '<title>Just a moment</title><body><p id="challenge-form">Verify you are human</p>')
            return 200, page.replace("</body>", """<script>
                setTimeout(() => {
                  document.querySelector('#challenge-form').remove();
                  document.title = 'Mã Số Thuế';
                }, 2500);
                </script></body>""")
        return base(url)
    assert lookup(handler)["status"] == "matched"


def test_search_results_only_follow_masothue():
    def handler(url):
        if "/Search/" in url:
            return 200, f"""
                <div data-prefetch><h3><a href="https://example.org/{MST}-abc">Other site</a></h3></div>
                <div data-prefetch><h3><a href="/{MST}-abc">{NAME}</a></h3></div>
            """
        return base(url)
    assert lookup(handler)["status"] == "matched"


def test_wrong_company_not_matched():
    assert lookup(lambda u: base(u, "0300000001"))["status"] == "not_found"


def test_cloudflare_403_stops():
    r = lookup(lambda u: (200, CRM) if u.startswith("http://127.0.0.1") else (403, "<html><body>Sorry, you have been blocked</body></html>"))
    assert r["status"] == "blocked", r

def test_visible_form_receives_input_after_verification():
    from urllib.parse import parse_qs, urlsplit
    calls = []

    def handler(url):
        if url.rstrip("/") == "https://masothue.com":
            return 200, '<script>location.replace("/tra-cuu")</script>'
        if url.endswith("/tra-cuu"):
            return 200, """<title>Just a moment</title><body>
                <div id="challenge-form">Verify you are human</div>
                <form hidden action="/Search/"><input name="q"></form>
                <form id="lookup"><input type="search" placeholder="Nhập mã số thuế, CMND, tên công ty">
                  <input type="hidden" name="token"><button type="submit" disabled>Tìm</button></form>
                <script>
                  const form = document.querySelector('#lookup');
                  const query = form.querySelector('input[type=search]');
                  const btn = form.querySelector('button');
                  let typed = '', changed = false, clicked = false;
                  query.oninput = () => { typed = query.value; };
                  query.onchange = () => { changed = typed === query.value; btn.disabled = false; };
                  btn.onclick = () => { clicked = true; };
                  form.onsubmit = e => {
                    e.preventDefault();
                    const ok = changed && clicked && !document.querySelector('#challenge-form');
                    location.assign('/Search/?q=' + (ok ? typed : 'invalid') + '&token=TKN9');
                  };
                  setTimeout(() => {
                    document.querySelector('#challenge-form').remove();
                    document.title = 'Tra cứu';
                  }, 1300);
                </script></body>"""
        if "/Search/" in url:
            calls.append(parse_qs(urlsplit(url).query).get("q"))
        return base(url)

    result = lookup(handler)
    assert calls == [[MST]], (result, calls)
    assert result["status"] == "matched", result

def test_verification_stops_after_30_seconds():
    opened = []
    def handler(url):
        if url.startswith("http://127.0.0.1"):
            return 200, CRM
        assert url.rstrip("/") == "https://masothue.com", url
        opened.append(time.monotonic())
        return 200, "<title>Just a moment</title><body>Verify you are human</body>"

    result = lookup(handler)
    assert result["status"] == "blocked" and "30 giây" in result["message"], result
    assert len(opened) == 1
    assert 28 <= time.monotonic() - opened[0] <= 33
