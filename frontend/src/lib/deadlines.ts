import type { Task } from "./branch";

export type DeadlineFilter = "all" | "attention" | "open" | "late" | "today" | "week" | "done";

export const branchTimeZone = "Asia/Ho_Chi_Minh";
const branchDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: branchTimeZone, year: "numeric", month: "2-digit", day: "2-digit",
});

export function dateKey(date = new Date()) {
  return branchDate.format(date);
}

export function daysUntil(due: string, reference: string) {
  return (Date.parse(due + "T00:00:00Z") - Date.parse(reference + "T00:00:00Z")) / 86400000;
}

export function withinDeadline(task: Task, filter: DeadlineFilter, reference: string, needsHandover = false) {
  if (filter === "all") return true;
  if (task.status === "done") return filter === "done";
  const days = daysUntil(task.due, reference);
  return (
    filter === "open" ||
    (filter === "attention" && (days <= 0 || needsHandover)) ||
    (filter === "late" && days < 0) ||
    (filter === "today" && days === 0) ||
    (filter === "week" && days >= 1 && days <= 7)
  );
}
