import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { raw } from "@/lib/corpApiExt";
import { t } from "@/lib/i18n";
import { providerNames, useChannels, type Provider } from "../../branch/ChannelSettings";
import { Btn, ErrBox } from "./shared";

type Receipt = { id: number; provider: Provider; status: string; at: string };
const statusLabels: Record<string, [string, string]> = {
  pending: ["Đang đối chiếu", "Pending"],
  accepted: ["Kênh đã tiếp nhận", "Accepted by channel"],
  unknown: ["Chưa xác định kết quả gửi", "Unconfirmed delivery"],
  failed: ["Kênh từ chối gửi", "Rejected by channel"],
  received: ["Đã nhận", "Received"],
};
function requestId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
export function ChannelComposer({
  cid,
  email,
  campaign,
  blocked,
}: {
  cid: string;
  email?: string;
  campaign?: number;
  blocked: boolean;
}) {
  const q = useChannels(),
    qc = useQueryClient();
  const rs = useQuery({
    queryKey: ["corp", "deliveries", cid],
    queryFn: () =>
      raw<Receipt[]>("/api/channels/customers/" + encodeURIComponent(cid) + "/deliveries"),
  });
  const [request, setRequest] = useState(requestId);
  const [editing, setEditing] = useState(false);
  const [provider, setProvider] = useState<Provider>("gmail");
  const send = useMutation({
    mutationFn: (form: FormData) =>
      raw<Receipt>("/api/channels/customers/" + encodeURIComponent(cid) + "/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          body: form.get("body"),
          subject: form.get("subject") ?? "",
          request_id: request,
          campaign_id: campaign,
        }),
      }),
    onSuccess: (r) => {
      setEditing(false);
      setRequest(requestId());
      qc.invalidateQueries({ queryKey: ["corp"] });
    },
  });
  const available = (Object.keys(providerNames) as Provider[]).filter((p) => q.data?.[p]);
  return (
    <section className="p-4 border-t border-border space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{t("Gửi qua kênh kết nối", "Send via connected channel")}</strong>
        {available.length ? (
          <Btn
            disabled={blocked || send.isPending}
            onClick={() => {
              setEditing(!editing);
              if (!editing) setProvider(available[0]);
            }}
          >
            {t("Soạn tin gửi", "Compose")}
          </Btn>
        ) : (
          <Link className="text-sm text-primary underline" to="/channels">
            {t("Cài đặt kênh", "Channel settings")}
          </Link>
        )}
      </div>
      {editing && (
        <form
          className="desk-form"
          onSubmit={(e) => {
            e.preventDefault();
            send.mutate(new FormData(e.currentTarget));
          }}
        >
          <label>
            {t("Kênh gửi", "Provider")}
            <select value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
              {available.map((p) => (
                <option key={p} value={p}>
                  {providerNames[p]}
                </option>
              ))}
            </select>
          </label>
          {provider !== "zalo" && (
            <>
              <p>
                {t("Người nhận", "Recipient")} · {email || "—"}
              </p>
              <label>
                {t("Tiêu đề", "Subject")}
                <input name="subject" required maxLength={200} />
              </label>
            </>
          )}
          <label>
            {t("Nội dung gửi đến khách", "Message to customer")}
            <textarea name="body" maxLength={2000} required />
          </label>
          <Btn
            type="submit"
            kind="primary"
            disabled={blocked || send.isPending || (provider !== "zalo" && !email)}
          >
            {t("Gửi đến khách qua", "Send to customer via")} {providerNames[provider]}
          </Btn>
        </form>
      )}
      {rs.data
        ?.filter((r) => ["unknown", "pending", "failed"].includes(r.status))
        .slice(0, 5)
        .map((r) => (
          <p key={r.id} className="text-sm">
            {r.at.slice(0, 10)} · {providerNames[r.provider]} · {t(...statusLabels[r.status])}
          </p>
        ))}
      {send.data && (
        <p role="status" className="text-sm">
          {providerNames[send.data.provider]} · {t(...statusLabels[send.data.status])}
        </p>
      )}
      <ErrBox error={q.error ?? rs.error ?? send.error} />
    </section>
  );
}
