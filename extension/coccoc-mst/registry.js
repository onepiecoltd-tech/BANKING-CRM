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

  let preparedInput;
  let searchHint;
  function showSearchHint(deadline, message) {
    if (searchHint?.isConnected) {
      searchHint.textContent = message;
      return;
    }
    if (searchHint?.isConnected || Date.now() >= deadline) return;
    searchHint = document.createElement('p');
    searchHint.setAttribute('role', 'status');
    searchHint.textContent = message;
    searchHint.style.cssText = 'position:fixed;bottom:20px;left:20px;max-width:440px;z-index:9999;padding:14px 18px;border:1px solid #44c2f4;border-radius:8px;background:#172333;color:white;font:15px/1.5 system-ui;pointer-events:none';
    document.body.append(searchHint);
    const hint = searchHint;
    setTimeout(() => hint.remove(), Math.max(0, deadline - Date.now()));
  }

  function registryAction(form, button) {
    try {
      const action = button?.getAttribute('formaction') ?? form.getAttribute('action');
      const target = button?.getAttribute('formtarget') ?? form.getAttribute('target') ??
        document.querySelector('base[target]')?.getAttribute('target');
      // The content script only runs in the top frame, so all three refer to this tab.
      if (!['', '_self', '_parent', '_top'].includes((target || '').trim().toLowerCase())) return null;
      // Some public search forms handle submit in JS and use an inert action.
      // Only recognize the literal no-op, never evaluate an action from the page.
      if (/^javascript:\s*void\s*\(\s*0\s*\)\s*;?$/i.test((action || '').trim())) {
        return new URL(location.href);
      }
      const url = new URL(action?.trim() || location.href, document.baseURI);
      return mstSources.isRegistry(url.href) ? url : null;
    } catch {
      return null;
    }
  }

  function findSearchButton(input) {
    const form = input.form;
    const scope = form || input.closest('[role="search"], .input-group, .search-form');
    if (!scope) return null;
    const controls = [...scope.querySelectorAll(
      'button,input[type="image"],input[type="submit"],[role="button"],a,.btn-search-submit,#btn-search-submit,.input-group-text,.input-group-addon'
    )];
    if (form) controls.push(...[...form.elements].filter(el => el.matches('button,input[type="submit"],input[type="image"]')));
    const buttons = [...new Set(controls)].filter(el =>
      el !== input && typeof el.click === 'function' && visible(el) &&
      (!el.form || el.form === form) &&
      !el.matches(':disabled,[aria-disabled="true"],[aria-haspopup],.dropdown-toggle,[data-toggle="dropdown"],[data-bs-toggle="dropdown"]') &&
      (!el.matches('a[href]') || ['', '_self'].includes(el.target) &&
        (el.origin === location.origin || /^javascript:void\(0\);?$/i.test(el.getAttribute('href').trim()))));
    const registrySubmit = buttons.find(el => el.matches('button.btn-search-submit[type="submit"]'));
    if (registrySubmit) return registrySubmit;
    const icon = '.ec-search,.fa-search,.fa-magnifying-glass,.icon-search,.bi-search,.ti-search,.lucide-search,[data-icon="search"],[data-icon="magnifying-glass"],use[href$="#search"]';
    const identified = buttons.find(el => el.matches('.btn-search-submit,#btn-search-submit,.btn-search') ||
      el.matches(icon) || el.querySelector(icon));
    if (identified) return identified;
    const submit = buttons.find(el => el.type === 'submit' || el.type === 'image');
    if (submit) return submit;
    const labelled = buttons.find(el =>
      /^(tìm kiếm|tra cứu(?: mã số thuế)?|search)$/i.test(clean(el.title || el.getAttribute('aria-label') || el.innerText || el.value)));
    if (labelled) return labelled;
    const iconButtons = buttons.filter(el => el.matches('button,[role="button"],a.btn,.input-group-text,.input-group-addon') &&
      !clean(el.textContent) && el.querySelector('svg,i'));
    return iconButtons.length === 1 ? iconButtons[0] : null;
  }
  function searchRegistry(code, deadline, retry) {
    if (Date.now() >= deadline) return 'missing';
    const input = [...document.querySelectorAll('input[name="q"], input[placeholder]')].find(el => {
      if (!['text', 'search', 'tel'].includes(el.type) || !visible(el) || el.disabled || el.readOnly) return false;
      if (/mã số thuế/i.test(el.placeholder)) return true;
      if (!el.form) return false;
      const action = registryAction(el.form);
      return action && /^\/search\/?$/i.test(action.pathname) && el.name === 'q';
    });
    if (!input) return 'missing';
    if (preparedInput !== input || input.value !== code) {
      preparedInput = input;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, code);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      showSearchHint(deadline, 'CRM đã điền MST. Đang tìm nút gửi biểu mẫu…');
    }
    const form = input.form;
    if (document.readyState === 'loading') return 'filled';
    const search = findSearchButton(input);
    if (form && !registryAction(form, search)) {
      showSearchHint(deadline, 'CRM đã điền MST. Đích gửi của biểu mẫu không khớp với trang tra cứu hỗ trợ.');
      return 'form_destination';
    }
    if (!search) {
      showSearchHint(deadline, 'CRM đã điền MST nhưng chưa tìm thấy nút gửi đang hoạt động.');
      return 'missing_button';
    }
    if (input.value !== code || !input.isConnected || pageState() !== 'ready') return 'filled';
    const icon = retry && search.matches('button.btn-search-submit[type="submit"]') && search.querySelector('i.ec-search');
    let submitted = false;
    const onSubmit = () => { submitted = true; };
    form?.addEventListener('submit', onSubmit, true);
    try {
      (visible(icon) ? icon : search).click();
    } finally {
      form?.removeEventListener('submit', onSubmit, true);
    }
    showSearchHint(deadline, submitted
      ? 'CRM đã thấy biểu mẫu gửi yêu cầu. Đang chờ Mã Số Thuế trả kết quả…'
      : 'CRM đã kích hoạt nút tìm. Trang chưa phát sự kiện gửi biểu mẫu, đang chờ phản hồi…');
    return submitted ? 'submitted' : 'clicked';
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
    } else if (state === 'ready' && msg.useRegistry && mstSources.isRegistry(href)) {
      const path = location.pathname;
      if (path === '/') {
        if (msg.checkResults) page.link = resultLink(msg.code);
        if (page.link) searchHint?.remove();
        if (!page.link && msg.fillRegistry) page.registryStep = searchRegistry(msg.code, msg.deadline, msg.retryRegistry);
      }
      if (/^\/search\/?$/i.test(path)) {
        page.registryStep = 'results';
        page.link = resultLink(msg.code);
        page.empty = /không (?:tìm thấy|có) (?:kết quả|doanh nghiệp)/i.test(clean(document.body?.innerText));
      }
    }
    reply(page);
  });
})();
