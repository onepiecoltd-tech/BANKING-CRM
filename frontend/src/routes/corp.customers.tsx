import { createFileRoute } from "@tanstack/react-router";
import { CorpCustomersPage } from "@/components/pages/corp/CorpCustomersPage";

import { FLAG_LABEL } from "@/components/pages/corp/shared";

export const Route = createFileRoute("/corp/customers")({
  validateSearch: (s: Record<string, unknown>): { open?: string; risk?: string } => ({
    risk: typeof s.risk === "string" && Object.hasOwn(FLAG_LABEL, s.risk) ? s.risk : undefined,
    open: typeof s.open === "string" ? s.open : undefined,
  }),
  component: function CorpCustomersRoute() {
    const { open, risk } = Route.useSearch();
    return <CorpCustomersPage openId={open} risk={risk} />;
  },
});
