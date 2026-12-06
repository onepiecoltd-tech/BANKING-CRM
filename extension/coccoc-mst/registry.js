// Đọc kết quả đang hiển thị trong tab được mở cho lượt tra.
(() => {
  if (window !== window.top) return;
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


  function resultLink(code) {
    for (const a of document.querySelectorAll('a[href]')) {
      if (!visible(a) && ![...a.children].some(visible)) continue;
      let href;
      try { href = new URL(a.href, location.href); } catch { continue; }
      const candidates = [href.href, a.getAttribute('data-href'), a.getAttribute('data-url')];
      if (href.origin === location.origin) {
        for (const key of ['url', 'u', 'target', 'redirect', 'q']) candidates.push(href.searchParams.get(key));
      }
      for (let candidate of candidates) {
        for (let depth = 0; candidate && depth < 3; depth++) {
          const profile = mstSources.profileURL(candidate, code);
          if (profile) return profile;
          // Search providers may put the destination inside the path of a tracking link.
          const nested = candidate.match(/https:\/\/(?:www\.)?masothue\.com\/[0-9][a-z0-9-]+/ig) || [];
          for (const dest of nested) {
            const link = mstSources.profileURL(dest, code);
            if (link) return link;
          }
          try {
            const decoded = decodeURIComponent(candidate);
            if (decoded === candidate) break;
            candidate = decoded;
          } catch { break; }
        }
      }
    }
    return null;
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || msg?.kind !== 'mst-inspect' || !mstSources.taxPattern.test(msg.code)) return;
    const href = location.href;
    const state = pageState();
    const page = { href, state };
    if (state === 'ready' && mstSources.isRequestedSearch(href, msg.code) && document.readyState === 'complete') {
      page.link = resultLink(msg.code);
      const body = clean(document.body?.innerText);
      page.hasResults = /(?:có\s+)?[\d.,]+\s+kết quả|[\d.,]+ results/i.test(body);
      page.empty = /không (?:tìm thấy|có) kết quả|no results (?:found|for)/i.test(body);
    } else if (state === 'ready' && mstSources.profileURL(href, msg.code)) {
      page.profile = window.__plh_mst.profile({ taxCode: msg.code });
    }
    reply(page);
  });
})();
