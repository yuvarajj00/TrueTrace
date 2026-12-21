import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Badge,
  Button,
  Callout,
  Card,
  KPICard,
  ReasonModal,
  StockProgress,
} from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { TIER_LABELS, formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback } from "../../lib/formErrors";
import { shortHash } from "../../lib/fraudDisplay";
import type {
  AdminAlertItem,
  AdminCompanyItem,
  AdminCompanyPartnerLinkItem,
  AdminOverviewResponse,
  AuditLogItem,
  OpsActionQueueResponse,
  OpsMissingShipmentItem,
  OpsSummaryResponse,
  OpsSuspendedCompanyItem,
  PageResponse,
  SupportEscalationItem,
} from "../../lib/types";
import { AdminLayout } from "./AdminLayout";
import { LinkedBrandsBadges, UnitInspectorModal, isUuid } from "./AdminShared";

type OpsQueueTab = "REJECTED_LINKS" | "SUSPENDED" | "MISSING" | "ESCALATIONS";

type OpsModalAction =
  | { kind: "CLEAR_REJECTED"; link: AdminCompanyPartnerLinkItem }
  | { kind: "REACTIVATE_ORG"; companyId: string; companyName: string }
  | { kind: "SUSPEND_ORG"; companyId: string; companyName: string }
  | { kind: "RESOLVE_MISSING"; item: OpsMissingShipmentItem };

const TIER_MIX_CONFIG = [
  { key: "MANUFACTURER", label: "Manufacturers", color: "#b8872f" },
  { key: "DISTRIBUTOR", label: "Distributors", color: "#0d4f44" },
  { key: "SUPPLIER", label: "Suppliers", color: "#17846f" },
  { key: "DEALER", label: "Dealers", color: "#1d4ed8" },
  { key: "RETAILER", label: "Retailers", color: "#7c3aed" },
] as const;

