import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Banknote,
  Building2,
  CalendarDays,
  CircleCheck,
  Clock3,
  BriefcaseBusiness,
  Cpu,
  Headset,
  Landmark,
  Layers3,
  Megaphone,
  Network,
  Users,
  Wallet,
  ScanLine,
} from "lucide-react";
import { corp } from "@/lib/corpApi";
import { SalesGoals } from "./SalesGoals";
import { raw } from "@/lib/corpApiExt";
import { readBranch } from "@/lib/branch";
import { t, fmtNum, getLang } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { ErrBox, FLAG_LABEL } from "../pages/corp/shared";
import { Tasks } from "./Tasks";
import { branchTimeZone, dateKey, type DeadlineFilter } from "@/lib/deadlines";
import { DeadlineOverview } from "./DeadlineOverview";

const icons = {
  khdn: Building2,
  khcn: Users,
  credit: Landmark,
  dvkh: Headset,
  finance: Banknote,
  hr: BriefcaseBusiness,
  mkt: Megaphone,
  tech: Cpu,
};
export function BranchPage() {
  const { isAdmin, user } = useAuth();
  const [department, setDepartment] = useState("");
  const [deadline, setDeadline] = useState<DeadlineFilter>("attention");
  const [boardKey, setBoardKey] = useState(0);
  const reference = dateKey();
  function showTasks(filter: DeadlineFilter, dept = "") {
    setDepartment(dept);
    setDeadline(filter);
    setBoardKey((key) => key + 1);
    document.getElementById("branch-work")?.scrollIntoView({ behavior: "smooth" });
  }
  const branch = useQuery({ queryKey: ["branch", user?.id], queryFn: readBranch });
  const kpi = useQuery({
    queryKey: ["corp", "kpis", user?.id],
    queryFn: corp.kpis,
    staleTime: 60000,
  });
  const retail = useQuery({
    queryKey: ["customers", "summary", user?.id],
    queryFn: () => raw<Record<string, number>>("/api/branch/retail/summary"),
    enabled: !!user && !isAdmin,
  });
  const data = branch.data;
  if (!data)
    return (
      <div role="status">
        {branch.isError ? (
          <>
            <ErrBox error={branch.error} />
            <button onClick={() => branch.refetch()}>{t("Thử lại", "Retry")}</button>
          </>
        ) : (
          t("Đang tải dữ liệu…", "Loading data…")
        )}
      </div>
    );
  const open = data.tasks.filter((w) => w.status !== "done");
  const late = open.filter((w) => w.due < reference).length;
  const done = data.tasks.length - open.length;
  const locale = getLang() === "vi" ? "vi-VN" : "en-GB";
  const k = kpi.data;
  const metrics = [
    {
      label: t("Khách doanh nghiệp", "Corporate customers"),
      value: k ? fmtNum(k.total) : "—",
      icon: Building2,
      link: "/corp/customers",
    },
    {
      label: t("Dư nợ khách doanh nghiệp", "Corporate loans outstanding"),
      value: k ? fmtNum(k.loans_bn, 1) : "—",
      unit: t("tỷ ₫", "bn VND"),
      icon: Wallet,
      link: "/corp/analytics",
    },
    {
      label: t("Cơ hội doanh nghiệp đang mở", "Open corporate opportunities"),
      value: k ? fmtNum(k.pipeline_count) : "—",
      detail: k ? fmtNum(k.pipeline_value_bn, 1) + " " + t("tỷ ₫ dự kiến", "bn VND potential") : "",
      icon: Layers3,
      link: "/corp/pipeline",
    },
  ];
  return (
    <div className="branch-desk">
      <div className="desk-byline">
        <span>
          <span className="desk-brand-dot" />
          {data.name}
        </span>
        <span>
          <CalendarDays size={15} />
          {new Date().toLocaleDateString(locale, {
            timeZone: branchTimeZone,
            weekday: "short",
            day: "numeric",
            month: "long",
            year: "numeric",
          })}
        </span>
      </div>
      <header className="desk-title flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1>
            {isAdmin ? t("Điều hành", "Operations") : t("Bàn làm việc bán hàng", "Sales workspace")}
          </h1>
          <p>
            {isAdmin
              ? t(
                  "Danh mục khách hàng, tiến độ công việc và hoạt động của các phòng.",
                  "Customer portfolio, work in progress and department operations.",
                )
              : t(
                  "Danh mục khách hàng và công việc bạn phụ trách.",
                  "Your assigned customer portfolio and tasks.",
                )}
          </p>
        </div>
        {!isAdmin && (
          <button className="desk-primary" onClick={() => showTasks("open")}>
            <Clock3 size={16} />
            {t("Việc đang mở", "Open tasks")} · {fmtNum(open.length)}
          </button>
        )}
      </header>
      {!isAdmin && <DeadlineOverview tasks={data.tasks} reference={reference} select={showTasks} />}
      <div className="desk-summary">
        {isAdmin ? (
          <button className="desk-focus text-left" onClick={() => showTasks("open")}>
            <div>
              <Clock3 size={19} />
              {t("Công việc đang mở", "Open tasks")}
            </div>
            <strong>{open.length}</strong>
            <div
              className="work-ring"
              aria-hidden="true"
              style={{
                background: `conic-gradient(#f6c85f ${data.tasks.length ? (done / data.tasks.length) * 100 : 0}%, #58482b 0)`,
              }}
            />
            <footer>
              <span>
                {late} {t("quá hạn", "overdue")}
              </span>
              <span>
                <CircleCheck size={14} />
                {done} {t("hoàn thành", "complete")}
              </span>
            </footer>
          </button>
        ) : (
          <Link to="/customers" className="desk-focus">
            <div>
              <Users size={19} />
              {t("Khách hàng cá nhân", "Retail customers")}
            </div>
            <strong>{fmtNum(retail.data?.total)}</strong>
            <small>
              {t("Chờ xác minh KYC", "Pending KYC")} · {fmtNum(retail.data?.pending_kyc)}
            </small>
          </Link>
        )}
        {metrics.map((m) => (
          <Link key={m.link} to={m.link} className="desk-metric">
            <m.icon size={21} />
            <strong>
              {m.value}
              <small>{m.unit}</small>
            </strong>
            <span>{m.label}</span>
            {m.detail && <small>{m.detail}</small>}
          </Link>
        ))}
      </div>
      {kpi.isError && <ErrBox error={kpi.error} />}
      {!isAdmin && retail.isError && <ErrBox error={retail.error} />}
      <div className={isAdmin ? "" : "grid min-w-0 gap-4 xl:grid-cols-2"}>
        {!isAdmin && <SalesGoals reference={reference} />}
        {k && (
          <section className="desk-panel" aria-labelledby="portfolio-signals">
            <h2 id="portfolio-signals">
              {t("Hồ sơ doanh nghiệp cần rà soát", "Corporate portfolio alerts")}
            </h2>
            <div
              className={
                isAdmin ? "mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" : "mt-3 grid gap-2"
              }
            >
              {["NHOM_NO", "HET_HAN_MUC", "DOANH_SO_GIAM"].map((code) => (
                <Link
                  key={code}
                  to="/corp/customers"
                  search={{ risk: code }}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 hover:bg-muted"
                >
                  <span>{t(...FLAG_LABEL[code])}</span>
                  <strong className="tabular-nums">{fmtNum(k.flags[code] ?? 0)}</strong>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
      {isAdmin && <DeadlineOverview tasks={data.tasks} reference={reference} select={showTasks} />}
      <Tasks
        key={boardKey}
        data={data}
        department={department}
        setDepartment={setDepartment}
        deadline={deadline}
        setDeadline={setDeadline}
        reference={reference}
      />
      {isAdmin && (
        <section className="desk-panel">
          <div className="desk-panel-head">
            <h2>{t("Phòng nghiệp vụ", "Departments")}</h2>
            <Network size={20} />
          </div>
          <div className="dept-table-wrap">
            <table className="dept-table">
              <thead>
                <tr>
                  <th>{t("Phòng nghiệp vụ", "Department")}</th>
                  <th>{t("Chờ xử lý", "To do")}</th>
                  <th>{t("Đang làm", "In progress")}</th>
                  <th>{t("Quá hạn", "Overdue")}</th>
                  <th>{t("Hoàn thành / Tổng", "Done / Total")}</th>
                  <th>{t("Tiến độ", "Completion")}</th>
                </tr>
              </thead>
              <tbody>
                {data.departments.map((d) => {
                  const Icon = icons[d.code as keyof typeof icons] || ScanLine;
                  const rows = data.tasks.filter((w) => w.department === d.code),
                    completed = rows.filter((w) => w.status === "done").length;
                  const delayed = rows.filter(
                    (w) => w.status !== "done" && w.due < reference,
                  ).length;
                  const percent = rows.length ? Math.round((completed * 100) / rows.length) : null;
                  return (
                    <tr key={d.code}>
                      <th scope="row">
                        <div className="dept-cell">
                          <span className="dept-icon">
                            <Icon size={16} />
                          </span>
                          <div>
                            <button onClick={() => showTasks("all", d.code)}>
                              {t(d.name, d.english)}
                            </button>
                            {
                              <Link
                                to="/departments/$code"
                                params={{ code: d.code }}
                                className="dept-link"
                              >
                                {t("Mở nghiệp vụ", "Open workspace")}
                              </Link>
                            }
                          </div>
                        </div>
                      </th>
                      <td>{rows.filter((w) => w.status === "todo").length}</td>
                      <td>{rows.filter((w) => w.status === "doing").length}</td>
                      <td>
                        <button
                          className={delayed ? "late" : ""}
                          aria-label={
                            t("Việc quá hạn", "Overdue tasks") + " · " + t(d.name, d.english)
                          }
                          onClick={() => showTasks("late", d.code)}
                        >
                          {delayed}
                        </button>
                      </td>
                      <td>
                        {completed} / {rows.length}
                      </td>
                      <td>
                        <span className="dept-progress">
                          <progress
                            max={100}
                            value={percent ?? 0}
                            aria-label={
                              t("Hoàn thành", "Completion") + " · " + t(d.name, d.english)
                            }
                          />
                          {percent === null ? "—" : percent + "%"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
