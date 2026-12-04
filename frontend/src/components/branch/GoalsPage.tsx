import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { milestones } from "../pages/corp/CampaignResults";
import type { OutcomeKind } from "@/lib/corpApiExt";
import { Plus, Target } from "lucide-react";
import { raw } from "@/lib/corpApiExt";
import { send, type Branch } from "@/lib/branch";
import { useAuth } from "@/lib/auth";
import { dateKey } from "@/lib/deadlines";
import { t, getLang } from "@/lib/i18n";
import { Btn, ErrBox, Modal, Spinner, inputCls } from "../pages/corp/shared";

type Kind = "KPI" | "OKR";
type Metric = { source?: OutcomeKind | null; evidence?: {id:number; name:string|null; customer_id:string|null; occurred:string; reference:string|null}[]; name: string; unit: string; baseline: number; target: number; actual: number };
type Goal = {
  id: number; version: number; kind: Kind; title: string; owner_id: number;
  department: string; start: string; due: string; metrics: Metric[];
};
type Workspace = Pick<Branch, "departments" | "owners"> & { goals: Goal[] };
const newMetric = () => ({ source:"", name: "", unit: "", baseline: "0", target: "" });
const progress = (m: Metric) => (m.actual - m.baseline) / (m.target - m.baseline);
const locale = () => getLang() === "vi" ? "vi-VN" : "en-GB";
const displayDate = (s: string) => new Date(s + "T12:00:00").toLocaleDateString(locale());
const displayNumber = (n: number) => n.toLocaleString(locale(), { maximumFractionDigits: 8 });
const field = inputCls + " w-full";
function businessDays(from: string, to: string) {
  const start = new Date(from + "T00:00:00Z");
  const days = Math.max(0, 1 + Math.round((Date.parse(to + "T00:00:00Z") - start.getTime()) / 86400000));
  let total = 5 * Math.floor(days / 7);
  for (let i = 0; i < days % 7; i++) {
    const day = (start.getUTCDay() + i) % 7;
    if (day !== 0 && day !== 6) total++;
  }
  return total;
}
function status(goal: Goal, today: string) {
  if (goal.metrics.every((m) => progress(m) >= 1)) return "done";
  if (goal.due < today) return "late";
  return goal.start > today ? "planned" : "active";
}
function statusLabel(value: string) {
  if (value === "done") return t("Đã đạt", "Achieved");
  if (value === "late") return t("Quá hạn", "Overdue");
  if (value === "planned") return t("Chưa đến kỳ", "Upcoming");
  return t("Đang thực hiện", "In progress");
}

