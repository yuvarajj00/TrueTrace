import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Callout, Card } from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback } from "../../lib/formErrors";
import {
  ALERT_STATUS_TONES,
  ALERT_TYPE_LABELS,
  CONFIDENCE_TONES,
  DISPOSITION_LABELS,
  SCAN_RESULT_TONES,
  SEVERITY_TONES,
  canManageFraudRole,
  shortHash,
} from "../../lib/fraudDisplay";
import type {
  AdminAlertItem,
  AdminAlertScanItem,
  AdminStaffAssigneeItem,
  AlertDisposition,
} from "../../lib/types";
import { useAuth } from "../auth/AuthContext";
import { AdminLayout } from "./AdminLayout";
import { IdChip, UnitInspectorModal } from "./AdminShared";

export function AdminAlertDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useAuth();
  const canManageFraud = canManageFraudRole(me?.user.platform_role);

  const [alert, setAlert] = useState<AdminAlertItem | null>(null);
  const [scans, setScans] = useState<AdminAlertScanItem[]>([]);
  const [assignees, setAssignees] = useState<AdminStaffAssigneeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [assignedTo, setAssignedTo] = useState("");
  const [investigateReason, setInvestigateReason] = useState("");
  const [submittingInvestigate, setSubmittingInvestigate] = useState(false);

  const [disposition, setDisposition] = useState<AlertDisposition>("GENUINE_ISSUE");
  const [resolutionReason, setResolutionReason] = useState("");
  const [selectedDeviceHashes, setSelectedDeviceHashes] = useState<string[]>([]);
  const [submittingResolve, setSubmittingResolve] = useState(false);
  const [unitModalOpen, setUnitModalOpen] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const alertData = await apiRequest<AdminAlertItem>(`/api/v1/admin/alerts/${id}`);
      setAlert(alertData);
      setAssignedTo(alertData.assigned_to ?? me?.user.id ?? "");

      if (canManageFraud) {
        const [scanData, assigneeData] = await Promise.all([
          apiRequest<AdminAlertScanItem[]>(`/api/v1/admin/alerts/${id}/scans`),
          apiRequest<AdminStaffAssigneeItem[]>("/api/v1/admin/staff/assignees").catch(() => []),
        ]);
        setScans(scanData);
        if (Array.isArray(assigneeData)) {
          setAssignees(assigneeData);
        }
      } else {
        setScans([]);
      }
    } catch (err) {
      setErrorMsg(extractProblemFeedback(err).banner);
    } finally {
      setLoading(false);
    }
  }, [id, canManageFraud, me?.user.id]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  function toggleDeviceHash(hash: string) {
    setSelectedDeviceHashes((prev) =>
      prev.includes(hash) ? prev.filter((item) => item !== hash) : [...prev, hash],
    );
  }

  function selectAllUnblockedDevices() {
    const hashes = Array.from(
      new Set(
        scans
          .filter((s) => !s.is_blocked && Boolean(s.device_id_hash))
          .map((s) => s.device_id_hash as string),
      ),
    );
    setSelectedDeviceHashes(hashes);
  }

  async function handleStartInvestigating(ev: FormEvent) {
    ev.preventDefault();
    if (!id) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!assignedTo.trim()) {
      setErrorMsg("Assignee platform staff user is required.");
      return;
    }
    if (!investigateReason.trim()) {
      setErrorMsg("Investigation note / reason is required.");
      return;
    }
    setSubmittingInvestigate(true);
    try {
      await apiRequest<AdminAlertItem>(`/api/v1/admin/alerts/${id}`, {
        method: "PATCH",
        body: {
          status: "INVESTIGATING",
          assigned_to: assignedTo.trim(),
          reason: investigateReason.trim(),
        },
      });
      setSuccessMsg("Alert assigned and moved to INVESTIGATING.");
      setInvestigateReason("");
      await loadDetail();
    } catch (err) {
      setErrorMsg(extractProblemFeedback(err).banner);
    } finally {
      setSubmittingInvestigate(false);
    }
  }

  async function handleResolveAlert(ev: FormEvent) {
    ev.preventDefault();
    if (!id) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!resolutionReason.trim()) {
      setErrorMsg("Resolution reason is required.");
      return;
    }
    if (disposition === "ATTACK_MANUFACTURED" && selectedDeviceHashes.length === 0) {
      setErrorMsg("Select at least one attacker device hash from the scan window to block.");
      return;
    }
    setSubmittingResolve(true);
    try {
      await apiRequest<AdminAlertItem>(`/api/v1/admin/alerts/${id}`, {
        method: "PATCH",
        body: {
          status: "RESOLVED",
          disposition,
          resolution_reason: resolutionReason.trim(),
          block_device_hashes:
            disposition === "ATTACK_MANUFACTURED" ? selectedDeviceHashes : undefined,
        },
      });
      setSuccessMsg(
        disposition === "ATTACK_MANUFACTURED"
          ? `Alert resolved as ATTACK_MANUFACTURED; ${selectedDeviceHashes.length} device(s) blocked.`
          : `Alert resolved as ${disposition}.`,
      );
      setResolutionReason("");
      setSelectedDeviceHashes([]);
      await loadDetail();
    } catch (err) {
      setErrorMsg(extractProblemFeedback(err).banner);
    } finally {
      setSubmittingResolve(false);
    }
  }

  const hasCurrentUserInAssignees = Boolean(
    me?.user.id && assignees.some((a) => a.id === me.user.id),
  );

  return (
    <AdminLayout title="Alert Investigation" crumb="Admin / Fraud Alerts / Detail">
      <div className="page-head">
        <div>
          <h1>{alert ? (ALERT_TYPE_LABELS[alert.alert_type] ?? alert.alert_type) : "Fraud Alert Detail"}</h1>
          {id && <IdChip id={id} label="Alert" />}
        </div>
        <Link to="/admin/alerts" className="btn btn-line">
          ← Back to Queue
        </Link>
      </div>

      {errorMsg && (
        <Callout title="Investigation Error" tone="bad">
          <p>{errorMsg}</p>
        </Callout>
      )}
      {successMsg && (
        <Callout title="Update Recorded" tone="ok">
          <p>{successMsg}</p>
        </Callout>
      )}

      {loading || !alert ? (
        <Card>
          <div className="card-body muted">Loading alert dossier...</div>
        </Card>
      ) : (
        <>
          <Card className="mb-16">
            <div className="card-head">
              <h3>Alert Dossier</h3>
              <div className="row-actions">
                <Badge tone={SEVERITY_TONES[alert.severity]}>{alert.severity}</Badge>
                <Badge tone={CONFIDENCE_TONES[alert.confidence]}>
                  {alert.confidence} confidence
                </Badge>
                <Badge tone={ALERT_STATUS_TONES[alert.status]} dot>
                  {alert.status}
                </Badge>
              </div>
            </div>
            <div className="card-body">
              <div className="grid g-2" style={{ marginBottom: 16 }}>
                <div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    Brand Organization
                  </div>
                  <div style={{ fontWeight: 600 }}>
                    <Link to={`/admin/companies/${alert.company_id}`} className="table-link">
                      {alert.company_name}
                    </Link>
                  </div>
                  <div style={{ marginTop: 4 }}>
                    <IdChip id={alert.company_id} />
                  </div>
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    Target Reference
                  </div>
                  {alert.qr_unit_id ? (
                    <div className="row-actions" style={{ marginTop: 2 }}>
                      <IdChip id={alert.qr_unit_id} label="Unit" />
                      <Button
                        variant="line"
                        size="sm"
                        onClick={() => setUnitModalOpen(true)}
                      >
                        Inspect Unit Lifecycle
                      </Button>
                    </div>
                  ) : alert.shipment_id ? (
                    <IdChip id={alert.shipment_id} label="Shipment" />
                  ) : (
                    <span className="muted">Account / Anomaly Signal</span>
                  )}
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    Detected / Updated
                  </div>
                  <div style={{ fontSize: 13 }}>{formatUtcTimestamp(alert.detected_at)}</div>
                  {alert.resolved_at && (
                    <div className="muted" style={{ fontSize: 12 }}>
                      Resolved: {formatUtcTimestamp(alert.resolved_at)}
                    </div>
                  )}
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    Assigned Investigator / Disposition
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    {alert.assigned_to_email ?? alert.assigned_to ?? "Unassigned"}
                  </div>
                  {alert.disposition && (
                    <div style={{ marginTop: 4 }}>
                      <Badge tone={alert.disposition === "GENUINE_ISSUE" ? "warn" : "ok"}>
                        {DISPOSITION_LABELS[alert.disposition]}
                      </Badge>
                    </div>
                  )}
                </div>
              </div>

              <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                Automated Rule Evidence
              </div>
              <pre className="json-pre">{alert.reason}</pre>

              {alert.resolution_reason && (
                <div style={{ marginTop: 12 }}>
                  <div className="muted" style={{ fontSize: 12 }}>
                    Resolution Audit Note
                  </div>
                  <div>{alert.resolution_reason}</div>
                </div>
              )}
            </div>
          </Card>

          {!canManageFraud ? (
            <Callout title="Restricted Scan Telemetry" tone="warn">
              <p>
                Hashed device fingerprints, IP prefix hashes, and alert disposition controls are
                restricted to <strong>FRAUD_ANALYST</strong> and <strong>SUPER_ADMIN</strong>.
              </p>
            </Callout>
          ) : (
            <>
              <Card flush className="mb-16">
                <div className="card-head">
                  <div>
                    <h3>Scan Window Telemetry ({scans.length})</h3>
                    {alert.status !== "RESOLVED" && (
                      <span className="sub">
                        Check devices below to block them when resolving as Manufactured Attack
                      </span>
                    )}
                  </div>
                  {alert.status !== "RESOLVED" && (
                    <Button variant="line" size="sm" onClick={selectAllUnblockedDevices}>
                      Select Unblocked Devices ({selectedDeviceHashes.length} checked)
                    </Button>
                  )}
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        {alert.status !== "RESOLVED" && <th>Block</th>}
                        <th>Timestamp</th>
                        <th>Source / Result</th>
                        <th>Counted</th>
                        <th>Region</th>
                        <th>Device Hash</th>
                        <th>IP Prefix Hash</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scans.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="muted">
                            No scan events found within this alert evaluation window.
                          </td>
                        </tr>
                      ) : (
                        scans.map((sc) => {
                          const dHash = sc.device_id_hash;
                          const canCheck = alert.status !== "RESOLVED" && Boolean(dHash);
                          const isChecked = Boolean(dHash && selectedDeviceHashes.includes(dHash));
                          return (
                            <tr key={sc.id}>
                              {alert.status !== "RESOLVED" && (
                                <td>
                                  {dHash ? (
                                    <input
                                      type="checkbox"
                                      aria-label={`Block device ${dHash}`}
                                      checked={isChecked}
                                      disabled={!canCheck}
                                      onChange={() => toggleDeviceHash(dHash)}
                                    />
                                  ) : (
                                    "—"
                                  )}
                                </td>
                              )}
                              <td style={{ fontSize: 12 }}>
                                {formatUtcTimestamp(sc.created_at)}
                              </td>
                              <td>
                                <span className="mono" style={{ fontSize: 11, marginRight: 6 }}>
                                  {sc.source}
                                </span>
                                <Badge tone={SCAN_RESULT_TONES[sc.scan_result]}>
                                  {sc.scan_result}
                                </Badge>
                              </td>
                              <td>
                                {sc.counted ? (
                                  <Badge tone="ok">Counted</Badge>
                                ) : (
                                  <Badge tone="neutral">
                                    Excluded{sc.exclusion_reason ? `: ${sc.exclusion_reason}` : ""}
                                  </Badge>
                                )}
                              </td>
                              <td>{sc.region_code ?? "—"}</td>
                              <td>
                                <div className="row-actions">
                                  <code title={dHash ?? undefined}>{shortHash(dHash)}</code>
                                  {sc.is_blocked && <Badge tone="bad">Blocked</Badge>}
                                </div>
                              </td>
                              <td>
                                <code title={sc.ip_prefix_hash}>
                                  {shortHash(sc.ip_prefix_hash)}
                                </code>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>

              {alert.status !== "RESOLVED" && (
                <div className="grid g-2">
                  <Card>
                    <div className="card-head">
                      <h3>Assign / Investigate</h3>
                    </div>
                    <div className="card-body">
                      <form onSubmit={handleStartInvestigating}>
                        <div className="field">
                          <label htmlFor="assigned-to-input">
                            Assigned Platform Staff <span className="req">*</span>
                          </label>
                          <div className="row-actions">
                            {assignees.length > 0 ? (
                              <select
                                id="assigned-to-input"
                                value={assignedTo}
                                onChange={(e) => setAssignedTo(e.target.value)}
                                style={{ flex: 1 }}
                                required
                              >
                                <option value="">Select staff member…</option>
                                {!hasCurrentUserInAssignees && me?.user.id && (
                                  <option value={me.user.id}>
                                    {me.user.email ?? me.user.id} ({me.user.platform_role})
                                  </option>
                                )}
                                {assignees.map((st) => (
                                  <option key={st.id} value={st.id}>
                                    {st.email ?? st.id} ({st.platform_role})
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                id="assigned-to-input"
                                value={assignedTo}
                                onChange={(e) => setAssignedTo(e.target.value)}
                                placeholder="Staff user UUID"
                                style={{ flex: 1 }}
                                required
                              />
                            )}
                            {me?.user.id && (
                              <Button
                                variant="line"
                                size="sm"
                                onClick={() => setAssignedTo(me.user.id)}
                              >
                                Assign to Me
                              </Button>
                            )}
                          </div>
                        </div>
                        <div className="field">
                          <label htmlFor="investigate-reason-input">
                            Investigation Note <span className="req">*</span>
                          </label>
                          <textarea
                            id="investigate-reason-input"
                            rows={2}
                            value={investigateReason}
                            onChange={(e) => setInvestigateReason(e.target.value)}
                            placeholder="Record investigation triage summary..."
                            required
                          />
                        </div>
                        <Button type="submit" disabled={submittingInvestigate}>
                          {submittingInvestigate ? "Updating..." : "Move to Investigating"}
                        </Button>
                      </form>
                    </div>
                  </Card>

                  <Card>
                    <div className="card-head">
                      <h3>Resolve Alert Disposition</h3>
                    </div>
                    <div className="card-body">
                      <form onSubmit={handleResolveAlert}>
                        <div className="field">
                          <label htmlFor="disposition-select">
                            Disposition <span className="req">*</span>
                          </label>
                          <select
                            id="disposition-select"
                            value={disposition}
                            onChange={(e) => setDisposition(e.target.value as AlertDisposition)}
                          >
                            <option value="GENUINE_ISSUE">
                              GENUINE_ISSUE — Confirmed anomaly (Keep VERIFIED_WARNING)
                            </option>
                            <option value="FALSE_POSITIVE">
                              FALSE_POSITIVE — Benign activity (Clear VERIFIED_WARNING)
                            </option>
                            <option value="ATTACK_MANUFACTURED">
                              ATTACK_MANUFACTURED — Synthetic attack (Block Devices & Clear)
                            </option>
                          </select>
                        </div>

                        {disposition === "ATTACK_MANUFACTURED" && (
                          <Callout title="Device Blocklist Selection" tone="warn">
                            <p>
                              Selected <strong>{selectedDeviceHashes.length}</strong> device hash(es)
                              from the scan window above. Blocked devices are excluded from future
                              fraud rules and public warning reverts to verified if no other active
                              alerts exist.
                            </p>
                          </Callout>
                        )}

                        <div className="field">
                          <label htmlFor="resolution-reason-input">
                            Resolution Audit Reason <span className="req">*</span>
                          </label>
                          <textarea
                            id="resolution-reason-input"
                            rows={3}
                            value={resolutionReason}
                            onChange={(e) => setResolutionReason(e.target.value)}
                            placeholder="Explain findings and disposition..."
                            required
                          />
                        </div>
                        <Button
                          type="submit"
                          variant={disposition === "GENUINE_ISSUE" ? "danger" : "pri"}
                          disabled={submittingResolve}
                        >
                          {submittingResolve ? "Resolving..." : "Resolve Alert"}
                        </Button>
                      </form>
                    </div>
                  </Card>
                </div>
              )}
            </>
          )}
        </>
      )}

      {unitModalOpen && alert?.qr_unit_id && (
        <UnitInspectorModal
          unitId={alert.qr_unit_id}
          companyId={alert.company_id}
          canRevoke={
            me?.user.platform_role === "SUPER_ADMIN" || me?.user.platform_role === "PLATFORM_OPS"
          }
          onClose={() => setUnitModalOpen(false)}
        />
      )}
    </AdminLayout>
  );
}
