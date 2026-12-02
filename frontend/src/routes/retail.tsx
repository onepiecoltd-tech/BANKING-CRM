import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { raw } from "@/lib/corpApiExt";
import { t } from "@/lib/i18n";
import { DepartmentWorkspace } from "@/components/branch/DepartmentWorkspace";
import { ErrBox } from "@/components/pages/corp/shared";
export const Route = createFileRoute("/retail")({ component: Retail });
function Retail() {
  const { user, isAdmin } = useAuth();
  const q = useQuery({
    queryKey: ["customers", "summary", user?.id],
    queryFn: () => raw<Record<string, number>>("/api/branch/retail/summary"),
  });
  const cards = [
    ["total", t("Tổng số hồ sơ", "Total profiles")],
    ["assigned", t("Đã phân công", "Assigned")],
    ...(isAdmin ? [["unassigned", t("Chưa phân công", "Unassigned")]] : []),
    ["pending_kyc", t("Chờ xác minh KYC", "Pending KYC")],
  ];
  return (
    <div className="branch-desk">
      <section className="desk-panel">
        <div className="flex flex-wrap justify-between gap-4">
          <h2>{t("Danh mục khách cá nhân", "Retail portfolio")}</h2>
          <div className="flex gap-4 text-sm text-primary">
            <Link to="/customers">{t("Mở danh sách hồ sơ", "View customers")}</Link>
            {isAdmin && <Link to="/retail/assign">{t("Phân công hồ sơ", "Assign customers")}</Link>}
          </div>
        </div>
        <ErrBox error={q.error} />
        <div className="deadline-grid">
          {cards.map(([key, label]) => key === "unassigned" ? (
            <Link className="deadline-card text-left" key={key} to="/retail/assign" search={{ owner: "unassigned" }}>
              <span>{label}</span>
              <strong>{q.data?.unassigned?.toLocaleString() ?? "—"}</strong>
              <small>{t("Phân công hồ sơ", "Assign profiles")}</small>
            </Link>
          ) : (
            <div className="deadline-card" key={key}>
              <span>{label}</span>
              <strong>{q.data?.[key]?.toLocaleString() ?? "—"}</strong>
            </div>
          ))}
        </div>
      </section>
      <DepartmentWorkspace code="khcn" />
    </div>
  );
}
