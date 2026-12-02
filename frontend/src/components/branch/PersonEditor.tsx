import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ApiCustomer } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { send } from "@/lib/branch";
import { t } from "@/lib/i18n";
import { Modal, ErrBox } from "../pages/corp/shared";
export function PersonEditor({ person, close }: { person?: ApiCustomer; close: () => void }) {
  const qc = useQueryClient();
  const { isAdmin } = useAuth();
  const [kyc, setKyc] = useState(person?.kyc_status ?? "pending");
  const [form, setForm] = useState({
    name: person?.name || "",
    city: person?.city || "",
    occupation: person?.occupation || "",
    segment: person?.segment || "mass",
  });
  const save = useMutation({
    mutationFn: () =>
      person
        ? send("/retail/customers/" + encodeURIComponent(person.customer_id), "PATCH", {
            ...form,
            revision: person.revision,
            ...(isAdmin && kyc !== person.kyc_status ? { kyc_status: kyc } : {}),
          })
        : send("/retail/customers", "POST", form),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["customers"] });
      await qc.invalidateQueries({ queryKey: ["branch"] });
      close();
    },
    onError: () => qc.invalidateQueries({ queryKey: ["customers"] }),
  });
  return (
    <Modal
      title={
        person
          ? t("Sửa hồ sơ cá nhân", "Edit retail customer")
          : t("Thêm khách cá nhân", "New retail customer")
      }
      onClose={close}
    >
      <form
        className="desk-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {(["name", "city", "occupation"] as const).map((key, i) => (
          <label key={key}>
            {
              [
                t("Họ và tên", "Full name"),
                t("Tỉnh / thành phố", "City"),
                t("Nghề nghiệp", "Occupation"),
              ][i]
            }
            <input
              autoFocus={i === 0}
              required={i === 0}
              maxLength={i === 0 ? 160 : 120}
              value={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            />
          </label>
        ))}
        <label>
          {t("Phân khúc", "Segment")}
          <select
            value={form.segment}
            onChange={(e) => setForm({ ...form, segment: e.target.value })}
          >
            <option value="mass">{t("Đại chúng", "Mass")}</option>
            <option value="affluent">{t("Khá giả", "Affluent")}</option>
            <option value="premium">{t("Ưu tiên", "Premium")}</option>
          </select>
        </label>
        {person && isAdmin && (
          <label>
            {t("Xác minh khách hàng (KYC)", "Customer verification (KYC)")}
            <select value={kyc} onChange={(e) => setKyc(e.target.value)}>
              <option value="pending">{t("Chờ xác minh", "Pending")}</option>
              <option value="verified">{t("Đã xác minh", "Verified")}</option>
              <option value="failed">{t("Xác minh thất bại", "Failed")}</option>
            </select>
          </label>
        )}
        <ErrBox error={save.error} />
        <button className="desk-primary" disabled={form.name.trim().length < 2 || save.isPending}>
          {t("Lưu hồ sơ", "Save profile")}
        </button>
      </form>
    </Modal>
  );
}
