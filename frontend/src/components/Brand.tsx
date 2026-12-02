import { t } from "@/lib/i18n";

export function Brand({ centered = false }: { centered?: boolean }) {
  return (
    <div className={`flex min-w-0 items-center gap-3 ${centered ? "justify-center mb-5" : ""}`}>
      <img src="/craftbyte-logo.png" alt="" width={44} height={44} className="size-11 shrink-0" />
      <div className="min-w-0 text-left leading-tight">
        <div className="font-display text-xl font-bold tracking-tight text-[#fff0ce]">
          craft<span className="ml-1 text-[#f3c56d]">byte</span>
        </div>
        <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          {t("Quản lý chi nhánh", "Branch management")}
        </div>
      </div>
    </div>
  );
}
