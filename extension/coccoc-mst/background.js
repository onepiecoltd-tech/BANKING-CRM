// Chỉ tra cứu trên masothue.com, theo thứ tự và bằng form công khai của trang.
const HOME = 'https://masothue.com/';
const HOSTS = ['masothue.com', 'www.masothue.com'];
const URLS = HOSTS.map(host => `https://${host}/*`);
const LOOKUP_MS = 180_000;
const POLL_MS = 500;
const PACE_MS = 5000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

class Blocked extends Error {}
const signals = new Map();
chrome.webRequest.onCompleted.addListener(({ tabId, statusCode, type }) => {
  if (type === 'main_frame' && [403, 429, 503].includes(statusCode)) signals.set(tabId, statusCode);
}, { urls: URLS });
chrome.webRequest.onBeforeRequest.addListener(({ tabId, type }) => {
  if (type === 'main_frame') signals.delete(tabId);
}, { urls: URLS });

let tabId = null;
let chain = Promise.resolve();
let lastDone = 0;

function sourceUrl(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && HOSTS.includes(url.hostname) &&
      !url.port && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function profileUrl(raw, taxCode) {
  const url = sourceUrl(raw);
  return url && new RegExp(`^/${taxCode}-[a-z0-9-]+/?$`, 'i').test(url.pathname);
}

async function ensureTab() {
  if (tabId == null) tabId = (await chrome.storage.session.get('tabId')).tabId ?? null;
  if (tabId != null) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (sourceUrl(tab.pendingUrl || tab.url)) return false;
    } catch { /* Tab đã đóng. */ }
  }
  tabId = (await chrome.tabs.create({ url: HOME, active: false })).id;
  await chrome.storage.session.set({ tabId });
  return true;
}

async function revealTab() {
  try {
    const tab = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } catch { /* Tab có thể đã bị đóng. */ }
}

async function run(key, action, row) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: [`${key}.js`] });
    const [out] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (k, a, r) => window[`__plh_${k}`][a](r),
      args: [key, action, row],
    });
    return out?.result ?? null;
  } catch { return null; }
}

const norm = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
const sameName = (a, b) => {
  const left = norm(a), right = norm(b);
  return Boolean(left && right && (left.includes(right) || right.includes(left)));
};

async function waitForResult(taxCode, name, deadline) {
  let submitted = false;
  let filled = false;
  let resultUrl = '';
  let sameReads = 0;
  let previous = '';
  let verifying = false;
  let formRetried = false;

  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.pendingUrl || !tab.url) {
      await sleep(POLL_MS);
      continue;
    }
    const url = sourceUrl(tab.url);
    if (!url) throw new Blocked('Tab đã rời khỏi masothue.com.');

    const http = signals.get(tabId);
    const state = await run('registry', 'pageState', {});
    if (http === 429 || state === 'blocked') {
      throw new Blocked(http ? `masothue.com từ chối truy cập (HTTP ${http}).` : 'masothue.com đã chặn truy cập.');
    }
    if (state === 'verification') {
      if (!verifying) await revealTab();
      verifying = true;
      signals.delete(tabId);
      sameReads = 0;
      await sleep(POLL_MS);
      continue;
    }

    if (state !== 'ready') {
      await sleep(POLL_MS);
      continue;
    }
    if (http && tab.status === 'complete') throw new Blocked(`masothue.com từ chối truy cập (HTTP ${http}).`);
    if (verifying) {
      verifying = false;
      if (submitted && !formRetried && url.pathname === '/') {
        formRetried = true;
        submitted = false;
      }
    }

    if (profileUrl(url.href, taxCode)) {
      const profile = await run('mst', 'profile', { taxCode });
      if (profile?.taxCode === taxCode && profileUrl(profile.sourceURL, taxCode)) {
        const { checkedAt, ...data } = profile;
        const stamp = JSON.stringify(data);
        sameReads = stamp === previous ? sameReads + 1 : 1;
        previous = stamp;
        if (sameReads >= 4) {
          return sameName(name, profile.name) ? { ...profile, status: 'matched', message: 'Khớp MST' } : null;
        }
      } else {
        sameReads = 0;
      }
    } else if (/^\/\d{10,12}(?:-\d{3})?-[a-z0-9-]+\/?$/i.test(url.pathname)) {
      return null;   // Nguồn mở thẳng hồ sơ khác MST.
    } else if (!submitted) {
      const result = await run('registry', 'search', { taxCode });
      filled ||= Boolean(result?.filled || result?.submitted);
      submitted = Boolean(result?.submitted);
    } else if (/^\/Search\/?$/i.test(url.pathname) && resultUrl !== url.href) {
      const options = await run('registry', 'candidates', {});
      const profile = options?.urls.find(candidate => profileUrl(candidate, taxCode));
      if (!profile && options?.empty) return null;
      if (profile) {
        resultUrl = url.href;
        await chrome.tabs.update(tabId, { url: profile });
      }
    }
    await sleep(POLL_MS);
  }

  if (verifying) throw new Blocked('Đã hết thời gian chờ xác minh (3 phút). Hãy xác minh trên tab Mã Số Thuế rồi tra lại.');
  if (!filled) throw new Error('Không tìm thấy ô nhập MST trên masothue.com trong 3 phút.');
  if (!submitted) throw new Error('Đã điền MST nhưng nút tìm kiếm vẫn chưa sẵn sàng sau 3 phút.');
  throw new Error('Quá 3 phút chưa đọc được kết quả từ masothue.com.');
}

async function lookup(taxCode, name) {
  if (!/^(?:\d{10}(?:-\d{3})?|\d{12})$/.test(taxCode)) return { status: 'error', message: 'MST không hợp lệ.' };
  try {
    if (!(await ensureTab())) await chrome.tabs.update(tabId, { url: HOME });
    // Chờ trình duyệt bắt đầu điều hướng trước khi đọc trang cũ.
    await sleep(POLL_MS);
    return await waitForResult(taxCode, name, Date.now() + LOOKUP_MS)
      ?? { status: 'not_found', taxCode, message: 'Hồ sơ trên masothue.com không khớp MST hoặc tên doanh nghiệp.' };
  } catch (error) {
    if (error instanceof Blocked) {
      await revealTab();
      return { status: 'blocked', message: error.message };
    }
    return { status: 'error', message: error.message };
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, send) => {
  if (msg?.kind !== 'bankrm') return;
  if (msg.action === 'ping') { send({ ok: true, version: chrome.runtime.getManifest().version }); return; }
  if (msg.action !== 'lookup') return;
  const step = chain.then(async () => {
    const wait = lastDone + PACE_MS - Date.now();
    if (wait > 0) await sleep(wait);
    try { return await lookup(String(msg.taxCode || '').trim(), msg.name || ''); }
    finally { lastDone = Date.now(); }
  });
  chain = step.catch(() => {});
  step.then(send, error => send({ status: 'error', message: String(error?.message || error) }));
  return true;
});
