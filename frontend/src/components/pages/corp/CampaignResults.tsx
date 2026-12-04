import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { raw, type CampaignTarget, type OutcomeKind } from "@/lib/corpApiExt";
import { dateKey } from "@/lib/deadlines";
import { t } from "@/lib/i18n";
import { Btn, ErrBox, inputCls } from "./shared";

export const milestones: Record<OutcomeKind, [string, string]> = {
  meeting: ["Đã gặp", "Meeting held"],
  proposal: ["Đã gửi đề xuất", "Proposal sent"],
  signed: ["Đã ký", "Signed"],
  payroll: ["Đã chạy kỳ lương đầu", "First payroll run"],
};
const replied = (r: CampaignTarget) =>
  ["Phản hồi", "Quan tâm", "Chuyển đổi", "Từ chối"].includes(r.status);
export function inStage(row: CampaignTarget, stage: string) {
  const met = row.outcomes.some((o) => o.kind === "meeting");
  switch (stage) {
    case "all":
      return true;
    case "contact":
      return !!row.sent_at || row.status !== "Chưa liên hệ" || row.outcomes.length > 0;
    case "reply":
      return replied(row);
    case "waiting":
      return replied(row) && !met && row.status !== "Từ chối";
    case "late":
      return !!row.followup && row.followup.due < dateKey();
    default:
      return row.outcomes.some((o) => o.kind === stage);
  }
}

export function ResultFilters({
  targets,
  product,
  stage,
  select,
}: {
  targets: CampaignTarget[];
  product: string;
  stage: string;
  select: (s: string) => void;
}) {
  const stages: Record<string, [string, string]> = {
    all: ["Trong chiến dịch", "Targeted"],
    contact: ["Đã tiếp cận", "Contacted"],
    reply: ["Có phản hồi", "Replied"],
    ...milestones,
  };
  if (product !== "LUONG") delete stages.payroll;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
        {Object.entries(stages).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={stage === key}
            onClick={() => select(key)}
            className={
              "rounded-xl border p-3 text-left " +
              (stage === key ? "border-primary bg-primary/10" : "border-border bg-card")
            }
          >
            <span className="text-xs text-muted-foreground">{t(...label)}</span>
            <strong className="block text-xl tabular-nums">
              {targets.filter((x) => inStage(x, key)).length}
            </strong>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["waiting", "Đã phản hồi, chờ gặp", "Replied, awaiting meeting"],
            ["late", "Quá hạn bước tiếp theo", "Follow-up overdue"],
          ] as const
        ).map(([key, vi, en]) => (
          <button
            className={inputCls + (stage === key ? " border-primary" : "")}
            key={key}
            aria-pressed={stage === key}
            onClick={() => select(key)}
          >
            {t(vi, en)} · {targets.filter((x) => inStage(x, key)).length}
          </button>
        ))}
      </div>
    </div>
  );
}

export function TargetResults({
  cid,
  row,
  product,
  active,
}: {
  cid: number;
  row: CampaignTarget;
  product: string;
  active: boolean;
}) {
  const qc = useQueryClient();
  const available = (Object.keys(milestones) as OutcomeKind[]).filter(
    (k) => (k !== "payroll" || product === "LUONG") && !row.outcomes.some((e) => e.kind === k),
  );
  const [editing, setEditing] = useState<"result" | "plan" | null>(null);
  const save = useMutation({
    mutationFn: ({
      part,
      body,
    }: {
      part: "result" | "plan" | "done";
      body: Record<string, string>;
    }) =>
      raw(
        `/api/corp/campaigns/${cid}/targets/${row.id}/${part === "result" ? "results" : part === "done" ? "follow-up?version=" + row.followup?.version : "follow-up"}`,
        {
          method: part === "result" ? "POST" : part === "done" ? "DELETE" : "PUT",
          headers: { "Content-Type": "application/json" },
          body:
            part === "done"
              ? undefined
              : JSON.stringify(
                  part === "plan" ? { ...body, version: row.followup?.version ?? 0 } : body,
                ),
        },
      ),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["corp", "campaign", cid] }),
        qc.invalidateQueries({ queryKey: ["goals"] }),
      ]);
      setEditing(null);
    },
  });
  return (
    <section className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <Link
          className="font-medium text-primary underline"
          to="/corp/customers"
          search={{ open: row.customer_id }}
        >
          {t("Mở hồ sơ gốc", "Open customer")}
        </Link>
        {active && (
          <>
            <Btn onClick={() => setEditing("plan")}>
              {t("Hẹn bước tiếp theo", "Plan follow-up")}
            </Btn>
            {row.followup && (
              <Btn
                disabled={save.isPending}
                onClick={() => save.mutate({ part: "done", body: {} })}
              >
                {t("Hoàn tất lịch hẹn", "Complete follow-up")}
              </Btn>
            )}
            {available.length > 0 && (
              <Btn onClick={() => setEditing("result")}>{t("Ghi kết quả", "Record result")}</Btn>
            )}
          </>
        )}
      </div>
      {row.outcomes.map((e) => (
        <div key={e.id}>
          {t(...milestones[e.kind])} · {e.occurred} · {e.reference}
        </div>
      ))}
      {!editing && <ErrBox error={save.error} />}
      {editing && (
        <form
          className="desk-form"
          key={editing}
          onSubmit={(e) => {
            e.preventDefault();
            const body = Object.fromEntries(new FormData(e.currentTarget)) as Record<
              string,
              string
            >;
            save.mutate({ part: editing, body });
          }}
        >
          {editing === "result" ? (
            <>
              <label>
                {t("Mốc thực tế", "Actual milestone")}
                <select name="kind">
                  {available.map((k) => (
                    <option key={k} value={k}>
                      {t(...milestones[k])}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("Ngày thực hiện", "Occurred on")}
                <input
                  name="occurred"
                  type="date"
                  max={dateKey()}
                  defaultValue={dateKey()}
                  required
                />
              </label>
              <label>
                {t("Căn cứ xác nhận", "Supporting reference")}
                <input name="reference" required minLength={2} maxLength={240} />
              </label>
            </>
          ) : (
            <>
              <label>
                {t("Việc tiếp theo", "Next action")}
                <input
                  name="action"
                  defaultValue={row.followup?.action}
                  required
                  minLength={2}
                  maxLength={240}
                />
              </label>
              <label>
                {t("Hạn xử lý", "Due date")}
                <input
                  name="due"
                  type="date"
                  defaultValue={row.followup?.due ?? dateKey()}
                  required
                />
              </label>
            </>
          )}
          <ErrBox error={save.error} />
          <div className="flex gap-2">
            <Btn type="submit" kind="primary" disabled={save.isPending}>
              {t("Lưu", "Save")}
            </Btn>
            <Btn onClick={() => setEditing(null)}>{t("Đóng", "Close")}</Btn>
          </div>
        </form>
      )}
    </section>
  );
}
