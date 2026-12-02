import { createFileRoute } from "@tanstack/react-router";
import { CustomersPage } from "@/components/pages/CustomersPage";
export const Route = createFileRoute("/customers")({
  validateSearch: (s: Record<string, unknown>): { open?: string } => ({
    open: typeof s.open === "string" ? s.open : undefined,
  }),
  component: function RetailCustomers() {
    const { open } = Route.useSearch();
    return <CustomersPage key={open} open={open} />;
  },
});
