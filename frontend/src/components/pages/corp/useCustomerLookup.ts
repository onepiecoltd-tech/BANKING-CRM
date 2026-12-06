import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { corpX } from "@/lib/corpApiExt";
import { connectLookup, extLookup } from "@/lib/mstExtension";
import { t } from "@/lib/i18n";

export function useCustomerLookup(filters: Record<string, string>, sort: string) {
  const qc = useQueryClient();
  const active = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  const [needsExtension, setNeedsExtension] = useState(false);

  useEffect(() => {
    const stop = () => { active.current?.abort(); active.current = null; };
    window.addEventListener("pagehide", stop);
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) { setRunning(false); setMessage(""); }
    };
    window.addEventListener("pageshow", restored);
    return () => {
      stop();
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", restored);
    };
  }, []);

  async function start(id: string) {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setRunning(true);
    setNeedsExtension(false);
    setMessage(t("Đang chuẩn bị tra cứu…", "Preparing lookup…"));
    let current = "";
    try {
      const ext = await connectLookup().catch(error => {
        if (!signal.aborted) setNeedsExtension(true);
        throw error;
      });
      if (signal.aborted) return;
      const { items } = await corpX.lookupQueue({ filters, sort, start_id: id });
      let savedCount = 0;
      let missed = 0;
      let lastMiss = "";
      for (const [index, item] of items.entries()) {
        if (signal.aborted) return;
        current = item.name + " · MST " + item.tax_code;
        setMessage(`${index + 1}/${items.length} · ${current} · ${t("Đã lưu", "Saved")} ${savedCount} · ${t("Chưa khớp", "Unmatched")} ${missed}` + lastMiss);
        const r = await extLookup(ext, item.tax_code, item.name, signal);
        if (signal.aborted) return;
        if (!r) {
          missed++;
          lastMiss = ` · MST ${item.tax_code} · ${t("Tiện ích hết thời gian phản hồi", "Extension timed out")}`;
          continue;
        }
        if (r.status === "blocked") throw new Error(r.message);
        if (r.status !== "matched") {
          missed++;
          lastMiss = ` · ${t("Lượt chưa lấy được", "Unsuccessful lookup")} ${item.tax_code}: ${r.message || r.status}`;
          continue;
        }
        if (r.taxCode !== item.tax_code) throw new Error(t("MST trả về khác MST đang tra.", "Tax code mismatch."));
        const saved = await corpX.lookupSave(item.customer_id, r, false, signal);
        if (signal.aborted) return;
        if (saved.status === "blocked") throw new Error(saved.message || t("Trang nguồn từ chối truy cập.", "Access denied by source."));
        if (saved.status === "matched") {
          savedCount++;
          qc.setQueryData(["corp", "lookup", item.customer_id], saved);
          void qc.invalidateQueries({ queryKey: ["corp", "customer", item.customer_id], exact: true });
        } else { missed++; }
      }
      if (!signal.aborted) setMessage(t(
        `Đã tra xong · Đã lưu ${savedCount} · Chưa lấy được hồ sơ ${missed}.`,
        `Lookup complete · Saved ${savedCount} · No profile imported ${missed}.`) + lastMiss);
    } catch (error) {
      if (!signal.aborted) setMessage([current, error instanceof Error ? error.message : String(error)].filter(Boolean).join(" · "));
    } finally {
      if (!signal.aborted) { active.current = null; setRunning(false); }
      void qc.invalidateQueries({ queryKey: ["customers"] });
      void qc.invalidateQueries({ queryKey: ["corp", "customers"] });
      void qc.invalidateQueries({ queryKey: ["corp", "meta"] });
    }
  }
  return { start, running, message, needsExtension };
}

export type CustomerLookup = ReturnType<typeof useCustomerLookup>;
