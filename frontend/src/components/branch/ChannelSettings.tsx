import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { raw } from "@/lib/corpApiExt";
import { useAuth } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { Btn, ErrBox, Spinner } from "../pages/corp/shared";

export const providerNames = { gmail: "Gmail", outlook: "Outlook", zalo: "Zalo OA" };
export type Provider = keyof typeof providerNames;
export const useChannels = () =>
  useQuery({
    queryKey: ["channels"],
    queryFn: () => raw<Record<Provider, boolean>>("/api/channels"),
  });
type Observation = {status: string; success_at: string | null; error_at: string | null};
type Health = Record<Provider | "telegram", Record<string, Observation>>;

function activity(rows: Record<string, Observation> | undefined, op: string, label: string) {
  const row = rows?.[op];
  const time = (iso: string) => new Date(iso).toLocaleString();
  let state = t("Chưa có ghi nhận", "No observations yet");
  if (row) {
    state = row.status === "reauth" ? t("Kiểm tra quyền kết nối", "Check authorization")
      : row.status !== "ok" ? t("Gặp lỗi", "Failed")
      : (op === "sync" || op === "poll") && row.success_at && Date.now() - Date.parse(row.success_at) > 600000
        ? t("Quá 10 phút chưa cập nhật", "No update for over 10 minutes") : t("Thành công", "Successful");
  }
  return <p className="text-sm">{label} · {state}
    {row?.success_at && <small className="block">{t("Thành công gần nhất", "Last success")} · {time(row.success_at)}</small>}
    {row?.error_at && <small className="block">{t("Lỗi gần nhất", "Last failure")} · {time(row.error_at)}</small>}
  </p>;
}

