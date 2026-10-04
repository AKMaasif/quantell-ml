"use client";

import clsx from "clsx";
import { CircleAlert, Inbox, LoaderCircle, RotateCcw } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import type { ApiError } from "@/lib/api";

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <section
      className={clsx(
        "rounded-xl border border-line bg-surface/85 shadow-[0_1px_0_0_rgb(255_255_255/0.03)_inset] backdrop-blur-sm",
        className,
      )}
    >
      {children}
    </section>
  );
}

export function CardHeader({
  title,
  subtitle,
  action,
  icon,
}: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
      <div className="flex min-w-0 items-start gap-3">
        {icon && <span className="mt-0.5 text-ink-3">{icon}</span>}
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-tight text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[13px] leading-5 text-ink-3">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </header>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
  loading?: boolean;
};

export const buttonClass = (variant: ButtonProps["variant"] = "secondary", size: ButtonProps["size"] = "md") =>
  clsx(
    "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors duration-150",
    "disabled:cursor-not-allowed disabled:opacity-50",
    size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm",
    variant === "primary" && "bg-brand text-white shadow-[0_6px_20px_-8px_rgb(255_107_0/0.8)] hover:bg-brand-soft",
    variant === "secondary" && "border border-line-strong bg-surface-2 text-ink hover:bg-surface-3",
    variant === "ghost" && "text-ink-2 hover:bg-surface-2 hover:text-ink",
  );

export function Button({ variant, size, loading, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button className={clsx(buttonClass(variant, size), className)} disabled={disabled || loading} {...rest}>
      {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Select({
  label,
  className,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return (
    <label className={clsx("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-3">{label}</span>
      <select
        className="h-10 w-full min-w-0 rounded-lg border border-line-strong bg-surface-2 px-3 text-sm text-ink transition-colors hover:bg-surface-3 disabled:opacity-50"
        {...rest}
      >
        {children}
      </select>
    </label>
  );
}

export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-3">{label}</span>
      <div role="group" aria-label={label} className="flex h-10 rounded-lg border border-line-strong bg-surface-2 p-1">
        {options.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            className={clsx(
              "flex-1 whitespace-nowrap rounded-md px-3 text-[13px] font-medium transition-colors",
              option.value === value ? "bg-brand text-white" : "text-ink-2 hover:text-ink",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={clsx("skeleton", className)} />;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
}: {
  title: string;
  description?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 flex size-11 items-center justify-center rounded-full border border-line bg-surface-2 text-ink-3">
        {icon ?? <Inbox className="size-5" aria-hidden />}
      </div>
      <p className="text-sm font-medium text-ink">{title}</p>
      {description && <p className="mt-1 max-w-md text-[13px] leading-5 text-ink-3">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Shown when a real request failed. Demo data is never substituted here. */
export function ErrorState({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 flex size-11 items-center justify-center rounded-full border border-crit/40 bg-crit/10 text-crit">
        <CircleAlert className="size-5" aria-hidden />
      </div>
      <p className="text-sm font-medium text-ink">
        {error.code === "network_error" ? "Backend unreachable" : "Could not load this data"}
      </p>
      <p className="mt-1 max-w-lg text-[13px] leading-5 text-ink-2">{error.message}</p>
      <p className="mt-1 font-mono text-[11px] text-ink-3">{error.code}</p>
      {onRetry && (
        <Button size="sm" className="mt-4" onClick={onRetry}>
          <RotateCcw className="size-3.5" aria-hidden /> Try again
        </Button>
      )}
    </div>
  );
}

/** Small caption used for every simulated / estimated figure. */
export function EstimateNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={clsx("flex items-start gap-1.5 text-[12px] leading-4 text-ink-3", className)}>
      <CircleAlert className="mt-px size-3.5 shrink-0 text-warn" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
