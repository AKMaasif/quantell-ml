"use client";

import clsx from "clsx";
import {
  Banknote,
  Bell,
  ChartLine,
  Clock,
  Database,
  FlaskConical,
  LayoutDashboard,
  Menu,
  RadioTower,
  TriangleAlert,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { fmtDateTime, fmtDay } from "@/lib/format";
import { ToastProvider } from "@/components/ui/toast";
import { AppDataProvider, useAppData } from "./app-data";

const NAV = [
  { href: "/dashboard", label: "Overview", title: "NOC Overview", icon: LayoutDashboard },
  { href: "/predictions", label: "Predictions", title: "Prediction Explorer", icon: ChartLine },
  { href: "/anomalies", label: "Anomalies", title: "Anomaly Center", icon: TriangleAlert },
  { href: "/impact", label: "Business Impact", title: "Business Impact", icon: Banknote },
  { href: "/data", label: "Data & Model", title: "Data & Model", icon: Database },
] as const;

function EngineStatus() {
  const { health, healthError, loading, demo } = useAppData();
  const state = demo
    ? { label: "Demo data", dot: "bg-warn", note: "Sample fixtures, backend not used" }
    : healthError
      ? { label: "Offline", dot: "bg-crit", note: "Backend unreachable" }
      : health
        ? { label: "Online", dot: "bg-ok", note: `${health.ml_engine} · ${health.cells_ready} cells` }
        : { label: loading ? "Connecting…" : "Unknown", dot: "bg-ink-3", note: "Checking engine" };
  return (
    <div className="rounded-xl border border-line bg-surface-2/70 p-3.5">
      <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-3">AI Forecast Engine</p>
      <div className="mt-1.5 flex items-center gap-2">
        <span className="relative flex size-2.5">
          {state.label === "Online" && (
            <span className={clsx("absolute inline-flex size-full animate-ping rounded-full opacity-60", state.dot)} />
          )}
          <span className={clsx("relative inline-flex size-2.5 rounded-full", state.dot)} />
        </span>
        <span className="text-sm font-semibold text-ink">{state.label}</span>
      </div>
      <p className="mt-1 truncate text-xs text-ink-3">{state.note}</p>
    </div>
  );
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname();
  return (
    <>
      {open && <button aria-label="Close menu" className="fixed inset-0 z-30 bg-black/60 lg:hidden" onClick={onClose} />}
      <aside
        className={clsx(
          "fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-line bg-surface/95 backdrop-blur-md transition-transform duration-200",
          open ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-line px-5">
          <Link href="/dashboard" className="flex items-center gap-3" onClick={onClose}>
            <span className="flex size-9 items-center justify-center rounded-lg bg-brand text-white shadow-[0_8px_24px_-10px_rgb(255_107_0/0.9)]">
              <RadioTower className="size-5" aria-hidden />
            </span>
            <span className="leading-tight">
              <span className="block text-[13px] font-bold tracking-[0.22em] text-brand">HUTCH</span>
              <span className="block text-[15px] font-semibold tracking-tight text-ink">PredictNOC</span>
            </span>
          </Link>
          <button className="rounded p-1 text-ink-3 hover:text-ink lg:hidden" onClick={onClose} aria-label="Close menu">
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <nav aria-label="Main" className="flex-1 space-y-1 overflow-y-auto p-3">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                onClick={onClose}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                  active ? "bg-brand/12 text-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
                )}
              >
                {active && <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-brand" />}
                <Icon className={clsx("size-[18px]", active ? "text-brand" : "text-ink-3 group-hover:text-ink-2")} aria-hidden />
                {label}
              </Link>
            );
          })}
        </nav>

        <div className="p-3">
          <EngineStatus />
        </div>
      </aside>
    </>
  );
}

function Topbar({ onMenu }: { onMenu: () => void }) {
  const pathname = usePathname();
  const { cells, healthError, cellsError, demo } = useAppData();
  const title = NAV.find((n) => pathname.startsWith(n.href))?.title ?? "PredictNOC";

  const forecastEnd = cells?.map((c) => c.forecast_end).filter(Boolean).sort().at(-1);
  const lastUpdate = cells?.map((c) => c.last_update).sort().at(-1);
  const activeAnomalies = cells?.reduce((sum, c) => sum + c.anomalies_latest_day, 0) ?? 0;
  const offline = Boolean(healthError || cellsError);

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-4 border-b border-line bg-bg/80 px-4 backdrop-blur-md sm:px-6">
      <button className="rounded-lg p-2 text-ink-2 hover:bg-surface-2 lg:hidden" onClick={onMenu} aria-label="Open menu">
        <Menu className="size-5" aria-hidden />
      </button>
      <h1 className="truncate text-lg font-semibold tracking-tight text-ink">{title}</h1>

      <div className="ml-auto flex items-center gap-2 sm:gap-3">
        {demo && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-warn/40 bg-warn/10 px-2.5 py-1 text-xs font-semibold text-warn">
            <FlaskConical className="size-3.5" aria-hidden /> DEMO DATA
          </span>
        )}
        <span
          className={clsx(
            "hidden items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium md:inline-flex",
            offline ? "border-crit/40 bg-crit/10 text-crit" : "border-line-strong bg-surface-2 text-ink-2",
          )}
        >
          <span className={clsx("size-1.5 rounded-full", offline ? "bg-crit" : forecastEnd ? "bg-ok" : "bg-ink-3")} />
          {offline
            ? "Forecast engine unreachable"
            : forecastEnd
              ? `Forecast current · through ${fmtDay(forecastEnd)}`
              : cells && cells.length === 0
                ? "No trained cells"
                : "Loading forecast status…"}
        </span>
        {lastUpdate && (
          <span className="hidden items-center gap-1.5 text-xs text-ink-3 xl:inline-flex">
            <Clock className="size-3.5" aria-hidden />
            Model updated {fmtDateTime(lastUpdate)}
          </span>
        )}
        <Link
          href="/anomalies"
          className="relative rounded-lg border border-line-strong bg-surface-2 p-2 text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink"
          aria-label={`${activeAnomalies} active anomalies. Open Anomaly Center`}
        >
          <Bell className="size-[18px]" aria-hidden />
          {activeAnomalies > 0 && (
            <span className="absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-crit px-1 text-[10px] font-bold text-white">
              {activeAnomalies > 99 ? "99+" : activeAnomalies}
            </span>
          )}
        </Link>
      </div>
    </header>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <AppDataProvider>
      <ToastProvider>
        <Sidebar open={menuOpen} onClose={() => setMenuOpen(false)} />
        <div className="flex min-h-screen min-w-0 flex-col lg:pl-64">
          <Topbar onMenu={() => setMenuOpen(true)} />
          <main className="mx-auto w-full max-w-[1680px] flex-1 px-4 py-6 sm:px-6">{children}</main>
        </div>
      </ToastProvider>
    </AppDataProvider>
  );
}
