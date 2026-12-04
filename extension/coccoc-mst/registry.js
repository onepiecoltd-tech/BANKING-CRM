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

  let preparedInput = null;
  let preparedCode = '';
  let submitted = false;

  function search({ taxCode, deadline }) {
    if (Date.now() >= deadline || document.readyState === 'loading' || !document.body || pageState() !== 'ready') return null;
    // Mobile and desktop layouts can contain two copies of the form.
    const input = [...document.querySelectorAll('input')].find(el => {
      if (!['search', 'text', 'tel', 'number'].includes(el.type) || el.disabled || el.readOnly || !visible(el) || !el.form) return false;
      const action = new URL(el.form.action || location.href, location.href);
      if (action.origin !== location.origin || !['', '_self'].includes(el.form.target.toLowerCase())) return false;
      const hint = [el.placeholder, el.getAttribute('aria-label')].join(' ');
      return /mã số thuế|tax code/i.test(hint) ||
        (/^\/search\/?$/i.test(action.pathname) && /^(?:q|query|keyword|search)$/i.test(el.name || el.id));
    });
    if (!input) return null;
    if (input !== preparedInput || taxCode !== preparedCode || input.value !== taxCode) {
      input.focus();
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setValue.call(input, taxCode);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keyup', { key: taxCode.slice(-1), bubbles: true }));
      preparedInput = input;
      preparedCode = taxCode;
      submitted = false;
      // Give the site's handlers a turn to enable or render its search button.
      return { filled: true };
    }
    if (submitted) return { submitted: true };
    const form = input.form;
    const buttons = [...form.elements].filter(el => {
      if (el.type === 'submit' || el.type === 'image') return true;
      if (el.type !== 'button') return false;
      const label = [el.textContent, el.value, el.title, el.getAttribute('aria-label')].join(' ');
      return /tìm kiếm|tra cứu|search/i.test(label) || el.classList.contains('btn-search-submit');
    });
    const button = buttons.find(el => visible(el) && !el.matches(':disabled'));
    if (buttons.length && !button) return { filled: true };
    if (button?.hasAttribute('formaction') && new URL(button.formAction, location.href).origin !== location.origin) return { filled: true };
    if (button?.formTarget && button.formTarget.toLowerCase() !== '_self') return { filled: true };
    submitted = true;
    setTimeout(() => {
      if (Date.now() >= deadline || pageState() !== 'ready' || !input.isConnected || input.value !== taxCode) {
        submitted = false;
        return;
      }
      if (button) button.click();
      else form.requestSubmit();
    }, 0);
    return { submitted: true };
  }

  function candidates() {
    const urls = [...document.querySelectorAll('[data-prefetch] h3 a[href]')].map(link => link.href);
    const empty = /không tìm thấy (?:kết quả|doanh nghiệp)|không có kết quả/i.test(clean(document.body?.innerText));
    return { urls, empty };
  }

  window.__plh_registry = { pageState, search, candidates };
})();
