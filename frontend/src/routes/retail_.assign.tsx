import { createFileRoute } from "@tanstack/react-router";
import { CustomersPage } from "@/components/pages/CustomersPage";
import { useAuth } from "@/lib/auth";
export const Route = createFileRoute("/retail_/assign")({
  component: function RetailAssignment() {
    const { isAdmin } = useAuth();
    return isAdmin ? <CustomersPage assign /> : <p>Chỉ dành cho quản trị viên.</p>;
  },
});
