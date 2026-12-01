import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ClipboardList, Pencil, Plus, Search } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { send, type Branch, type Task, type TaskForm, type TaskStatus } from "@/lib/branch";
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
  close,
}: {
  data: Branch;
  task?: Task;
  department: string;
  close: () => void;
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [form, setForm] = useState<TaskForm>(
    task
      ? { title: task.title, department: task.department, owner_id: task.owner_id, due: task.due }
      : {
          title: "",
          department: department || data.departments[0].code,
          owner_id: user!.id,
          due: dateKey(),
        },
  );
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
  deadline,
  setDeadline,
  reference,
}: {
  data: Branch;
  department: string;
  setDepartment: (d: string) => void;
  deadline: DeadlineFilter;
  setDeadline: (f: DeadlineFilter) => void;
  reference: string;
}) {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<Task | "new" | null>(null);
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const update = useMutation({
    mutationFn: ({ task, status }: { task: Task; status: TaskStatus }) =>
      send("/tasks/" + task.id + "/status", "PATCH", { status, version: task.version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["branch"] }),
  });
  const rows = data.tasks.filter(
    (w) =>
      withinDeadline(w, deadline, reference) &&
      (!department || w.department === department) &&
      (!status || w.status === status) &&
      w.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  return (
    <section id="branch-work" className="desk-panel">
      <div className="desk-panel-head">
        <h2>{t("Bảng công việc", "Work board")}</h2>
        <button className="desk-primary" onClick={() => setEdit("new")}>
          <Plus size={16} />
          {t("Tạo công việc", "New task")}
        </button>
      </div>
      <div className="desk-filters">
        <label className="desk-search">
          <Search size={16} />
          <input
            aria-label={t("Tìm công việc", "Find task")}
            placeholder={t("Tìm công việc…", "Find a task…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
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
                  <small>
                    {t(d.name, d.english)} · {data.owners.find((o) => o.id === w.owner_id)?.name}
                  </small>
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
              ? t("Không có công việc khớp bộ lọc.", "No matching tasks.")
              : t(
                  "Chưa có công việc. Tạo việc đầu tiên để bắt đầu theo dõi.",
                  "Create the first task to start tracking work.",
                )}
          </p>
        </div>
      )}
      {edit && (
        <TaskEditor
          data={data}
          task={edit === "new" ? undefined : edit}
          department={department}
          close={() => setEdit(null)}
        />
      )}
    </section>
  );
}
