// Tra cứu theo MST — cùng luồng với Craftbyte Lead Hunter (mstLookup):
//   1. Tìm MST trên Cốc Cốc trong một tab nền.
//   2. Mở lần lượt hồ sơ khớp đúng MST lấy từ chính trang kết quả (không đoán đường dẫn).
//   3. Chưa khớp thì dùng ô tìm kiếm của Mã Số Thuế (form có token).
// Kết quả chỉ nhận khi ổn định qua 4 lần đọc; chỉ nhận hồ sơ trùng MST và trùng tên.
// Đi chậm (nghỉ giữa các hồ sơ và giữa các MST). Gặp HTTP 403/429/503, CAPTCHA, trang chặn → dừng và đưa tab lên trước.
const COCCOC = 'https://coccoc.com/search?';
const MASOTHUE = 'https://masothue.com';
const PROFILE_GAP_MS = 3000;
const PACE_MS = 5000;
const READ_ATTEMPTS = 120;          // × 500 ms = 60 giây
const IDLE_CLOSE_MS = 60000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Blocked extends Error {}

const signals = new Map();
chrome.webRequest.onCompleted.addListener(d => {
  if (![403, 429, 503].includes(d.statusCode)) return;
  if (d.statusCode !== 429 && d.type !== 'main_frame' && d.type !== 'sub_frame') return;
  let host = ''; try { host = new URL(d.url).hostname; } catch {}
  signals.set(d.tabId, { status: d.statusCode, host });
}, { urls: ['https://coccoc.com/*', 'https://*.coccoc.com/*', 'https://masothue.com/*', 'https://www.masothue.com/*',
            'https://tracuumasothue.com/*', 'https://www.tracuumasothue.com/*', 'https://yellowpages.vn/*', 'https://www.yellowpages.vn/*'] });

let tabId = null, closeTimer = null, chain = Promise.resolve(), lastDone = 0;

async function ensureTab() {
  if (tabId == null) tabId = (await chrome.storage.session.get('tabId')).tabId ?? null;
  if (tabId != null) { try { await chrome.tabs.get(tabId); return tabId; } catch { tabId = null; } }
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  tabId = tab.id;
  for (let n = 0; n < 20; n++) { const t = await tabInfo(); if (t?.status === 'complete') break; await sleep(150); }
  await chrome.storage.session.set({ tabId });
  return tabId;
}

function scheduleClose() {
  clearTimeout(closeTimer);
  closeTimer = setTimeout(async () => {
    if (tabId != null) { try { await chrome.tabs.remove(tabId); } catch {} tabId = null; await chrome.storage.session.remove('tabId'); }
  }, IDLE_CLOSE_MS);
}

// Điều hướng tab nguồn; xác nhận trình duyệt đã nhận lệnh (tab mới tạo đôi khi bỏ qua lệnh đầu tiên), không thì gửi lại.
async function navigate(url) {
  signals.delete(tabId);
  const host = new URL(url).hostname;
  for (let attempt = 0; attempt < 3; attempt++) {
    await chrome.tabs.update(tabId, { url });
    for (let n = 0; n < 15; n++) {
      await sleep(200);
      const t = await tabInfo();
      if (!t) return;
      try { if (new URL(t.pendingUrl || t.url).hostname === host) { await sleep(200); return; } } catch {}
    }
  }
}

async function tabInfo() { try { return await chrome.tabs.get(tabId); } catch { return null; } }

function checkHttp() {
  const s = signals.get(tabId);
  if (!s) return;
  signals.delete(tabId);
  throw new Blocked(`${s.host} từ chối truy cập (HTTP ${s.status}).`);
}

// Chạy assets của Lead Hunter trong tab (thế giới riêng của tiện ích, trang không can thiệp được).
async function run(key, action, row) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: [`${key}.js`] });
    const [out] = await chrome.scripting.executeScript({ target: { tabId }, func: (k, a, r) => window[`__plh_${k}`][a](r), args: [key, action, row] });
    return out?.result ?? null;
  } catch { return null; }   // trang đang chuyển hướng: đọc lại
}

// Lead Hunter mstCommand: chỉ nhận kết quả khi ổn định qua 4 lần đọc liên tiếp.
async function mstCommand(action, taxCode) {
  let previous = '', stable = 0, lastUrl = '';
  for (let n = 0; n < READ_ATTEMPTS; n++) {
    checkHttp();
    const tab = await tabInfo();
    if (!tab) throw new Error('Tab tra cứu đã bị đóng.');
    if (tab.url !== lastUrl) { previous = ''; stable = 0; lastUrl = tab.url; }
    if (tab.status === 'complete') {
      const r = await run('mst', action, { taxCode });
      if (r?.blocked) throw new Blocked(r.blocked);
      if (r && !r.pending) {
        const { checkedAt, ...data } = r;
        const stamp = JSON.stringify(data);
        stable = stamp === previous ? stable + 1 : 1;
        previous = stamp;
        if (stable >= 4) return r;
      }
    }
    await sleep(500);
  }
  return null;
}

