// One visible browser tab per lookup queue. Only read corporate data on masothue.com.
importScripts('source-rules.js');
const LOOKUP_MS = 30_000;
const PACE_MS = 5000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const signals = new Map();
const urls = ['https://coccoc.com/search*', 'https://www.coccoc.com/search*', 'https://masothue.com/*', 'https://www.masothue.com/*'];
chrome.webRequest.onCompleted.addListener(({ tabId, statusCode, url }) => {
  signals.set(tabId, { statusCode, url });
}, { urls, types: ['main_frame'] });
chrome.webRequest.onBeforeRequest.addListener(({ tabId }) => signals.delete(tabId), { urls, types: ['main_frame'] });
chrome.tabs.onRemoved.addListener(id => signals.delete(id));

const activeRequests = new Map();
function cancelTab(id) {
  for (const request of activeRequests.values()) {
    if (request.tabId === id) request.controller.abort();
  }
}
chrome.tabs.onRemoved.addListener(cancelTab);
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.status === 'loading') cancelTab(id);
});

let tabId = null;
let chain = Promise.resolve();
let lastDone = 0;

async function openSearch(code, deadline) {
  const url = mstSources.searchURL(code);
  if (tabId == null) tabId = (await chrome.storage.session.get('tabId')).tabId ?? null;
  let tab;
  if (tabId != null) {
    try { tab = await chrome.tabs.get(tabId); } catch { /* Previous tab was closed. */ }
  }
  if (Date.now() >= deadline) throw new Error('Đã hết thời gian chờ 30 giây.');
  const previous = tab?.pendingUrl || tab?.url;
  if (mstSources.isSearch(previous) || mstSources.isRegistry(previous)) {
    await chrome.tabs.update(tabId, { url, active: true });
  } else {
    tabId = (await chrome.tabs.create({ url, active: true })).id;
    await chrome.storage.session.set({ tabId });
  }
}

const norm = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[đĐ]/g, 'd').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim()
  .replace(/\bcong ty\b/g, 'cty')
  .replace(/\btrach nhiem huu han\b/g, 'tnhh')
  .replace(/\bco phan\b/g, 'cp');

function sameName(a, b) {
  const leftWords = norm(a), rightWords = norm(b);
  const legalPrefix = /^(?:cty )?(?:tnhh|cp) /;
  const leftCore = leftWords.replace(legalPrefix, ''), rightCore = rightWords.replace(legalPrefix, '');
  if (leftCore && rightCore && (leftCore === rightCore ||
      (Math.min(leftCore.length, rightCore.length) >= 3 &&
       (leftCore === 'bot giat ' + rightCore || rightCore === 'bot giat ' + leftCore)))) return true;
  const left = leftWords.replaceAll(' ', ''), right = rightWords.replaceAll(' ', '');
  if (!left || !right) return false;
  if (left === right) return true;
  const limit = Math.floor(Math.max(left.length, right.length) / 5);
  if (Math.abs(left.length - right.length) > limit) return false;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    let minimum = i;
    for (let j = 1; j <= right.length; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
      minimum = Math.min(minimum, current[j]);
    }
    if (minimum > limit) return false;
    previous = current;
  }
  return previous[right.length] <= limit;
}


