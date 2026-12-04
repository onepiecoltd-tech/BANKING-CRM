// Chỉ tra cứu trên masothue.com, theo thứ tự và bằng form công khai của trang.
const HOME = 'https://masothue.com/';
const HOSTS = ['masothue.com', 'www.masothue.com'];
const URLS = HOSTS.map(host => `https://${host}/*`);
const LOOKUP_MS = 30_000;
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

async function ensureTab(deadline) {
  if (tabId == null) tabId = (await chrome.storage.session.get('tabId')).tabId ?? null;
  if (tabId != null) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (sourceUrl(tab.pendingUrl || tab.url)) return false;
    } catch { /* Tab đã đóng. */ }
  }
  if (Date.now() >= deadline) throw new Error('Lượt tra đã hết hạn 30 giây.');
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
  const nextPoll = () => sleep(Math.max(0, Math.min(POLL_MS, deadline - Date.now())));

  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.pendingUrl || !tab.url) {
      await nextPoll();
      continue;
    }
    const url = sourceUrl(tab.url);
    if (!url) throw new Blocked('Tab đã rời khỏi masothue.com.');

    const http = signals.get(tabId);
    const state = await run('registry', 'pageState', {});
    if (Date.now() >= deadline) break;
    if (http === 429 || state === 'blocked') {
      throw new Blocked(http ? `masothue.com từ chối truy cập (HTTP ${http}).` : 'masothue.com đã chặn truy cập.');
    }
    if (state === 'verification') {
      if (!verifying) await revealTab();
      verifying = true;
      signals.delete(tabId);
      sameReads = 0;
      await nextPoll();
      continue;
    }

    if (state !== 'ready') {
      await nextPoll();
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
      const result = await run('registry', 'search', { taxCode, deadline });
      filled ||= Boolean(result?.filled || result?.submitted);
      submitted = Boolean(result?.submitted);
    } else if (/^\/Search\/?$/i.test(url.pathname) && resultUrl !== url.href) {
      const options = await run('registry', 'candidates', {});
      const profile = options?.urls.find(candidate => profileUrl(candidate, taxCode));
      if (!profile && options?.empty) return null;
      if (profile && Date.now() < deadline) {
        resultUrl = url.href;
        await chrome.tabs.update(tabId, { url: profile });
      }
    }
    await nextPoll();
  }

  if (verifying) throw new Blocked('Đã hết thời gian chờ xác minh (30 giây). Hãy xác minh trên tab Mã Số Thuế rồi tra lại.');
  if (!filled) throw new Error('Không tìm thấy ô nhập MST trên masothue.com trong 30 giây.');
  if (!submitted) throw new Error('Đã điền MST nhưng nút tìm kiếm vẫn chưa sẵn sàng sau 30 giây.');
  throw new Error('Quá 30 giây chưa đọc được kết quả từ masothue.com.');
}

async function lookup(taxCode, name, deadline) {
  if (!/^(?:\d{10}(?:-\d{3})?|\d{12})$/.test(taxCode)) return { status: 'error', message: 'MST không hợp lệ.' };
  try {
    const created = await ensureTab(deadline);
    if (!created && Date.now() < deadline) await chrome.tabs.update(tabId, { url: HOME });
    // Chờ trình duyệt bắt đầu điều hướng trước khi đọc trang cũ.
    await sleep(POLL_MS);
    return await waitForResult(taxCode, name, deadline)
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
  const localDeadline = Date.now() + LOOKUP_MS;
  // Allow the worker's final status to reach the CRM before its own timeout.
  const expires = Number.isFinite(msg.deadline) ? Math.min(localDeadline, msg.deadline) : localDeadline;
  const deadline = expires - 200;
  let answered = false;
  function reply(result) {
    if (answered) return;
    answered = true;
    clearTimeout(timer);
    send(result);
  }
  const timer = setTimeout(() => reply({ status: 'error', message: 'Tab tra cứu chưa phản hồi sau 30 giây.' }),
    Math.max(0, expires - Date.now()));
  const step = chain.then(async () => {
    const wait = lastDone + PACE_MS - Date.now();
    if (wait > 0) await sleep(Math.min(wait, Math.max(0, deadline - Date.now())));
    if (Date.now() >= deadline) return { status: 'error', message: 'Lượt tra đã hết hạn 30 giây khi chờ trong hàng đợi.' };
    try { return await lookup(String(msg.taxCode || '').trim(), msg.name || '', deadline); }
    finally { lastDone = Date.now(); }
  });
  chain = step.catch(() => {});
  step.then(reply, error => reply({ status: 'error', message: String(error?.message || error) }));
  return true;
});