export function OpsConsoleView() {
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [opsSummary, setOpsSummary] = useState<OpsSummaryResponse | null>(null);
  const [actionQueue, setActionQueue] = useState<OpsActionQueueResponse>({
    rejected_links: [],
    suspended_companies: [],
    missing_items: [],
    ops_escalations: [],
  });
  const [brands, setBrands] = useState<AdminCompanyItem[]>([]);
  const [recentCompanies, setRecentCompanies] = useState<AdminCompanyItem[]>([]);
  const [alerts, setAlerts] = useState<AdminAlertItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [queueTab, setQueueTab] = useState<OpsQueueTab>("REJECTED_LINKS");
  const [quickQuery, setQuickQuery] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [previewCompany, setPreviewCompany] = useState<AdminCompanyItem | null>(null);
  const [inspectUnitId, setInspectUnitId] = useState<string | null>(null);
  const [modalAction, setModalAction] = useState<OpsModalAction | null>(null);

  const loadConsoleData = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [ov, opsSum, queueRes, mfrs, allCos, alertsRes, auditRes] = await Promise.all([
        apiRequest<AdminOverviewResponse>("/api/v1/admin/overview").catch(() => null),
        apiRequest<OpsSummaryResponse>("/api/v1/admin/ops/summary").catch(() => null),
        apiRequest<OpsActionQueueResponse>("/api/v1/admin/ops/action-queue?limit=20").catch(
          () => null,
        ),
        apiRequest<PageResponse<AdminCompanyItem>>(
          "/api/v1/admin/companies?type=MANUFACTURER&limit=10",
        ),
        apiRequest<PageResponse<AdminCompanyItem>>("/api/v1/admin/companies?limit=25"),
        apiRequest<PageResponse<AdminAlertItem>>("/api/v1/admin/alerts?limit=8").catch(
          () => null,
        ),
        apiRequest<PageResponse<AuditLogItem>>(
          "/api/v1/admin/audit-logs?exclude_reads=true&limit=6",
        ).catch(() => null),
      ]);

      if (ov && ov.companies && ov.partner_links && ov.fraud_alerts && ov.fraud_reports) {
        setOverview(ov);
      }
      if (opsSum && typeof opsSum.active_categories === "number") {
        setOpsSummary(opsSum);
      }
      if (queueRes && Array.isArray(queueRes.rejected_links)) {
        setActionQueue(queueRes);
      }
      if (Array.isArray(mfrs?.items)) {
        setBrands(mfrs.items);
      }
      if (Array.isArray(allCos?.items)) {
        setRecentCompanies(allCos.items);
      }
      if (Array.isArray(alertsRes?.items)) {
        setAlerts(alertsRes.items);
      }
      if (Array.isArray(auditRes?.items)) {
        setAuditLogs(auditRes.items.slice(0, 6));
      }
    } catch (err) {
      setErrorMsg(extractProblemFeedback(err).banner);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConsoleData();
  }, [loadConsoleData]);

  async function handleQuickLookup(ev: FormEvent) {
    ev.preventDefault();
    const trimmed = quickQuery.trim();
    if (!trimmed) return;
    setLookupError(null);
    if (isUuid(trimmed)) {
      setInspectUnitId(trimmed);
      return;
    }
    setLookingUp(true);
    try {
      const res = await apiRequest<PageResponse<AdminCompanyItem>>(
        `/api/v1/admin/companies?q=${encodeURIComponent(trimmed)}&limit=5`,
      );
      const firstMatch = res.items[0];
      if (!firstMatch) {
        setPreviewCompany(null);
        setLookupError(`No organization matched "${trimmed}".`);
      } else {
        setPreviewCompany(firstMatch);
      }
    } catch (err) {
      setLookupError(extractProblemFeedback(err).banner);
    } finally {
      setLookingUp(false);
    }
  }

  async function confirmModalAction(reason: string) {
    if (!modalAction) return;
    if (modalAction.kind === "CLEAR_REJECTED") {
      const { link } = modalAction;
      await apiRequest(
        `/api/v1/admin/companies/${link.brand_company_id}/partners/${link.partner_company_id}/clear-rejected`,
        {
          method: "POST",
          body: { reason },
        },
      );
      setSuccessMsg(
        `Cleared rejected link between ${link.brand_name} and ${link.partner_name}.`,
      );
    } else if (modalAction.kind === "REACTIVATE_ORG") {
      await apiRequest(`/api/v1/admin/companies/${modalAction.companyId}/reactivate`, {
        method: "POST",
        body: { reason },
      });
      setSuccessMsg(`Organization "${modalAction.companyName}" reactivated.`);
      if (previewCompany?.id === modalAction.companyId) {
        setPreviewCompany({ ...previewCompany, status: "ACTIVE" });
      }
    } else if (modalAction.kind === "SUSPEND_ORG") {
      await apiRequest(`/api/v1/admin/companies/${modalAction.companyId}/suspend`, {
        method: "POST",
        body: { reason },
      });
      setSuccessMsg(`Organization "${modalAction.companyName}" suspended platform-wide.`);
      if (previewCompany?.id === modalAction.companyId) {
        setPreviewCompany({ ...previewCompany, status: "SUSPENDED" });
      }
    } else if (modalAction.kind === "RESOLVE_MISSING") {
      const { item } = modalAction;
      await apiRequest(
        `/api/v1/admin/companies/${item.receiver_company_id}/shipments/${item.shipment_id}/items/${item.qr_unit_id}/resolve-found`,
        {
          method: "POST",
          body: { reason },
        },
      );
      setSuccessMsg(
        `Unit ${shortHash(item.qr_unit_id)} restored at receiver ${item.receiver_name}.`,
      );
    }
    setModalAction(null);
    await loadConsoleData();
  }

  const byTier = overview?.companies?.by_tier ?? {};
  const mfrTotal = byTier.MANUFACTURER ?? 0;
  const distTotal = byTier.DISTRIBUTOR ?? 0;
  const supTotal = byTier.SUPPLIER ?? 0;
  const dlrTotal = byTier.DEALER ?? 0;
  const rtlTotal = byTier.RETAILER ?? 0;
  const downstreamTotal = distTotal + supTotal + dlrTotal + rtlTotal;
  const totalCompanies = overview?.companies?.total ?? mfrTotal + downstreamTotal;
  const activeCompanies = overview?.companies?.active ?? 0;
  const suspendedCount =
    opsSummary?.suspended_companies ?? overview?.companies?.suspended ?? 0;
  const rejectedLinksCount =
    opsSummary?.rejected_partner_links ?? overview?.partner_links?.rejected ?? 0;
  const pendingLinksCount =
    opsSummary?.pending_partner_links ?? overview?.partner_links?.pending_approval ?? 0;
  const missingItemsCount =
    opsSummary?.missing_shipment_items ?? actionQueue.missing_items.length;
  const opsEscalationsCount =
    opsSummary?.ops_escalations ?? actionQueue.ops_escalations.length;

  const downstreamRecent = recentCompanies
    .filter((c) => c.type !== "MANUFACTURER")
    .slice(0, 8);
  const flaggedUnitSample = alerts.find((a) => Boolean(a.qr_unit_id))?.qr_unit_id ?? null;

  return (
    <AdminLayout title="Operations Overview" crumb="Platform Ops / Overview">
      <div className="page-head">
        <div>
          <div className="console-title-row">
            <h1>Platform Operations Console</h1>
            <Badge tone="ok" dot>
              Ops Write Scope
            </Badge>
          </div>
          <p>
            Signed in as <strong>PLATFORM_OPS</strong>. Onboard brands, govern partner networks,
            resolve missing custody units, and manage platform categories.
          </p>
        </div>
        <div className="row-actions">
          <Link to="/admin/categories" className="btn btn-line">
            Categories
            {opsSummary ? ` (${opsSummary.active_categories})` : ""}
          </Link>
          <Link to="/admin/companies" className="btn btn-line">
            Manage Companies
          </Link>
          <Link to="/admin/companies?tab=BRANDS&create=1" className="btn btn-pri">
            + Register Brand
          </Link>
        </div>
      </div>

      {errorMsg && (
        <Callout title="Failed to load Platform Ops metrics" tone="bad">
          <p>{errorMsg}</p>
        </Callout>
      )}
      {successMsg && (
        <Callout title="Operation Recorded" tone="ok">
          <p>{successMsg}</p>
        </Callout>
      )}

      <div className="grid g-4 mb-20">
        <KPICard
          label="Registered Tenants"
          value={loading ? "…" : totalCompanies}
          delta={`${mfrTotal} brands · ${downstreamTotal} downstream`}
          accent="green"
          to="/admin/companies"
          hint="Manage network →"
        />
        <KPICard
          label="Rejected & Pending Links"
          value={loading ? "…" : rejectedLinksCount + pendingLinksCount}
          delta={`${rejectedLinksCount} rejected · ${pendingLinksCount} pending approval`}
          accent="gold"
          hint="Clear rejected →"
          onClick={() => setQueueTab("REJECTED_LINKS")}
        />
        <KPICard
          label="Suspended Orgs"
          value={loading ? "…" : suspendedCount}
          delta={`${activeCompanies} active organizations`}
          accent={suspendedCount > 0 ? "red" : "green"}
          hint="Review orgs →"
          onClick={() => setQueueTab("SUSPENDED")}
        />
        <KPICard
          label="Missing Custody Items"
          value={loading ? "…" : missingItemsCount}
          delta={`${opsEscalationsCount} Support escalation(s) to Ops`}
          accent="blue"
          hint="Inspect missing →"
          onClick={() => setQueueTab("MISSING")}
        />
      </div>

      <div className="admin-console-grid">
        <div className="admin-console-main">
          {overview && (
            <Card>
              <div className="flex-between mb-12">
                <div>
                  <h3 style={{ margin: 0 }}>Supply Chain Network Mix</h3>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {overview.companies.total} total registered organizations across all 5 tiers
                  </span>
                </div>
                <div className="stat-pills">
                  {overview.partner_links.pending_approval > 0 && (
                    <Link
                      to="/admin/companies?tab=DOWNSTREAM&link_status=PENDING_APPROVAL"
                      style={{ textDecoration: "none" }}
                    >
                      <Badge tone="warn">
                        {overview.partner_links.pending_approval} Pending Links
                      </Badge>
                    </Link>
                  )}
                  {overview.partner_links.rejected > 0 && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => setQueueTab("REJECTED_LINKS")}
                    >
                      <Badge tone="bad">{overview.partner_links.rejected} Rejected Links</Badge>
                    </button>
                  )}
                  {overview.companies.suspended > 0 && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => setQueueTab("SUSPENDED")}
                    >
                      <Badge tone="bad">
                        {overview.companies.suspended} Suspended Companies
                      </Badge>
                    </button>
                  )}
                  <Link
                    to="/admin/companies"
                    className="muted"
                    style={{ fontSize: 12, fontWeight: 600 }}
                  >
                    View network →
                  </Link>
                </div>
              </div>

              <StockProgress
                segments={TIER_MIX_CONFIG.map((t) => ({
                  label: t.label,
                  value: byTier[t.key] ?? 0,
                  color: t.color,
                }))}
              />

              <div className="tier-mix-grid">
                {TIER_MIX_CONFIG.map((t) => {
                  const count = byTier[t.key] ?? 0;
                  const share =
                    totalCompanies > 0 ? ((count / totalCompanies) * 100).toFixed(1) : "0.0";
                  return (
                    <Link
                      key={t.key}
                      to={`/admin/companies?type=${t.key}`}
                      className="tier-mix-tile"
                    >
                      <span className="tier-mix-name">
                        <i style={{ background: t.color }} />
                        {t.label}
                      </span>
                      <strong className="tier-mix-count">{count}</strong>
                      <span className="tier-mix-share">{share}% share</span>
                    </Link>
                  );
                })}
              </div>
            </Card>
          )}

          <Card flush>
            <div className="card-head">
              <div>
                <h3>Operations Intervention Queue</h3>
                <span className="sub">
                  Clear rejected partner links, reactivate suspended tenants, resolve missing
                  shipment units, and review Support escalations
                </span>
              </div>
              <Link
                to="/admin/companies?tab=DOWNSTREAM&link_status=REJECTED"
                className="muted"
                style={{ fontSize: 12, fontWeight: 600 }}
              >
                Directory →
              </Link>
            </div>

            <div className="triage-toolbar">
              <div className="triage-tabs" role="tablist" aria-label="Operations queue view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={queueTab === "REJECTED_LINKS"}
                  className={`triage-tab ${queueTab === "REJECTED_LINKS" ? "active" : ""}`}
                  onClick={() => setQueueTab("REJECTED_LINKS")}
                >
                  Rejected Links ({actionQueue.rejected_links.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={queueTab === "SUSPENDED"}
                  className={`triage-tab ${queueTab === "SUSPENDED" ? "active" : ""}`}
                  onClick={() => setQueueTab("SUSPENDED")}
                >
                  Suspended Orgs ({actionQueue.suspended_companies.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={queueTab === "MISSING"}
                  className={`triage-tab ${queueTab === "MISSING" ? "active" : ""}`}
                  onClick={() => setQueueTab("MISSING")}
                >
                  Missing Units ({actionQueue.missing_items.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={queueTab === "ESCALATIONS"}
                  className={`triage-tab ${queueTab === "ESCALATIONS" ? "active" : ""}`}
                  onClick={() => setQueueTab("ESCALATIONS")}
                >
                  Ops Escalations ({actionQueue.ops_escalations.length})
                </button>
              </div>
            </div>

            {queueTab === "REJECTED_LINKS" && (
              <div className="triage-list">
                {actionQueue.rejected_links.length === 0 ? (
                  <div className="card-body muted" style={{ fontSize: 13 }}>
                    {loading
                      ? "Loading rejected brand links…"
                      : "No terminally rejected partner links awaiting Ops override."}
                  </div>
                ) : (
                  actionQueue.rejected_links.map((link) => (
                    <div key={link.link_id} className="triage-row">
                      <div className="triage-row-main">
                        <div className="triage-row-top">
                          <Link
                            to={`/admin/companies/${link.partner_company_id}`}
                            className="table-link"
                          >
                            {link.partner_name}
                          </Link>
                          <Badge tone="neutral">{TIER_LABELS[link.partner_type]}</Badge>
                          <span className="muted" style={{ fontSize: 12 }}>
                            Brand: {link.brand_name}
                          </span>
                        </div>
                        <div className="triage-row-desc">
                          {link.rejection_reason ?? "Terminally rejected brand link."}
                        </div>
                        <div className="triage-row-meta mono">
                          Rejected {formatUtcTimestamp(link.rejected_at ?? link.created_at)}
                        </div>
                      </div>
                      <div className="triage-row-actions">
                        <Badge tone="bad" dot>
                          REJECTED
                        </Badge>
                        <Button
                          variant="gold"
                          size="sm"
                          onClick={() => setModalAction({ kind: "CLEAR_REJECTED", link })}
                        >
                          Clear Rejected
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {queueTab === "SUSPENDED" && (
              <div className="triage-list">
                {actionQueue.suspended_companies.length === 0 ? (
                  <div className="card-body muted" style={{ fontSize: 13 }}>
                    {loading
                      ? "Loading suspended organizations…"
                      : "No organizations are currently suspended."}
                  </div>
                ) : (
                  actionQueue.suspended_companies.map((co: OpsSuspendedCompanyItem) => (
                    <div key={co.id} className="triage-row">
                      <div className="triage-row-main">
                        <div className="triage-row-top">
                          <Link to={`/admin/companies/${co.id}`} className="table-link">
                            {co.name}
                          </Link>
                          <Badge tone="neutral">{TIER_LABELS[co.type]}</Badge>
                        </div>
                        <div className="triage-row-desc">
                          {co.suspension_reason ??
                            "Global suspension active; tenant refresh tokens revoked."}
                        </div>
                        <div className="triage-row-meta mono">
                          {[co.city, co.state].filter(Boolean).join(", ") || "Location unset"}
                          {co.gstin ? ` · GSTIN ${co.gstin}` : ""} · Updated{" "}
                          {formatUtcTimestamp(co.updated_at)}
                        </div>
                      </div>
                      <div className="triage-row-actions">
                        <Link to={`/admin/companies/${co.id}`} className="btn btn-line btn-sm">
                          Dossier
                        </Link>
                        <Button
                          variant="pri"
                          size="sm"
                          onClick={() =>
                            setModalAction({
                              kind: "REACTIVATE_ORG",
                              companyId: co.id,
                              companyName: co.name,
                            })
                          }
                        >
                          Reactivate
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {queueTab === "MISSING" && (
              <div className="triage-list">
                {actionQueue.missing_items.length === 0 ? (
                  <div className="card-body muted" style={{ fontSize: 13 }}>
                    {loading
                      ? "Loading unresolved missing shipment items…"
                      : "No unresolved MISSING shipment units requiring Ops recovery."}
                  </div>
                ) : (
                  actionQueue.missing_items.map((item) => (
                    <div
                      key={`${item.shipment_id}:${item.qr_unit_id}`}
                      className="triage-row"
                    >
                      <div className="triage-row-main">
                        <div className="triage-row-top">
                          <button
                            type="button"
                            className="link-btn mono"
                            onClick={() => setInspectUnitId(item.qr_unit_id)}
                          >
                            Unit {shortHash(item.qr_unit_id)}
                          </button>
                          <Badge tone="neutral">{item.brand_name}</Badge>
                        </div>
                        <div className="triage-row-desc">
                          {item.sender_name} → {item.receiver_name}
                        </div>
                        <div className="triage-row-meta mono">
                          Shipment {shortHash(item.shipment_id)} · Dispatched{" "}
                          {formatUtcTimestamp(item.dispatched_at)}
                        </div>
                      </div>
                      <div className="triage-row-actions">
                        <Button
                          variant="line"
                          size="sm"
                          onClick={() => setInspectUnitId(item.qr_unit_id)}
                        >
                          Inspect / Revoke
                        </Button>
                        <Button
                          variant="pri"
                          size="sm"
                          onClick={() => setModalAction({ kind: "RESOLVE_MISSING", item })}
                        >
                          Resolve Found
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {queueTab === "ESCALATIONS" && (
              <div className="triage-list">
                {actionQueue.ops_escalations.length === 0 ? (
                  <div className="card-body muted" style={{ fontSize: 13 }}>
                    {loading
                      ? "Loading Support escalations…"
                      : "No Support escalations currently routed to Platform Ops."}
                  </div>
                ) : (
                  actionQueue.ops_escalations.map((esc: SupportEscalationItem) => (
                    <div key={esc.id} className="triage-row">
                      <div className="triage-row-main">
                        <div className="triage-row-top">
                          <strong>{esc.company_name ?? shortHash(esc.entity_id)}</strong>
                          <Badge tone="info">{esc.entity_type}</Badge>
                        </div>
                        <div className="triage-row-desc">{esc.summary}</div>
                        <div className="triage-row-meta mono">
                          {esc.reason ? `${esc.reason} · ` : ""}
                          {esc.actor_email ?? "Support"} · {formatUtcTimestamp(esc.created_at)}
                        </div>
                      </div>
                      <div className="triage-row-actions">
                        {esc.entity_type === "qr_unit" && (
                          <Button
                            variant="line"
                            size="sm"
                            onClick={() => setInspectUnitId(esc.entity_id)}
                          >
                            Inspect Unit
                          </Button>
                        )}
                        {esc.company_id && (
                          <Link
                            to={`/admin/companies/${esc.company_id}`}
                            className="btn btn-line btn-sm"
                          >
                            Open Dossier →
                          </Link>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </Card>
        </div>

        <div className="admin-console-rail">
          <Card>
            <h3 style={{ marginBottom: 4 }}>Quick Jump &amp; Unit Intervention</h3>
            <p className="muted mb-12" style={{ fontSize: 12.5, marginTop: 0 }}>
              Inspect or emergency-revoke any QR Unit UUID, or look up organizations to suspend /
              reactivate.
            </p>
            <form onSubmit={handleQuickLookup}>
              <div className="field" style={{ marginBottom: 10 }}>
                <label htmlFor="ops-quick-jump">
                  Quick Jump — Company Search or QR Unit UUID
                </label>
                <div className="quick-jump-row">
                  <input
                    id="ops-quick-jump"
                    value={quickQuery}
                    onChange={(e) => setQuickQuery(e.target.value)}
                    placeholder="Company name, GSTIN, or QR Unit UUID..."
                  />
                  <Button type="submit" variant="pri" disabled={lookingUp}>
                    {lookingUp ? "…" : "Lookup"}
                  </Button>
                </div>
              </div>
            </form>

            {(flaggedUnitSample || brands.length > 0) && (
              <div className="quick-chips mb-12">
                <span className="muted" style={{ fontSize: 11 }}>
                  Quick jump:
                </span>
                {flaggedUnitSample && (
                  <button
                    type="button"
                    className="quick-chip mono"
                    onClick={() => setInspectUnitId(flaggedUnitSample)}
                  >
                    Flagged unit {shortHash(flaggedUnitSample)}
                  </button>
                )}
                {brands.slice(0, 2).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className="quick-chip"
                    onClick={() => {
                      setLookupError(null);
                      setPreviewCompany(b);
                    }}
                  >
                    {b.name}
                  </button>
                ))}
              </div>
            )}

            {lookupError && (
              <p className="muted" style={{ fontSize: 12.5, margin: "4px 0 0" }}>
                {lookupError}
              </p>
            )}

            {previewCompany && (
              <div className="support-tenant-preview">
                <div className="flex-between mb-6" style={{ gap: 8 }}>
                  <Badge tone="neutral">{TIER_LABELS[previewCompany.type]}</Badge>
                  <Badge tone={previewCompany.status === "ACTIVE" ? "ok" : "bad"} dot>
                    {previewCompany.status}
                  </Badge>
                </div>
                <div style={{ fontWeight: 700, fontSize: 14, color: "var(--ink)" }}>
                  {previewCompany.name}
                </div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {[previewCompany.city, previewCompany.state].filter(Boolean).join(", ") ||
                    "Location unset"}
                  {previewCompany.gstin ? ` · GSTIN ${previewCompany.gstin}` : ""}
                </div>
                <div className="muted mono" style={{ fontSize: 11.5, marginTop: 4 }}>
                  {previewCompany.member_count ?? 0} members ·{" "}
                  {previewCompany.partner_link_count ?? 0} partner links
                </div>
                <div
                  className="flex-between"
                  style={{ marginTop: 12, gap: 8, flexWrap: "wrap" }}
                >
                  {previewCompany.status === "ACTIVE" ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() =>
                        setModalAction({
                          kind: "SUSPEND_ORG",
                          companyId: previewCompany.id,
                          companyName: previewCompany.name,
                        })
                      }
                    >
                      Suspend Org
                    </Button>
                  ) : (
                    <Button
                      variant="pri"
                      size="sm"
                      onClick={() =>
                        setModalAction({
                          kind: "REACTIVATE_ORG",
                          companyId: previewCompany.id,
                          companyName: previewCompany.name,
                        })
                      }
                    >
                      Reactivate Org
                    </Button>
                  )}
                  <Link
                    to={`/admin/companies/${previewCompany.id}`}
                    className="btn btn-line btn-sm"
                  >
                    Open dossier →
                  </Link>
                </div>
              </div>
            )}
          </Card>

          <Card flush>
            <div className="card-head">
              <div>
                <h3>Governance &amp; Audit Activity</h3>
                <span className="sub">Recent mutating platform actions</span>
              </div>
              <Link
                to="/admin/audit-logs"
                className="muted"
                style={{ fontSize: 12, fontWeight: 600 }}
              >
                View audit logs →
              </Link>
            </div>
            <div className="audit-feed">
              {auditLogs.length === 0 ? (
                <div className="card-body muted" style={{ fontSize: 13 }}>
                  {loading ? "Loading audit activity…" : "No recent governance actions recorded."}
                </div>
              ) : (
                auditLogs.map((log) => (
                  <div key={log.id} className="audit-feed-row">
                    <div className="audit-feed-top">
                      <Badge tone="neutral">{log.action}</Badge>
                      <span className="mono muted" style={{ fontSize: 11 }}>
                        {formatUtcTimestamp(log.created_at)}
                      </span>
                    </div>
                    <div className="audit-feed-detail">
                      <strong>{log.company_name ?? log.entity_type}</strong>
                      {log.actor_email ? ` · ${log.actor_email}` : ""}
                    </div>
                    {log.reason && <div className="audit-feed-reason">{log.reason}</div>}
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>

      <div className="grid g-2">
        <Card flush>
          <div className="card-head">
            <div>
              <h3>Brands (Manufacturers)</h3>
              <span className="sub">Primary brand owners and their downstream network size</span>
            </div>
            <Link to="/admin/companies?tab=BRANDS" className="muted" style={{ fontSize: 12 }}>
              View all brands →
            </Link>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Brand</th>
                  <th>Partners</th>
                  <th>Status</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {brands.slice(0, 8).map((b) => (
                  <tr key={b.id}>
                    <td>
                      <Link to={`/admin/companies/${b.id}`} className="table-link">
                        {b.name}
                      </Link>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {[b.city, b.state, b.country].filter(Boolean).join(", ") || "—"}
                      </div>
                    </td>
                    <td>
                      <Link to={`/admin/companies/${b.id}`} style={{ textDecoration: "none" }}>
                        <Badge tone="info">{b.partner_link_count ?? 0} linked</Badge>
                      </Link>
                    </td>
                    <td>
                      <Badge tone={b.status === "ACTIVE" ? "ok" : "bad"} dot>
                        {b.status}
                      </Badge>
                    </td>
                    <td style={{ fontSize: 12 }}>{formatUtcTimestamp(b.created_at)}</td>
                  </tr>
                ))}
                {!loading && brands.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">
                      No manufacturers registered yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card flush>
          <div className="card-head">
            <div>
              <h3>Recent Downstream Partners</h3>
              <span className="sub">Distributors, suppliers, dealers &amp; retailers by brand</span>
            </div>
            <Link to="/admin/companies?tab=DOWNSTREAM" className="muted" style={{ fontSize: 12 }}>
              Filter by brand →
            </Link>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Partner</th>
                  <th>Tier</th>
                  <th>Authorized Brand(s)</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {downstreamRecent.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link to={`/admin/companies/${c.id}`} className="table-link">
                        {c.name}
                      </Link>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {[c.city, c.state, c.country].filter(Boolean).join(", ") || "—"}
                      </div>
                    </td>
                    <td>
                      <Badge tone="neutral">{TIER_LABELS[c.type]}</Badge>
                    </td>
                    <td>
                      <LinkedBrandsBadges brands={c.linked_brands} />
                    </td>
                    <td>
                      <Badge tone={c.status === "ACTIVE" ? "ok" : "bad"} dot>
                        {c.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
                {!loading && downstreamRecent.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">
                      No downstream partners onboarded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {modalAction && (
        <ReasonModal
          title={
            modalAction.kind === "CLEAR_REJECTED"
              ? "Clear Terminal Rejected Link"
              : modalAction.kind === "REACTIVATE_ORG"
                ? `Reactivate ${modalAction.companyName}`
                : modalAction.kind === "SUSPEND_ORG"
                  ? `Suspend ${modalAction.companyName}`
                  : `Resolve Missing Unit ${shortHash(modalAction.item.qr_unit_id)}`
          }
          description={
            modalAction.kind === "CLEAR_REJECTED"
              ? `Clear the REJECTED link between ${modalAction.link.brand_name} and ${modalAction.link.partner_name} so they can be re-invited?`
              : modalAction.kind === "REACTIVATE_ORG"
                ? "Restores active write access for all authorized members of this organization."
                : modalAction.kind === "SUSPEND_ORG"
                  ? "Immediately revokes refresh tokens and blocks write routes for this organization platform-wide."
                  : `Marks MISSING unit ${shortHash(modalAction.item.qr_unit_id)} as FOUND in inventory at ${modalAction.item.receiver_name}.`
          }
          confirmLabel={
            modalAction.kind === "CLEAR_REJECTED"
              ? "Clear Rejected Link"
              : modalAction.kind === "REACTIVATE_ORG"
                ? "Confirm Reactivate"
                : modalAction.kind === "SUSPEND_ORG"
                  ? "Confirm Suspend"
                  : "Confirm Resolve Found"
          }
          confirmVariant={
            modalAction.kind === "SUSPEND_ORG"
              ? "danger"
              : modalAction.kind === "CLEAR_REJECTED"
                ? "gold"
                : "pri"
          }
          onCancel={() => setModalAction(null)}
          onConfirm={confirmModalAction}
        />
      )}

      {inspectUnitId && (
        <UnitInspectorModal
          unitId={inspectUnitId}
          canRevoke
          onClose={() => setInspectUnitId(null)}
          onRevoked={() => void loadConsoleData()}
        />
      )}
    </AdminLayout>
  );
}
