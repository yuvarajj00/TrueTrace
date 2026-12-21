import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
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
import { formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback } from "../../lib/formErrors";
import {
  ALERT_STATUS_TONES,
  ALERT_TYPE_LABELS,
  REPORT_STATUS_TONES,
  SCAN_RESULT_TONES,
  SEVERITY_TONES,
  shortHash,
} from "../../lib/fraudDisplay";
import type {
  AdminAlertItem,
  AdminAlertScanItem,
  AdminFraudReportItem,
  AdminOverviewResponse,
  AlertType,
  DeviceBlocklistItem,
  FraudSummaryResponse,
  PageResponse,
  SupportEscalationItem,
} from "../../lib/types";
import { AdminLayout } from "./AdminLayout";
import { UnitInspectorModal, isUuid } from "./AdminShared";

type FraudQueueTab = "ALERTS" | "REPORTS" | "ESCALATIONS";

type FraudModalAction =
  | { kind: "BLOCK_FROM_ALERT"; alert: AdminAlertItem; deviceHash: string }
  | { kind: "UNBLOCK_DEVICE"; deviceHash: string }
  | { kind: "RESOLVE_REPORT"; report: AdminFraudReportItem };

const THREAT_SIGNAL_CONFIG: {
  key: AlertType;
  label: string;
  color: string;
}[] = [
  { key: "IMPOSSIBLE_TRAVEL", label: "Geo-Velocity", color: "#b91c1c" },
  { key: "MULTI_DEVICE", label: "Device Burst", color: "#b8872f" },
  { key: "UNEXPECTED_UNIT_IN_DELIVERY", label: "Delivery Anomaly", color: "#1d4ed8" },
  { key: "SCANNED_MISSING_UNIT", label: "Missing Unit", color: "#7c3aed" },
  { key: "SCANNED_PRE_RETAIL_UNIT", label: "Pre-Retail Scan", color: "#0d4f44" },
];

