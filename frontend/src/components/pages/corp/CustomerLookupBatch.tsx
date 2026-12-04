import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { corpX } from "@/lib/corpApiExt";
import { t } from "@/lib/i18n";
import { extensionAvailable, extLookup, NO_EXTENSION_MSG } from "@/lib/mstExtension";
import { Btn } from "./shared";

type Selection = Parameters<typeof corpX.lookupQueue>[0];

export function CustomerLookupBatch({ selection }: { selection?: Selection }) {
  const qc = useQueryClient();
  const stop = useRef(false);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState({ total: 0, done: 0, updated: 0, skipped: 0, current: "" });

  useEffect(() => () => { stop.current = true; }, []);

  async function start() {
    if (!selection || running) return;
    stop.current = false;
    setRunning(true);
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
      if (!(await extensionAvailable())) {
        setMessage(NO_EXTENSION_MSG);
        return;
      }
      setMessage("");
      for (const item of items) {
        if (stop.current) break;
        counts.current = item.name;
        setProgress({ ...counts });
        const result = await extLookup(item.tax_code, item.name);
        if (!result) throw new Error(t("Tiện ích chưa phản hồi sau 30 giây.", "The lookup extension did not respond within 30 seconds."));
        const saved = await corpX.lookupSave(item.customer_id, result, true);
        counts.done++;
        if (saved.filled?.length) counts.updated++;
        if (saved.status === "skipped") counts.skipped++;
        setProgress({ ...counts });
        if (result.status === "blocked") {
          setMessage(result.message || t("Nguồn tra cứu đã chặn truy cập.", "The lookup source blocked access."));
          return;
        }
      }
      setMessage(stop.current ? t("Đã dừng tra cứu.", "Lookup stopped.") : t("Đã tra cứu xong.", "Lookup complete."));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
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
        <div className="basis-full text-xs text-muted-foreground" role="status">
          {progress.total > 0 && (
            <>
              <progress className="mr-2 h-2 w-24 accent-primary" max={progress.total} value={progress.done} />
              {progress.done}/{progress.total} · {t("Đã bổ sung", "Updated")} {progress.updated} ·{" "}
            </>
          )}
          {progress.skipped > 0 && <>{t("Bỏ qua", "Skipped")} {progress.skipped} · </>}
          {progress.current || message}
          {running && progress.current && (
            <p>{t("Nếu masothue.com yêu cầu xác minh, hãy hoàn tất trên tab tra cứu. Mỗi lượt chờ tối đa 30 giây.",
              "If masothue.com asks for verification, complete it in the lookup tab. Each lookup waits up to 30 seconds.")}</p>
          )}
        </div>
      )}
    </>
  );
}
