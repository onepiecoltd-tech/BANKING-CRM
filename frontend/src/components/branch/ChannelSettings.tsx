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
  const tg = useQuery({
    queryKey: ["telegram", user?.id],
    queryFn: () => raw<{ configured: boolean; linked: boolean }>("/api/channels/telegram"),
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
            <div key={p} className="flex justify-between border-b border-border py-2">
              <strong>{providerNames[p]}</strong>
              <span>
                {q.data[p]
                  ? t("Đã cấu hình trên VPS", "Configured on VPS")
                  : t("Chờ cấp quyền kết nối", "Awaiting authorization")}
              </span>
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
        error={q.error ?? tg.error ?? waiting.error ?? bind.error ?? pair.error ?? leave.error}
      />
    </main>
  );
}
