export function Brand({ centered = false }: { centered?: boolean }) {
  return (
    <div className={`flex min-w-0 items-center gap-3 ${centered ? "justify-center mb-5" : ""}`}>
      <img src="/craftbyte-logo.png" alt="" width={44} height={44} className="size-11 shrink-0" />
      <div className="min-w-0 text-left leading-tight">
        <div className="font-display text-xl font-bold tracking-tight text-[#fff0ce]">
          craft<span className="ml-1 text-[#f3c56d]">byte</span>
        </div>
      </div>
    </div>
  );
}
