import { createFileRoute } from "@tanstack/react-router";
import { SettingsPage } from "@/components/pages/SettingsPage";
import { useAuth } from "@/lib/auth";
import { t } from "@/lib/i18n";
export const Route = createFileRoute("/settings")({ component: SystemSettings });
function SystemSettings() {
  const { isAdmin } = useAuth();
  return isAdmin ? (
    <SettingsPage />
  ) : (
    <p>{t("Chỉ dành cho quản trị viên.", "Administrator access required.")}</p>
  );
}