type Pending = {
  id: number;
  provider: Provider;
  sender: string;
  subject: string;
  preview: string;
  at: string;
};
export function ChannelSettings() {
  const { isAdmin, user } = useAuth(),
    qc = useQueryClient(),
    q = useChannels();
  const health = useQuery({
    queryKey: ["channels", "health", user?.id], enabled: isAdmin,
    queryFn: () => raw<Health>("/api/channels/health"), refetchInterval: 30000,
  });
  const tg = useQuery({
    queryKey: ["telegram", user?.id],
    queryFn: () => raw<{ configured: boolean; linked: boolean; last_digest: string | null; attempt: { day: string; status: string } | null }>("/api/channels/telegram"),
    refetchInterval: 15000,
  });
  const waiting = useQuery({
    queryKey: ["unmatched", user?.id],
    queryFn: () => raw<Pending[]>("/api/channels/unmatched"),
    enabled: isAdmin,
  });
  const [link, setLink] = useState("");
  const pair = useMutation({
    mutationFn: () => raw<{ url: string }>("/api/channels/telegram/link", { method: "POST" }),
    onSuccess: (r) => setLink(r.url),
  });
  const leave = useMutation({
    mutationFn: () => raw("/api/channels/telegram", { method: "DELETE" }),
    onSuccess: () => {
      setLink("");
      qc.invalidateQueries({ queryKey: ["telegram"] });
    },
  });
  const bind = useMutation({
    mutationFn: ({ id, cid }: { id: number; cid: string }) =>
      raw("/api/channels/unmatched/" + id, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customer_id: cid }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["unmatched"] });
      qc.invalidateQueries({ queryKey: ["corp"] });
    },
  });
  return (
    <main className="branch-desk">
      <header className="desk-title">
        <h1>{t("Kênh liên lạc", "Communication channels")}</h1>
      </header>
      <section className="desk-panel space-y-3">
        <h2>Telegram · {t("Nhắc hạn cá nhân", "Personal reminders")}</h2>
        <p>
          {t(
            "Nhận tổng số việc đến hạn và quá hạn lúc 8h theo giờ Việt Nam khi có việc cần xử lý.",
            "Receive due and overdue counts at 08:00 Vietnam time on days with outstanding work.",
          )}
        </p>
        {isAdmin && tg.data?.configured && <>
          {activity(health.data?.telegram, "poll", t("Kiểm tra bot", "Bot polling"))}
          {activity(health.data?.telegram, "digest", t("Gửi nhắc hạn", "Send reminders"))}
        </>}
        {tg.data?.last_digest && <p>{t("Lần nhắc hạn thành công", "Last accepted reminder")} · {tg.data.last_digest}</p>}
        {tg.data?.attempt && tg.data.attempt.status !== "accepted" && <p>{t("Lần nhắc gần nhất", "Last attempt")} · {tg.data.attempt.day} · {
          tg.data.attempt.status === "retry" ? t("Chờ thử lại", "Awaiting retry")
          : tg.data.attempt.status === "failed" ? t("Bị từ chối", "Rejected")
          : t("Chưa xác nhận", "Unconfirmed")
        }</p>}
        {!tg.data && !tg.error ? (
          <Spinner />
        ) : tg.data?.linked ? (
          <Btn onClick={() => leave.mutate()}>{t("Ngắt liên kết", "Disconnect")}</Btn>
        ) : tg.data?.configured ? (
          <>
            <Btn onClick={() => pair.mutate()} disabled={pair.isPending}>
              {t("Tạo liên kết 10 phút", "Create 10-minute link")}
            </Btn>
            {link && (
              <a className="text-primary underline" href={link} target="_blank" rel="noreferrer">
                {t("Mở bot và nhấn Start", "Open bot and press Start")}
              </a>
            )}
          </>
        ) : (
          <p>{t("Chờ cấu hình bot trên VPS", "Awaiting bot configuration")}</p>
        )}
      </section>
      <section className="desk-panel space-y-3">
        <h2>{t("Kênh hội thoại doanh nghiệp", "Corporate conversation channels")}</h2>
        {q.data &&
          (Object.keys(providerNames) as Provider[]).map((p) => (
            <div key={p} className="space-y-1 border-b border-border py-2">
              <strong>{providerNames[p]}</strong>
              <span className="ml-3">
                {q.data[p]
                  ? t("Đã cấu hình trên VPS", "Configured on VPS")
                  : t("Chờ cấp quyền kết nối", "Awaiting authorization")}
              </span>
              {isAdmin && q.data[p] && <>
                {p === "zalo" ? activity(health.data?.[p], "receive", t("Nhận tin", "Inbound"))
                  : activity(health.data?.[p], "sync", t("Đồng bộ hộp thư", "Mailbox sync"))}
                {activity(health.data?.[p], "send", t("Gửi tin", "Outbound"))}
              </>}
            </div>
          ))}
      </section>
      {isAdmin && (
        <section className="desk-panel space-y-3">
          <h2>{t("Tin chờ ghép hồ sơ", "Unmatched messages")}</h2>
          {waiting.data?.length === 0 && (
            <p>{t("Không có tin chờ ghép.", "No messages awaiting matching.")}</p>
          )}
          {waiting.data?.map((m) => (
            <form
              key={m.id}
              className="desk-form border-b border-border pb-3"
              onSubmit={(e) => {
                e.preventDefault();
                bind.mutate({
                  id: m.id,
                  cid: String(new FormData(e.currentTarget).get("cid")).trim(),
                });
              }}
            >
              <strong>
                {providerNames[m.provider]} · {m.sender}
              </strong>
              <p>
                {m.subject} {m.preview}
              </p>
              <label>
                {t("Mã doanh nghiệp đã đối chiếu", "Verified customer ID")}
                <input name="cid" required />
              </label>
              <Btn type="submit" disabled={bind.isPending}>
                {t("Ghép tin và lưu định danh", "Link message and identity")}
              </Btn>
            </form>
          ))}
        </section>
      )}
      <ErrBox
        error={q.error ?? health.error ?? tg.error ?? waiting.error ?? bind.error ?? pair.error ?? leave.error}
      />
    </main>
  );
}
