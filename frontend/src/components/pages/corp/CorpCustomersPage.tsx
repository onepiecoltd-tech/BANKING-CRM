import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Search, Plus, FileUp, UserCheck, Download, SlidersHorizontal } from "lucide-react";
import { corp } from "@/lib/corpApi";
import { t, fmtBn } from "@/lib/i18n";
import { PageHeader, ErrBox, TierBadge, FlagBadge, Pill, FLAG_LABEL, useMeta, productName } from "./shared";
import { useAuth } from "@/lib/auth";
import { NO_RM, corpX } from "@/lib/corpApiExt";
import { AssignDialog, type AssignSelection } from "./AssignDialog";
import { useCustomerLookup } from "./useCustomerLookup";
import { MST_PACKAGE } from "@/lib/mstExtension";
import { CustomerDrawer } from "./CustomerDrawer";
import { CustomerFormDialog } from "./CustomerForm";
import { Btn } from "./shared";
import { Link } from "@tanstack/react-router";

const SHOW = 60;
const initialFilters = { q: "", ownership: "", country: "", industry: "", province: "", tier: "", product: "", lifecycle: "", rm: "", contact: "", operating_status: "", sort: "priority" };


export function CorpCustomersPage({ openId, risk = "" }: { openId?: string; risk?: string }) {
  const nav = useNavigate();
  const { data: meta } = useMeta();
  const { isAdmin } = useAuth();
  const [filters, setF] = useState(initialFilters);
  const [advanced, setAdvanced] = useState(!!risk);
  const f = useMemo(() => ({ ...filters, risk }), [filters, risk]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [allMode, setAllMode] = useState(false);       // chọn toàn bộ kết quả theo bộ lọc (kể cả phần chưa tải)
  const [assigning, setAssigning] = useState<AssignSelection | null>(null);
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(SHOW);
  const [adding, setAdding] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportErr, setExportErr] = useState("");

  useEffect(() => {
    const h = setTimeout(() => setF((p) => p.q === q.trim() ? p : { ...p, q: q.trim() }), 250);
    return () => clearTimeout(h);
  }, [q]);
  useEffect(() => { setShown(SHOW); setSel(new Set()); setAllMode(false); }, [f]);

  const { data, isLoading, error } = useQuery({
    queryKey: ["corp", "customers", f],
    queryFn: () => corp.customers({ ...f, limit: 500 }),
    staleTime: 30_000,
  });
  const set = (k: keyof typeof filters) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const items = data?.items ?? [];
  const visible = items.slice(0, shown);
  function toggleAll() {
    setAllMode(!allMode);
    setSel(new Set());
  }
  function toggleOne(id: string) {
    setSel((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const activeFilters = Object.fromEntries(Object.entries(f).filter(([k, v]) => v && k !== "sort")) as Record<string, string>;
  const filterCount = Object.keys(activeFilters).filter((key) => key !== "q" && key !== "contact").length;
  const lookup = useCustomerLookup(activeFilters, f.sort);
  function resetFilters() {
    setQ("");
    setF(initialFilters);
    nav({ to: "/corp/customers", search: {}, resetScroll: false });
  }
  const picked = allMode ? (data?.total ?? 0) : sel.size;
  const doExport = async () => {
    setExporting(true); setExportErr("");
    try { await corpX.exportCustomers(Object.fromEntries(Object.entries(f).filter(([, v]) => v))); }
    catch (e) { setExportErr((e as Error).message); }
    finally { setExporting(false); }
  };
  const colSpan = isAdmin ? 10 : 9;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("Khách hàng doanh nghiệp", "Corporate customers")}
        right={
          <div className="flex gap-2">
            <Btn onClick={doExport} disabled={exporting}><Download className="w-3.5 h-3.5" /> {exporting ? t("Đang xuất…", "Exporting…") : t("Xuất Excel", "Export Excel")}</Btn>
            <Link to="/corp/import"><Btn><FileUp className="w-3.5 h-3.5" /> {t("Import Excel/PDF", "Import Excel/PDF")}</Btn></Link>
            <Btn kind="primary" onClick={() => setAdding(true)}><Plus className="w-3.5 h-3.5" /> {t("Thêm khách hàng", "Add customer")}</Btn>
          </div>
        }
      />

      <ErrBox error={error} />
      {exportErr && <div className="text-xs text-destructive">{exportErr}</div>}

      <section aria-label={t("Bộ lọc doanh nghiệp", "Corporate customer filters")} className="glass rounded-xl p-4 space-y-4 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          {([
            ["", t("Tất cả", "All")],
            ["none", t("Chưa có đầu mối liên hệ", "No contact person")],
            ["has", t("Đã có đầu mối liên hệ", "Has a contact person")],
          ] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={f.contact === value} onClick={() => set("contact")(value)}
              className={`rounded-lg border px-3 py-1.5 text-sm transition ${f.contact === value ? "border-primary/60 bg-primary/10 font-medium" : "border-border text-muted-foreground hover:bg-muted/40"}`}>
              {label}
            </button>
          ))}
          <span className="ml-auto text-sm text-muted-foreground" role="status">
            {data ? `${data.total.toLocaleString()} ${t("doanh nghiệp", "companies")}` : isLoading ? t("Đang tải…", "Loading…") : "—"}
          </span>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="relative min-w-0 grow basis-56">
            <span className="mb-1 block text-xs text-muted-foreground">{t("Tìm doanh nghiệp", "Find a company")}</span>
            <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Tên, mã số thuế hoặc mã khách hàng", "Name, tax code or customer ID")}
              className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm focus-visible:ring-2 focus-visible:ring-primary" />
          </label>
        <FilterSelect value={f.sort} onChange={(v) => set("sort")(v || "priority")} label={t("Sắp xếp", "Sort by")} options={[
          { value: "priority", label: t("Điểm ưu tiên", "Priority score") }, { value: "revenue", label: t("Doanh thu", "Revenue") }, { value: "loan", label: t("Dư nợ", "Loans") }, { value: "name", label: t("Tên", "Name") }]} />
          <button type="button" onClick={() => setAdvanced(!advanced)} aria-expanded={advanced} aria-controls="corporate-advanced-filters"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-muted/50">
            <SlidersHorizontal size={15} /> {t("Bộ lọc nâng cao", "Advanced filters")}{filterCount ? ` (${filterCount})` : ""}
          </button>
          {(q || Object.keys(activeFilters).length > 0 || f.sort !== "priority") && (
            <Btn onClick={resetFilters}>{t("Xóa bộ lọc", "Reset filters")}</Btn>
          )}
        </div>
        <div id="corporate-advanced-filters" hidden={!advanced} className={advanced ? "grid gap-3 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" : ""}>
        <FilterSelect value={f.ownership} onChange={set("ownership")} label={t("Loại hình", "Ownership")} placeholder={t("Tất cả", "All")} options={[{ value: "FDI", label: "FDI" }, { value: "Nội địa", label: t("Nội địa", "Domestic") }]} />
        <FilterSelect value={f.country} onChange={set("country")} label={t("Quốc gia đầu tư", "Investor country")} placeholder={t("Tất cả", "All")} options={(meta?.countries ?? []).map((x) => ({ value: x, label: x }))} />
        <FilterSelect value={f.industry} onChange={set("industry")} label={t("Ngành", "Industry")} placeholder={t("Tất cả", "All")} options={(meta?.industries ?? []).map((x) => ({ value: x, label: x }))} />
        <FilterSelect value={f.province} onChange={set("province")} label={t("Tỉnh/TP", "Province")} placeholder={t("Tất cả", "All")} options={(meta?.provinces ?? []).map((x) => ({ value: x, label: x }))} />
        <FilterSelect value={f.tier} onChange={set("tier")} label={t("Hạng", "Tier")} placeholder={t("Tất cả", "All")} options={["A", "B", "C"].map((x) => ({ value: x, label: `${t("Hạng", "Tier")} ${x}` }))} />
        <FilterSelect value={f.product} onChange={set("product")} label={t("Cơ hội sản phẩm", "Product opportunity")} placeholder={t("Tất cả", "All")} options={(meta?.products ?? []).map((p) => ({ value: p.code, label: productName(meta, p.code) }))} />
        <FilterSelect value={risk} onChange={(value) => nav({ to: "/corp/customers", search: { risk: value || undefined }, resetScroll: false })}
          label={t("Cảnh báo", "Alert")} placeholder={t("Tất cả", "All")} options={Object.entries(FLAG_LABEL).map(([value, labels]) => ({ value, label: t(...labels) }))} />
        <FilterSelect value={f.operating_status} onChange={set("operating_status")} label={t("Tình trạng hoạt động", "Operating status")} placeholder={t("Tất cả", "All")} options={[
          ...(meta?.operating_statuses ?? []).map(value => ({ value, label: value })),
          { value: "__unknown__", label: t("Chưa có thông tin", "Unknown") },
        ]} />
        <FilterSelect value={f.lifecycle} onChange={set("lifecycle")} label={t("Loại KH", "Lifecycle")} placeholder={t("Tất cả", "All")} options={(meta?.lifecycles ?? []).map((x) => ({ value: x.code, label: x.name }))} />
        {isAdmin && <FilterSelect value={f.rm} onChange={set("rm")} label={t("CBBH phụ trách", "RM")} placeholder={t("Tất cả", "All")} options={[{ value: NO_RM, label: t("(Chưa phân công)", "(Unassigned)") }, ...(meta?.rm_names ?? []).map((x) => ({ value: x, label: x }))]} />}
        </div>
      </section>

      <div className={`flex flex-wrap items-center gap-3 rounded-xl ${picked ? "glass border border-primary/30 px-4 py-2.5 shadow-card" : "empty:hidden"}`}>
        {picked > 0 && (<>
          <span className="text-sm font-medium">{t(`Đã chọn ${picked} khách hàng`, `${picked} selected`)}</span>
          {isAdmin && <Btn kind="primary" onClick={() => setAssigning(allMode
            ? { filters: activeFilters, label: t(`Toàn bộ ${data?.total} khách hàng khớp bộ lọc hiện tại`, `All ${data?.total} customers matching the current filters`) }
            : { ids: [...sel], label: t(`${sel.size} khách hàng đã chọn`, `${sel.size} selected customers`) })}>
            <UserCheck className="w-3.5 h-3.5" /> {t("Gán cho CBBH…", "Assign to RM…")}
          </Btn>}
          <button className="text-xs text-muted-foreground hover:text-foreground" onClick={() => { setSel(new Set()); setAllMode(false); }}>{t("Bỏ chọn", "Clear")}</button>
        </>)}
        {lookup.message && <div role="status" className="basis-full text-sm">{lookup.message}
          {lookup.needsExtension && <a href={MST_PACKAGE} className="ml-2 underline" download>{t("Tải tiện ích 1.1.14", "Download extension 1.1.14")}</a>}
        </div>}
      </div>

      <div className="glass rounded-xl shadow-card overflow-x-auto">
        <table className={`w-full text-sm ${isAdmin ? "min-w-[1180px]" : ""}`}>
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border">
              <th scope="col" className="pl-4 py-3 w-8"><input type="checkbox" checked={allMode} onChange={toggleAll} disabled={(!allMode && !visible.length) || q.trim() !== f.q} aria-label={t("Chọn tất cả khách khớp bộ lọc", "Select all matching customers")} /></th>
              <th className="px-4 py-3">{t("Doanh nghiệp", "Company")}</th>
              <th className="px-3 py-3">{t("Loại hình / Ngành", "Type / Industry")}</th>
              <th className="px-3 py-3 text-right">{t("Doanh thu", "Revenue")}</th>
              <th className="px-3 py-3 text-right">{t("Dư nợ", "Loans")}</th>
              <th className="px-3 py-3 text-right">CASA</th>
              {isAdmin && <th className="px-3 py-3">CBBH</th>}
              <th className="px-3 py-3">{t("Cảnh báo", "Alerts")}</th>
              <th className="px-3 py-3">{t("Cơ hội hàng đầu", "Top opportunity")}</th>
              <th className="px-3 py-3 text-right">{t("Ưu tiên", "Priority")}</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={colSpan} className="px-4 py-8 text-center text-muted-foreground">{t("Đang tải…", "Loading…")}</td></tr>}
            {!isLoading && !error && items.length === 0 && <tr><td colSpan={colSpan} className="px-4 py-8 text-center text-muted-foreground">{t("Không có doanh nghiệp phù hợp.", "No matching companies.")}</td></tr>}
            {visible.map((c) => (
              <tr key={c.customer_id} onClick={() => nav({ to: "/corp/customers", search: { risk: risk || undefined, open: c.customer_id }, resetScroll: false })} className="border-b border-border/50 hover:bg-muted/30 cursor-pointer transition">
                <td className="pl-4 py-3 w-8" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={allMode || sel.has(c.customer_id)} onChange={() => toggleOne(c.customer_id)} disabled={allMode || q.trim() !== f.q} aria-label={c.name} /></td>
                <td className="px-4 py-3 max-w-[260px]">
                  <div className="flex items-center gap-2"><TierBadge tier={c.tier} /><span className="font-medium truncate">{c.name}</span></div>
                  <div className="text-[11px] text-muted-foreground mt-0.5 truncate">{c.name_zh ? `${c.name_zh} · ` : ""}{c.province}{c.industrial_zone ? ` · ${c.industrial_zone}` : ""}</div>
                </td>
                <td className="px-3 py-3 text-xs"><div>{c.ownership}{c.investor_country ? ` · ${c.investor_country}` : ""}</div><div className="text-muted-foreground">{c.industry}</div></td>
                <td className="px-3 py-3 text-right tabular-nums">{fmtBn(c.annual_revenue_bn, 0)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{fmtBn(c.loan_outstanding_bn, 0)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{fmtBn(c.casa_balance_bn, 0)}</td>
                {isAdmin && <td className="px-3 py-3 text-xs whitespace-nowrap">{c.rm_name || <Pill tone="warning">{t("chưa gán", "unassigned")}</Pill>}</td>}
                <td className="px-3 py-3"><div className="flex flex-wrap gap-1 max-w-[200px]">{c.risk_flags.slice(0, 2).map((x) => <FlagBadge key={x.code} severity={x.severity} text={x.text} />)}</div></td>
                <td className="px-3 py-3 text-xs max-w-[220px]">{c.top_opportunities[0] ? <><div className="truncate">{productName(meta, c.top_opportunities[0].product)}</div><div className="text-muted-foreground">{t("Điểm", "Score")} {c.top_opportunities[0].score}</div></> : <span className="text-muted-foreground">—</span>}</td>
                <td className="px-3 py-3 text-right font-semibold tabular-nums">{c.priority_score.toFixed(0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {items.length > shown && (
          <div className="p-3 text-center border-t border-border">
            <button onClick={() => setShown((s) => s + SHOW)} className="text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-muted/50">{t("Hiện thêm", "Show more")} ({items.length - shown})</button>
          </div>
        )}
      </div>

      {adding && <CustomerFormDialog onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); nav({ to: "/corp/customers", search: { risk: risk || undefined, open: id }, resetScroll: false }); }} />}
      {assigning && <AssignDialog selection={assigning} onClose={() => setAssigning(null)} onDone={() => { setSel(new Set()); setAllMode(false); }} />}
      {openId && <CustomerDrawer lookup={lookup} id={openId} onClose={() => nav({ to: "/corp/customers", search: { risk: risk || undefined }, resetScroll: false })} />}
    </div>
  );
}


function FilterSelect({ label, value, onChange, options, placeholder }: {
  label: string; value: string; onChange: (value: string) => void;
  options: { value: string; label: string }[]; placeholder?: string;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-primary">
        {placeholder && <option value="">{placeholder}</option>}
        {value && options.every((option) => option.value !== value) && <option value={value}>{value}</option>}
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}
