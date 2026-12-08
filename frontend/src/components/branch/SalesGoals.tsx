import { Link } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { goalStatus, progress, useGoals } from "@/lib/goals";
import { fmtNum, getLang, t } from "@/lib/i18n";
import { ErrBox, Spinner } from "../pages/corp/shared";

export function SalesGoals({ reference }: { reference: string }) {
  const { user } = useAuth();
  const { data, error } = useGoals(user?.id);
  const goals = data?.goals
    .filter((goal) => goalStatus(goal, reference) !== "done")
    .sort((a, b) => a.due.localeCompare(b.due) || a.id - b.id)
    .slice(0, 3);
  return (
    <section className="desk-panel min-w-0" aria-labelledby="sales-goals">
      <div className="desk-panel-head">
        <h2 id="sales-goals">{t("KPI/OKR của tôi", "My KPIs & OKRs")}</h2>
        <Link to="/goals" className="text-sm text-primary hover:underline">
          {t("Xem tất cả", "View all")}
        </Link>
      </div>
      {error && <ErrBox error={error} />}
      {!data && !error && <Spinner />}
      {goals?.length === 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          {data?.goals.length
            ? t("Bạn đã đạt tất cả chỉ tiêu được giao.", "You have met all assigned goals.")
            : t("Bạn chưa được giao chỉ tiêu.", "You have no assigned goals yet.")}
        </p>
      )}
      {goals?.map((goal) => (
        <article key={goal.id} className="mt-3 border-t border-border pt-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="break-words font-semibold">{goal.title}</h3>
            <small className={goal.due < reference ? "late" : "text-muted-foreground"}>
              {goal.due < reference ? t("Quá hạn", "Overdue") : t("Hạn", "Due")} ·{" "}
              <time dateTime={goal.due}>
                {new Date(goal.due + "T12:00:00").toLocaleDateString(
                  getLang() === "vi" ? "vi-VN" : "en-GB",
                )}
              </time>
            </small>
          </div>
          {goal.metrics.map((metric, index) => (
            <div key={index} className="mt-2 text-sm">
              <div className="flex flex-wrap justify-between gap-x-2 text-muted-foreground">
                <span>{goal.kind === "KPI" ? "KPI" : metric.name}</span>
                <span className="tabular-nums">
                  {fmtNum(metric.actual, 8)} / {fmtNum(metric.target, 8)} {metric.unit}
                </span>
              </div>
              <progress
                className="h-1.5 w-full accent-primary"
                max={1}
                value={Math.max(0, Math.min(1, progress(metric)))}
                aria-label={metric.name}
              />
            </div>
          ))}
        </article>
      ))}
    </section>
  );
}
