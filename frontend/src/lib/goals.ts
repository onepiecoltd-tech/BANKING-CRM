import { useQuery } from "@tanstack/react-query";
import { raw, type OutcomeKind } from "./corpApiExt";
import type { Branch } from "./branch";

export type Kind = "KPI" | "OKR";
type Metric = {
  source?: OutcomeKind | null;
  evidence?: {
    id: number;
    name: string | null;
    customer_id: string | null;
    occurred: string;
    reference: string | null;
  }[];
  name: string;
  unit: string;
  baseline: number;
  target: number;
  actual: number;
};
export type Goal = {
  id: number;
  version: number;
  kind: Kind;
  title: string;
  owner_id: number;
  department: string;
  start: string;
  due: string;
  metrics: Metric[];
};
export type Workspace = Pick<Branch, "departments" | "owners"> & { goals: Goal[] };

export const progress = (m: Metric) => (m.actual - m.baseline) / (m.target - m.baseline);

export function goalStatus(goal: Goal, today: string) {
  if (goal.metrics.every((m) => progress(m) >= 1)) return "done";
  if (goal.due < today) return "late";
  return goal.start > today ? "planned" : "active";
}

export function useGoals(userId?: number) {
  return useQuery({
    queryKey: ["goals", userId],
    queryFn: () => raw<Workspace>("/api/branch/goals"),
  });
}
