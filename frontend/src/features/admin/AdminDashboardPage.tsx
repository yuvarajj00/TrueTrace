import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Badge,
  Button,
  Callout,
  Card,
  KPICard,
  StockProgress,
} from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { TIER_LABELS, formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback } from "../../lib/formErrors";
import {
  ALERT_STATUS_TONES,
  ALERT_TYPE_LABELS,
  REPORT_STATUS_TONES,
  SEVERITY_TONES,
  shortHash,
} from "../../lib/fraudDisplay";
import type {
  AdminAlertItem,
  AdminCompanyItem,
  AdminFraudReportItem,
  AdminOverviewResponse,
  AuditLogItem,
  PageResponse,
} from "../../lib/types";
import { useAuth } from "../auth/AuthContext";
import { AdminLayout } from "./AdminLayout";
import { LinkedBrandsBadges, UnitInspectorModal, isUuid } from "./AdminShared";
import { FraudConsoleView } from "./FraudConsoleView";
import { OpsConsoleView } from "./OpsConsoleView";
import { SupportConsoleView } from "./SupportConsoleView";

type TriageTab = "ALERTS" | "REPORTS";

const TIER_MIX_CONFIG = [
  { key: "MANUFACTURER", label: "Manufacturers", color: "#b8872f" },
  { key: "DISTRIBUTOR", label: "Distributors", color: "#0d4f44" },
  { key: "SUPPLIER", label: "Suppliers", color: "#17846f" },
  { key: "DEALER", label: "Dealers", color: "#1d4ed8" },
  { key: "RETAILER", label: "Retailers", color: "#7c3aed" },
] as const;

export function AdminDashboardPage() {
  const { me } = useAuth();
  if (me?.user.platform_role === "SUPPORT") {
    return <SupportConsoleView />;
  }
  if (me?.user.platform_role === "PLATFORM_OPS") {
    return <OpsConsoleView />;
  }
  if (me?.user.platform_role === "FRAUD_ANALYST") {
    return <FraudConsoleView />;
  }
  return <GovernanceConsoleView />;
}