const mstProfileUrl = (raw, taxCode) => {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && (
      ['masothue.com', 'www.masothue.com', 'tracuumasothue.com', 'www.tracuumasothue.com'].includes(u.hostname) && new RegExp(`^/${taxCode}-[a-z0-9-]+/?$`, 'i').test(u.pathname)
      || ['yellowpages.vn', 'www.yellowpages.vn'].includes(u.hostname) && /^\/lgs\/\d+\/[^/]+\.html$/i.test(u.pathname));
  } catch { return false; }
};
const norm = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
const sameName = (a, b) => !a || !b || norm(a) === norm(b) || norm(a).includes(norm(b)) || norm(b).includes(norm(a));

// Lead Hunter openMstProfileByForm.
async function openByForm(taxCode) {
  await navigate(`${MASOTHUE}/`);
  let submitted = null;
  for (let n = 0; n < 20 && !submitted?.submitted; n++) {
    checkHttp();
    if ((await tabInfo())?.status === 'complete') {
      submitted = await run('registry', 'search', { query: taxCode });
      if (submitted?.blocked) throw new Blocked(submitted.blocked);
    }
    await sleep(500);
  }
  if (!submitted?.submitted) return false;
  for (let n = 0; n < 40; n++) {
    checkHttp();
    const tab = await tabInfo();
    let moved = false; try { moved = new URL(tab.url).pathname !== '/'; } catch {}
    if (moved && tab.status === 'complete') return true;
    await sleep(500);
  }
  return false;
}

async function lookup(taxCode, name) {
  if (!/^(?:\d{10}(?:-\d{3})?|\d{12})$/.test(taxCode || '')) return { status: 'error', message: 'MST không hợp lệ.' };
  await ensureTab();
  const result = { status: 'not_found', taxCode };
  const merge = p => {
    if (!p || p.taxCode !== taxCode || !p.name || !sameName(name, p.name)) return false;
    for (const k of ['address', 'representative', 'phone', 'operatingStatus']) if (!result[k] && p[k]) result[k] = p[k];
    result.name = result.name || p.name; result.sourceURL = result.sourceURL || p.sourceURL;
    result.status = 'matched'; result.message = 'Khớp MST';
    return true;
  };
  try {
    await navigate(COCCOC + new URLSearchParams({ query: taxCode }));
    const found = await mstCommand('search', taxCode);
    for (const url of (found?.urls || []).filter(u => mstProfileUrl(u, taxCode))) {
      await sleep(PROFILE_GAP_MS);
      await navigate(url);
      if (!merge(await mstCommand('profile', taxCode))) continue;
      if (result.address && result.representative && result.phone && result.operatingStatus) break;
    }
    if (result.status !== 'matched') {
      await sleep(PROFILE_GAP_MS);
      if (await openByForm(taxCode)) merge(await mstCommand('profile', taxCode));
    }
  } catch (error) {
    if (error instanceof Blocked) {
      try { await chrome.tabs.update(tabId, { active: true }); const t = await tabInfo(); if (t) await chrome.windows.update(t.windowId, { focused: true }); } catch {}
      return { status: 'blocked', message: `${error.message} Đã dừng. Tab nguồn đã được mở để bạn kiểm tra; xác minh xong (nếu có) thì tra lại.` };
    }
    return { status: 'error', message: error.message };
  }
  if (result.status !== 'matched') result.message = 'Không tìm thấy hồ sơ khớp MST trên Cốc Cốc và Mã Số Thuế.';
  return result;
}

// Hàng đợi tuần tự + nhịp nghỉ giữa các MST.
function enqueue(fn) {
  const step = chain.then(async () => {
    clearTimeout(closeTimer);
    const wait = lastDone + PACE_MS - Date.now();
    if (wait > 0) await sleep(wait);
    try { return await fn(); } finally { lastDone = Date.now(); scheduleClose(); }
  });
  chain = step.catch(() => {});
  return step;
}

chrome.runtime.onMessage.addListener((msg, _sender, send) => {
  if (msg?.kind !== 'bankrm') return;
  if (msg.action === 'ping') { send({ ok: true, version: chrome.runtime.getManifest().version }); return; }
  if (msg.action === 'lookup') {
    enqueue(() => lookup(String(msg.taxCode || '').trim(), msg.name || '')).then(send, e => send({ status: 'error', message: String(e?.message || e) }));
    return true;
  }
});