export function GoalsPage() {
  const { user, isAdmin } = useAuth();
  const [editing, setEditing] = useState<Goal | "new" | null>(null);
  const [department, setDepartment] = useState("");
  const [kind, setKind] = useState("");
  const [stage, setStage] = useState("");
  const result = useQuery({
    queryKey: ["goals", user?.id],
    queryFn: () => raw<Workspace>("/api/branch/goals"),
  });
  if (!result.data) return result.error ? <ErrBox error={result.error} /> : <Spinner />;
  const data = result.data;
  const today = dateKey();
  const filtered = data.goals.filter((g) => (!department || g.department === department) && (!kind || g.kind === kind));
  const rows = filtered.filter((g) => !stage || status(g, today) === stage);
  return (
    <main className="branch-desk">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="desk-title"><h1>{t("Phân giao KPI/OKR", "KPI & OKR assignments")}</h1></div>
        {isAdmin && <Btn kind="primary" onClick={() => setEditing("new")}><Plus size={16} />{t("Giao chỉ tiêu", "Assign a goal")}</Btn>}
      </header>
      <div className="deadline-grid">
        {["", "active", "late", "done"].map((s) => (
          <button key={s} className={'deadline-card text-left ' + (stage === s ? "ring-1 ring-primary" : "")}
            aria-pressed={stage === s} onClick={() => setStage(stage === s ? "" : s)}>
            <span>{s ? statusLabel(s) : t("Tổng chỉ tiêu", "All goals")}</span>
            <strong>{s ? filtered.filter((g) => status(g, today) === s).length : filtered.length}</strong>
          </button>
        ))}
      </div>
      <section className="desk-panel space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <select className={inputCls} aria-label={t("Loại chỉ tiêu", "Goal type")} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">{t("KPI và OKR", "KPIs and OKRs")}</option><option>KPI</option><option>OKR</option>
          </select>
          <select className={inputCls} aria-label={t("Lọc phòng ban", "Filter department")} value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">{t("Tất cả phòng ban", "All departments")}</option>
            {data.departments.map((d) => <option value={d.code} key={d.code}>{t(d.name, d.english)}</option>)}
          </select>
        </div>
        {!rows.length && <p className="desk-empty">{t("Chưa có chỉ tiêu trong danh sách này.", "No goals in this view.")}</p>}
        {rows.map((g) => {
          const dept = data.departments.find((d) => d.code === g.department);
          const state = status(g, today);
          return (
            <article key={g.id} className="space-y-3 rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs font-medium"><Target size={15} />{g.kind} · <span className={state === "late" ? "text-destructive" : ""}>{statusLabel(state)}</span></div>
                  <h2 className="mt-1 break-words font-semibold">{g.title}</h2>
                  <p className="text-sm text-muted-foreground">{dept && t(dept.name, dept.english)} · {data.owners.find((o) => o.id === g.owner_id)?.name} · {displayDate(g.start)} – {displayDate(g.due)}</p>
                </div>
                {g.metrics.some(m => !m.source) && <Btn onClick={() => setEditing(g)}>{t("Cập nhật kết quả", "Update results")}</Btn>}
              </div>
              {g.metrics.map((m, i) => {
                const pct = progress(m) * 100;
                const left = Math.max(0, (m.target - m.actual) * Math.sign(m.target-m.baseline));
                const days = businessDays(g.start > today ? g.start : today, g.due);
                return (
                  <div className="border-t border-border pt-2 text-sm" key={i}>
                    <div className="flex flex-wrap justify-between gap-2"><strong>{m.name}</strong>
                      <span>{displayNumber(m.actual)} / {displayNumber(m.target)} {m.unit}</span></div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>{t("Đầu kỳ", "Baseline")} {displayNumber(m.baseline)} {m.unit}</span>
                      <progress max={100} value={Math.max(0, Math.min(100, pct))} aria-label={m.name} className="h-2 w-24 accent-primary" />
                      {displayNumber(Math.trunc(pct * 10) / 10)}%
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">{t("Còn thiếu","Remaining")} {displayNumber(left)} {m.unit}
                      {days > 0 && left > 0 && <> · {t("Cần bình quân","Daily pace")} {displayNumber(Math.ceil(left/days*100)/100)} {m.unit}/{t("ngày làm việc (T2–T6)","weekday (Mon–Fri)")}</>}</div>
                    {m.source && <details className="mt-2"><summary className="cursor-pointer text-primary">{t("Hồ sơ ghi nhận","Supporting records")} ({m.evidence?.length ?? 0}) · {t(...milestones[m.source])}</summary>
                      {m.evidence?.map(e => <p key={e.id} className="py-1 text-xs">{e.occurred} · {e.customer_id ? <Link className="underline" to="/corp/customers" search={{open:e.customer_id}}>{e.name}</Link> : t("Đã chuyển danh mục","Reassigned record")} {e.reference}</p>)}</details>}
                  </div>
                );
              })}
            </article>
          );
        })}
      </section>
      {editing === "new" && isAdmin && <AssignGoal data={data} close={() => setEditing(null)} />}
      {editing && editing !== "new" && <UpdateGoal key={editing.id} goal={editing} close={() => setEditing(null)} />}
    </main>
  );
}