export function FraudConsoleView() {
  const navigate = useNavigate();

  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [fraudSummary, setFraudSummary] = useState<FraudSummaryResponse | null>(null);
  const [alerts, setAlerts] = useState<AdminAlertItem[]>([]);
  const [reports, setReports] = useState<AdminFraudReportItem[]>([]);
  const [blocklist, setBlocklist] = useState<DeviceBlocklistItem[]>([]);
  const [escalations, setEscalations] = useState<SupportEscalationItem[]>([]);

  const [queueTab, setQueueTab] = useState<FraudQueueTab>("ALERTS");
  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [selectedScans, setSelectedScans] = useState<AdminAlertScanItem[]>([]);
  const [scansLoading, setScansLoading] = useState(false);

  // Device blocklist control rail
  const [deviceQuery, setDeviceQuery] = useState("");
  const [selectedDeviceHash, setSelectedDeviceHash] = useState<string | null>(null);
  const [checkedBlockedItem, setCheckedBlockedItem] = useState<DeviceBlocklistItem | null>(null);
  const [deviceLookupMsg, setDeviceLookupMsg] = useState<string | null>(null);

  // Quick UUID / Company lookup
  const [quickQuery, setQuickQuery] = useState("");
  const [inspectUnitId, setInspectUnitId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [modalAction, setModalAction] = useState<FraudModalAction | null>(null);

  const loadConsoleData = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [ov, fSum, alRes, repRes, blkRes, escRes] = await Promise.all([
        apiRequest<AdminOverviewResponse>("/api/v1/admin/overview").catch(() => null),
        apiRequest<FraudSummaryResponse>("/api/v1/admin/fraud/summary").catch(() => null),
        apiRequest<PageResponse<AdminAlertItem>>("/api/v1/admin/alerts?limit=15").catch(
          () => null,
        ),
        apiRequest<PageResponse<AdminFraudReportItem>>(
          "/api/v1/admin/fraud-reports?status=OPEN&limit=10",
        ).catch(() => null),
        apiRequest<PageResponse<DeviceBlocklistItem>>(
          "/api/v1/admin/device-blocklist?limit=10",
        ).catch(() => null),
        apiRequest<SupportEscalationItem[]>("/api/v1/admin/support/escalations?limit=12").catch(
          () => null,
        ),
      ]);

      if (ov && ov.companies && ov.fraud_alerts && ov.fraud_reports) {
        setOverview(ov);
      }
      if (fSum && fSum.by_alert_type) {
        setFraudSummary(fSum);
      }
      if (Array.isArray(alRes?.items)) {
        const openFirst = [...alRes.items].sort((a, b) => {
          const aOpen = a.status === "RESOLVED" ? 1 : 0;
          const bOpen = b.status === "RESOLVED" ? 1 : 0;
          return aOpen - bOpen;
        });
        setAlerts(openFirst);
        const firstAlert = openFirst[0];
        if (firstAlert) {
          setSelectedAlertId((prev) => prev ?? firstAlert.id);
        }
      }
      if (Array.isArray(repRes?.items)) {
        setReports(repRes.items);
        const firstReport = repRes.items[0];
        if (firstReport) {
          setSelectedReportId((prev) => prev ?? firstReport.id);
        }
      }
      if (Array.isArray(blkRes?.items)) {
        setBlocklist(blkRes.items);
      }
      if (Array.isArray(escRes)) {
        setEscalations(escRes.filter((e) => e.target_team === "FRAUD_ANALYST"));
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

  const selectedAlert = alerts.find((a) => a.id === selectedAlertId) ?? alerts[0] ?? null;
  const selectedReport = reports.find((r) => r.id === selectedReportId) ?? reports[0] ?? null;

  useEffect(() => {
    if (!selectedAlert) {
      setSelectedScans([]);
      return;
    }
    let active = true;
    setScansLoading(true);
    apiRequest<AdminAlertScanItem[]>(`/api/v1/admin/alerts/${selectedAlert.id}/scans`)
      .then((scans) => {
        if (!active) return;
        const list = Array.isArray(scans) ? scans : [];
        setSelectedScans(list);
        const firstScanHash = list.find((s) => Boolean(s.device_id_hash))?.device_id_hash ?? null;
        if (firstScanHash) {
          setSelectedDeviceHash((prev) => prev ?? firstScanHash);
        }
      })
      .catch(() => {
        if (active) setSelectedScans([]);
      })
      .finally(() => {
        if (active) setScansLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedAlert]);

  async function handleDeviceLookup(ev: FormEvent) {
    ev.preventDefault();
    const q = deviceQuery.trim();
    if (!q) return;
    setDeviceLookupMsg(null);
    setSelectedDeviceHash(q);
    try {
      const res = await apiRequest<PageResponse<DeviceBlocklistItem>>(
        `/api/v1/admin/device-blocklist?q=${encodeURIComponent(q)}&limit=5`,
      );
      const match = res.items[0] ?? null;
      setCheckedBlockedItem(match);
      if (!match) {
        setDeviceLookupMsg("Not currently on device blocklist.");
      }
    } catch (err) {
      setDeviceLookupMsg(extractProblemFeedback(err).banner);
    }
  }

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

  async function confirmModalAction(reason: string) {
    if (!modalAction) return;
    if (modalAction.kind === "BLOCK_FROM_ALERT") {
      await apiRequest<AdminAlertItem>(`/api/v1/admin/alerts/${modalAction.alert.id}`, {
        method: "PATCH",
        body: {
          status: "RESOLVED",
          disposition: "ATTACK_MANUFACTURED",
          resolution_reason: reason,
          block_device_hashes: [modalAction.deviceHash],
        },
      });
      setSuccessMsg(
        `Blocked device ${shortHash(modalAction.deviceHash)} and resolved alert ${shortHash(modalAction.alert.id)}.`,
      );
    } else if (modalAction.kind === "UNBLOCK_DEVICE") {
      await apiRequest(
        `/api/v1/admin/device-blocklist/${encodeURIComponent(modalAction.deviceHash)}/unblock`,
        {
          method: "POST",
          body: { reason },
        },
      );
      setSuccessMsg(`Removed device ${shortHash(modalAction.deviceHash)} from blocklist.`);
      setCheckedBlockedItem(null);
    } else if (modalAction.kind === "RESOLVE_REPORT") {
      await apiRequest<AdminFraudReportItem>(
        `/api/v1/admin/fraud-reports/${modalAction.report.id}`,
        {
          method: "PATCH",
          body: { status: "RESOLVED", reason },
        },
      );
      setSuccessMsg(`Consumer OTP report ${shortHash(modalAction.report.id)} marked RESOLVED.`);
    }
    setModalAction(null);
    await loadConsoleData();
  }

  const openAlerts = overview?.fraud_alerts
    ? overview.fraud_alerts.detected + overview.fraud_alerts.investigating
    : alerts.filter((a) => a.status !== "RESOLVED").length;
  const openHighOrCritical = fraudSummary
    ? fraudSummary.open_critical + fraudSummary.open_high
    : (overview?.fraud_alerts?.open_high_severity ?? 0);
  const openReports = overview?.fraud_reports?.open ?? reports.length;
  const blockedDevicesCount = overview?.blocked_devices ?? blocklist.length;
  const investigatingCount =
    fraudSummary?.investigating ?? overview?.fraud_alerts?.investigating ?? 0;

  const byRule = fraudSummary?.by_alert_type ?? {};
  const signalTotal = THREAT_SIGNAL_CONFIG.reduce(
    (sum, item) => sum + (byRule[item.key] ?? 0),
    0,
  );

  // Device inspection context
  const scanHashes = Array.from(
    new Set(
      selectedScans
        .map((s) => s.device_id_hash)
        .filter((h): h is string => Boolean(h)),
    ),
  );
  const activeHash =
    selectedDeviceHash ?? scanHashes[0] ?? blocklist[0]?.device_id_hash ?? null;
  const matchingBlockEntry =
    (checkedBlockedItem && checkedBlockedItem.device_id_hash === activeHash
      ? checkedBlockedItem
      : null) ??
    blocklist.find((b) => b.device_id_hash === activeHash) ??
    null;
  const scansForActiveHash = activeHash
    ? selectedScans.filter((s) => s.device_id_hash === activeHash)
    : [];
  const isBlockedActive =
    Boolean(matchingBlockEntry) || scansForActiveHash.some((s) => s.is_blocked);
  const unblockedScanHash =
    selectedScans.find((s) => Boolean(s.device_id_hash) && !s.is_blocked)?.device_id_hash ?? null;

  return (
    <AdminLayout title="Trust & Fraud Triage" crumb="Trust & Fraud / Console">
      <div className="page-head">
        <div>
          <div className="console-title-row">
            <h1>Trust &amp; Fraud Triage Console</h1>
            <Badge tone={openHighOrCritical > 0 ? "bad" : "ok"} dot>
              {openHighOrCritical > 0
                ? `${openHighOrCritical} High/Critical Open`
                : "Fraud Analyst Scope"}
            </Badge>
          </div>
          <p>
            Signed in as <strong>FRAUD_ANALYST</strong>. Investigate automated clone alerts,
            scan timelines, consumer OTP reports, and attacker device fingerprints.
          </p>
        </div>
        <div className="row-actions">
          <Link to="/admin/fraud-reports" className="btn btn-line">
            OTP Reports ({openReports})
          </Link>
          <Link to="/admin/device-blocklist" className="btn btn-line">
            Device Blocklist ({blockedDevicesCount})
          </Link>
          <Link to="/admin/alerts" className="btn btn-pri">
            Full Alert Queue
          </Link>
        </div>
      </div>

      {errorMsg && (
        <Callout title="Failed to load Fraud Console metrics" tone="bad">
          <p>{errorMsg}</p>
        </Callout>
      )}
      {successMsg && (
        <Callout title="Fraud Action Recorded" tone="ok">
          <p>{successMsg}</p>
        </Callout>
      )}

      <div className="grid g-4 mb-20">
        <KPICard
          label="Open Fraud Alerts"
          value={loading ? "…" : openAlerts}
          delta={`${openHighOrCritical} high / critical open`}
          deltaDirection={openHighOrCritical > 0 ? "down" : "flat"}
          accent={openHighOrCritical > 0 ? "red" : "blue"}
          to="/admin/alerts?status=DETECTED"
          hint="Open queue →"
        />
        <KPICard
          label="Consumer OTP Reports"
          value={loading ? "…" : openReports}
          delta="Tamper & duplicate claims"
          accent="gold"
          to="/admin/fraud-reports?status=OPEN"
          hint="Resolve claims →"
        />
        <KPICard
          label="Blocked Devices"
          value={loading ? "…" : blockedDevicesCount}
          delta="Synthetic & attack fingerprints"
          accent="blue"
          to="/admin/device-blocklist"
          hint="Manage blocklist →"
        />
        <KPICard
          label="Active Investigations"
          value={loading ? "…" : investigatingCount}
          delta={`${escalations.length} support escalation(s)`}
          accent="green"
          to="/admin/alerts?status=INVESTIGATING"
          hint="In progress →"
        />
      </div>

      <div className="admin-console-grid">
        <div className="admin-console-main">
          <Card>
            <div className="flex-between mb-12">
              <div>
                <h3 style={{ margin: 0 }}>Active Threat Signal Mix</h3>
                <span className="muted" style={{ fontSize: 12 }}>
                  Open automated alerts categorized by detection rule
                </span>
              </div>
              <Badge tone="neutral">{signalTotal} active signals</Badge>
            </div>

            <StockProgress
              segments={THREAT_SIGNAL_CONFIG.map((t) => ({
                label: t.label,
                value: byRule[t.key] ?? 0,
                color: t.color,
              }))}
            />

            <div className="tier-mix-grid">
              {THREAT_SIGNAL_CONFIG.map((t) => {
                const count = byRule[t.key] ?? 0;
                const share =
                  signalTotal > 0 ? ((count / signalTotal) * 100).toFixed(1) : "0.0";
                return (
                  <Link
                    key={t.key}
                    to={`/admin/alerts?alert_type=${t.key}`}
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

          <Card flush>
            <div className="card-head">
              <div>
                <h3>Investigation Queue</h3>
                <span className="sub">
                  Select an alert or OTP report to load its scan timeline and device fingerprint.
                </span>
              </div>
              <Link
                to={queueTab === "REPORTS" ? "/admin/fraud-reports" : "/admin/alerts"}
                className="muted"
                style={{ fontSize: 12, fontWeight: 600 }}
              >
                Open full queue →
              </Link>
            </div>

            <div className="triage-toolbar">
              <div className="triage-tabs" role="tablist" aria-label="Fraud investigation queue">
                <button
                  type="button"
                  role="tab"
                  aria-selected={queueTab === "ALERTS"}
                  className={`triage-tab ${queueTab === "ALERTS" ? "active" : ""}`}
                  onClick={() => setQueueTab("ALERTS")}
                >
                  Alerts ({alerts.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={queueTab === "REPORTS"}
                  className={`triage-tab ${queueTab === "REPORTS" ? "active" : ""}`}
                  onClick={() => setQueueTab("REPORTS")}
                >
                  OTP Reports ({reports.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={queueTab === "ESCALATIONS"}
                  className={`triage-tab ${queueTab === "ESCALATIONS" ? "active" : ""}`}
                  onClick={() => setQueueTab("ESCALATIONS")}
                >
                  Support Escalations ({escalations.length})
                </button>
              </div>
            </div>

            {queueTab === "ALERTS" && (
              <>
                <div className="triage-list">
                  {alerts.length === 0 ? (
                    <div className="card-body muted" style={{ fontSize: 13 }}>
                      {loading
                        ? "Loading fraud investigation queue…"
                        : "No open fraud alerts requiring investigation."}
                    </div>
                  ) : (
                    alerts.slice(0, 6).map((alert) => {
                      const isSelected = selectedAlert?.id === alert.id;
                      return (
                        <div
                          key={alert.id}
                          role="button"
                          tabIndex={0}
                          className={`triage-row support-selectable-row ${
                            isSelected ? "selected" : ""
                          }`}
                          onClick={() => setSelectedAlertId(alert.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setSelectedAlertId(alert.id);
                            }
                          }}
                        >
                          <div className="triage-row-main">
                            <div className="triage-row-top">
                              <strong>
                                {ALERT_TYPE_LABELS[alert.alert_type] ?? alert.alert_type}
                              </strong>
                              <span className="muted" style={{ fontSize: 12 }}>
                                · {alert.company_name}
                              </span>
                            </div>
                            <div className="triage-row-desc">{alert.reason}</div>
                            <div className="triage-row-meta mono">
                              {formatUtcTimestamp(alert.detected_at)}
                              {alert.qr_unit_id && ` · Unit ${shortHash(alert.qr_unit_id)}`}
                            </div>
                          </div>
                          <div className="triage-row-actions">
                            <Badge tone={SEVERITY_TONES[alert.severity]}>{alert.severity}</Badge>
                            <Badge tone={ALERT_STATUS_TONES[alert.status]} dot>
                              {alert.status}
                            </Badge>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {selectedAlert && (
                  <div className="support-assist-bar">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>
                        {selectedAlert.company_name} —{" "}
                        {ALERT_TYPE_LABELS[selectedAlert.alert_type] ?? selectedAlert.alert_type}
                      </div>
                      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                        {selectedAlert.reason}
                      </div>
                    </div>
                    <div className="row-actions">
                      {selectedAlert.qr_unit_id && (
                        <Button
                          variant="line"
                          size="sm"
                          onClick={() => setInspectUnitId(selectedAlert.qr_unit_id as string)}
                        >
                          Inspect Unit
                        </Button>
                      )}
                      <Link
                        to={`/admin/alerts/${selectedAlert.id}`}
                        className="btn btn-line btn-sm"
                      >
                        Investigate →
                      </Link>
                      {selectedAlert.status !== "RESOLVED" && unblockedScanHash && (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() =>
                            setModalAction({
                              kind: "BLOCK_FROM_ALERT",
                              alert: selectedAlert,
                              deviceHash: unblockedScanHash,
                            })
                          }
                        >
                          Block {shortHash(unblockedScanHash)}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {queueTab === "REPORTS" && (
              <>
                <div className="triage-list">
                  {reports.length === 0 ? (
                    <div className="card-body muted" style={{ fontSize: 13 }}>
                      {loading ? "Loading OTP reports…" : "No open consumer OTP reports."}
                    </div>
                  ) : (
                    reports.slice(0, 6).map((rep) => {
                      const isSelected = selectedReport?.id === rep.id;
                      return (
                        <div
                          key={rep.id}
                          role="button"
                          tabIndex={0}
                          className={`triage-row support-selectable-row ${
                            isSelected ? "selected" : ""
                          }`}
                          onClick={() => setSelectedReportId(rep.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setSelectedReportId(rep.id);
                            }
                          }}
                        >
                          <div className="triage-row-main">
                            <div className="triage-row-top">
                              <strong>{rep.brand_name ?? "Unlinked Brand"}</strong>
                              {rep.qr_unit_id && (
                                <span className="mono muted" style={{ fontSize: 11.5 }}>
                                  Unit {shortHash(rep.qr_unit_id)}
                                </span>
                              )}
                            </div>
                            <div className="triage-row-desc">{rep.description}</div>
                            <div className="triage-row-meta mono">
                              {formatUtcTimestamp(rep.created_at)}
                            </div>
                          </div>
                          <div className="triage-row-actions">
                            <Badge tone={REPORT_STATUS_TONES[rep.status]} dot>
                              {rep.status}
                            </Badge>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {selectedReport && (
                  <div className="support-assist-bar">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>
                        {selectedReport.brand_name ?? "Consumer OTP Claim"} ·{" "}
                        {shortHash(selectedReport.id)}
                      </div>
                      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                        {selectedReport.description}
                      </div>
                    </div>
                    <div className="row-actions">
                      {selectedReport.qr_unit_id && (
                        <Button
                          variant="line"
                          size="sm"
                          onClick={() => setInspectUnitId(selectedReport.qr_unit_id as string)}
                        >
                          Inspect Unit
                        </Button>
                      )}
                      {selectedReport.status === "OPEN" && (
                        <Button
                          variant="pri"
                          size="sm"
                          onClick={() =>
                            setModalAction({ kind: "RESOLVE_REPORT", report: selectedReport })
                          }
                        >
                          Resolve Report
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {queueTab === "ESCALATIONS" && (
              <div className="triage-list">
                {escalations.length === 0 ? (
                  <div className="card-body muted" style={{ fontSize: 13 }}>
                    {loading
                      ? "Loading Support escalations…"
                      : "No Support escalations currently routed to Fraud Analyst."}
                  </div>
                ) : (
                  escalations.map((esc) => (
                    <div key={esc.id} className="triage-row">
                      <div className="triage-row-main">
                        <div className="triage-row-top">
                          <strong>{esc.company_name ?? shortHash(esc.entity_id)}</strong>
                          <Badge tone="info">{esc.entity_type}</Badge>
                        </div>
                        <div className="triage-row-desc">{esc.summary}</div>
                        <div className="triage-row-meta mono">
                          {esc.reason ? `${esc.reason} · ` : ""}
                          {formatUtcTimestamp(esc.created_at)}
                        </div>
                      </div>
                      <div className="triage-row-actions">
                        {esc.entity_type === "fraud_alert" && (
                          <Link
                            to={`/admin/alerts/${esc.entity_id}`}
                            className="btn btn-line btn-sm"
                          >
                            Investigate →
                          </Link>
                        )}
                        {esc.entity_type === "fraud_report" && (
                          <Link
                            to="/admin/fraud-reports?status=OPEN"
                            className="btn btn-line btn-sm"
                          >
                            Review Report →
                          </Link>
                        )}
                        {esc.entity_type === "qr_unit" && (
                          <Button
                            variant="line"
                            size="sm"
                            onClick={() => setInspectUnitId(esc.entity_id)}
                          >
                            Inspect Unit
                          </Button>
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
            <h3 style={{ marginBottom: 4 }}>Device Blocklist Control</h3>
            <p className="muted mb-12" style={{ fontSize: 12.5, marginTop: 0 }}>
              Check, block from alert telemetry, or unblock synthetic attacker fingerprints.
            </p>
            <form onSubmit={handleDeviceLookup}>
              <div className="field" style={{ marginBottom: 10 }}>
                <label htmlFor="fraud-device-hash-input">Device Fingerprint Hash</label>
                <div className="quick-jump-row">
                  <input
                    id="fraud-device-hash-input"
                    value={deviceQuery}
                    onChange={(e) => setDeviceQuery(e.target.value)}
                    placeholder="Device hash prefix or full SHA-256..."
                    className="mono"
                  />
                  <Button type="submit" variant="pri">
                    Check
                  </Button>
                </div>
              </div>
            </form>

            {(scanHashes.length > 0 || blocklist.length > 0) && (
              <div className="quick-chips mb-12">
                <span className="muted" style={{ fontSize: 11 }}>
                  Flagged:
                </span>
                {scanHashes.slice(0, 2).map((h) => (
                  <button
                    key={h}
                    type="button"
                    className="quick-chip mono"
                    onClick={() => {
                      setDeviceQuery(h);
                      setSelectedDeviceHash(h);
                      setCheckedBlockedItem(null);
                      setDeviceLookupMsg(null);
                    }}
                  >
                    {shortHash(h)}
                  </button>
                ))}
                {blocklist
                  .filter((b) => !scanHashes.includes(b.device_id_hash))
                  .slice(0, 1)
                  .map((b) => (
                    <button
                      key={b.device_id_hash}
                      type="button"
                      className="quick-chip mono"
                      onClick={() => {
                        setDeviceQuery(b.device_id_hash);
                        setSelectedDeviceHash(b.device_id_hash);
                        setCheckedBlockedItem(b);
                        setDeviceLookupMsg(null);
                      }}
                    >
                      {shortHash(b.device_id_hash)}
                    </button>
                  ))}
              </div>
            )}

            {deviceLookupMsg && (
              <p className="muted" style={{ fontSize: 12, margin: "0 0 8px" }}>
                {deviceLookupMsg}
              </p>
            )}

            {activeHash && (
              <div className="support-tenant-preview">
                <div className="flex-between mb-6" style={{ gap: 8 }}>
                  <span className="mono" style={{ fontSize: 12, fontWeight: 700 }}>
                    {shortHash(activeHash)}
                  </span>
                  <Badge tone={isBlockedActive ? "bad" : "warn"}>
                    {isBlockedActive ? "Blocked" : "Active Threat"}
                  </Badge>
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {matchingBlockEntry
                    ? matchingBlockEntry.reason
                    : scansForActiveHash.length > 0
                      ? `${scansForActiveHash.length} scan(s) in selected alert · ${
                          scansForActiveHash[0]?.region_code ?? "Unknown region"
                        }`
                      : "Select a scan hash or search blocklist."}
                </div>
                <div
                  className="flex-between"
                  style={{ marginTop: 12, gap: 8, flexWrap: "wrap" }}
                >
                  <Link
                    to="/admin/device-blocklist"
                    className="muted"
                    style={{ fontSize: 11.5, fontWeight: 600 }}
                  >
                    View all {blockedDevicesCount} blocked
                  </Link>
                  {isBlockedActive ? (
                    <Button
                      variant="line"
                      size="sm"
                      onClick={() =>
                        setModalAction({ kind: "UNBLOCK_DEVICE", deviceHash: activeHash })
                      }
                    >
                      Unblock Device
                    </Button>
                  ) : (
                    selectedAlert &&
                    selectedAlert.status !== "RESOLVED" &&
                    scansForActiveHash.length > 0 && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() =>
                          setModalAction({
                            kind: "BLOCK_FROM_ALERT",
                            alert: selectedAlert,
                            deviceHash: activeHash,
                          })
                        }
                      >
                        Block {shortHash(activeHash)}
                      </Button>
                    )
                  )}
                </div>
              </div>
            )}
          </Card>

          <Card flush>
            <div className="card-head">
              <div>
                <h3>Selected Scan Timeline</h3>
                <span className="sub">Telemetry &amp; region events for selected alert</span>
              </div>
              {selectedAlert && (
                <Link
                  to={`/admin/alerts/${selectedAlert.id}`}
                  className="muted"
                  style={{ fontSize: 12, fontWeight: 600 }}
                >
                  Full dossier →
                </Link>
              )}
            </div>
            <div className="audit-feed">
              {scansLoading ? (
                <div className="card-body muted" style={{ fontSize: 13 }}>
                  Loading alert scan timeline…
                </div>
              ) : selectedScans.length === 0 ? (
                <div className="card-body muted" style={{ fontSize: 13 }}>
                  {selectedAlert
                    ? "No scan events recorded in this alert's telemetry window."
                    : "Select an alert from the queue to inspect scan events."}
                </div>
              ) : (
                selectedScans.slice(0, 6).map((sc) => (
                  <div key={sc.id} className="audit-feed-row">
                    <div className="audit-feed-top">
                      <Badge tone={SCAN_RESULT_TONES[sc.scan_result]}>{sc.scan_result}</Badge>
                      <span className="mono muted" style={{ fontSize: 11 }}>
                        {formatUtcTimestamp(sc.created_at)}
                      </span>
                    </div>
                    <div className="audit-feed-detail">
                      <strong>{sc.region_code ?? "Unknown region"}</strong> · {sc.source}
                      {sc.is_blocked && (
                        <span style={{ marginLeft: 6 }}>
                          <Badge tone="bad">BLOCKED</Badge>
                        </span>
                      )}
                    </div>
                    <div className="audit-feed-reason mono">
                      Device {shortHash(sc.device_id_hash)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card>
            <h3 style={{ marginBottom: 4 }}>UUID &amp; Tenant Lookup</h3>
            <p className="muted mb-12" style={{ fontSize: 12, marginTop: 0 }}>
              Inspect any QR Unit UUID lifecycle or search brand organizations.
            </p>
            <form onSubmit={handleQuickLookup}>
              <div className="quick-jump-row">
                <input
                  aria-label="UUID or Company Search"
                  value={quickQuery}
                  onChange={(e) => setQuickQuery(e.target.value)}
                  placeholder="Company name, GSTIN, or QR Unit UUID..."
                />
                <Button type="submit" variant="line">
                  Lookup
                </Button>
              </div>
            </form>
          </Card>
        </div>
      </div>

      {modalAction && (
        <ReasonModal
          title={
            modalAction.kind === "BLOCK_FROM_ALERT"
              ? `Block Device ${shortHash(modalAction.deviceHash)}`
              : modalAction.kind === "UNBLOCK_DEVICE"
                ? `Unblock Device ${shortHash(modalAction.deviceHash)}`
                : `Resolve Consumer Report ${shortHash(modalAction.report.id)}`
          }
          description={
            modalAction.kind === "BLOCK_FROM_ALERT"
              ? `Resolves alert ${shortHash(modalAction.alert.id)} as ATTACK_MANUFACTURED and blocks this device fingerprint across public verification.`
              : modalAction.kind === "UNBLOCK_DEVICE"
                ? "Removes this device fingerprint from the platform blocklist."
                : "Marks this OPEN consumer OTP fraud report as RESOLVED."
          }
          confirmLabel={
            modalAction.kind === "BLOCK_FROM_ALERT"
              ? "Confirm Block & Resolve"
              : modalAction.kind === "UNBLOCK_DEVICE"
                ? "Confirm Unblock"
                : "Mark Resolved"
          }
          confirmVariant={modalAction.kind === "BLOCK_FROM_ALERT" ? "danger" : "pri"}
          onCancel={() => setModalAction(null)}
          onConfirm={confirmModalAction}
        />
      )}

      {inspectUnitId && (
        <UnitInspectorModal
          unitId={inspectUnitId}
          canRevoke={false}
          onClose={() => setInspectUnitId(null)}
        />
      )}
    </AdminLayout>
  );
}
