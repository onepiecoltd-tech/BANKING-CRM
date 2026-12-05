import { useEffect, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { customers as customersApi, type ApiCustomer } from "@/lib/api";
import { Link } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { send, readBranch } from "@/lib/branch";
import { PersonEditor } from "../branch/PersonEditor";
import { ErrBox } from "./corp/shared";
import { formatINR } from "@/lib/utils";
import { PageHeader } from "./DashboardPage";
import {
  Search,
  Filter,
  X,
  TrendingUp,
  AlertTriangle,
  Sparkles,
  MapPin,
  Briefcase,
  Loader2,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
  XAxis,
  Tooltip,
  RadialBarChart,
  RadialBar,
} from "recharts";
import { tooltipStyle } from "./DashboardPage";
import { t } from "@/lib/i18n";

const SEGMENT_FILTERS = ["All", "premium", "affluent", "mass"];

export function CustomersPage({ assign = false, open, initialOwner = "" }: { assign?: boolean; open?: string; initialOwner?: string } = {}) {
  const qc = useQueryClient(),
    { user, isAdmin } = useAuth();
  const [page, setPage] = useState(0),
    [owner, setOwner] = useState(initialOwner);
  const [editing, setEditing] = useState<ApiCustomer | "new" | null>(null);
  const [selected, setSelected] = useState<Record<string, number | null>>({}),
    [target, setTarget] = useState(""),
    [notice, setNotice] = useState("");
  const [initialOpen, setInitialOpen] = useState(open);
  useEffect(() => setInitialOpen(open), [open]);
  const deep = useQuery({
    queryKey: ["customers", "record", user?.id, initialOpen],
    queryFn: () => customersApi.get(initialOpen!),
    enabled: !!initialOpen,
  });
  const staff = useQuery({
    queryKey: ["branch", user?.id],
    queryFn: readBranch,
    enabled: assign && isAdmin,
  });
  const assignTo = useMutation({
    mutationFn: () =>
      send<{ moved: number }>("/retail/assign", "POST", {
        customer_ids: Object.keys(selected),
        expected_owners: selected,
        owner_id: Number(target),
      }),
    onSuccess: async (r) => {
      setNotice(t("Đã chuyển " + r.moved + " hồ sơ", "Reassigned " + r.moved + " customers"));
      setSelected({});
      await qc.invalidateQueries({ queryKey: ["branch"] });
      await qc.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: () => {
      setSelected({});
      qc.invalidateQueries({ queryKey: ["customers"] });
    },
  });

  const [search, setSearch] = useState("");
  const [seg, setSeg] = useState("All");
  const [active, setActive] = useState<ApiCustomer | null>(null);
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(0);
      setSelected({});
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  const { data, isLoading, error } = useQuery({
    queryKey: ["customers", user?.id, seg, owner, debouncedSearch, page],
    queryFn: () =>
      customersApi.list({
        segment: seg === "All" ? undefined : seg,
        search: debouncedSearch || undefined,
        owner: owner || undefined,
        offset: page * 30,
        limit: 30,
      }),
    staleTime: 30_000,
  });

  const items = data?.items ?? [];
  const total = data?.total ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          assign
            ? t("Phân công khách cá nhân", "Assign retail customers")
            : t("Khách hàng cá nhân", "Retail customers")
        }
        subtitle={t(
          "Hồ sơ theo phân khúc và cán bộ phụ trách",
          "Profiles by segment and relationship manager",
        )}
        actions={
          !assign && (
            <div className="flex gap-2">
              {isAdmin && (
                <Link className="text-sm px-3 py-2 border rounded-lg" to="/retail/assign">
                  {t("Phân công", "Assign")}
                </Link>
              )}
              <button className="desk-primary" onClick={() => setEditing("new")}>
                {t("Thêm khách", "New customer")}
              </button>
            </div>
          )
        }
      />

      <ErrBox error={error || deep.error || assignTo.error || staff.error} />
      {editing && (
        <PersonEditor
          person={editing === "new" ? undefined : editing}
          close={() => {
            setEditing(null);
            setActive(null);
            setInitialOpen(undefined);
          }}
        />
      )}
      {assign && (
        <section className="desk-panel desk-form">
          <label>
            {t("Cán bộ nhận danh mục", "Assign to")}
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">{t("Chọn cán bộ", "Select an owner")}</option>
              {staff.data?.owners
                .filter((o) => o.active)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
            </select>
          </label>
          <button
            className="desk-primary"
            disabled={!target || !Object.keys(selected).length || assignTo.isPending}
            onClick={() => assignTo.mutate()}
          >
            {t("Gán", "Assign")} {Object.keys(selected).length} {t("hồ sơ", "profiles")}
          </button>
          <span role="status">{notice}</span>
        </section>
      )}
      <div className="glass rounded-xl p-4 flex flex-col md:flex-row gap-3 items-stretch md:items-center shadow-card">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("Search by name, city, or occupation…")}
            className="w-full bg-input/60 border border-border rounded-lg pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40"
          />
        </div>
        {isAdmin && (
          <select
            aria-label="Lọc theo phân công"
            value={owner}
            onChange={(e) => {
              setOwner(e.target.value);
              setPage(0);
              setSelected({});
            }}
          >
            <option value="">{t("Mọi cán bộ", "All owners")}</option>
            <option value="unassigned">{t("Chưa phân công", "Unassigned")}</option>
            <option value="mine">{t("Tôi phụ trách", "My portfolio")}</option>
          </select>
        )}
        <div className="flex items-center gap-1 overflow-x-auto">
          <Filter className="w-3.5 h-3.5 text-muted-foreground mr-1" />
          {SEGMENT_FILTERS.map((s) => (
            <button
              key={s}
              onClick={() => {
                setSeg(s);
                setPage(0);
                setSelected({});
              }}
              className={`text-xs px-2.5 py-1 rounded-md whitespace-nowrap transition ${
                seg === s
                  ? "bg-primary/20 text-primary border border-primary/40"
                  : "text-muted-foreground hover:bg-muted/60 border border-transparent"
              }`}
            >
              {s === "All"
                ? t("Tất cả", "All")
                : s === "premium"
                  ? t("Ưu tiên", "Premium")
                  : s === "affluent"
                    ? t("Khá giả", "Affluent")
                    : t("Đại chúng", "Mass")}
            </button>
          ))}
        </div>
      </div>

      <div className="glass rounded-xl overflow-hidden shadow-card">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border bg-card/40">
                {assign && <th>{t("Chọn", "Select")}</th>}
                <th className="px-4 py-2.5 font-medium">{t("Customer")}</th>
                <th className="px-4 py-2.5 font-medium">{t("Segment")}</th>
                <th className="px-4 py-2.5 font-medium">{t("Cán bộ phụ trách", "Owner")}</th>
                <th className="px-4 py-2.5 font-medium text-right">{t("Annual Income")}</th>
                <th className="px-4 py-2.5 font-medium text-right">{t("Balance")}</th>
                <th className="px-4 py-2.5 font-medium text-center">{t("CLV Score")}</th>
                <th className="px-4 py-2.5 font-medium text-center">{t("Credit")}</th>
                <th className="px-4 py-2.5 font-medium">{t("Products")}</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={assign ? 9 : 8} className="text-center py-12 text-muted-foreground">
                    <Loader2 className="w-5 h-5 animate-spin inline mr-2" />{" "}
                    {t("Đang tải hồ sơ…", "Loading customers…")}
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={assign ? 9 : 8} className="p-6 text-center">
                    {t("Chưa có khách hàng phù hợp.", "No matching customers.")}
                  </td>
                </tr>
              ) : (
                items.map((c) => (
                  <tr
                    key={c.customer_id}
                    onClick={() => !assign && setActive(c)}
                    className="border-b border-border/50 hover:bg-muted/30 cursor-pointer transition"
                  >
                    {assign && (
                      <td className="p-2">
                        <input
                          type="checkbox"
                          aria-label={t("Chọn", "Select") + " " + c.name}
                          checked={Object.hasOwnProperty.call(selected, c.customer_id)}
                          onChange={(e) => {
                            const next = { ...selected };
                            if (e.target.checked) next[c.customer_id] = c.owner_id ?? null;
                            else delete next[c.customer_id];
                            setSelected(next);
                          }}
                        />
                      </td>
                    )}
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-full bg-gradient-to-br from-primary/40 to-accent/40 grid place-items-center text-[10px] font-semibold">
                          {c.name
                            .split(" ")
                            .map((p) => p[0])
                            .slice(0, 2)
                            .join("")}
                        </div>
                        <div>
                          <button
                            className="font-medium text-left"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActive(c);
                            }}
                          >
                            {c.name}
                          </button>
                          <div className="text-[10px] text-muted-foreground font-mono">
                            {c.customer_id}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <SegmentPill seg={c.segment} />
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {c.owner_name || t("Chưa phân công", "Unassigned")}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">
                      {c.annual_income == null ? "—" : formatINR(c.annual_income)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs">
                      {formatINR(c.monthly_avg_balance)}
                    </td>
                    <td className="px-4 py-2.5">
                      <ScoreBar value={c.clv_score} />
                    </td>
                    <td className="px-4 py-2.5 text-center text-xs font-mono">
                      {c.credit_score ?? "—"}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {c.has_credit_card && <Pill>{t("CC")}</Pill>}
                        {c.has_personal_loan && <Pill>{t("PL")}</Pill>}
                        {c.has_home_loan && <Pill accent="accent">{t("HL")}</Pill>}
                        {c.has_fd && <Pill accent="warning">{t("FD")}</Pill>}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2.5 text-xs text-muted-foreground border-t border-border flex items-center justify-between">
          <span>
            {total ? page * 30 + 1 : 0}–{Math.min((page + 1) * 30, total)} / {total}{" "}
            {t("hồ sơ", "profiles")}
          </span>
          <div className="flex gap-4">
            <button disabled={page === 0} onClick={() => setPage(page - 1)}>
              {t("Trang trước", "Previous")}
            </button>
            <button disabled={(page + 1) * 30 >= total} onClick={() => setPage(page + 1)}>
              {t("Trang sau", "Next")}
            </button>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {(active || deep.data) && !editing && (
          <CustomerDrawer
            customer={(active || deep.data)!}
            onEdit={() => setEditing((active || deep.data)!)}
            onClose={() => {
              setActive(null);
              setInitialOpen(undefined);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function CustomerDrawer({
  customer,
  onClose,
  onEdit,
}: {
  customer: ApiCustomer;
  onClose: () => void;
  onEdit: () => void;
}) {
  const { user } = useAuth();
  const { data: detail } = useQuery({
    queryKey: ["customers", "record", user?.id, customer.customer_id],
    queryFn: () => customersApi.get(customer.customer_id),
  });
  const { data: txns } = useQuery({
    queryKey: ["transactions", customer.customer_id],
    queryFn: () => customersApi.transactions(customer.customer_id, 90),
    staleTime: 60_000,
  });

  const { data: scoreData } = useQuery({
    queryKey: ["score", customer.customer_id],
    queryFn: () => customersApi.score(customer.customer_id),
    staleTime: 60_000,
  });

  const { data: recsData } = useQuery({
    queryKey: ["recommendations", customer.customer_id],
    queryFn: () => customersApi.recommendations(customer.customer_id),
    staleTime: 60_000,
  });

  // Spending breakdown from transactions
  const spendCategories = ["salary", "shopping", "healthcare", "travel", "dining", "entertainment"];
  const spend = spendCategories
    .map((cat) => ({
      name: cat.charAt(0).toUpperCase() + cat.slice(1),
      value: Math.round(
        (txns ?? [])
          .filter((t) => t.category?.toLowerCase() === cat)
          .reduce((s, t) => s + t.amount, 0),
      ),
    }))
    .filter((s) => s.value > 0);

  const clvScore = scoreData?.score ?? customer.clv_score;
  const topRec = recsData?.recommendations?.[0];

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40"
      />
      <motion.div
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={{ type: "spring", damping: 28, stiffness: 220 }}
        className="fixed right-0 top-0 bottom-0 w-full max-w-xl glass-strong border-l border-border z-50 overflow-y-auto"
      >
        <div className="p-6 space-y-5">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl gradient-primary grid place-items-center text-sm font-semibold text-primary-foreground">
                {customer.name
                  .split(" ")
                  .map((p) => p[0])
                  .slice(0, 2)
                  .join("")}
              </div>
              <div>
                <h2 className="font-display font-semibold text-lg">{customer.name}</h2>
                <div className="text-xs text-muted-foreground font-mono">
                  {customer.customer_id}
                </div>
              </div>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 grid place-items-center rounded-lg hover:bg-muted/60"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {!!detail?.director_sources?.length && <section className="rounded-xl border p-4 text-sm">
            <h3 className="font-semibold">{t("Liên hệ giám đốc", "Director contact")}</h3>
            {detail.director_sources.map(source => <div className="mt-2" key={source.tax_code + source.mobile}>
              <p>{source.company_name} · MST {source.tax_code}</p>
              <a href={`tel:${source.mobile}`} className="underline">{source.mobile}</a>
              <a href={source.source_url} target="_blank" rel="noreferrer" className="ml-3 underline">{t("Nguồn", "Source")}</a>
            </div>)}
          </section>}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <Info icon={MapPin} label={t("City")} value={customer.city ?? "—"} />
            <Info icon={Briefcase} label={t("Occupation")} value={customer.occupation ?? "—"} />
            <InfoText
              label={t("Annual Income")}
              value={customer.annual_income == null ? "—" : formatINR(customer.annual_income)}
            />
            <InfoText label={t("Avg Balance")} value={formatINR(customer.monthly_avg_balance)} />
          </div>

          <div className="rounded-xl border border-primary/30 bg-gradient-to-br from-primary/10 to-accent/5 p-4">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles className="w-4 h-4 text-primary" />
              <div className="text-xs font-semibold">{t("Tóm tắt hồ sơ", "Profile summary")}</div>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t("Cán bộ phụ trách", "Relationship manager")}{" "}
              <strong>{customer.owner_name || t("Chưa phân công", "Unassigned")}</strong> · KYC{" "}
              <strong>{customer.kyc_status || "—"}</strong>.{" "}
              {t("Điểm giá trị khách hàng", "Customer lifetime value score")}{" "}
              <strong>{clvScore.toFixed(0)}/100</strong>.
              {topRec && (
                <>
                  {" "}
                  {t("Sản phẩm gợi ý", "Suggested product")} <strong>{topRec.product_name}</strong>.
                </>
              )}
            </p>
          </div>

          {scoreData && (
            <div className="grid grid-cols-3 gap-3">
              <ScoreCard
                label={t("CLV Score")}
                value={Math.round(scoreData.score)}
                color="#5b8bff"
              />
              <ScoreCard
                label={t("Income")}
                value={Math.round((scoreData.factors.income_norm as number) * 100)}
                color="#34d399"
              />
              <ScoreCard
                label={t("Credit")}
                value={Math.round((scoreData.factors.credit_score_norm as number) * 100)}
                color="#a78bfa"
              />
            </div>
          )}

          {spend.length > 0 && (
            <div>
              <div className="text-xs font-semibold mb-2 flex items-center gap-2">
                <TrendingUp className="w-3.5 h-3.5 text-accent" />{" "}
                {t("Chi tiêu trong 90 ngày", "Spending in the last 90 days")}
              </div>
              <div className="rounded-xl bg-muted/30 p-3">
                <ResponsiveContainer width="100%" height={140}>
                  <BarChart data={spend}>
                    <XAxis
                      dataKey="name"
                      stroke="#94a3b8"
                      fontSize={10}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "#ffffff08" }} />
                    <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                      {spend.map((_, i) => (
                        <Cell
                          key={i}
                          fill={
                            ["#5b8bff", "#a78bfa", "#34d399", "#fbbf24", "#f472b6", "#22d3ee"][
                              i % 6
                            ]
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div>
            <div className="text-xs font-semibold mb-2">{t("Products held")}</div>
            <div className="flex flex-wrap gap-1.5">
              {customer.has_credit_card && <Pill>{t("Credit Card")}</Pill>}
              {customer.has_personal_loan && <Pill>{t("Personal Loan")}</Pill>}
              {customer.has_home_loan && <Pill accent="accent">{t("Home Loan")}</Pill>}
              {customer.has_fd && <Pill accent="warning">{t("Fixed Deposit")}</Pill>}
              {!customer.has_credit_card &&
                !customer.has_personal_loan &&
                !customer.has_home_loan &&
                !customer.has_fd && (
                  <span className="text-xs text-muted-foreground">{t("No products held")}</span>
                )}
            </div>
            {recsData?.recommendations?.[0] && (
              <div className="mt-3 p-3 rounded-lg border border-accent/30 bg-accent/5">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  {t("AI-recommended next product")}
                </div>
                <div className="text-sm font-medium mt-0.5">
                  {recsData.recommendations[0].product_name}
                </div>
                <div className="text-[10px] text-muted-foreground mt-0.5">
                  {recsData.recommendations[0].reasons[0]}
                </div>
              </div>
            )}
          </div>

          {txns && txns.length > 0 && (
            <div>
              <div className="text-xs font-semibold mb-2">{t("Recent transactions")}</div>
              <div className="rounded-xl border border-border overflow-hidden">
                {txns.slice(0, 8).map((t) => (
                  <div
                    key={t.txn_id}
                    className="flex items-center justify-between px-3 py-2 text-xs border-b border-border last:border-0 bg-card/40"
                  >
                    <div>
                      <div className="font-medium">{t.merchant ?? t.category}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {new Date(t.date).toLocaleDateString()} · {t.category}
                      </div>
                    </div>
                    <div className="font-mono text-foreground">{formatINR(t.amount)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex gap-2 pt-2">
            <button onClick={onEdit} className="desk-primary">
              {t("Sửa hồ sơ", "Edit profile")}
            </button>
          </div>
        </div>
      </motion.div>
    </>
  );
}

function Info({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-2 p-2 rounded-lg bg-muted/30">
      <Icon className="w-3.5 h-3.5 text-muted-foreground" />
      <div className="min-w-0">
        <div className="text-[10px] text-muted-foreground">{label}</div>
        <div className="truncate">{value}</div>
      </div>
    </div>
  );
}

function InfoText({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 p-2 rounded-lg bg-muted/30">
      <div className="min-w-0">
        <div className="text-[10px] text-muted-foreground">{label}</div>
        <div className="truncate font-mono">{value}</div>
      </div>
    </div>
  );
}

function ScoreCard({ label, value, color }: { label: string; value: number; color: string }) {
  const data = [{ name: label, value }];
  return (
    <div className="rounded-xl bg-muted/30 p-3 text-center">
      <ResponsiveContainer width="100%" height={80}>
        <RadialBarChart
          innerRadius="65%"
          outerRadius="100%"
          data={data}
          startAngle={90}
          endAngle={-270}
        >
          <RadialBar
            dataKey="value"
            cornerRadius={6}
            fill={color}
            background={{ fill: "#ffffff10" }}
          />
        </RadialBarChart>
      </ResponsiveContainer>
      <div className="text-lg font-display font-semibold -mt-7">{value}</div>
      <div className="text-[10px] text-muted-foreground mt-3">{label}</div>
    </div>
  );
}

function ScoreBar({ value }: { value: number }) {
  const color = value > 75 ? "bg-success" : value > 50 ? "bg-primary" : "bg-warning";
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-muted rounded">
        <div className={`h-full rounded ${color}`} style={{ width: `${Math.min(value, 100)}%` }} />
      </div>
      <span className="text-[10px] font-mono w-8 text-right">{value.toFixed(0)}</span>
    </div>
  );
}

function Pill({
  children,
  accent = "default",
}: {
  children: React.ReactNode;
  accent?: "default" | "accent" | "warning";
}) {
  const cls =
    accent === "accent"
      ? "bg-accent/15 text-accent"
      : accent === "warning"
        ? "bg-warning/15 text-warning"
        : "bg-muted/60 text-muted-foreground";
  return (
    <span
      className={`inline-flex items-center text-[10px] px-1.5 py-0.5 rounded-md font-medium ${cls}`}
    >
      {children}
    </span>
  );
}

function SegmentPill({ seg }: { seg: string }) {
  const colors: Record<string, string> = {
    premium: "bg-accent/15 text-accent",
    affluent: "bg-primary/15 text-primary",
    mass: "bg-muted/60 text-muted-foreground",
  };
  return (
    <span
      className={`text-[10px] px-1.5 py-0.5 rounded font-medium capitalize ${colors[seg] ?? "bg-muted/60 text-muted-foreground"}`}
    >
      {seg}
    </span>
  );
}
