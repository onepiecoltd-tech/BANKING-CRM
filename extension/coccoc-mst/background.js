// One visible browser tab per lookup queue. Only read corporate data on masothue.com.
importScripts('source-rules.js');
const LOOKUP_MS = 90_000;
const VERIFY_MS = 30_000;
const FORM_STALL_MS = 30_000;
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
  if (Date.now() >= deadline) throw new Error('Đã hết thời gian chờ 90 giây.');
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


async function lookup(code, name, deadline, hardDeadline, signal) {
  if (!mstSources.taxPattern.test(code)) return { status: 'error', message: 'MST không hợp lệ.' };
  signal.throwIfAborted();
  await openSearch(code, deadline);
  const searchCutoff = Date.now() + 8000;
  let searched = false;
  let useRegistry = false;
  let readySince = 0;
  let candidate = null;
  let candidateReads = 0;
  let followed = false;
  let registryStep;
  let staleProfile;
  let onProfile = false;
  let formClicks = 0;
  let retryAfter = 0;
  let formWaitSince = 0;
  let verificationDeadline = 0;
  let waitingVerification = false;

  let previous = '';
  let reads = 0;
  while (Date.now() < deadline && (!waitingVerification || Date.now() < verificationDeadline)) {
    signal.throwIfAborted();
    let page;
    try {
      let fillRegistry = formClicks === 0;
      if (formClicks === 1 && Date.now() >= retryAfter) {
        const tab = await chrome.tabs.get(tabId);
        fillRegistry = tab.status === 'complete' && !tab.pendingUrl;
      }
      page = await chrome.tabs.sendMessage(tabId, { kind: 'mst-inspect', code, useRegistry: useRegistry || followed, fillRegistry, retryRegistry: formClicks === 1, checkResults: Boolean(registryStep), deadline }, { frameId: 0 });
    } catch { /* Receiver becomes available when the top-level document commits. */ }
    if (Date.now() >= deadline) break;
    signal.throwIfAborted();
    const response = signals.get(tabId);
    const http = response && page && new URL(response.url).href.split('#')[0] === page.href.split('#')[0]
      ? response.statusCode : undefined;
    if (staleProfile && page?.href === staleProfile) {
      await sleep(250);
      continue;
    }
    if (page) staleProfile = null;
    if (http === 429 || page?.state === 'blocked' || (page && [403, 503].includes(http) && page.state !== 'verification')) {
      return { status: 'blocked', message: http ? `Trang tra cứu đã từ chối truy cập (HTTP ${http}). Đã dừng lượt tra.` : 'Trang tra cứu đã từ chối truy cập. Đã dừng lượt tra.' };
    }
    if ([404, 410].includes(http) && mstSources.profileURL(page.href, code)) {
      if (useRegistry) return { status: 'error', message: 'Liên kết hồ sơ do Mã Số Thuế trả về không mở được.' };
      staleProfile = page.href;
      useRegistry = true;
      followed = false;
      await chrome.tabs.update(tabId, { url: 'https://masothue.com/' });
      continue;
    }
    if (page) {
      registryStep = page.registryStep || registryStep;
      if (registryStep === 'form_destination') return { status: 'error', message: 'Đích gửi biểu mẫu không khớp với trang tra cứu HTTPS hỗ trợ.' };
      if (['clicked', 'submitted'].includes(page.registryStep)) {
        formClicks++;
        retryAfter = Date.now() + 6000;
      }
      const waitingOnForm = page.state === 'ready' && (useRegistry || followed) &&
        mstSources.isRegistry(page.href) && new URL(page.href).pathname === '/' && !page.link &&
        ['filled', 'missing_button', 'clicked', 'submitted'].includes(registryStep);
      if (waitingOnForm) {
        formWaitSince ||= Date.now();
        if (Date.now() - formWaitSince >= FORM_STALL_MS) {
          const tab = await chrome.tabs.get(tabId);
          if (tab.status === 'complete' && !tab.pendingUrl && tab.url === page.href) {
            return { status: 'not_found', message: `Đã bỏ qua MST vì biểu mẫu tìm kiếm đứng yên ${FORM_STALL_MS / 1000} giây sau khi điền mã.` };
          }
        }
      } else {
        formWaitSince = 0;
      }
      if (page.state === 'verification') {
        if (!verificationDeadline) {
          deadline = Math.min(hardDeadline, deadline + VERIFY_MS);
          verificationDeadline = Math.min(deadline, Date.now() + VERIFY_MS);
        }
        waitingVerification = true;
        if (Date.now() >= verificationDeadline) break;
        await sleep(Math.max(0, Math.min(500, verificationDeadline - Date.now())));
        continue;
      }
      waitingVerification = false;
      const onSearch = mstSources.isRequestedSearch(page.href, code);
      const onRegistry = mstSources.isRegistry(page.href);
      if (page.state === 'ready' && !followed && onSearch && !useRegistry) {
        searched = true;
        const link = mstSources.profileURL(page.link, code);
        if (link) {
          candidateReads = candidate === link ? candidateReads + 1 : 1;
          candidate = link;
          if (candidateReads >= 4) {
            followed = true;
            await chrome.tabs.update(tabId, { url: link });
          }
        } else {
          candidate = null;
          candidateReads = 0;
          readySince ||= Date.now();
          if (page.empty || Date.now() - readySince >= (page.hasResults ? 1500 : 4500)) {
            useRegistry = true;
            await chrome.tabs.update(tabId, { url: 'https://masothue.com/' });
          }
        }
      } else if (page.state === 'ready' && onRegistry && mstSources.profileURL(page.href, code)) {
        onProfile = true;
        const p = page.profile;
        if (p?.taxCode === code && mstSources.profileURL(p.sourceURL, code)) {
          const { checkedAt, ...fields } = p;
          const stamp = JSON.stringify(fields);
          reads = previous === stamp ? reads + 1 : 1;
          previous = stamp;
          if (reads >= 4) return sameName(name, p.name)
            ? { ...p, status: 'matched', message: 'Khớp MST' }
            : { status: 'not_found', message: 'Tên doanh nghiệp trong hồ sơ masothue.com chưa khớp CRM.' };
        } else { reads = 0; }
      } else if (page.state === 'ready' && (useRegistry || followed) && onRegistry) {
        const link = mstSources.profileURL(page.link, code);
        if (link) {
          followed = true;
          await chrome.tabs.update(tabId, { url: link });
        } else if (page.empty) {
          return { status: 'not_found', message: 'Masothue.com không trả hồ sơ khớp MST.' };
        }
      }
    }
    if (!waitingVerification && !searched && !useRegistry && !followed && Date.now() >= searchCutoff &&
        ![403, 429, 503].includes(http)) {
      useRegistry = true;
      await chrome.tabs.update(tabId, { url: 'https://masothue.com/' });
    }
    await sleep(Math.max(0, Math.min(500, deadline - Date.now())));
  }
  if (waitingVerification) return { status: 'blocked', message: 'Đã hết 30 giây chờ xác minh. Hãy hoàn tất xác minh trong tab nguồn rồi thử lại.' };
  if (!searched && !useRegistry) return { status: 'error', message: 'CRM chưa đọc được trang tìm kiếm Cốc Cốc trong 90 giây. Kiểm tra quyền truy cập coccoc.com của tiện ích.' };
  const http = signals.get(tabId)?.statusCode;
  if ([403, 429, 503].includes(http)) return { status: 'blocked', message: `Trang nguồn trả HTTP ${http}. Đã dừng lượt tra.` };
  const message = onProfile
    ? 'Đã mở hồ sơ nhưng chưa đọc được bảng có đúng MST trong 90 giây.'
    : followed
      ? 'Đã chọn liên kết đúng MST nhưng tab hồ sơ không phản hồi trong 90 giây.'
      : ({
          missing: 'Trang Mã Số Thuế chưa cung cấp ô tìm MST mà tiện ích đọc được.',
          filled: 'Đã điền MST nhưng biểu mẫu Mã Số Thuế chưa sẵn sàng để gửi.',
          missing_button: 'Đã điền MST nhưng chưa nhận diện được nút kính lúp đang hoạt động.',
          clicked: 'CRM đã kích hoạt nút tìm nhưng trang chưa chuyển kết quả trong 90 giây.',
          submitted: 'Biểu mẫu đã gửi nhưng Mã Số Thuế chưa trả hồ sơ đúng mã trong 90 giây.',
          results: 'Mã Số Thuế đã trả danh sách nhưng chưa thấy hồ sơ khớp MST.',
        })[registryStep] || 'Không đọc được tab masothue.com trong 90 giây. Kiểm tra quyền truy cập trang của tiện ích.';
  return { status: 'error', message };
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
  const localDeadline = started + LOOKUP_MS + VERIFY_MS;
  // Allow the worker's final status to reach the CRM before its own timeout.
  const expires = Number.isFinite(msg.deadline) ? Math.min(localDeadline, msg.deadline) : localDeadline;
  const hardDeadline = expires - 200;
  const deadline = Math.min(started + LOOKUP_MS, hardDeadline);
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
    if (Date.now() >= deadline) return { status: 'error', message: 'Lượt tra đã hết hạn 90 giây khi chờ trong hàng đợi.' };
    try { return await lookup(String(msg.taxCode || '').trim(), msg.name || '', deadline, hardDeadline, controller.signal); }
    finally { lastDone = Date.now(); }
  });
  chain = step.catch(() => {}).finally(() => {
    if (activeRequests.get(key)?.controller === controller) activeRequests.delete(key);
  });
  step.then(reply, error => reply({ status: 'error', message: String(error?.message || error) }));
  return true;
});
