import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { corpX } from "@/lib/corpApiExt";
import { t } from "@/lib/i18n";
import { connectLookup, extLookup, MST_PACKAGE } from "@/lib/mstExtension";
import { Btn } from "./shared";

type Selection = Parameters<typeof corpX.lookupQueue>[0];

export function CustomerLookupBatch({ selection }: { selection?: Selection }) {
  const qc = useQueryClient();
  const stop = useRef(false);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);
  const [needsExtension, setNeedsExtension] = useState(false);
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState({ total: 0, done: 0, updated: 0, skipped: 0, current: "" });

  useEffect(() => () => { stop.current = true; }, []);

  async function start() {
    if (!selection || running) return;
    stop.current = false;
    setRunning(true);
    setFailed(false);
    setNeedsExtension(false);
    let current = "";
    setMessage(t("Đang chuẩn bị danh sách…", "Preparing lookup queue…"));
    setProgress({ total: 0, done: 0, updated: 0, skipped: 0, current: "" });
    try {
      const { items, skipped } = await corpX.lookupQueue(selection);
      const counts = { total: items.length, done: 0, updated: 0, skipped, current: "" };
      setProgress({ ...counts });
      if (!items.length) {
        setMessage(t("Không có khách chưa có đầu mối và có mã số thuế hợp lệ trong vùng chọn.", "No selected customers lack a contact and have a valid tax code."));
        return;
      }
      const ext = await connectLookup().catch((error) => { setNeedsExtension(true); throw error; });
      setMessage("");
      for (const item of items) {
        if (stop.current) break;
        current = `${item.name} · MST ${item.tax_code}`;
        counts.current = current;
        setProgress({ ...counts });
        const result = await extLookup(ext, item.tax_code, item.name);
        if (!result) throw new Error(t("Tiện ích đã hết thời gian phản hồi.", "The lookup extension did not respond before the deadline."));
        const saved = await corpX.lookupSave(item.customer_id, result, true);
        counts.done++;
        if (saved.filled?.length) counts.updated++;
        if (saved.status === "skipped") counts.skipped++;
        setProgress({ ...counts });
        if (result.status === "blocked" || result.status === "error") {
          throw new Error(result.message || t("Tra cứu bị gián đoạn.", "Lookup interrupted."));
        }
      }
      setMessage(stop.current ? t("Đã dừng tra cứu.", "Lookup stopped.") : t("Đã tra cứu xong.", "Lookup complete."));
    } catch (error) {
      setFailed(true);
      setMessage([current, error instanceof Error ? error.message : String(error)].filter(Boolean).join(" · "));
    } finally {
      setRunning(false);
      setProgress((p) => ({ ...p, current: "" }));
      await qc.invalidateQueries({ queryKey: ["corp"] });
    }
  }

  return (
    <>
      {(selection || running) && (
        <Btn kind="primary" disabled={running} onClick={start}>
          <Search size={15} /> {t("Tra cứu", "Look up")}
        </Btn>
      )}
      {running && <Btn onClick={() => { stop.current = true; }}>{t("Dừng sau lượt hiện tại", "Stop after current lookup")}</Btn>}
      {(running || message) && (
        <div className={`basis-full text-sm ${failed ? "text-destructive" : "text-muted-foreground"}`} role={failed ? "alert" : "status"}>
          {progress.total > 0 && (
            <>
              <progress className="mr-2 h-2 w-24 accent-primary" max={progress.total} value={progress.done} />
              {progress.done}/{progress.total} · {t("Đã bổ sung", "Updated")} {progress.updated} ·{" "}
            </>
          )}
          {progress.skipped > 0 && <>{t("Bỏ qua", "Skipped")} {progress.skipped} · </>}
          {running && progress.current ? progress.current : message}
          {needsExtension && <a className="ml-2 underline" href={MST_PACKAGE} download>{t("Tải tiện ích 1.1.8", "Download extension 1.1.8")}</a>}
          {running && progress.current && (
            <p>{t("Đang tìm trên Cốc Cốc và đọc hồ sơ đúng MST trên masothue.com. Mỗi lượt tối đa 90 giây, thêm tối đa 30 giây nếu cần xác minh.",
              "Searching Cốc Cốc for the matching masothue.com profile. Each lookup waits up to 90 seconds, with 30 extra seconds for manual verification.")}</p>
          )}
        </div>
      )}
    </>
  );
}
