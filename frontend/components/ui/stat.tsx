import clsx from "clsx";
import type { ReactNode } from "react";
import { Skeleton } from "./primitives";

/** A headline number with its label. `accent` draws the thin coloured rule at the top. */
export function StatTile({
  label,
  value,
  sub,
  icon,
  accent = "none",
  valueClassName,
  loading,
  footer,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  accent?: "none" | "brand" | "ok" | "warn" | "crit" | "data";
  valueClassName?: string;
  loading?: boolean;
  footer?: ReactNode;
}) {
  const bar = {
    none: "bg-transparent",
    brand: "bg-brand",
    ok: "bg-ok",
    warn: "bg-warn",
    crit: "bg-crit",
    data: "bg-data",
  }[accent];
  return (
    <div className="relative overflow-hidden rounded-xl border border-line bg-surface/85 p-4 backdrop-blur-sm sm:p-5">
      <span className={clsx("absolute inset-x-0 top-0 h-0.5", bar)} />
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium uppercase tracking-[0.09em] text-ink-3">{label}</p>
        {icon && <span className="text-ink-3">{icon}</span>}
      </div>
      {loading ? (
        <>
          <Skeleton className="mt-3 h-8 w-28" />
          <Skeleton className="mt-2 h-3.5 w-36" />
        </>
      ) : (
        <>
          <div className={clsx("mt-2 text-[28px] font-semibold leading-9 tracking-tight text-ink", valueClassName)}>
            {value}
          </div>
          {sub && <p className="mt-1 text-[13px] leading-5 text-ink-3">{sub}</p>}
          {footer && <div className="mt-2">{footer}</div>}
        </>
      )}
    </div>
  );
}
