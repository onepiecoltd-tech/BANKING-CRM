import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Cable, MessageSquare } from "lucide-react";
import { providerNames, readConnections, send, type Provider } from "@/lib/branch";
import { useAuth } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { ErrBox } from "../pages/corp/shared";
import { McpPanel } from "./McpPanel";

export function BranchAI() {
  const [mode, setMode] = useState<"mcp" | "api">("mcp");
  const { user } = useAuth();
  const preferenceKey = "branch-ai-provider-" + user!.id;
  const [provider, setProvider] = useState<Provider>(() => {
    try {
      const saved = localStorage.getItem(preferenceKey);
      if (saved && Object.prototype.hasOwnProperty.call(providerNames, saved))
        return saved as Provider;
    } catch {
      /* Browser storage may be disabled. */
    }
    return "openai";
  });
  const [prompt, setPrompt] = useState("");
  const cfg = useQuery({ queryKey: ["branch-ai"], queryFn: readConnections });
  const ask = useMutation({
    mutationFn: () => send<{ answer: string }>("/ai/ask", "POST", { provider, prompt }),
  });
  const selected = cfg.data?.providers[provider];
  return (
    <div className="branch-desk">
      <header className="desk-title">
        <h1>{t("Kết nối AI", "AI connections")}</h1>
        <p>
          {t(
            "Chọn công cụ MCP hoặc gửi yêu cầu đến một nhà cung cấp AI.",
            "Choose an MCP tool or send a prompt to an AI provider.",
          )}
        </p>
      </header>
      <div className="desk-tabs">
        {(["mcp", "api"] as const).map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
            {m === "mcp" ? <Cable size={17} /> : <MessageSquare size={17} />}{" "}
            {m === "mcp" ? "MCP" : t("API mô hình", "Model API")}
          </button>
        ))}
      </div>
      <ErrBox error={cfg.error} />
      {cfg.isPending && <p>{t("Đang tải kết nối…", "Loading connections…")}</p>}
      {cfg.data && (
        <section className="desk-panel ai-panel">
          {mode === "mcp" ? (
            <McpPanel publicEndpoint={cfg.data.public_mcp} />
          ) : (
            <form
              className="desk-form"
              onSubmit={(e) => {
                e.preventDefault();
                ask.mutate();
              }}
            >
              <h2>{t("Trợ lý chi nhánh", "Branch assistant")}</h2>
              <label>
                {t("Nhà cung cấp", "Provider")}
                <select
                  disabled={ask.isPending}
                  value={provider}
                  onChange={(e) => {
                    setProvider(e.target.value as Provider);
                    try {
                      localStorage.setItem(preferenceKey, e.target.value);
                    } catch {
                      /* Optional preference. */
                    }
                    ask.reset();
                  }}
                >
                  {Object.entries(providerNames).map(([id, label]) => (
                    <option value={id} key={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                {selected?.model} ·{" "}
                {selected?.configured
                  ? t("Đã cấu hình khóa", "Key configured")
                  : t("Chưa cấu hình khóa trên máy chủ", "Server key required")}
              </p>
              <label>
                {t("Nội dung gửi đến nhà cung cấp", "Prompt sent to provider")}
                <textarea
                  value={prompt}
                  required
                  maxLength={6000}
                  rows={5}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={t(
                    "Ví dụ: Soạn chương trình họp giao ban đầu tuần.",
                    "For example, draft a weekly branch meeting agenda.",
                  )}
                />
              </label>
              {!cfg.data.enabled && (
                <p>{t("Quản trị viên đã tắt AI.", "AI is disabled by the administrator.")}</p>
              )}
              <button
                className="desk-primary"
                disabled={
                  !cfg.data.enabled || !selected?.configured || ask.isPending || !prompt.trim()
                }
              >
                {ask.isPending ? t("Đang gửi…", "Sending…") : t("Gửi yêu cầu", "Send prompt")}
              </button>
              <ErrBox error={ask.error} />
              {ask.data && <pre aria-live="polite">{ask.data.answer}</pre>}
            </form>
          )}
        </section>
      )}
    </div>
  );
}
