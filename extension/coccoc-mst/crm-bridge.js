// Cầu nối trang BankRM CRM ↔ tiện ích. Chỉ nhận hai lệnh: ping và lookup.
(() => {
  if (window.top !== window) return;
  const post = data => window.postMessage({ channel: 'bankrm-ext', ...data }, location.origin);
  const version = chrome.runtime.getManifest().version;
  post({ type: 'ready', version });
  document.addEventListener('DOMContentLoaded', () => post({ type: 'ready', version }));
  window.addEventListener('message', async event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.channel !== 'bankrm-crm') return;
    const { id, action, taxCode, deadline } = event.data;
    if (action === 'mst-connect' || action === 'mst-exact-connect' || action === 'mst-status-connect' || action === 'mst-60s-connect' || action === 'mst-90s-connect' || action === 'mst-profile-connect' || action === 'mst-profile-retry-connect' || action === 'mst-name80-connect' || action === 'mst-search-button-connect' || action === 'mst-manual-search-connect' || action === 'mst-form-skip-connect' || action === 'mst-top-search-connect' || action === 'mst-tax-code-only-connect') {
      post({ type: 'response', id, result: { version, extensionId: chrome.runtime.id } });
      return;
    }
    if (['mst-lookup', 'cancel'].includes(action) && event.data.extensionId !== chrome.runtime.id) return;
    if (!['ping', 'lookup', 'mst-lookup', 'cancel'].includes(action)) return;
    try {
      const result = await chrome.runtime.sendMessage({ kind: 'bankrm', action: action === 'mst-lookup' ? 'lookup' : action, taxCode, deadline, requestId: event.data.requestId || id });
      post({ type: 'response', id, result });
    } catch (error) {
      post({ type: 'response', id, result: { status: 'error', message: `Tiện ích lỗi: ${error.message || error}` } });
    }
  });
})();
