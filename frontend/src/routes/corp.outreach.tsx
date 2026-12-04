import { createFileRoute } from "@tanstack/react-router";
import { CorpOutreachPage } from "@/components/pages/corp/CorpOutreachPage";

export const Route = createFileRoute("/corp/outreach")({
  validateSearch: (s: Record<string, unknown>): { pilot?: string } => ({ pilot: s.pilot === "payroll" ? "payroll" : undefined }),
  component: () => <CorpOutreachPage payroll={Route.useSearch().pilot === "payroll"} />,
});
