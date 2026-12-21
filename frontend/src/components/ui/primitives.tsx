import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Link } from "react-router-dom";

export type ButtonVariant = "pri" | "gold" | "line" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "md" | "sm";
}

export function Button({
  variant = "pri",
  size = "md",
  className = "",
  type = "button",
  ...rest
}: ButtonProps) {
  const classes = [
    "btn",
    `btn-${variant}`,
    size === "sm" ? "btn-sm" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return <button type={type} className={classes} {...rest} />;
}

export function Card({
  children,
  flush = false,
  className = "",
}: {
  children: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  return (
    <div className={["card", flush ? "card-flush" : "", className].filter(Boolean).join(" ")}>
      {children}
    </div>
  );
}

export function KPICard({
  label,
  value,
  delta,
  deltaDirection = "flat",
  accent,
  to,
  onClick,
  active = false,
  hint,
}: {
  label: string;
  value: string | number;
  delta?: string;
  deltaDirection?: "up" | "down" | "flat";
  accent?: "gold" | "red" | "green" | "blue" | "purple";
  to?: string;
  onClick?: () => void;
  active?: boolean;
  hint?: string;
}) {
  const accentClass = accent ? `c-${accent}` : "";
  const interactiveClass = to || onClick ? "kpi-interactive" : "";
  const activeClass = active ? "kpi-active" : "";
  const cls = `card kpi ${accentClass} ${interactiveClass} ${activeClass}`.trim();

  const inner = (
    <>
      <div className="kpi-top">
        <div className="kpi-label">{label}</div>
        {hint && <span className="kpi-hint">{hint}</span>}
      </div>
      <div className="kpi-value">{value}</div>
      {delta && <div className={`kpi-delta ${deltaDirection}`}>{delta}</div>}
    </>
  );

  if (to) {
    return (
      <Link to={to} className={cls}>
        {inner}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cls} aria-pressed={active}>
        {inner}
      </button>
    );
  }
  return <div className={cls}>{inner}</div>;
}

export type BadgeTone = "ok" | "warn" | "bad" | "info" | "neutral" | "gold";

export function Badge({
  children,
  tone = "neutral",
  dot = false,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  dot?: boolean;
}) {
  const dotClass =
    tone === "ok" || tone === "warn" || tone === "bad" || tone === "info" ? `dot-${tone}` : "";
  return (
    <span className={`badge b-${tone}`}>
      {dot && dotClass ? <span className={`dot-ind ${dotClass}`} /> : null}
      {children}
    </span>
  );
}

export function Callout({
  title,
  children,
  tone = "default",
}: {
  title: string;
  children: ReactNode;
  tone?: "default" | "ok" | "warn" | "bad";
}) {
  const cls = tone === "default" ? "callout" : `callout ${tone}`;
  return (
    <div className={cls}>
      <div className="callout-t">{title}</div>
      <div>{children}</div>
    </div>
  );
}

export function AlertRow({
  severity,
  title,
  description,
  meta,
}: {
  severity: "crit" | "med" | "info";
  title: string;
  description: string;
  meta?: string;
}) {
  return (
    <div className={`alert-row sev-${severity}`}>
      <div>
        <div className="alert-t">{title}</div>
        <div className="alert-d">{description}</div>
        {meta && <div className="alert-meta">{meta}</div>}
      </div>
    </div>
  );
}

export interface TableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  nextCursor,
  onLoadMore,
  emptyText = "No records found.",
}: {
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  nextCursor?: string | null;
  onLoadMore?: (cursor: string) => void;
  emptyText?: string;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.key}>{col.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="muted">
                {emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((col) => (
                  <td key={col.key}>{col.render(row)}</td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
      {nextCursor && onLoadMore && (
        <div className="card-body">
          <Button variant="line" size="sm" onClick={() => onLoadMore(nextCursor)}>
            Load more
          </Button>
        </div>
      )}
    </div>
  );
}

import type { CompanyType } from "../../lib/format";
import type { InTransitLeg, StageBatchProgress } from "../../lib/types";

export interface ChainStep {
  label: string;
  code: string;
  quantity: number;
}

const DEFAULT_CHAIN_LABELS: Array<{
  key: string;
  label: string;
  code: string;
  tier?: CompanyType;
}> = [
  { key: "manufacturer", label: "Manufacturer", code: "MFR", tier: "MANUFACTURER" },
  { key: "distributor", label: "Distributor", code: "DST", tier: "DISTRIBUTOR" },
  { key: "supplier", label: "Supplier", code: "SUP", tier: "SUPPLIER" },
  { key: "dealer", label: "Dealer", code: "DLR", tier: "DEALER" },
  { key: "retailer", label: "Retailer", code: "RTL", tier: "RETAILER" },
  { key: "customer", label: "Customer (Sold)", code: "CUS" },
];

/** Canonical custody chain strip ordered MFR -> DST -> SUP -> DLR -> RTL -> CUS (D1). */
export function ChainStrip({
  counts,
  inTransit = 0,
  inTransitLegs,
  stageBatches,
  enabledTiers,
  visibleStages,
  loading = false,
}: {
  counts: Partial<Record<string, number>>;
  inTransit?: number;
  inTransitLegs?: InTransitLeg[];
  stageBatches?: StageBatchProgress[];
  enabledTiers?: CompanyType[] | null;
  visibleStages?: string[] | null;
  loading?: boolean;
}) {
  const visibleLabels = DEFAULT_CHAIN_LABELS.filter((step) => {
    if (visibleStages && visibleStages.length > 0) {
      return visibleStages.includes(step.key);
    }
    if (!step.tier || !enabledTiers || enabledTiers.length === 0) return true;
    if (enabledTiers.includes(step.tier)) return true;
    const hasStock = (counts[step.key] ?? 0) > 0;
    const hasTransit =
      inTransitLegs?.some(
        (leg) =>
          leg.quantity > 0 && (leg.from_tier === step.key || leg.to_tier === step.key),
      ) ?? false;
    return hasStock || hasTransit;
  });

  let currentStageIndex = -1;
  const inTransitConnectors = new Set<number>();
  if (!loading) {
    visibleLabels.forEach((step, idx) => {
      if ((counts[step.key] ?? 0) > 0) {
        currentStageIndex = Math.max(currentStageIndex, idx);
      }
    });

    if (inTransitLegs !== undefined) {
      for (const leg of inTransitLegs) {
        if (leg.quantity <= 0) continue;
        const fromIdx = visibleLabels.findIndex((s) => s.key === leg.from_tier);
        const toIdx = visibleLabels.findIndex((s) => s.key === leg.to_tier);
        if (fromIdx >= 0) {
          currentStageIndex = Math.max(currentStageIndex, fromIdx);
        }
        if (fromIdx >= 0 && toIdx > fromIdx) {
          for (let i = fromIdx; i < toIdx; i += 1) {
            inTransitConnectors.add(i);
          }
        }
      }
    } else if (currentStageIndex === -1 && inTransit > 0) {
      inTransitConnectors.add(0);
    }
  }

  return (
    <div className="chain-strip" aria-label="Supply chain custody order">
      {visibleLabels.map((step, idx) => {
        const qty = counts[step.key] ?? 0;
        const isCurrent = idx === currentStageIndex;
        const isCompleted = idx < currentStageIndex;
        const isLineInTransit = inTransitConnectors.has(idx);
        const isLineCompleted = idx < currentStageIndex && !isLineInTransit;
        const isDraining =
          Boolean(step.tier && enabledTiers && enabledTiers.length > 0 && !enabledTiers.includes(step.tier));
        const batchesForStage = !loading && stageBatches
          ? stageBatches.filter((b) => b.stage === step.key)
          : [];
        return (
          <div key={step.key} style={{ display: "contents" }}>
            <div
              className={`chain-node${isCurrent ? " current" : ""}${isCompleted ? " completed" : ""}`}
              aria-current={isCurrent ? "step" : undefined}
            >
              <div className="chain-circle">{step.code}</div>
              <div className="lbl">
                {step.label}
                {isDraining && (
                  <span style={{ display: "block", fontSize: 10, color: "#c2410c" }}>
                    (Draining)
                  </span>
                )}
              </div>
              <div className="qty">{loading ? "…" : `${qty} units`}</div>
              {batchesForStage.length > 0 && (
                <div className="chain-batches">
                  {batchesForStage.map((b) => (
                    <div
                      key={`${b.stage}-${b.batch_id}`}
                      className="chain-batch-pill"
                      title={`Batch ${b.batch_number} (${b.batch_id}): ${b.dispatched_units} / ${b.total_units} units`}
                    >
                      <span>{b.batch_number}</span>
                      <span>{`${b.dispatched_units}/${b.total_units}`}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {idx < visibleLabels.length - 1 && (
              <div
                className={`chain-conn${isLineCompleted ? " completed" : ""}${isLineInTransit ? " in-transit" : ""}`}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function StockProgress({
  segments,
}: {
  segments: Array<{ label: string; value: number; color: string }>;
}) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  return (
    <div>
      <div className="pbar">
        {segments.map((seg) => (
          <span
            key={seg.label}
            style={{
              width: total > 0 ? `${(seg.value / total) * 100}%` : "0%",
              background: seg.color,
            }}
          />
        ))}
      </div>
      <div className="pbar-legend">
        {segments.map((seg) => (
          <span key={seg.label}>
            <i style={{ background: seg.color }} />
            {seg.label}: {seg.value}
          </span>
        ))}
      </div>
    </div>
  );
}

export interface TimelineEntry {
  id: string;
  timestamp: string;
  title: string;
  subtitle?: string;
  flagged?: boolean;
}

export function Timeline({ items }: { items: TimelineEntry[] }) {
  return (
    <div className="timeline">
      {items.map((item) => (
        <div key={item.id} className={`t-item ${item.flagged ? "bad" : ""}`.trim()}>
          <div className="t-date">{item.timestamp}</div>
          <div className="t-title">{item.title}</div>
          {item.subtitle && <div className="t-city">{item.subtitle}</div>}
        </div>
      ))}
    </div>
  );
}
