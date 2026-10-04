import clsx from "clsx";
import { CircleCheck, CircleDashed, OctagonAlert, TriangleAlert } from "lucide-react";
import type { RiskLevel, Severity } from "@/lib/types";

// Status is always icon + label + colour, never colour alone.
const TONES = {
  ok: "border-ok/35 bg-ok/10 text-ok",
  warn: "border-warn/40 bg-warn/10 text-warn",
  crit: "border-crit/45 bg-crit/12 text-crit",
  high: "border-brand/45 bg-brand/12 text-brand-soft",
  muted: "border-line-strong bg-surface-2 text-ink-2",
} as const;

const pill = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium";

const RISK: Record<RiskLevel, { label: string; tone: keyof typeof TONES; Icon: typeof CircleCheck }> = {
  normal: { label: "Normal", tone: "ok", Icon: CircleCheck },
  warning: { label: "Warning", tone: "warn", Icon: TriangleAlert },
  critical: { label: "Critical", tone: "crit", Icon: OctagonAlert },
  unconfigured: { label: "No threshold", tone: "muted", Icon: CircleDashed },
};

export function RiskBadge({ level, label, className }: { level: RiskLevel; label?: string; className?: string }) {
  const { label: fallback, tone, Icon } = RISK[level];
  return (
    <span className={clsx(pill, TONES[tone], className)}>
      <Icon className="size-3.5" aria-hidden />
      {label ?? fallback}
    </span>
  );
}

const SEVERITY: Record<Severity, { label: string; tone: keyof typeof TONES; Icon: typeof CircleCheck }> = {
  medium: { label: "Medium", tone: "warn", Icon: TriangleAlert },
  high: { label: "High", tone: "high", Icon: TriangleAlert },
  critical: { label: "Critical", tone: "crit", Icon: OctagonAlert },
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  const { label, tone, Icon } = SEVERITY[severity];
  return (
    <span className={clsx(pill, TONES[tone])}>
      <Icon className="size-3.5" aria-hidden />
      {label}
    </span>
  );
}

export function TechBadge({ technology }: { technology: string }) {
  return (
    <span className="inline-flex items-center rounded-md border border-line-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-2">
      {technology}
    </span>
  );
}

export const riskTextClass: Record<RiskLevel, string> = {
  normal: "text-ok",
  warning: "text-warn",
  critical: "text-crit",
  unconfigured: "text-ink-2",
};
