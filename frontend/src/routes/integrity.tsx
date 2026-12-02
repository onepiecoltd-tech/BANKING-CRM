import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { raw } from "@/lib/corpApiExt";
import { t } from "@/lib/i18n";
import { ErrBox } from "@/components/pages/corp/shared";
export const Route = createFileRoute("/integrity")({ component: History });
type Check = {
  valid: boolean;
  matched: boolean | null;
  height: number;
  digest: string;
  broken_at?: number;
  recent: { at: string; action: string; actor: number; height: number; changes: unknown }[];
};
function History() {
  const { isAdmin } = useAuth();
  const [height, setHeight] = useState(""),
    [hash, setHash] = useState(""),
    [params, setParams] = useState("");
  const [before, setBefore] = useState<number>();
  const query = new URLSearchParams(params);
  if (before) query.set("before", String(before));
  const q = useQuery({
    queryKey: ["branch-history", params, before],
    queryFn: () => raw<Check>("/api/branch/ledger?" + query.toString()),
    enabled: isAdmin,
  });
  if (!isAdmin) return <p>{t("Chỉ dành cho quản trị viên.", "Administrator access required.")}</p>;
  const data = q.data;
  return (
    <div className="branch-desk">
      <header className="desk-title">
        <h1>{t("Đối soát lịch sử thay đổi", "Change history")}</h1>
      </header>
      <section className="desk-panel desk-form">
        <p>
          {t(
            "Đối chiếu chuỗi nhật ký hiện tại với mốc đã lưu riêng. Mỗi mốc gồm số thứ tự và mã SHA-256.",
            "Verify the local journal against an independently saved sequence number and SHA-256 digest.",
          )}
        </p>
        <form
          className="desk-filters"
          onSubmit={(e) => {
            e.preventDefault();
            const p = height || hash ? "?" + new URLSearchParams({ height, checkpoint: hash }) : "";
            setBefore(undefined);
            if (p === params) void q.refetch();
            else setParams(p);
          }}
        >
          <input
            aria-label="Số thứ tự"
            placeholder="Số thứ tự"
            type="number"
            min="1"
            required={!!hash}
            value={height}
            onChange={(e) => setHeight(e.target.value)}
          />
          <input
            aria-label="SHA-256"
            placeholder="SHA-256"
            required={!!height}
            pattern="[a-f0-9]{64}"
            value={hash}
            onChange={(e) => setHash(e.target.value)}
          />
          <button className="desk-primary">{t("Kiểm tra", "Verify")}</button>
        </form>
        <ErrBox error={q.error} />
        {data && (
          <>
            <h2>
              {!data.valid
                ? t("Chuỗi nhật ký bị gián đoạn", "Journal integrity error")
                : data.matched === false
                  ? t("Không khớp mốc đã lưu", "Checkpoint mismatch")
                  : t("Chuỗi nhật ký hợp lệ", "Journal verified")}
            </h2>
            <pre>
              {data.height} · {data.digest}
            </pre>
            {data.valid && data.height > 0 && (
              <a
                className="text-primary"
                download={`crm-audit-${data.height}.json`}
                href={
                  "data:application/json;charset=utf-8," +
                  encodeURIComponent(
                    JSON.stringify({ height: data.height, checkpoint: data.digest }, null, 2),
                  )
                }
              >
                {t("Tải mốc đối chiếu", "Download checkpoint")}
              </a>
            )}
            {data.recent.map((r) => (
              <details key={r.height}>
                <summary>
                  #{r.height} · {r.action} · {new Date(r.at).toLocaleString()} · ID {r.actor}
                </summary>
                <pre>{JSON.stringify(r.changes, null, 2)}</pre>
              </details>
            ))}
            <div className="flex gap-4">
              {before && (
                <button onClick={() => setBefore(undefined)}>{t("Mới nhất", "Latest")}</button>
              )}
              {(data.recent.at(-1)?.height ?? 0) > 1 && (
                <button onClick={() => setBefore(data.recent.at(-1)?.height)}>
                  {t("Xem lịch sử cũ hơn", "Older changes")}
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
