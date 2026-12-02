import { createFileRoute } from "@tanstack/react-router";
import { CustomersPage } from "@/components/pages/CustomersPage";
import { useAuth } from "@/lib/auth";
export const Route = createFileRoute("/retail_/assign")({
  validateSearch: (s: Record<string, unknown>): { owner?: "unassigned" } => ({
    owner: s.owner === "unassigned" ? "unassigned" : undefined,
  }),
  component: function RetailAssignment() {
    const { isAdmin } = useAuth();
    const { owner } = Route.useSearch();
    return isAdmin ? <CustomersPage key={owner} assign initialOwner={owner} /> : <p>Chỉ dành cho quản trị viên.</p>;
  },
});
