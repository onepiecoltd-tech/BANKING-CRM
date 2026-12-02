import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { readBranch } from "@/lib/branch";
import { useAuth } from "@/lib/auth";
import { dateKey, type DeadlineFilter } from "@/lib/deadlines";
import { offices, type Office } from "@/lib/departments";
import { t } from "@/lib/i18n";
import { Tasks } from "./Tasks";
import { DeadlineOverview } from "./DeadlineOverview";
import { ErrBox } from "../pages/corp/shared";

export function DepartmentWorkspace({ code }: { code: Office }) {
  const { user } = useAuth(),
    office = offices[code];
  const [deadline, setDeadline] = useState<DeadlineFilter>("all");
  const q = useQuery({ queryKey: ["branch", user?.id], queryFn: readBranch });
  if (!q.data) return q.error ? <ErrBox error={q.error} /> : <p>{t("Đang tải…", "Loading…")}</p>;
  const data = {
    ...q.data,
    departments: q.data.departments.filter((d) => d.code === code),
    tasks: q.data.tasks.filter((task) => task.department === code),
  };
  return (
    <div className="branch-desk">
      <header className="desk-title">
        <h1>{t(office.name, office.en)}</h1>
      </header>
      <DeadlineOverview tasks={data.tasks} reference={dateKey()} select={setDeadline} />
      {code === "hr" && (
        <section className="desk-panel">
          <h2>{t("Khối lượng công việc theo cán bộ", "Branch workload by owner")}</h2>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th>{t("Cán bộ", "Owner")}</th>
                <th>{t("Đang mở", "Open")}</th>
                <th>{t("Quá hạn", "Overdue")}</th>
                <th>{t("Đã xong", "Done")}</th>
              </tr>
            </thead>
            <tbody>
              {q.data.owners.map((o) => {
                const rows = q.data!.tasks.filter((w) => w.owner_id === o.id);
                return (
                  <tr key={o.id}>
                    <td>{o.name}</td>
                    <td>{rows.filter((w) => w.status !== "done").length}</td>
                    <td>{rows.filter((w) => w.status !== "done" && w.due < dateKey()).length}</td>
                    <td>{rows.filter((w) => w.status === "done").length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      <Tasks
        key={code}
        data={data}
        department={code}
        setDepartment={() => {}}
        lockedDepartment
        templates={office.work}
        deadline={deadline}
        setDeadline={setDeadline}
        reference={dateKey()}
      />
    </div>
  );
}