function GovernanceConsoleView() {
  const { me } = useAuth();
  const navigate = useNavigate();

  const platformRole = me?.user.platform_role;
  const canMutateTenants = platformRole === "SUPER_ADMIN" || platformRole === "PLATFORM_OPS";
  const canViewAudit = platformRole === "SUPER_ADMIN" || platformRole === "PLATFORM_OPS";

  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [brands, setBrands] = useState<AdminCompanyItem[]>([]);
  const [recentCompanies, setRecentCompanies] = useState<AdminCompanyItem[]>([]);
  const [alerts, setAlerts] = useState<AdminAlertItem[]>([]);
  const [reports, setReports] = useState<AdminFraudReportItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [triageTab, setTriageTab] = useState<TriageTab>("ALERTS");
  const [quickQuery, setQuickQuery] = useState("");
  const [inspectUnitId, setInspectUnitId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [ov, mfrs, allCos, alertsRes, reportsRes, auditRes] = await Promise.all([
          apiRequest<AdminOverviewResponse>("/api/v1/admin/overview"),
          apiRequest<PageResponse<AdminCompanyItem>>(
            "/api/v1/admin/companies?type=MANUFACTURER&limit=10",
          ),
          apiRequest<PageResponse<AdminCompanyItem>>("/api/v1/admin/companies?limit=25"),
          apiRequest<PageResponse<AdminAlertItem>>("/api/v1/admin/alerts?limit=10").catch(
            () => null,
          ),
          apiRequest<PageResponse<AdminFraudReportItem>>(
            "/api/v1/admin/fraud-reports?status=OPEN&limit=5",
          ).catch(() => null),
          canViewAudit
            ? apiRequest<PageResponse<AuditLogItem>>(
                "/api/v1/admin/audit-logs?exclude_reads=true&limit=5",
              ).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (!active) return;
        if (ov && ov.companies && ov.partner_links && ov.fraud_alerts && ov.fraud_reports) {
          setOverview(ov);
        }
        if (Array.isArray(mfrs?.items)) setBrands(mfrs.items);
        if (Array.isArray(allCos?.items)) setRecentCompanies(allCos.items);
        if (Array.isArray(alertsRes?.items)) {
          const openFirst = [...alertsRes.items].sort((a, b) => {
            const aOpen = a.status === "RESOLVED" ? 1 : 0;
            const bOpen = b.status === "RESOLVED" ? 1 : 0;
            return aOpen - bOpen;
          });
          setAlerts(openFirst.slice(0, 5));
        }
        if (Array.isArray(reportsRes?.items)) setReports(reportsRes.items.slice(0, 5));
        if (Array.isArray(auditRes?.items)) setAuditLogs(auditRes.items.slice(0, 5));
      } catch (err) {
        if (active) setErrorMsg(extractProblemFeedback(err).banner);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [canViewAudit]);

  function handleQuickLookup(ev: FormEvent) {
    ev.preventDefault();
    const trimmed = quickQuery.trim();
    if (!trimmed) return;
    if (isUuid(trimmed)) {
      setInspectUnitId(trimmed);
      return;
    }
    navigate(`/admin/companies?q=${encodeURIComponent(trimmed)}`);
  }

  const byTier = overview?.companies?.by_tier ?? {};
  const mfrTotal = byTier.MANUFACTURER ?? 0;
  const distTotal = byTier.DISTRIBUTOR ?? 0;
  const supTotal = byTier.SUPPLIER ?? 0;
  const dlrTotal = byTier.DEALER ?? 0;
  const rtlTotal = byTier.RETAILER ?? 0;
  const downstreamTotal = distTotal + supTotal + dlrTotal + rtlTotal;
  const totalCompanies = overview?.companies?.total ?? mfrTotal + downstreamTotal;

  const openAlerts = overview?.fraud_alerts
    ? overview.fraud_alerts.detected + overview.fraud_alerts.investigating
    : 0;
  const highSeverityAlerts = overview?.fraud_alerts?.open_high_severity ?? 0;
  const openReports = overview?.fraud_reports?.open ?? 0;

  const downstreamRecent = recentCompanies
    .filter((c) => c.type !== "MANUFACTURER")
    .slice(0, 8);

  const flaggedUnitSample = alerts.find((a) => Boolean(a.qr_unit_id))?.qr_unit_id ?? null;

  return (
    <AdminLayout title="Platform Overview" crumb="Admin / Overview">
      <div className="page-head">
        <div>
          <div className="console-title-row">
            <h1>Platform Governance Console</h1>
            <Badge tone="ok" dot>
              Live Telemetry
            </Badge>
          </div>
          <p>
            Signed in as <strong>{platformRole}</strong>. Oversee brand networks, downstream
            partners, and platform fraud triage.
          </p>
        </div>
        <div className="row-actions">
          <Link to="/admin/alerts" className="btn btn-line">
            Fraud Queue
          </Link>
          <Link to="/admin/companies" className="btn btn-line">
            Manage Companies
          </Link>
          {canMutateTenants && (
            <Link to="/admin/companies?tab=BRANDS&create=1" className="btn btn-pri">
              + Register Brand
            </Link>
          )}
        </div>
      </div>

      {errorMsg && (
        <Callout title="Failed to load platform metrics" tone="bad">
          <p>{errorMsg}</p>
        </Callout>
      )}

      <div className="grid g-4 mb-20">
        <KPICard
          label="Brands (Manufacturers)"
          value={loading ? "…" : mfrTotal}
          delta={
            overview
              ? `${overview.partner_links.active} active partner links`
              : undefined
          }
          accent="gold"
          to="/admin/companies?tab=BRANDS"
          hint="View brands →"
        />
        <KPICard
          label="Downstream Partners"
          value={loading ? "…" : downstreamTotal}
          delta={
            overview
              ? `${overview.companies.active} active · ${overview.companies.suspended} suspended orgs`
              : undefined
          }
          accent="green"
          to="/admin/companies?tab=DOWNSTREAM"
          hint="By brand →"
        />
        <KPICard
          label="Open Fraud Alerts"
          value={loading ? "…" : openAlerts}
          delta={
            overview
              ? `${highSeverityAlerts} high severity open`
              : undefined
          }
          deltaDirection={highSeverityAlerts > 0 ? "down" : "flat"}
          accent={highSeverityAlerts > 0 ? "red" : "blue"}
          to="/admin/alerts?status=DETECTED"
          hint="Open queue →"
        />
        <KPICard
          label="Consumer Fraud Reports"
          value={loading ? "…" : openReports}
          delta={
            overview
              ? `${overview.blocked_devices} blocked device(s)`
              : undefined
          }
          accent="purple"
          to="/admin/fraud-reports?status=OPEN"
          hint="Review reports →"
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
                    <Link
                      to="/admin/companies?tab=DOWNSTREAM&link_status=REJECTED"
                      style={{ textDecoration: "none" }}
                    >
                      <Badge tone="bad">
                        {overview.partner_links.rejected} Rejected Links
                      </Badge>
                    </Link>
                  )}
                  {overview.companies.suspended > 0 && (
                    <Link
                      to="/admin/companies?status=SUSPENDED"
                      style={{ textDecoration: "none" }}
                    >
                      <Badge tone="bad">
                        {overview.companies.suspended} Suspended Companies
                      </Badge>
                    </Link>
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
                  const share = totalCompanies > 0 ? ((count / totalCompanies) * 100).toFixed(1) : "0.0";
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
                <h3>Trust &amp; Fraud Triage Queue</h3>
                <span className="sub">
                  Inspect open anomaly escalations and consumer OTP reports inline
                </span>
              </div>
              <Link
                to={triageTab === "ALERTS" ? "/admin/alerts" : "/admin/fraud-reports"}
                className="muted"
                style={{ fontSize: 12, fontWeight: 600 }}
              >
                Open full queue →
              </Link>
            </div>

            <div className="triage-toolbar">
              <div className="triage-tabs" role="tablist" aria-label="Triage queue view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={triageTab === "ALERTS"}
                  className={`triage-tab ${triageTab === "ALERTS" ? "active" : ""}`}
                  onClick={() => setTriageTab("ALERTS")}
                >
                  Open Alerts ({openAlerts})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={triageTab === "REPORTS"}
                  className={`triage-tab ${triageTab === "REPORTS" ? "active" : ""}`}
                  onClick={() => setTriageTab("REPORTS")}
                >
                  OTP Reports ({openReports})
                </button>
              </div>
            </div>

            {triageTab === "ALERTS" ? (
              <div className="triage-list">
                {alerts.length === 0 ? (
                  <div className="card-body muted" style={{ fontSize: 13 }}>
                    {loading ? "Loading anomaly queue…" : "No active fraud alerts requiring triage."}
                  </div>
                ) : (
                  alerts.map((alert) => (
                    <div key={alert.id} className="triage-row">
                      <div className="triage-row-main">
                        <div className="triage-row-top">
                          <Link to={`/admin/alerts/${alert.id}`} className="table-link">
                            {ALERT_TYPE_LABELS[alert.alert_type] ?? alert.alert_type}
                          </Link>
                          <span className="muted" style={{ fontSize: 12 }}>
                            · {alert.company_name}
                          </span>
                        </div>
                        <div className="triage-row-desc">{alert.reason}</div>
                        <div className="triage-row-meta mono">
                          {formatUtcTimestamp(alert.detected_at)}
                          {alert.qr_unit_id && (
                            <>
                              {" · "}
                              <button
                                type="button"
                                className="link-btn mono"
                                style={{ fontSize: 11 }}
                                onClick={() => setInspectUnitId(alert.qr_unit_id as string)}
                              >
                                Unit {shortHash(alert.qr_unit_id)}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="triage-row-actions">
                        <Badge tone={SEVERITY_TONES[alert.severity]}>{alert.severity}</Badge>
                        <Badge tone={ALERT_STATUS_TONES[alert.status]} dot>
                          {alert.status}
                        </Badge>
                        <Link to={`/admin/alerts/${alert.id}`} className="btn btn-line btn-sm">
                          Investigate →
                        </Link>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="triage-list">
                {reports.length === 0 ? (
                  <div className="card-body muted" style={{ fontSize: 13 }}>
                    {loading ? "Loading OTP reports…" : "No open consumer OTP reports."}
                  </div>
                ) : (
                  reports.map((report) => (
                    <div key={report.id} className="triage-row">
                      <div className="triage-row-main">
                        <div className="triage-row-top">
                          <strong>{report.brand_name ?? "Unlinked Brand"}</strong>
                          {report.qr_unit_id && (
                            <button
                              type="button"
                              className="link-btn mono"
                              style={{ fontSize: 11.5 }}
                              onClick={() => setInspectUnitId(report.qr_unit_id as string)}
                            >
                              Unit {shortHash(report.qr_unit_id)}
                            </button>
                          )}
                        </div>
                        <div className="triage-row-desc">{report.description}</div>
                        <div className="triage-row-meta mono">
                          {formatUtcTimestamp(report.created_at)}
                        </div>
                      </div>
                      <div className="triage-row-actions">
                        <Badge tone={REPORT_STATUS_TONES[report.status]} dot>
                          {report.status}
                        </Badge>
                        <Link
                          to="/admin/fraud-reports?status=OPEN"
                          className="btn btn-line btn-sm"
                        >
                          Review →
                        </Link>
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
            <h3 style={{ marginBottom: 4 }}>Quick Jump Lookup</h3>
            <p className="muted mb-12" style={{ fontSize: 12.5, marginTop: 0 }}>
              Inspect any QR Unit UUID timeline or search organizations by name / GSTIN.
            </p>
            <form onSubmit={handleQuickLookup}>
              <div className="field" style={{ marginBottom: 10 }}>
                <label htmlFor="adm-quick-jump">
                  Quick Jump — Company Search or QR Unit UUID
                </label>
                <div className="quick-jump-row">
                  <input
                    id="adm-quick-jump"
                    value={quickQuery}
                    onChange={(e) => setQuickQuery(e.target.value)}
                    placeholder="Company name, GSTIN, or QR Unit UUID..."
                  />
                  <Button type="submit" variant="pri">
                    Lookup
                  </Button>
                </div>
              </div>
            </form>

            {(flaggedUnitSample || brands.length > 0) && (
              <div className="quick-chips">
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
                    onClick={() => navigate(`/admin/companies/${b.id}`)}
                  >
                    {b.name}
                  </button>
                ))}
              </div>
            )}
          </Card>

          {canViewAudit && (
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
          )}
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
                      <Link
                        to={`/admin/companies/${b.id}`}
                        style={{ textDecoration: "none" }}
                      >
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

      {inspectUnitId && (
        <UnitInspectorModal
          unitId={inspectUnitId}
          canRevoke={platformRole === "SUPER_ADMIN" || platformRole === "PLATFORM_OPS"}
          onClose={() => setInspectUnitId(null)}
        />
      )}
    </AdminLayout>
  );
}
