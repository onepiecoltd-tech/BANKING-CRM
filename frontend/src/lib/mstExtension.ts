/** Cầu nối với tiện ích "BankRM CRM – Tra cứu MST" cài trên Cốc Cốc (extension/coccoc-mst). */
export interface ExtResult {
  status: "matched" | "not_found" | "blocked" | "error"; message?: string; taxCode?: string; name?: string;
  fields?: Record<string, string>; industries?: string; businessType?: string; director?: string;
  representative?: string; address?: string; operatingStatus?: string; phone?: string; sourceURL?: string;
}

export const MST_PACKAGE = "/downloads/Craftbyte-tra-cuu-MST-1.1.17.zip";
export interface LookupExtension { version: string; extensionId: string }
const pending = new Map<string, (r: unknown) => void>();

if (typeof window !== "undefined") {
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== window.location.origin || e.data?.channel !== "bankrm-ext") return;
    if (e.data.type === "response") {
      const f = pending.get(e.data.id);
      if (f) { pending.delete(e.data.id); f(e.data.result); }
    }
  });
}

function call<T>(action: string, extra: Record<string, unknown>, timeoutMs: number): Promise<T | null> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { pending.delete(id); resolve(null); }, timeoutMs);
    pending.set(id, (r) => { clearTimeout(timer); resolve(r as T); });
    window.postMessage({ channel: "bankrm-crm", id, action, ...extra }, window.location.origin);
  });
}

export async function connectLookup(): Promise<LookupExtension> {
  const ext = await call<LookupExtension>("mst-manual-search-connect", {}, 1500);
  if (ext?.extensionId && ext.version) return ext;
  // The archived Lead Hunter trial predates the newer connection message.
  const trial = await call<LookupExtension>("mst-status-connect", {}, 1000);
  if (trial?.extensionId && trial.version === "1.1.6") return trial;
  const old = await call<{ version?: string }>("ping", {}, 1000);
  throw new Error(old?.version
    ? `CRM nhận được tiện ích phiên bản ${old.version}. Hãy cập nhật lên 1.1.17 và tải lại tab CRM.`
    : "CRM chưa kết nối được tiện ích. Kiểm tra tiện ích đã bật và có quyền chạy trên trang CRM, sau đó tải lại tab.");
}

const LOOKUP_TIMEOUT_MS = 90_000 + 30_000;

export async function extLookup(ext: LookupExtension, taxCode: string, name: string, signal: AbortSignal) {
  const deadline = Date.now() + LOOKUP_TIMEOUT_MS;
  const requestId = `${Date.now()}-${Math.random()}`;
  const cancel = () => window.postMessage({ channel: "bankrm-crm", action: "cancel", requestId, extensionId: ext.extensionId }, location.origin);
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await call<ExtResult>("mst-lookup", { extensionId: ext.extensionId, taxCode, name, deadline, requestId }, LOOKUP_TIMEOUT_MS);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