function AssignGoal({ data, close }: { data: Workspace; close: () => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<Kind>("KPI");
  const [metrics, setMetrics] = useState([newMetric()]);
  const [start, setStart] = useState(dateKey());
  const save = useMutation({
    mutationFn: (body: unknown) => send("/goals", "POST", body),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["goals"] }); close(); },
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const title = String(form.get("title")).trim();
    const items = (kind === "KPI" ? metrics.slice(0, 1) : metrics).map((m) => ({
      name: kind === "KPI" ? title : m.name.trim(), unit: m.unit.trim(),
      source: m.source || null, baseline: m.source ? 0 : Number(m.baseline), target: Number(m.target),
    }));
    save.mutate({ title, kind, department: form.get("department"), owner_id: Number(form.get("owner")),
      start, due: form.get("due"), metrics: items });
  }
  function change(i: number, key: keyof ReturnType<typeof newMetric>, value: string) {
    setMetrics((items) => items.map((m, n) => n === i ? { ...m, [key]: value } : m));
  }
  return (
    <Modal title={t("Giao chỉ tiêu", "Assign a goal")} onClose={close} wide>
      <form className="desk-form" onSubmit={submit}>
        <label>{t("Loại chỉ tiêu", "Goal type")}<select value={kind} onChange={(e) => setKind(e.target.value as Kind)}><option>KPI</option><option>OKR</option></select></label>
        <label>{kind === "KPI" ? t("Tên chỉ số KPI", "KPI name") : t("Mục tiêu OKR", "Objective")}<input name="title" required maxLength={180} /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>{t("Phòng ban", "Department")}<select required name="department" defaultValue=""><option disabled value="">{t("Chọn phòng", "Select department")}</option>{data.departments.map((d) => <option key={d.code} value={d.code}>{t(d.name, d.english)}</option>)}</select></label>
          <label>{t("Người phụ trách", "Owner")}<select required name="owner" defaultValue=""><option disabled value="">{t("Chọn người nhận", "Select owner")}</option>{data.owners.filter((o) => o.active).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <label>{t("Bắt đầu kỳ đo", "Period start")}<input type="date" required value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label>{t("Hạn hoàn thành", "Deadline")}<input name="due" type="date" required min={start} /></label>
        </div>
        {(kind === "KPI" ? metrics.slice(0, 1) : metrics).map((m, i) => (
          <fieldset key={i} className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-3">
            {kind === "OKR" && <label className="sm:col-span-3">{t("Kết quả then chốt", "Key result")} {i + 1}
              <input required maxLength={180} value={m.name} onChange={(e) => change(i, "name", e.target.value)} /></label>}
            <label className="sm:col-span-3">{t("Nguồn kết quả","Result source")}<select value={m.source} onChange={e => setMetrics(items => items.map((row,n)=> n === i ? {...row,source:e.target.value,baseline:e.target.value?"0":row.baseline,unit:e.target.value?t("lượt DN trong chiến dịch","campaign companies"):row.unit} : row))}>
              <option value="">{t("Nhập kết quả thủ công","Manual check-in")}</option>{Object.entries(milestones).map(([k, label])=><option key={k} value={k}>{t("Chiến dịch KHDN","Corporate campaign")} · {t(...label)}</option>)}</select></label>
            <label>{t("Đơn vị", "Unit")}<input required readOnly={!!m.source} maxLength={40} value={m.unit} onChange={(e) => change(i, "unit", e.target.value)} /></label>
            <label>{t("Số đầu kỳ", "Baseline")}<input type="number" step="any" required readOnly={!!m.source} value={m.baseline} onChange={(e) => change(i, "baseline", e.target.value)} /></label>
            <label>{t("Mức cần đạt", "Target")}<input type="number" step={m.source ? "1" : "any"} min={m.source ? 1 : undefined} required value={m.target} onChange={(e) => change(i, "target", e.target.value)} /></label>
            {m.target !== "" && m.baseline !== "" && Number(m.target) === Number(m.baseline) && <small className="sm:col-span-3 text-destructive">{t("Mức cần đạt phải khác số đầu kỳ.", "Target must differ from baseline.")}</small>}
            {kind === "OKR" && metrics.length > 1 && <Btn onClick={() => setMetrics(metrics.filter((_, n) => n !== i))}>{t("Bỏ kết quả này", "Remove key result")}</Btn>}
          </fieldset>
        ))}
        {kind === "OKR" && metrics.length < 10 && <Btn onClick={() => setMetrics([...metrics, newMetric()])}><Plus size={14} />{t("Thêm kết quả then chốt", "Add key result")}</Btn>}
        <ErrBox error={save.error} />
        <Btn type="submit" kind="primary" disabled={save.isPending}>{t("Giao chỉ tiêu", "Assign goal")}</Btn>
      </form>
    </Modal>
  );
}

function UpdateGoal({ goal, close }: { goal: Goal; close: () => void }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (actuals: number[]) => send("/goals/" + goal.id, "PATCH", { version: goal.version, actuals }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["goals"] }); close(); },
    onError: () => qc.invalidateQueries({ queryKey: ["goals"] }),
  });
  return (
    <Modal title={goal.title} onClose={close}>
      <form className="desk-form" onSubmit={(e) => {
        e.preventDefault();
        save.mutate(new FormData(e.currentTarget).getAll("actual").map(Number));
      }}>
        {goal.metrics.map((m, i) => <label key={i}>{m.name} · {t("Thực hiện", "Actual")} ({m.unit})
          <input className={field} name="actual" type="number" step="any" required readOnly={!!m.source} defaultValue={m.actual} /></label>)}
        <ErrBox error={save.error} />
        <Btn type="submit" kind="primary" disabled={save.isPending}>{t("Lưu kết quả", "Save results")}</Btn>
      </form>
    </Modal>
  );
}
