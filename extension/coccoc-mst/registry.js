// Đọc Mã Số Thuế cho luồng lead Amazon: danh sách kết quả tìm theo tên và bảng
// thông tin trên hồ sơ. Chỉ trả dữ liệu thô; so khớp nằm ở export-match.js.
(() => {
  if (window.__plh_registry) return;
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const visible = element => Boolean(element && element.getClientRects().length);
  const isProfile = pathname => /^\/\d{10}(?:-\d{3})?-[a-z0-9-]+\/?$/i.test(pathname);
  const BLOCKED = { blocked: 'masothue.com yêu cầu xác minh hoặc đang chặn truy cập tự động.' };

  // Cùng tiêu chí với external-worker: trang chặn thì dừng phiên, không ghi "không tìm thấy".
  function blocked() {
    const title = clean(document.title);
    const text = clean(document.body?.innerText);
    if (/^(?:just a moment|attention required|access denied|403 forbidden|429 too many requests|503 service unavailable)/i.test(title)) return true;
    if (/unusual traffic|sorry, you have been blocked|verify you are human|checking your browser|xác minh bạn là con người/i.test(text)) return true;
    if (text.length < 1500 && /too many requests|rate limit|access denied|truy cập bị từ chối|quá nhiều yêu cầu/i.test(text)) return true;
    return [...document.querySelectorAll('iframe[src*="bframe"], #challenge-running, #challenge-form, #captcha, [class*="captcha" i], [id*="captcha" i]')].some(visible);
  }

  // Google chèn chú thích (vd. "Toán học") vào giữa địa chỉ; không thuộc dữ liệu doanh nghiệp.
  function text(element) {
    if (!element) return '';
    const copy = element.cloneNode(true);
    copy.querySelectorAll('.google-anno-skip, .google-anno-sc').forEach(node => node.remove());
    return clean(copy.textContent);
  }

  // Tìm bằng chính ô tìm kiếm của trang: form có token. Mở /Search/?q=… trực tiếp
  // (không token) thì Mã Số Thuế chuyển sang hồ sơ một doanh nghiệp khác.
  function search(row) {
    if (blocked()) return BLOCKED;
    const form = [...document.querySelectorAll('form')].find(item => { try { return new URL(item.action, location.href).pathname.startsWith('/Search'); } catch { return false; } });
    const input = form?.querySelector('input[name="q"]');
    if (!input) return document.readyState === 'complete' ? { missing: true } : { pending: true };
    // Gửi khi trang chưa tải xong (token chưa có) thì form không đi đâu cả.
    const token = form.querySelector('input[name="token"]');
    if (document.readyState !== 'complete' || (token && !token.value)) return { pending: true };
    input.value = row.query;
    setTimeout(() => form.requestSubmit ? form.requestSubmit() : form.submit(), 0);
    return { submitted: true };
  }

  function candidates() {
    if (blocked()) return BLOCKED;
    // Chỉ có một kết quả thì Mã Số Thuế mở thẳng hồ sơ.
    if (isProfile(location.pathname)) return { profile: true };
    if (document.readyState !== 'complete') return { pending: true };
    const items = new Map();
    for (const item of document.querySelectorAll('[data-prefetch]')) {
      const link = item.querySelector('h3 a[href]');
      const taxCode = clean(item.textContent.match(/Mã số thuế:\s*(\d{10}(?:-\d{3})?)/)?.[1]);
      if (!link || !taxCode || items.has(taxCode)) continue;
      const url = new URL(link.getAttribute('href'), location.origin);
      if (!isProfile(url.pathname)) continue;
      items.set(taxCode, { taxCode, name: clean(link.textContent), address: text(item.querySelector('address')), url: url.origin + url.pathname });
    }
    return { items: [...items.values()] };
  }

  function details() {
    if (blocked()) return BLOCKED;
    const table = document.querySelector('table.table-taxinfo');
    if (!isProfile(location.pathname) || !table) return document.readyState === 'complete' ? { missing: true } : { pending: true };
    const cells = new Map();
    for (const row of table.querySelectorAll('tr')) if (row.children.length >= 2) cells.set(clean(row.children[0].textContent).toLowerCase(), row.children[1]);
    const get = label => text(cells.get(label.toLowerCase()));
    const taxCode = get('Mã số thuế');
    const heading = clean(document.querySelector('h1')?.textContent);
    return {
      url: location.origin + location.pathname, taxCode,
      name: heading.replace(new RegExp(`^${taxCode}\\s*[-–—:]\\s*`), ''),
      internationalName: get('Tên quốc tế'), status: get('Tình trạng'), address: get('Địa chỉ') || get('Địa chỉ Thuế'),
    };
  }

  window.__plh_registry = { search, candidates, details };
})();
