import { createFileRoute } from "@tanstack/react-router";
import { DashboardPage } from "@/components/pages/DashboardPage";
import { useAuth } from "@/lib/auth";
import { t } from "@/lib/i18n";
export const Route = createFileRoute("/retail-insights")({ component: Insights });
function Insights() {
  const { isAdmin } = useAuth();
  return isAdmin ? (
    <DashboardPage />
  ) : (
    <p>{t("Chỉ dành cho quản trị viên.", "Administrator access required.")}</p>
  );
}
