import { AlarmClock, CalendarCheck2, CalendarRange, CircleCheck } from "lucide-react";
import { t } from "@/lib/i18n";
import type { Task } from "@/lib/branch";
import { withinDeadline, type DeadlineFilter } from "@/lib/deadlines";

export const deadlineNames = {
  all: ["Tất cả hạn xử lý", "All deadlines"],
  attention: ["Cần xử lý trong giao ban", "For daily review"],
  open: ["Việc đang mở", "Open tasks"],
  late: ["Quá hạn", "Overdue"],
  today: ["Đến hạn hôm nay", "Due today"],
  week: ["7 ngày tới", "Next 7 days"],
  done: ["Đã hoàn thành", "Completed"],
} as const;
const buckets = [
  { id: "late", icon: AlarmClock },
  { id: "today", icon: CalendarCheck2 },
  { id: "week", icon: CalendarRange },
  { id: "done", icon: CircleCheck },
] as const;

export function DeadlineOverview({
  tasks,
  reference,
  select,
}: {
  tasks: Task[];
  reference: string;
  select: (f: DeadlineFilter) => void;
}) {
  return (
    <section className="deadline-section" aria-labelledby="deadline-heading">
      <h2 id="deadline-heading">{t("Tiến độ & hạn xử lý", "Progress & deadlines")}</h2>
      <div className="deadline-grid">
        {buckets.map(({ id, icon: Icon }) => {
          const count = tasks.filter((w) => withinDeadline(w, id, reference)).length;
          const percent = tasks.length ? Math.round((count * 100) / tasks.length) : null;
          return (
            <button key={id} className={"deadline-card deadline-" + id} onClick={() => select(id)}>
              <span>
                <Icon size={16} />
                {t(deadlineNames[id][0], deadlineNames[id][1])}
              </span>
              <strong>{count}</strong>
              {id === "done" && (
                <small>
                  {percent === null ? "—" : percent + "%"} · {t("tổng công việc", "of all tasks")}
                </small>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
