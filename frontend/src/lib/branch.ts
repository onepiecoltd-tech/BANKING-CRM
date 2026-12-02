import { raw } from "./corpApiExt";
export type TaskStatus = "todo" | "doing" | "done";
export interface Department {
  code: string;
  name: string;
  english: string;
  path: string;
}
export interface CustomerRef {kind:"retail"|"corporate"; id:string; name?:string}
export interface TaskForm {
  customer?: CustomerRef | null;
  title: string;
  department: string;
  owner_id: number;
  due: string;
}
export interface Task extends TaskForm {
  id: number;
  status: TaskStatus;
  version: number;
}
export interface Branch {
  name: string;
  departments: Department[];
  owners: { id: number; name: string; active: boolean }[];
  tasks: Task[];
}
export type Provider = "openai" | "anthropic" | "gemini";
export interface Connections {
  enabled: boolean;
  public_mcp: boolean;
  providers: Record<Provider, { configured: boolean; model: string }>;
}
export const readBranch = () => raw<Branch>("/api/branch");
export const readConnections = () => raw<Connections>("/api/branch/ai");
export function send<T>(path: string, method: "POST" | "PATCH", body: unknown) {
  return raw<T>("/api/branch" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export const providerNames = {
  openai: "OpenAI (ChatGPT)",
  anthropic: "Anthropic (Claude)",
  gemini: "Google (Gemini)",
};
