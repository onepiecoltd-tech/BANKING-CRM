// Dùng ô tìm kiếm và danh sách hồ sơ trên chính masothue.com.
(() => {
  if (window.__plh_registry) return;
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const visible = element => Boolean(element && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');

  function pageState() {
    const title = clean(document.title);
    const body = clean(document.body?.innerText);
    if (/sorry, you have been blocked|unusual traffic|access denied|truy cập bị từ chối|too many requests|quá nhiều yêu cầu/i.test(title) ||
        (body.length < 1500 && /sorry, you have been blocked|unusual traffic|access denied|truy cập bị từ chối|too many requests|quá nhiều yêu cầu/i.test(body))) {
      return 'blocked';
    }
    if (/^just a moment/i.test(title) ||
        /verify (?:you are|that you are) human|checking your browser|xác minh bạn là con người/i.test(body) ||
        [...document.querySelectorAll('#challenge-running, #challenge-form, #captcha, iframe[src*="bframe"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"]')].some(visible)) {
      return 'verification';
    }
    return 'ready';
  }

  function search({ taxCode }) {
    const form = [...document.querySelectorAll('form')].find(item => {
      try {
        const url = new URL(item.action, location.href);
        return url.origin === location.origin && /^\/Search\/?$/i.test(url.pathname) && ['', '_self'].includes(item.target);
      } catch { return false; }
    });
    const input = form?.querySelector('input[name="q"]');
    const token = form?.querySelector('input[name="token"]');
    if (!input || (token && !token.value)) return null;
    input.value = taxCode;
    // Gửi form gốc khi trang đã sẵn sàng, không tương tác với CAPTCHA.
    setTimeout(() => form.requestSubmit(), 0);
    return { submitted: true };
  }

  function candidates() {
    const urls = [...document.querySelectorAll('[data-prefetch] h3 a[href]')].map(link => link.href);
    const empty = /không tìm thấy (?:kết quả|doanh nghiệp)|không có kết quả/i.test(clean(document.body?.innerText));
    return { urls, empty };
  }

  window.__plh_registry = { pageState, search, candidates };
})();
