import { createFileRoute, Link } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { t } from "@/lib/i18n";
export const Route = createFileRoute("/administration")({ component: Administration });
function Administration() {
  const { isAdmin } = useAuth();
  const links = [
    ["/channels", "Kênh liên lạc", "Communication channels"],
    ["/branch-ai", "Kết nối AI", "AI connections"],
    ...(isAdmin
      ? [
          ["/admin/users", "Người dùng & phân quyền", "Users & permissions"],
          ["/settings", "Cài đặt vận hành", "Operating settings"],
          ["/integrity", "Đối soát lịch sử thay đổi", "Integrity history"],
        ]
      : []),
  ];
  return (
    <div className="branch-desk">
      <header className="desk-title">
        <h1>{t("Quản trị & cài đặt", "Administration & settings")}</h1>
      </header>
      <div className="settings-grid">
        {links.map(([to, label, en]) => (
          <Link key={to} to={to} className="desk-panel">
            {t(label, en)}
          </Link>
        ))}
      </div>
    </div>
  );
}
