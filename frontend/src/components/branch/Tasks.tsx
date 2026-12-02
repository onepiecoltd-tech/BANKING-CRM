import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ClipboardList, Pencil, Plus, Search } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { raw } from "@/lib/corpApiExt";
import { useAuth } from "@/lib/auth";
import {
  send,
  type Branch,
  type Task,
  type TaskForm,
  type TaskStatus,
  type CustomerRef,
} from "@/lib/branch";
import { getLang, t } from "@/lib/i18n";
import { dateKey, daysUntil, withinDeadline, type DeadlineFilter } from "@/lib/deadlines";
import { deadlineNames } from "./DeadlineOverview";
import { ErrBox, Modal } from "../pages/corp/shared";

const states = {
  todo: ["Chờ xử lý", "To do"],
  doing: ["Đang làm", "In progress"],
  done: ["Hoàn thành", "Done"],
} as const;
function TaskEditor({
  data,
  task,
  department,
  presetTitle,
  close,
}: {
  data: Branch;
  task?: Task;
  department: string;
  presetTitle: string;
  close: () => void;
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [form, setForm] = useState<TaskForm>(
    task
      ? {
          title: task.title,
          department: task.department,
          owner_id: task.owner_id,
          due: task.due,
          customer: task.customer ?? undefined,
        }
      : {
          title: presetTitle,
          department: department || data.departments[0].code,
          owner_id: user!.id,
          due: dateKey(),
        },
  );
  const [kind, setKind] = useState<CustomerRef["kind"]>(
    task?.customer?.kind ?? (department === "khcn" ? "retail" : "corporate"),
  );
  const [search, setSearch] = useState("");
  const hits = useQuery({
    queryKey: ["customer-link-options", kind, search],
    queryFn: () =>
      raw<CustomerRef[]>(
        "/api/branch/customer-options?" + new URLSearchParams({ kind, q: search.trim() }),
      ),
    enabled: search.trim().length >= 2,
  });
  const save = useMutation({
    mutationFn: () =>
      task
        ? send("/tasks/" + task.id, "PATCH", { ...form, version: task.version })
        : send("/tasks", "POST", form),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["branch"] });
      close();
    },
    onError: () => qc.invalidateQueries({ queryKey: ["branch"] }),
  });
  return (
    <Modal
      title={task ? t("Sửa công việc", "Edit task") : t("Tạo công việc", "New task")}
      onClose={close}
    >
      <form
        className="desk-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <label>
          {t("Nội dung công việc", "Task title")}
          <input
            autoFocus
            required
            minLength={2}
            maxLength={180}
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
        </label>
        <label>
          {t("Phòng nghiệp vụ", "Department")}
          <select
            value={form.department}
            onChange={(e) => setForm({ ...form, department: e.target.value })}
          >
            {data.departments.map((d) => (
              <option key={d.code} value={d.code}>
                {t(d.name, d.english)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Người phụ trách", "Assignee")}
          <select
            value={form.owner_id}
            onChange={(e) => setForm({ ...form, owner_id: Number(e.target.value) })}
          >
            {data.owners
              .filter((o) => o.active || o.id === form.owner_id)
              .map((o) => (
                <option key={o.id} value={o.id} disabled={!o.active}>
                  {o.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          {t("Hạn xử lý", "Due date")}
          <input
            required
            type="date"
            value={form.due}
            onChange={(e) => setForm({ ...form, due: e.target.value })}
          />
        </label>
        <fieldset className="desk-form">
          <legend>{t("Hồ sơ liên quan", "Related customer")}</legend>
          {form.customer ? (
            <div>
              {form.customer.name || form.customer.id} · {form.customer.id}{" "}
              <button type="button" onClick={() => setForm({ ...form, customer: null })}>
                {t("Bỏ liên kết", "Unlink")}
              </button>
            </div>
          ) : (
            <>
              <select
                aria-label={t("Loại hồ sơ", "Customer type")}
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as CustomerRef["kind"]);
                  setSearch("");
                }}
              >
                <option value="retail">{t("Cá nhân", "Retail")}</option>
                <option value="corporate">{t("Doanh nghiệp", "Corporate")}</option>
              </select>
              <input
                aria-label={t("Tìm hồ sơ", "Find customer")}
                placeholder={t(
                  "Tìm theo tên hoặc mã (từ 2 ký tự)",
                  "Search name or ID (2+ characters)",
                )}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <ErrBox error={hits.error} />
              {search.trim().length >= 2 &&
                hits.data?.map((r) => (
                  <button
                    type="button"
                    key={r.id}
                    className="text-left"
                    onClick={() => {
                      setForm({ ...form, customer: r });
                      setSearch("");
                    }}
                  >
                    {r.name} · {r.id}
                  </button>
                ))}
            </>
          )}
        </fieldset>
        <ErrBox error={save.error} />
        <button className="desk-primary" disabled={save.isPending || form.title.trim().length < 2}>
          {t("Lưu công việc", "Save task")}
        </button>
      </form>
    </Modal>
  );
}

export function Tasks({
  data,
  department,
  setDepartment,
  lockedDepartment = false,
  templates = [],
  deadline,
  setDeadline,
  reference,
}: {
  data: Branch;
  department: string;
  setDepartment: (d: string) => void;
  lockedDepartment?: boolean;
  templates?: readonly string[];
  deadline: DeadlineFilter;
  setDeadline: (f: DeadlineFilter) => void;
  reference: string;
}) {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<Task | "new" | null>(null);
  const [preset, setPreset] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const owners = new Map(data.owners.map((owner) => [owner.id, owner]));
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const update = useMutation({
    mutationFn: ({ task, status }: { task: Task; status: TaskStatus }) =>
      send("/tasks/" + task.id + "/status", "PATCH", { status, version: task.version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["branch"] }),
  });
  const term = query.trim().toLocaleLowerCase();
  const rows = data.tasks.filter(
    (w) =>
      withinDeadline(w, deadline, reference, !owners.get(w.owner_id)?.active) &&
      (!department || w.department === department) &&
      (!ownerId || String(w.owner_id) === ownerId) &&
      (!status || w.status === status) &&
      [w.title, w.customer?.name, w.customer?.id].some((value) => value?.toLocaleLowerCase().includes(term)),
  );
  const reviewClear = deadline === "attention" && !term && !ownerId && !status;
  return (
    <section id="branch-work" className="desk-panel">
      <div className="desk-panel-head">
        <h2>{t("Bảng công việc", "Work board")}</h2>
        <button
          className="desk-primary"
          onClick={() => {
            setPreset("");
            setEdit("new");
          }}
        >
          <Plus size={16} />
          {t("Tạo công việc", "New task")}
        </button>
      </div>
      {deadline === "attention" && (
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Giao ban hôm nay gồm việc quá hạn, đến hạn hôm nay và việc cần giao lại. Hạn cũ nhất hiển thị trước.",
            "Daily review includes overdue tasks, tasks due today and tasks needing reassignment. Earliest deadlines appear first.")}
        </p>
      )}
      {!!templates.length && (
        <div className="desk-filters">
          {templates.map((name) => (
            <button
              key={name}
              className="rounded-lg border border-border px-3 py-2 text-sm"
              onClick={() => {
                setPreset(name);
                setEdit("new");
              }}
            >
              <Plus size={14} className="inline" /> {name}
            </button>
          ))}
        </div>
      )}
      <div className="desk-filters">
        <label className="desk-search">
          <Search size={16} />
          <input
            aria-label={t("Tìm công việc", "Find task")}
            placeholder={t("Tên việc, tên hoặc mã khách hàng…", "Task, customer name or ID…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {data.owners.length > 1 && (
          <select aria-label={t("Lọc người phụ trách", "Filter assignee")} value={ownerId}
            onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">{t("Tất cả người phụ trách", "All assignees")}</option>
            {data.owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
          </select>
        )}
        {!lockedDepartment && (
          <select
            aria-label={t("Lọc phòng", "Filter department")}
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
          >
            <option value="">{t("Tất cả phòng", "All departments")}</option>
            {data.departments.map((d) => (
              <option key={d.code} value={d.code}>
                {t(d.name, d.english)}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label={t("Lọc tiến độ", "Filter status")}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t("Mọi trạng thái", "All statuses")}</option>
          {Object.entries(states).map(([k, v]) => (
            <option key={k} value={k}>
              {t(v[0], v[1])}
            </option>
          ))}
        </select>
      </div>
      <div className="deadline-selection">
        <label>
          {t("Hạn xử lý", "Deadline")}{" "}
          <select value={deadline} onChange={(e) => setDeadline(e.target.value as DeadlineFilter)}>
            {Object.entries(deadlineNames).map(([id, v]) => (
              <option key={id} value={id}>
                {t(v[0], v[1])}
              </option>
            ))}
          </select>
        </label>
        <span>
          {rows.length} / {data.tasks.length} {t("công việc", "tasks")}
        </span>
      </div>
      <ErrBox error={update.error} />
      {rows.length ? (
        <ul className="desk-task-list">
          {rows.map((w) => {
            const d = data.departments.find((d) => d.code === w.department)!;
            const days = daysUntil(w.due, reference);
            return (
              <li key={w.id}>
                <span className={"task-marker " + w.status} />
                <div className="task-detail">
                  <strong>{w.title}</strong>
                  {w.customer && (
                    <Link
                      to={w.customer.kind === "retail" ? "/customers" : "/corp/customers"}
                      search={{ open: w.customer.id }}
                      className="dept-link"
                    >
                      {w.customer.name} · {w.customer.id}
                    </Link>
                  )}
                  <small>
                    {t(d.name, d.english)} · {owners.get(w.owner_id)?.name ?? "#" + w.owner_id}
                  </small>
                  {w.status !== "done" && !owners.get(w.owner_id)?.active && (
                    <strong className="text-sm text-destructive">{t("Cần giao lại người phụ trách", "Reassignment needed")}</strong>
                  )}
                </div>
                <span className={days < 0 && w.status !== "done" ? "due late" : "due"}>
                  {w.status !== "done" && (
                    <strong>
                      {days < 0
                        ? t("Trễ " + -days + " ngày", -days + " days late")
                        : days === 0
                          ? t("Hôm nay", "Today")
                          : t("Còn " + days + " ngày", days + " days left")}
                    </strong>
                  )}
                  <CalendarDays size={14} />
                  {new Date(w.due + "T12:00:00").toLocaleDateString(
                    getLang() === "vi" ? "vi-VN" : "en-GB",
                  )}
                </span>
                <select
                  aria-label={t("Tiến độ", "Status") + " · " + w.title}
                  value={w.status}
                  disabled={update.isPending}
                  onChange={(e) => update.mutate({ task: w, status: e.target.value as TaskStatus })}
                >
                  {Object.entries(states).map(([k, v]) => (
                    <option key={k} value={k}>
                      {t(v[0], v[1])}
                    </option>
                  ))}
                </select>
                <button aria-label={t("Sửa", "Edit") + " · " + w.title} onClick={() => setEdit(w)}>
                  <Pencil size={16} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="desk-empty">
          <ClipboardList size={24} />
          <p>
            {data.tasks.length
              ? reviewClear
                ? t("Hiện không có việc cần xử lý trong giao ban.", "No tasks currently need daily review.")
                : t("Không có công việc khớp bộ lọc.", "No matching tasks.")
              : t(
                  "Chưa có công việc. Tạo việc đầu tiên để bắt đầu theo dõi.",
                  "Create the first task to start tracking work.",
                )}
          </p>
          {data.tasks.length > 0 && reviewClear && (
            <button className="dept-link" onClick={() => setDeadline("all")}>
              {t("Xem tất cả công việc", "View all tasks")}
            </button>
          )}
        </div>
      )}
      {edit && (
        <TaskEditor
          data={data}
          presetTitle={preset}
          task={edit === "new" ? undefined : edit}
          department={department}
          close={() => setEdit(null)}
        />
      )}
    </section>
  );
}
