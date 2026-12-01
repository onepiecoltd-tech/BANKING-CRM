import { useEffect, useRef, useState } from "react";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { useAuth } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { ErrBox } from "../pages/corp/shared";

export function McpPanel({ publicEndpoint }: { publicEndpoint: boolean }) {
  const { user } = useAuth();
  const preferenceKey = "branch-mcp-url-" + user!.id;
  const [url, setUrl] = useState(() => {
    try {
      const saved = localStorage.getItem(preferenceKey);
      if (saved) return saved;
    } catch {
      /* Browser storage may be disabled. */
    }
    return publicEndpoint ? location.origin + "/api/mcp" : "";
  });
  const [tools, setTools] = useState<Tool[]>([]);
  const [selected, setSelected] = useState("");
  const [args, setArgs] = useState("{}");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const client = useRef<Client | null>(null);
  useEffect(
    () => () => {
      void client.current?.close();
      client.current = null;
    },
    [],
  );
  const tool = tools.find((tool) => tool.name === selected);
  function reset() {
    void client.current?.close();
    client.current = null;
    setTools([]);
    setSelected("");
    setAnswer("");
    setError(null);
    setArgs("{}");
  }
  async function connect() {
    reset();
    setBusy(true);
    const session = new Client({ name: "craftbyte-branch", version: "1.0" });
    client.current = session;
    try {
      const endpoint = new URL(url);
      const local = ["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname);
      if (
        endpoint.username ||
        endpoint.password ||
        endpoint.hash ||
        !(
          endpoint.protocol === "https:" ||
          (endpoint.protocol === "http:" && (local || endpoint.origin === location.origin))
        )
      )
        throw new Error(
          t(
            "Dùng HTTPS hoặc địa chỉ nội bộ cùng nguồn.",
            "Use HTTPS, loopback, or the same origin.",
          ),
        );
      const transport = new StreamableHTTPClientTransport(endpoint, {
        requestInit: { credentials: "omit", referrerPolicy: "no-referrer" },
        reconnectionOptions: {
          maxRetries: 0,
          initialReconnectionDelay: 1000,
          maxReconnectionDelay: 1000,
          reconnectionDelayGrowFactor: 1,
        },
      });
      await session.connect(transport, { timeout: 12000 });
      const found: Tool[] = [];
      const cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await session.listTools({ cursor }, { timeout: 12000 });
        found.push(...page.tools);
        cursor = page.nextCursor;
        if (cursor && (cursors.has(cursor) || cursors.size >= 50))
          throw new Error(
            t(
              "Danh mục công cụ quá lớn hoặc phân trang lỗi.",
              "Tool catalogue exceeds the page limit.",
            ),
          );
        if (cursor) cursors.add(cursor);
      } while (cursor);
      if (client.current === session) {
        try {
          if (endpoint.search) localStorage.removeItem(preferenceKey);
          else localStorage.setItem(preferenceKey, endpoint.href);
        } catch {
          /* The current connection remains usable. */
        }
        setTools(found);
        setSelected(found[0]?.name || "");
      }
    } catch (e) {
      if (client.current === session) {
        reset();
        setError(e as Error);
      }
    } finally {
      setBusy(false);
    }
  }
  async function call() {
    if (!client.current || !tool) return;
    setBusy(true);
    setError(null);
    setAnswer("");
    try {
      const values = JSON.parse(args);
      if (!values || Array.isArray(values) || typeof values !== "object")
        throw new Error(t("Tham số phải là đối tượng JSON.", "Arguments must be a JSON object."));
      const result = await client.current.callTool(
        { name: tool.name, arguments: values },
        undefined,
        { timeout: 30000 },
      );
      const content = Array.isArray(result.content) ? result.content : [];
      const output =
        content
          .map((item) => (item.type === "text" ? item.text : JSON.stringify(item)))
          .join("\n") || JSON.stringify(result.structuredContent ?? result, null, 2);
      if (result.isError) throw new Error(output);
      setAnswer(output);
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="desk-form">
      <h2>{t("Máy chủ MCP tùy chỉnh", "Custom MCP server")}</h2>
      <p>
        {t(
          "Kết nối Streamable HTTP trực tiếp từ trình duyệt, không dùng tài khoản hay API key. Máy chủ ngoài cần cho phép CORS từ địa chỉ CRM.",
          "Connect from the browser over Streamable HTTP without credentials. External servers must allow CORS from the CRM origin.",
        )}
      </p>
      <label>
        URL MCP
        <input
          type="url"
          placeholder="https://example.org/mcp"
          value={url}
          disabled={busy}
          onChange={(e) => {
            reset();
            setUrl(e.target.value);
          }}
        />
      </label>
      <button className="desk-primary" disabled={busy || !url.trim()} onClick={connect}>
        {busy ? t("Đang xử lý…", "Working…") : t("Kết nối & tải công cụ", "Connect and list tools")}
      </button>
      {client.current && !busy && !tools.length && !error && (
        <p>{t("Máy chủ chưa cung cấp công cụ.", "This server provides no tools.")}</p>
      )}
      {tools.length > 0 && (
        <>
          <label>
            {t("Công cụ", "Tool")}
            <select
              value={selected}
              disabled={busy}
              onChange={(e) => {
                setSelected(e.target.value);
                setArgs("{}");
                setAnswer("");
                setError(null);
              }}
            >
              {tools.map((tool) => (
                <option key={tool.name}>{tool.name}</option>
              ))}
            </select>
          </label>
          <p>{tool?.description}</p>
          <details>
            <summary>{t("Cấu trúc tham số", "Argument schema")}</summary>
            <pre>{JSON.stringify(tool?.inputSchema, null, 2)}</pre>
          </details>
          <label>
            {t("Tham số JSON gửi đến máy chủ", "JSON arguments sent to the server")}
            <textarea rows={4} value={args} onChange={(e) => setArgs(e.target.value)} />
          </label>
          <button className="desk-primary" onClick={call} disabled={busy}>
            {t("Chạy công cụ", "Run tool")}
          </button>
        </>
      )}
      <ErrBox error={error} />
      {answer && <pre aria-live="polite">{answer}</pre>}
      <hr />
      <h3>{t("Kết nối ứng dụng AI với CRM", "Connect an AI client to CRM")}</h3>
      {publicEndpoint ? (
        <>
          <p>
            {t(
              "Chọn chế độ No authentication trong client hỗ trợ MCP từ xa. Endpoint cung cấp danh mục và đường dẫn của tám phòng nghiệp vụ.",
              "Select No authentication in a remote MCP client. This endpoint exposes the department directory and workspace routes.",
            )}
          </p>
          <code>{location.origin}/api/mcp</code>
        </>
      ) : (
        <p>
          {t(
            "Quản trị viên có thể bật BRANCH_PUBLIC_MCP=true trên máy chủ để chia sẻ danh mục phòng qua /api/mcp.",
            "Set BRANCH_PUBLIC_MCP=true on the server to share the department directory via /api/mcp.",
          )}
        </p>
      )}
    </div>
  );
}
