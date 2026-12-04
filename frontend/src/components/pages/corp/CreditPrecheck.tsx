import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { raw } from "@/lib/corpApiExt";
import { t } from "@/lib/i18n";
import { Btn, ErrBox, Spinner } from "./shared";

const labels = ["Tổng tài sản", "Nợ phải trả", "Vốn chủ sở hữu"];
type Sheet = {
  id: number;
  created: string;
  extracted: (number | null)[];
  confirmed: number[] | null;
  issues: string[];
  reason: string | null;
  reviewer: string | null;
};
export function CreditPrecheck({ cid }: { cid: string }) {
  const path = "/api/corp/precheck/" + encodeURIComponent(cid),
    qc = useQueryClient();
  const [error, setError] = useState<Error | null>(null);
  const key = ["corp", "precheck", cid];
  const q = useQuery({ queryKey: key, queryFn: () => raw<Sheet[]>(path) });
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const add = useMutation({
    mutationFn: (file: File) => raw(path, { method: "POST", body: file }),
    onSuccess: refresh,
  });
  const save = useMutation({
    mutationFn: ({ id, form }: { id: number; form: FormData }) =>
      raw(path + "/" + id + "/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          values: form.getAll("value").map(Number),
          reason: form.get("reason"),
        }),
      }),
    onSuccess: refresh,
  });
  async function download(url: string, name: string) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(t("Không tải được tệp", "Download failed"));
      const u = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = u;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 1000);
    } catch (e) {
      setError(e as Error);
    }
  }
  return (
    <section className="space-y-4">
      <h3 className="font-semibold">
        {t("Sơ thẩm bảng cân đối KHDN", "Corporate balance sheet pre-check")}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t(
          "Tải mẫu theo khách hàng, điền số cuối kỳ bằng triệu đồng rồi tải lên để đối chiếu.",
          "Fill the customer template in millions of VND, then upload it for reconciliation.",
        )}
      </p>
      <Btn onClick={() => download(path + "/template", "mau-bang-can-doi.xlsx")}>
        {t("Tải mẫu Excel", "Download template")}
      </Btn>
      <label className="block text-sm">
        {t("Tải bảng cân đối (.xlsx, tối đa 1 MB)", "Upload workbook (.xlsx, up to 1 MB)")}
        <input
          className="block mt-1"
          type="file"
          accept=".xlsx"
          disabled={add.isPending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) add.mutate(file);
            e.target.value = "";
          }}
        />
      </label>
      <ErrBox error={error ?? q.error ?? add.error ?? save.error} />
      {q.isLoading && <Spinner />}
      {q.data?.map((r) => (
        <article className="rounded-xl border border-border p-4 space-y-2" key={r.id}>
          <div className="flex items-center justify-between">
            <strong>
              #{r.id} · {r.created.slice(0, 10)}
            </strong>
            <Btn onClick={() => download(path + "/" + r.id + "/original", "bang-can-doi-goc.xlsx")}>
              {t("Tệp gốc", "Original")}
            </Btn>
          </div>
          <p className="text-sm">
            {r.issues.join(" · ") || t("Số liệu cân đối", "Figures reconcile")}
          </p>
          <form
            className="desk-form"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({ id: r.id, form: new FormData(e.currentTarget) });
            }}
          >
            {labels.map((l, i) => (
              <label key={l}>
                {l} · Can doi!B{i + 3} · {t("Máy đọc", "Extracted")} {r.extracted[i] ?? "—"}
                <input
                  name="value"
                  type="number"
                  step="any"
                  required
                  readOnly={!!r.confirmed}
                  defaultValue={(r.confirmed ?? r.extracted)[i] ?? ""}
                />
              </label>
            ))}
            {r.confirmed ? (
              <p>
                {r.reviewer} · {r.reason}
              </p>
            ) : (
              <>
                <label>
                  {t("Căn cứ kiểm tra / lý do sửa", "Review note")}
                  <input name="reason" required minLength={2} maxLength={240} />
                </label>
                <Btn type="submit" disabled={save.isPending}>
                  {t("Xác nhận số liệu", "Confirm figures")}
                </Btn>
              </>
            )}
          </form>
        </article>
      ))}
    </section>
  );
}
