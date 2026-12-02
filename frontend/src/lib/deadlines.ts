import type { Task } from "./branch";

export type DeadlineFilter = "all" | "open" | "late" | "today" | "week" | "done";

export function dateKey(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function daysUntil(due: string, reference: string) {
  return (Date.parse(due + "T00:00:00Z") - Date.parse(reference + "T00:00:00Z")) / 86400000;
}

export function withinDeadline(task: Task, filter: DeadlineFilter, reference: string) {
  if (filter === "all") return true;
  if (task.status === "done") return filter === "done";
  const days = daysUntil(task.due, reference);
  return (
    filter === "open" ||
    (filter === "late" && days < 0) ||
    (filter === "today" && days === 0) ||
    (filter === "week" && days >= 1 && days <= 7)
  );
}