async function lookup(code, name, deadline, signal) {
  if (!mstSources.taxPattern.test(code)) return { status: 'error', message: 'MST không hợp lệ.' };
  signal.throwIfAborted();
  await openSearch(code, deadline);
  const searchDeadline = Math.min(deadline, Date.now() + 8000);
  let profileUrl;
  let candidate;
  let candidateReads = 0;
  let previous;
  let reads = 0;
  while (Date.now() < (profileUrl ? deadline : searchDeadline)) {
    signal.throwIfAborted();
    let page;
    try {
      page = await chrome.tabs.sendMessage(tabId, { kind: 'mst-inspect', code }, { frameId: 0 });
    } catch { /* The receiver is available after the document commits. */ }
    signal.throwIfAborted();
    const response = signals.get(tabId);
    const http = response && page && new URL(response.url).href.split('#')[0] === page.href.split('#')[0]
      ? response.statusCode : undefined;
    if (page?.state === 'verification') {
      return { status: profileUrl ? 'error' : 'blocked', message: 'Trang yêu cầu xác minh.' };
    }
    if (http === 429 || page?.state === 'blocked' || [403, 503].includes(http)) {
      return { status: 'blocked', message: http ? `Nguồn từ chối truy cập (HTTP ${http}). Đã dừng hàng đợi.` : 'Nguồn từ chối truy cập. Đã dừng hàng đợi.' };
    }
    if (page?.state === 'ready' && mstSources.isRequestedSearch(page.href, code) && !profileUrl) {
      const link = mstSources.profileURL(page.link, code);
      candidateReads = link && link === candidate ? candidateReads + 1 : Number(Boolean(link));
      candidate = link;
      if (candidateReads >= 4) {
        profileUrl = link;
        await chrome.tabs.update(tabId, { url: link });
      } else if (!link && page.empty) {
        return { status: 'not_found', message: 'Cốc Cốc không trả liên kết masothue.com đúng MST.' };
      }
    } else if (page?.state === 'ready' && mstSources.isRegistry(page.href)) {
      if (!mstSources.profileURL(page.href, code) || [404, 410].includes(http)) {
        return { status: 'not_found', message: 'Liên kết không mở được hồ sơ đúng MST.' };
      }
      profileUrl ||= page.href;
      const profile = page.profile;
      if (profile?.taxCode === code && mstSources.profileURL(profile.sourceURL, code)) {
        const { checkedAt, ...fields } = profile;
        const stamp = JSON.stringify(fields);
        reads = previous === stamp ? reads + 1 : 1;
        previous = stamp;
        if (reads >= 4) return sameName(name, profile.name)
          ? { ...profile, status: 'matched', message: 'Khớp MST' }
          : { status: 'not_found', message: 'Tên doanh nghiệp trong hồ sơ masothue.com chưa khớp CRM.' };
      } else {
        reads = 0;
      }
    }
    await sleep(500);
  }
  const http = signals.get(tabId)?.statusCode;
  if ([403, 429, 503].includes(http)) return { status: 'blocked', message: `Nguồn từ chối truy cập (HTTP ${http}). Đã dừng hàng đợi.` };
  return profileUrl
    ? { status: 'error', message: 'Không đọc được hồ sơ đúng MST trong thời gian chờ 30 giây.' }
    : { status: 'not_found', message: 'Không tìm được liên kết hồ sơ đúng MST trong thời gian chờ tìm kiếm.' };
}

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (msg?.kind !== 'bankrm') return;
  if (msg.action === 'ping') { send({ ok: true, version: chrome.runtime.getManifest().version }); return; }
  const key = sender.tab?.id + '/' + (msg.requestId || '');
  if (msg.action === 'cancel') {
    activeRequests.get(key)?.controller.abort();
    send({ ok: true });
    return;
  }
  if (msg.action !== 'lookup') return;
  const controller = new AbortController();
  activeRequests.set(key, { tabId: sender.tab?.id, controller });
  const started = Date.now();
  const localDeadline = started + LOOKUP_MS;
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
  const timer = setTimeout(() => reply({ status: 'error', message: 'Tab tra cứu đã hết thời gian chờ.' }),
    Math.max(0, expires - Date.now()));
  const step = chain.then(async () => {
    const wait = lastDone + PACE_MS - Date.now();
    if (wait > 0) await sleep(Math.min(wait, Math.max(0, deadline - Date.now())));
    if (Date.now() >= deadline) return { status: 'error', message: 'Lượt tra đã hết hạn 30 giây khi chờ trong hàng đợi.' };
    try { return await lookup(String(msg.taxCode || '').trim(), msg.name || '', deadline, controller.signal); }
    finally { lastDone = Date.now(); }
  });
  chain = step.catch(() => {}).finally(() => {
    if (activeRequests.get(key)?.controller === controller) activeRequests.delete(key);
  });
  step.then(reply, error => reply({ status: 'error', message: String(error?.message || error) }));
  return true;
});
