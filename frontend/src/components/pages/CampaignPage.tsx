import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence, type Transition } from "framer-motion";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import {
  Rocket,
  ChevronLeft,
  CheckSquare,
  Square,
  Loader2,
  MessageCircle,
  RefreshCw,
  Users,
  Target,
  Zap,
  Pencil,
  Sparkles,
  Phone,
  FlaskConical,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { t } from "@/lib/i18n";

// ── Types ─────────────────────────────────────────────────────────────────────

interface CampaignLead {
  customer_id: string;
  name: string;
  city: string;
  segment: string;
  credit_score: number;
  annual_income: number;
  conversion_probability: number;
  top_signals: string[];
  life_events: string[];
  life_event_details: Array<{ event: string; description: string; urgency: string }>;
  timing_score: number;
  timing_label: "optimal" | "good" | "avoid";
  tone_hint: string;
  message_preview: string;
}

interface CampaignPreviewResponse {
  campaign_id: string;
  total_leads: number;
  leads: CampaignLead[];
  estimated_conversions: number;
  product_name: string;
  filters_applied: Record<string, string | number>;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const PRODUCTS = [
  { id: "PL001", label: t("Personal Loan") },
  { id: "CC001", label: t("Credit Card") },
  { id: "HL001", label: t("Home Loan") },
  { id: "FD001", label: t("Fixed Deposit") },
] as const;

const SEGMENTS = ["All", "Mass", "Affluent", "Premium"] as const;
type Segment = (typeof SEGMENTS)[number];

const TONES = [
  { id: "warm", label: t("Warm 😊") },
  { id: "professional", label: t("Professional 💼") },
  { id: "urgent", label: t("Urgent ⚡") },
] as const;
type Tone = (typeof TONES)[number]["id"];

const LIFE_EVENT_EMOJI: Record<string, string> = {
  WEDDING_LIKELY: "💍",
  MEDICAL_EXPENSE: "🏥",
  PROMOTION_LIKELY: "🚀",
  HAS_CHILDREN: "👨‍👩‍👧",
  TRAVEL_FREQUENT: "✈️",
  LIFESTYLE_SPENDER: "💳",
  MEDICAL_LOAN_CANDIDATE: "🏥",
};

type Receipt = {
  total: number; sent: number; failed: number; rejected: number;
  simulated: number; pending: number; unknown: number; unsent: number; interrupted: boolean;
};

type Step = "configure" | "loading" | "review" | "sending" | "done";

// ── Helpers ───────────────────────────────────────────────────────────────────

function probColor(p: number): string {
  if (p >= 50) return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
  if (p >= 30) return "bg-amber-500/15 text-amber-400 border-amber-500/30";
  return "bg-orange-500/15 text-orange-400 border-orange-500/30";
}

function timingColor(label: "optimal" | "good" | "avoid"): string {
  if (label === "optimal") return "text-emerald-400";
  if (label === "good") return "text-amber-400";
  return "text-rose-400";
}

function timingDot(label: "optimal" | "good" | "avoid"): string {
  if (label === "optimal") return "bg-emerald-400";
  if (label === "good") return "bg-amber-400";
  return "bg-rose-400";
}

// ── Slide animation ───────────────────────────────────────────────────────────

const slideTransition: Transition = { duration: 0.28, ease: "easeOut" };
const slideIn = {
  initial: { opacity: 0, x: 40 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -40 },
  transition: slideTransition,
};

// ── Sub-components ────────────────────────────────────────────────────────────

function PillToggle<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { id: T; label: string }[] | readonly string[];
  value: T;
  onChange: (v: T) => void;
}) {
  const items =
    typeof options[0] === "string"
      ? (options as readonly string[]).map((s) => ({ id: s as T, label: s }))
      : (options as readonly { id: T; label: string }[]);

  return (
    <div className="flex flex-wrap gap-2">
      {items.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            onClick={() => onChange(opt.id)}
            className={`px-3.5 py-1.5 rounded-full text-sm font-medium border transition-all ${
              active
                ? "bg-primary text-primary-foreground border-primary shadow-sm"
                : "bg-muted/40 text-muted-foreground border-border hover:bg-muted/80 hover:text-foreground"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function LeadCard({
  lead,
  checked,
  onToggle,
  productId,
  tone,
  onMessageChange,
}: {
  lead: CampaignLead;
  checked: boolean;
  onToggle: () => void;
  productId: string;
  tone: string;
  onMessageChange: (customerId: string, msg: string) => void;
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [editedMsg, setEditedMsg] = useState(lead.message_preview);
  const [regenerating, setRegeneration] = useState(false);

  async function handleRegenerate(e: React.MouseEvent) {
    e.stopPropagation();
    setRegeneration(true);
    try {
      const res = await fetch("/api/campaigns/compose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customer_id: lead.customer_id, product_id: productId, tone }),
      });
      if (res.ok) {
        const data = await res.json();
        const newMsg = data.message || editedMsg;
        setEditedMsg(newMsg);
        onMessageChange(lead.customer_id, newMsg);
      }
    } finally {
      setRegeneration(false);
    }
  }

  function handleMsgChange(val: string) {
    setEditedMsg(val);
    onMessageChange(lead.customer_id, val);
  }

  return (
    <Card
      className={`p-4 border transition-all ${
        checked ? "border-primary/40 bg-card" : "border-border/50 opacity-60"
      }`}
    >
      <div className="flex items-start gap-3">
        <button
          onClick={(e) => { e.stopPropagation(); onToggle(); }}
          className="mt-0.5 shrink-0"
        >
          {checked ? (
            <CheckSquare className="w-4 h-4 text-primary" />
          ) : (
            <Square className="w-4 h-4 text-muted-foreground" />
          )}
        </button>

        <div className="flex-1 min-w-0">
          {/* Header row */}
          <div className="flex items-center gap-2 flex-wrap mb-2">
            <span className="font-semibold text-sm cursor-pointer" onClick={onToggle}>{lead.name}</span>
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4">{lead.city}</Badge>
            <span className={`ml-auto text-[11px] font-semibold px-2 py-0.5 rounded-full border ${probColor(lead.conversion_probability)}`}>
              {lead.conversion_probability}% likely
            </span>
          </div>

          {/* Signals */}
          {lead.top_signals.slice(0, 2).length > 0 && (
            <div className="flex flex-col gap-0.5 mb-2">
              {lead.top_signals.slice(0, 2).map((s, i) => (
                <div key={i} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span className="w-1 h-1 rounded-full bg-muted-foreground/60 shrink-0" />
                  {s}
                </div>
              ))}
            </div>
          )}

          {/* Life events */}
          {lead.life_events.length > 0 && (
            <div className="flex flex-wrap gap-1 mb-2">
              {lead.life_events.map((evt) => (
                <span key={evt} className="text-[10px] bg-muted/60 px-2 py-0.5 rounded-full border border-border/60">
                  {LIFE_EVENT_EMOJI[evt] ?? "📌"}{" "}
                  {evt.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())}
                </span>
              ))}
            </div>
          )}

          {/* Timing */}
          <div className={`flex items-center gap-1.5 text-[11px] mb-2 ${timingColor(lead.timing_label)}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${timingDot(lead.timing_label)}`} />
            Timing: <span className="capitalize font-medium">{lead.timing_label}</span>
          </div>

          {/* Message composer */}
          <div className="mt-2 border border-border/40 rounded-lg overflow-hidden">
            {/* Composer header */}
            <div className="flex items-center gap-2 px-2 py-1.5 bg-muted/30 border-b border-border/40">
              <MessageCircle className="w-3 h-3 text-primary/70" />
              <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide flex-1">{t("WhatsApp Message")}</span>
              <button
                onClick={(e) => { e.stopPropagation(); setEditOpen((v) => !v); }}
                className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-colors"
              >
                <Pencil className="w-2.5 h-2.5" />
                {editOpen ? t("Close") : t("Edit")}
              </button>
              <button
                onClick={handleRegenerate}
                disabled={regenerating}
                className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 transition-colors disabled:opacity-50"
              >
                {regenerating ? (
                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                ) : (
                  <Sparkles className="w-2.5 h-2.5" />
                )}
                {regenerating ? t("Writing…") : t("✨ Regenerate")}
              </button>
            </div>

            {/* Message body — editable or preview */}
            {editOpen ? (
              <textarea
                value={editedMsg}
                onChange={(e) => handleMsgChange(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                rows={6}
                className="w-full bg-transparent px-3 py-2 text-[11px] leading-relaxed font-mono text-foreground/90 outline-none resize-none"
                placeholder={t("Enter WhatsApp message…")}
              />
            ) : (
              <p className="px-3 py-2 text-[11px] text-muted-foreground leading-relaxed italic break-words line-clamp-3">
                "{editedMsg.slice(0, 160)}{editedMsg.length > 160 ? "…" : ""}"
              </p>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

export function CampaignPage() {
  // Step machine
  const [step, setStep] = useState<Step>("configure");

  const { user } = useAuth();
  const storageKey = user && `campaign-receipt-${user.id}`;
  const [batchId, setBatchId] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const sending = useRef(false);

  useEffect(() => {
    const key = storageKey && sessionStorage.getItem(storageKey);
    if (key) {
      setBatchId(key);
      setStep("done");
    }
  }, [storageKey]);

  useEffect(() => {
    if (!batchId || step !== "done") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function reconcile() {
      try {
        const res = await fetch("/api/outreach/batches/" + batchId, { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const result: Receipt = await res.json();
        if (controller.signal.aborted) return;
        setReceipt(result);
        setError(null);
        if (!result.pending && !result.interrupted) return;
      } catch {
        if (controller.signal.aborted) return;
        setError(t("Chưa xác nhận được kết quả. CRM đang kiểm tra lại lượt gửi.", "Awaiting confirmation. CRM is checking this batch."));
      }
      timer = setTimeout(reconcile, 10000);
    }
    reconcile();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [batchId, step]);

  // Form state
  const [productId, setProductId] = useState<string>("PL001");
  const [segment, setSegment] = useState<Segment>("All");
  const [city, setCity] = useState("");
  const [minProb, setMinProb] = useState(20);
  const [tone, setTone] = useState<Tone>("warm");
  const [maxLeads, setMaxLeads] = useState(20);

  // Results
  const [preview, setPreview] = useState<CampaignPreviewResponse | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  // Custom (edited/regenerated) messages keyed by customer_id
  const [customMessages, setCustomMessages] = useState<Record<string, string>>({});

  // Sandbox
  const [sandbox, setSandbox] = useState(true);
  const [sandboxNumber, setSandboxNumber] = useState("");

  // Derived
  const selectedCount = selected.size;

  // ── Handlers ─────────────────────────────────────────────────────────────

  async function handleFindLeads() {
    setError(null);
    setStep("loading");
    try {
      const res = await fetch("/api/campaigns/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_id: productId,
          segment: segment === "All" ? null : segment.toLowerCase(),
          city: city.trim() || null,
          min_conversion_probability: minProb / 100,   // slider is 0-100, API expects 0.0-1.0
          tone,
          max_leads: maxLeads,
          sender_backend: "whatsapp",
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: res.statusText }));
        throw new Error(err.detail ?? res.statusText);
      }
      const data: CampaignPreviewResponse = await res.json();
      setPreview(data);
      setSelected(new Set(data.leads.map((l) => l.customer_id)));
      setStep("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unknown error");
      setStep("configure");
    }
  }

  async function handleSend() {
    if (!preview || !storageKey || sending.current) return;
    const key = crypto.randomUUID();
    sessionStorage.setItem(storageKey, key);
    sending.current = true;
    setBatchId(key);
    setReceipt(null);
    setError(null);
    setStep("sending");
    const leads = preview.leads.filter((l) => selected.has(l.customer_id));
    try {
      const res = await fetch("/api/outreach/send-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request_id: key,
          drafts: leads.map((l) => ({
            customer_id: l.customer_id,
            customer_name: l.name,
            phone_number: sandbox ? sandboxNumber : "",
            message: customMessages[l.customer_id] || l.message_preview ||
              `Hi ${l.name.split(" ")[0]}! Your personalized offer for ${preview.product_name} is ready. Reply YES to learn more.`,
            product_id: productId,
            framework: "AIDA",
          })),
          sandbox,
          sandbox_number: sandbox ? sandboxNumber : "",
        }),
      });
      if (!res.ok && [401, 403, 404, 422].includes(res.status)) {
        sessionStorage.removeItem(storageKey);
        setBatchId("");
        const reason = await res.json().catch(() => ({}));
        setError(typeof reason.detail === "string" ? reason.detail : t("Lượt gửi bị từ chối", "Batch rejected"));
        setStep("review");
        return;
      }
      if (res.ok) setReceipt(await res.json());
    } catch {
      setError(t("Mất kết nối. Đang đối chiếu lượt gửi.", "Connection interrupted. Checking the batch receipt."));
    } finally {
      sending.current = false;
    }
    setStep("done");
  }

  function handleReset() {
    if (storageKey) sessionStorage.removeItem(storageKey);
    setBatchId("");
    setReceipt(null);
    setStep("configure");
    setPreview(null);
    setSelected(new Set());
    setError(null);
    setCustomMessages({});
  }

  function toggleLead(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAll() {
    if (preview) setSelected(new Set(preview.leads.map((l) => l.customer_id)));
  }

  function deselectAll() {
    setSelected(new Set());
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="max-w-4xl mx-auto">
      {/* Page header */}
      <div className="flex items-center gap-3 mb-8">
        <div className="w-10 h-10 rounded-xl gradient-primary grid place-items-center shadow-glow">
          <Rocket className="w-5 h-5 text-primary-foreground" />
        </div>
        <div>
          <h1 className="text-2xl font-display font-bold">{t("Chiến dịch Cá nhân", "Retail campaigns")}</h1>
          <p className="text-sm text-muted-foreground">{t("Find and reach the right customers in under 45 seconds")}</p>
        </div>
      </div>

      {/* Progress indicator */}
      <div className="flex items-center gap-2 mb-8">
        {(["configure", "review", "done"] as const).map((s, i) => {
          const stepIndex = { configure: 0, loading: 0, review: 1, sending: 1, done: 2 }[step];
          const isActive = i <= stepIndex;
          const isCurrent = (step === "configure" || step === "loading") ? i === 0 : step === "review" || step === "sending" ? i === 1 : i === 2;
          return (
            <div key={s} className="flex items-center gap-2">
              <div
                className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold transition-all ${
                  isCurrent
                    ? "gradient-primary text-primary-foreground"
                    : isActive
                    ? "bg-primary/20 text-primary"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                {i + 1}
              </div>
              <span className={`text-xs ${isCurrent ? "text-foreground font-medium" : "text-muted-foreground"}`}>
                {s === "configure" ? "Configure" : s === "review" ? t("Review Leads") : t("Done")}
              </span>
              {i < 2 && <div className={`w-8 h-px ${isActive && !isCurrent ? "bg-primary/40" : "bg-border"}`} />}
            </div>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        {/* ── Step 1: Configure ─────────────────────────────────────────────── */}
        {(step === "configure" || step === "loading") && (
          <motion.div key="configure" {...slideIn}>
            <Card className="p-6 lg:p-8 border-border/60">
              <h2 className="text-lg font-semibold mb-6 flex items-center gap-2">
                <Target className="w-4 h-4 text-primary" />
                {t("Configure Campaign")}
              </h2>

              <div className="space-y-7">
                {/* Product selector */}
                <div>
                  <label className="text-sm font-medium mb-2 block text-foreground">{t("Product")}</label>
                  <select
                    value={productId}
                    onChange={(e) => setProductId(e.target.value)}
                    className="w-full bg-input/60 border border-border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40 text-foreground"
                  >
                    {PRODUCTS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label} ({p.id})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Customer segment */}
                <div>
                  <label className="text-sm font-medium mb-2 block text-foreground">{t("Customer Segment")}</label>
                  <PillToggle<Segment>
                    options={SEGMENTS}
                    value={segment}
                    onChange={setSegment}
                  />
                </div>

                {/* City */}
                <div>
                  <label className="text-sm font-medium mb-2 block text-foreground">
                    City Filter{" "}
                    <span className="text-muted-foreground font-normal">(optional)</span>
                  </label>
                  <Input
                    placeholder={t("Any city")}
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="max-w-xs"
                  />
                </div>

                {/* Min conversion probability */}
                <div>
                  <label className="text-sm font-medium mb-1 block text-foreground">
                    {t("Minimum Conversion Probability")}
                  </label>
                  <p className="text-xs text-muted-foreground mb-4">
                    Only show leads with{" "}
                    <span className="text-primary font-semibold">&gt;{minProb}%</span> chance
                  </p>
                  <div className="flex items-center gap-4 max-w-md">
                    <span className="text-xs text-muted-foreground w-7">10%</span>
                    <Slider
                      min={10}
                      max={80}
                      step={5}
                      value={[minProb]}
                      onValueChange={([v]) => setMinProb(v)}
                      className="flex-1"
                    />
                    <span className="text-xs text-muted-foreground w-7">80%</span>
                  </div>
                </div>

                {/* Message tone */}
                <div>
                  <label className="text-sm font-medium mb-2 block text-foreground">{t("Message Tone")}</label>
                  <PillToggle<Tone>
                    options={TONES}
                    value={tone}
                    onChange={setTone}
                  />
                </div>

                {/* Max leads */}
                <div>
                  <label className="text-sm font-medium mb-2 block text-foreground">{t("Max Leads")}</label>
                  <div className="flex items-center gap-3 max-w-xs">
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={maxLeads}
                      onChange={(e) => setMaxLeads(Math.min(50, Math.max(1, Number(e.target.value))))}
                      className="w-24 text-center"
                    />
                    <span className="text-xs text-muted-foreground">{t("leads (max 50)")}</span>
                  </div>
                </div>

                {/* Error */}
                {error && (
                  <div className="text-sm text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg px-4 py-3">
                    {error}
                  </div>
                )}

                {/* Submit */}
                <div className="pt-2">
                  <Button
                    size="lg"
                    onClick={handleFindLeads}
                    disabled={step === "loading"}
                    className="gradient-primary text-primary-foreground shadow-glow font-semibold px-8 gap-2"
                  >
                    {step === "loading" ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {t("Finding best leads…")}
                      </>
                    ) : (
                      <>
                        <Zap className="w-4 h-4" />
                        {t("Find Best Leads →")}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </Card>
          </motion.div>
        )}

        {/* ── Step 2: Review ────────────────────────────────────────────────── */}
        {step === "review" && error && <p role="alert" className="text-destructive">{error}</p>}
        {step === "review" && preview && (
          <motion.div key="review" {...slideIn}>
            {/* Campaign summary strip */}
            <div className="glass rounded-xl border border-border/60 px-5 py-3.5 mb-5 flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <div className="flex items-center gap-2 text-sm">
                <Users className="w-4 h-4 text-primary" />
                <span className="font-semibold">{preview.total_leads} leads found</span>
              </div>
              <div className="w-px h-4 bg-border hidden sm:block" />
              <span className="text-sm text-muted-foreground">
                ~<span className="text-foreground font-medium">{preview.estimated_conversions}</span> likely conversions
              </span>
              <div className="w-px h-4 bg-border hidden sm:block" />
              <span className="text-sm text-muted-foreground">
                Product: <span className="text-foreground font-medium">{preview.product_name}</span>
              </span>
              <div className="w-px h-4 bg-border hidden sm:block" />
              <span className="text-sm text-muted-foreground">
                Segment:{" "}
                <span className="text-foreground font-medium capitalize">
                  {segment}
                </span>
              </span>
            </div>

            {/* Select controls */}
            <div className="flex items-center gap-3 mb-4">
              <span className="text-sm text-muted-foreground mr-auto">
                {selectedCount} of {preview.total_leads} selected
              </span>
              <button
                onClick={selectAll}
                className="text-xs text-primary hover:underline font-medium"
              >
                {t("Select All")}
              </button>
              <span className="text-muted-foreground">·</span>
              <button
                onClick={deselectAll}
                className="text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                {t("Deselect All")}
              </button>
            </div>

            {/* Lead grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
              {preview.leads.map((lead) => (
                <LeadCard
                  key={lead.customer_id}
                  lead={lead}
                  checked={selected.has(lead.customer_id)}
                  onToggle={() => toggleLead(lead.customer_id)}
                  productId={productId}
                  tone={tone}
                  onMessageChange={(cid, msg) =>
                    setCustomMessages((prev) => ({ ...prev, [cid]: msg }))
                  }
                />
              ))}
            </div>

            {/* Action bar */}
            <div className="sticky bottom-4 glass-strong border border-border rounded-xl px-4 py-3 shadow-xl space-y-3">
              {/* Sandbox toggle row */}
              <div className="flex items-center gap-3 flex-wrap">
                <FlaskConical className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                <span className="text-xs font-semibold text-amber-400">{t("Sandbox Mode")}</span>
                <button
                  onClick={() => setSandbox((v) => !v)}
                  className={`relative w-9 h-5 rounded-full transition-colors flex-shrink-0 ${
                    sandbox ? "bg-amber-500/70" : "bg-muted"
                  }`}
                >
                  <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-all ${
                    sandbox ? "left-4" : "left-0.5"
                  }`} />
                </button>
                {sandbox && (
                  <>
                    <Phone className="w-3 h-3 text-amber-400/70" />
                    <input
                      type="tel"
                      value={sandboxNumber}
                      onChange={(e) => setSandboxNumber(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      className="font-mono text-xs bg-amber-500/5 border border-amber-500/30 rounded px-2 py-1 text-amber-200 outline-none w-36"
                      placeholder="+84…"
                    />
                    <span className="text-[10px] text-amber-400/60">{t("All messages → this number")}</span>
                  </>
                )}
                {!sandbox && (
                  <span className="text-[10px] text-muted-foreground">{t("🚀 Production — messages go to real customers")}</span>
                )}
              </div>

              {/* Send / Reconfigure row */}
              <div className="flex items-center gap-4">
                <button
                  onClick={() => setStep("configure")}
                  className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition"
                >
                  <ChevronLeft className="w-4 h-4" />
                  {t("Reconfigure")}
                </button>
                <div className="flex-1" />
                <Button
                  size="lg"
                  onClick={handleSend}
                  disabled={selectedCount === 0 || (sandbox && !sandboxNumber.trim())}
                  className="gradient-primary text-primary-foreground shadow-glow font-semibold gap-2"
                >
                  <MessageCircle className="w-4 h-4" />
                  {sandbox
                    ? `Send ${selectedCount} → ${sandboxNumber} (sandbox)`
                    : `Send Campaign (${selectedCount} leads)`}
                </Button>
              </div>
            </div>
          </motion.div>
        )}

        {/* ── Step 3: Sending ───────────────────────────────────────────────── */}
        {step === "sending" && (
          <motion.div key="sending" {...slideIn}>
            <Card className="p-12 flex flex-col items-center gap-6 border-border/60">
              <div className="w-16 h-16 rounded-2xl gradient-primary grid place-items-center shadow-glow">
                <Loader2 className="w-8 h-8 text-primary-foreground animate-spin" />
              </div>
              <div className="text-center">
                <h2 className="text-xl font-semibold mb-2">{t("Sending Campaign…")}</h2>
                <p className="text-muted-foreground text-sm">
                  Sending to {selectedCount} leads via WhatsApp
                </p>
              </div>
              <div className="w-64 bg-muted rounded-full h-2 overflow-hidden">
                <motion.div
                  className="h-full gradient-primary rounded-full"
                  initial={{ width: "0%" }}
                  animate={{ width: "100%" }}
                  transition={{ duration: 2.5, ease: "easeInOut" }}
                />
              </div>
            </Card>
          </motion.div>
        )}

        {/* ── Step 4: Done ──────────────────────────────────────────────────── */}
        {step === "done" && (
          <motion.div key="done" {...slideIn}>
            <Card className="p-12 flex flex-col items-center gap-6 border-border/60 text-center">
              <div aria-live="polite">
                <h2 className="text-2xl font-display font-bold mb-2">{t("Kết quả gửi chiến dịch", "Campaign send results")}</h2>
                {receipt && (
                  <dl className="grid grid-cols-2 gap-x-8 gap-y-2 text-left">
                    {[
                      [t("Nhà cung cấp đã tiếp nhận", "Accepted by provider"), receipt.sent],
                      [t("Bị chặn", "Blocked"), receipt.rejected],
                      [t("Gửi lỗi", "Failed"), receipt.failed],
                      [t("Mô phỏng", "Simulated"), receipt.simulated],
                      [t("Chưa xác nhận", "Unconfirmed"), receipt.unknown],
                      [t("Chờ kết quả", "Pending"), receipt.pending],
                      [t("Chưa bắt đầu", "Not started"), receipt.unsent],
                    ].map(([label, count]) => <div key={label}><dt>{label}</dt><dd className="font-bold">{count}</dd></div>)}
                  </dl>
                )}
                {error && <p role="alert" className="mt-2">{error}</p>}
                {!receipt && !error && <p>{t("Đang lấy kết quả gửi…", "Checking batch receipt…")}</p>}
                <small>{batchId}</small>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
                <Link to="/conversations">
                  <Button size="lg" className="gradient-primary text-primary-foreground shadow-glow font-semibold gap-2">
                    <MessageCircle className="w-4 h-4" />
                    {t("View Conversations →")}
                  </Button>
                </Link>
                <Button size="lg" variant="outline" onClick={handleReset} className="gap-2">
                  <RefreshCw className="w-4 h-4" />
                  {t("New Campaign")}
                </Button>
              </div>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
