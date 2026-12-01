/** Cầu nối với tiện ích "BankRM CRM – Tra cứu MST" cài trên Cốc Cốc (extension/coccoc-mst). */
export interface ExtResult {
  status: "matched" | "not_found" | "blocked" | "error"; message?: string; taxCode?: string; name?: string;
  representative?: string; address?: string; operatingStatus?: string; phone?: string; sourceURL?: string;
}

let ready = false;
const pending = new Map<string, (r: unknown) => void>();

if (typeof window !== "undefined") {
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.data?.channel !== "bankrm-ext") return;
    if (e.data.type === "ready") ready = true;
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

export async function extensionAvailable(): Promise<boolean> {
  if (ready) return true;
  const r = await call<{ ok: boolean }>("ping", {}, 1500);
  ready = !!r?.ok;
  return ready;
}

/** Tra một MST; tiện ích tự xếp hàng và nghỉ giữa các lượt. Trả null nếu quá 4 phút không phản hồi. */
export const extLookup = (taxCode: string, name: string) => call<ExtResult>("lookup", { taxCode, name }, 240_000);

export const coccocSearchUrl = (taxCode: string) => `https://coccoc.com/search?${new URLSearchParams({ query: taxCode })}`;

export const NO_EXTENSION_MSG =
  "Chưa thấy tiện ích “BankRM CRM – Tra cứu MST”. Hãy cài tiện ích vào Cốc Cốc (hướng dẫn trong thư mục extension/coccoc-mst) và mở CRM bằng Cốc Cốc.";
