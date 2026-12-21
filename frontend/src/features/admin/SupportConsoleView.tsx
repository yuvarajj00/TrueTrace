import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Badge,
  Button,
  Callout,
  Card,
  DevInviteBanner,
  KPICard,
  ReasonModal,
  StockProgress,
  type BadgeTone,
} from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { TIER_LABELS, formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback } from "../../lib/formErrors";
import { REPORT_STATUS_TONES, shortHash } from "../../lib/fraudDisplay";
import type {
  AdminAlertItem,
  AdminCompanyItem,
  AdminFraudReportItem,
  AdminOverviewResponse,
  PageResponse,
  SupportEscalateEntityType,
  SupportEscalateTarget,
  SupportEscalationItem,
  SupportInviteStatus,
  SupportMemberInviteItem,
  SupportPartnerInviteItem,
  SupportResendMemberInviteResponse,
  SupportResendPartnerInviteResponse,
  SupportSummaryResponse,
  SupportInvitesResponse,
} from "../../lib/types";
import { AdminLayout } from "./AdminLayout";
import { ModalDialog, UnitInspectorModal, isUuid } from "./AdminShared";

type SupportQueueTab = "PARTNER_INVITES" | "MEMBER_INVITES" | "REPORTS";

type ResendModalTarget =
  | { kind: "PARTNER"; invite: SupportPartnerInviteItem }
  | { kind: "MEMBER"; member: SupportMemberInviteItem };

interface EscalateModalState {
  targetTeam: SupportEscalateTarget;
  entityType: SupportEscalateEntityType;
  entityId: string;
  titleLabel: string;
  defaultSummary: string;
}

const INVITE_STATUS_TONES: Record<SupportInviteStatus, BadgeTone> = {
  ACTIVE: "ok",
  EXPIRED: "warn",
  EXHAUSTED: "neutral",
  REVOKED: "bad",
};

const ESCALATION_STATUS_TONES: Record<SupportEscalationItem["live_status"], BadgeTone> = {
  QUEUED: "warn",
  IN_REVIEW: "info",
  RESOLVED: "ok",
};

const WORKLOAD_COLORS = {
  partnerInvites: "#0d4f44",
  memberInvites: "#1d4ed8",
  reports: "#b8872f",
  alerts: "#b91c1c",
} as const;

export function SupportConsoleView() {
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [summary, setSummary] = useState<SupportSummaryResponse | null>(null);
  const [partnerInvites, setPartnerInvites] = useState<SupportPartnerInviteItem[]>([]);
  const [memberInvites, setMemberInvites] = useState<SupportMemberInviteItem[]>([]);
  const [reports, setReports] = useState<AdminFraudReportItem[]>([]);
  const [alerts, setAlerts] = useState<AdminAlertItem[]>([]);
  const [brands, setBrands] = useState<AdminCompanyItem[]>([]);
  const [escalations, setEscalations] = useState<SupportEscalationItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [devInviteUrl, setDevInviteUrl] = useState<string | null>(null);

  const [queueTab, setQueueTab] = useState<SupportQueueTab>("PARTNER_INVITES");
  const [selectedPartnerId, setSelectedPartnerId] = useState<string | null>(null);
  const [selectedMemberKey, setSelectedMemberKey] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);

  // Lookup rail
  const lookupInputRef = useRef<HTMLInputElement | null>(null);
  const queueSectionRef = useRef<HTMLDivElement | null>(null);
  const [lookupQuery, setLookupQuery] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [previewCompany, setPreviewCompany] = useState<AdminCompanyItem | null>(null);
  const [inspectUnitId, setInspectUnitId] = useState<string | null>(null);

  // Modals
  const [resendTarget, setResendTarget] = useState<ResendModalTarget | null>(null);
  const [escalateTarget, setEscalateTarget] = useState<EscalateModalState | null>(null);
  const [escSummary, setEscSummary] = useState("");
  const [escReason, setEscReason] = useState("");
  const [escTeam, setEscTeam] = useState<SupportEscalateTarget>("FRAUD_ANALYST");
  const [escError, setEscError] = useState<string | null>(null);
  const [escalating, setEscalating] = useState(false);

  const loadConsoleData = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [ov, supSum, invRes, repRes, alRes, brandRes, escRes] = await Promise.all([
        apiRequest<AdminOverviewResponse>("/api/v1/admin/overview"),
        apiRequest<SupportSummaryResponse>("/api/v1/admin/support/summary").catch(() => null),
        apiRequest<SupportInvitesResponse>("/api/v1/admin/support/invites?limit=25").catch(
          () => null,
        ),
        apiRequest<PageResponse<AdminFraudReportItem>>(
          "/api/v1/admin/fraud-reports?status=OPEN&limit=10",
        ).catch(() => null),
        apiRequest<PageResponse<AdminAlertItem>>("/api/v1/admin/alerts?limit=10").catch(
          () => null,
        ),
        apiRequest<PageResponse<AdminCompanyItem>>(
          "/api/v1/admin/companies?type=MANUFACTURER&limit=5",
        ).catch(() => null),
        apiRequest<SupportEscalationItem[]>("/api/v1/admin/support/escalations?limit=8").catch(
          () => null,
        ),
      ]);

      if (ov && ov.companies && ov.fraud_reports) {
        setOverview(ov);
      }
      if (supSum && typeof supSum.active_partner_invites === "number") {
        setSummary(supSum);
      }
      if (invRes && Array.isArray(invRes.partner_invites)) {
        setPartnerInvites(invRes.partner_invites);
        const firstPartner = invRes.partner_invites[0];
        if (firstPartner) {
          setSelectedPartnerId((prev) => prev ?? firstPartner.id);
        }
      }
      if (invRes && Array.isArray(invRes.member_invites)) {
        setMemberInvites(invRes.member_invites);
        const firstMember = invRes.member_invites[0];
        if (firstMember) {
          setSelectedMemberKey((prev) => prev ?? `${firstMember.company_id}:${firstMember.user_id}`);
        }
      }
      if (Array.isArray(repRes?.items)) {
        setReports(repRes.items);
        const firstReport = repRes.items[0];
        if (firstReport) {
          setSelectedReportId((prev) => prev ?? firstReport.id);
        }
      }
      if (Array.isArray(alRes?.items)) {
        setAlerts(alRes.items);
      }
      if (Array.isArray(brandRes?.items)) {
        setBrands(brandRes.items);
        const firstBrand = brandRes.items[0];
        if (firstBrand) {
          setPreviewCompany((prev) => prev ?? firstBrand);
        }
      }
      if (Array.isArray(escRes)) {
        setEscalations(escRes);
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

  async function handleLookupSubmit(ev: FormEvent) {
    ev.preventDefault();
    const trimmed = lookupQuery.trim();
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
        setLookupError(`No tenant matched "${trimmed}".`);
      } else {
        setPreviewCompany(firstMatch);
      }
    } catch (err) {
      setLookupError(extractProblemFeedback(err).banner);
    } finally {
      setLookingUp(false);
    }
  }

  async function confirmResend(reason: string) {
    if (!resendTarget) return;
    setDevInviteUrl(null);
    if (resendTarget.kind === "PARTNER") {
      const res = await apiRequest<SupportResendPartnerInviteResponse>(
        `/api/v1/admin/support/partner-invites/${resendTarget.invite.id}/resend`,
        {
          method: "POST",
          body: { reason },
        },
      );
      setSuccessMsg(
        `Fresh onboarding link issued for ${res.brand_name} (${TIER_LABELS[res.target_type]}).`,
      );
      setDevInviteUrl(res.dev_invite_url ?? null);
    } else {
      const { company_id, user_id, company_name } = resendTarget.member;
      const res = await apiRequest<SupportResendMemberInviteResponse>(
        `/api/v1/admin/support/companies/${company_id}/members/${user_id}/resend-invite`,
        {
          method: "POST",
          body: { reason },
        },
      );
      setSuccessMsg(`Activation link resent to ${res.email} (${company_name}).`);
      setDevInviteUrl(res.dev_invite_url ?? null);
    }
    setResendTarget(null);
    await loadConsoleData();
  }

  function openEscalateModal(state: EscalateModalState) {
    setEscalateTarget(state);
    setEscTeam(state.targetTeam);
    setEscSummary(state.defaultSummary);
    setEscReason("");
    setEscError(null);
  }

  async function submitEscalation(ev: FormEvent) {
    ev.preventDefault();
    if (!escalateTarget) return;
    if (!escSummary.trim() || !escReason.trim()) {
      setEscError("Summary and audit reason are required.");
      return;
    }
    setEscalating(true);
    setEscError(null);
    try {
      await apiRequest<SupportEscalationItem>("/api/v1/admin/support/escalate", {
        method: "POST",
        body: {
          target_team: escTeam,
          entity_type: escalateTarget.entityType,
          entity_id: escalateTarget.entityId,
          summary: escSummary.trim(),
          reason: escReason.trim(),
        },
      });
      setSuccessMsg(
        `Escalated "${escalateTarget.titleLabel}" to ${
          escTeam === "FRAUD_ANALYST" ? "Fraud Analyst" : "Platform Ops"
        }.`,
      );
      setEscalateTarget(null);
      await loadConsoleData();
    } catch (err) {
      setEscError(extractProblemFeedback(err).banner);
    } finally {
      setEscalating(false);
    }
  }

  const activePartnerInvitesCount = summary?.active_partner_invites ?? 0;
  const expiredPartnerInvitesCount = summary?.expired_partner_invites ?? 0;
  const totalPartnerInvites = activePartnerInvitesCount + expiredPartnerInvitesCount;
  const invitedMembersCount = summary?.invited_members ?? memberInvites.length;
  const openReports = overview?.fraud_reports?.open ?? reports.length;
  const openAlerts = overview?.fraud_alerts
    ? overview.fraud_alerts.detected + overview.fraud_alerts.investigating
    : 0;
  const activeCompanies = overview?.companies?.active ?? 0;
  const suspendedCompanies = overview?.companies?.suspended ?? 0;

  const totalWorkload =
    totalPartnerInvites + invitedMembersCount + openReports + openAlerts;

  const workloadTiles = [
    {
      key: "partner",
      label: "Partner Invites",
      count: totalPartnerInvites,
      color: WORKLOAD_COLORS.partnerInvites,
      onClick: () => setQueueTab("PARTNER_INVITES"),
    },
    {
      key: "member",
      label: "Member Activations",
      count: invitedMembersCount,
      color: WORKLOAD_COLORS.memberInvites,
      onClick: () => setQueueTab("MEMBER_INVITES"),
    },
    {
      key: "reports",
      label: "OTP Claims",
      count: openReports,
      color: WORKLOAD_COLORS.reports,
      onClick: () => setQueueTab("REPORTS"),
    },
    {
      key: "alerts",
      label: "Open Fraud Alerts",
      count: openAlerts,
      color: WORKLOAD_COLORS.alerts,
      onClick: undefined,
    },
  ];

  const selectedPartner =
    partnerInvites.find((p) => p.id === selectedPartnerId) ?? partnerInvites[0] ?? null;
  const selectedMember =
    memberInvites.find((m) => `${m.company_id}:${m.user_id}` === selectedMemberKey) ??
    memberInvites[0] ??
    null;
  const selectedReport =
    reports.find((r) => r.id === selectedReportId) ?? reports[0] ?? null;

  const flaggedUnitSample = alerts.find((a) => Boolean(a.qr_unit_id))?.qr_unit_id ?? null;

  return (
    <AdminLayout title="Support Overview" crumb="Support Desk / Overview">
      <div className="page-head">
        <div>
          <div className="console-title-row">
            <h1>Platform Support Console</h1>
            <Badge tone="info" dot>
              Read &amp; Assist Scope
            </Badge>
          </div>
          <p>
            Signed in as <strong>SUPPORT</strong>. Assist brand and partner onboarding, verify
            QR-unit scans, resend invites, and escalate fraud claims.
          </p>
        </div>
        <div className="row-actions">
          <Button
            variant="line"
            onClick={() => {
              setQueueTab("PARTNER_INVITES");
              queueSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
          >
            Resend Partner Invite
          </Button>
          <Button
            variant="pri"
            onClick={() => {
              lookupInputRef.current?.focus();
            }}
          >
            Lookup UUID
          </Button>
        </div>
      </div>

      {errorMsg && (
        <Callout title="Failed to load Support Console metrics" tone="bad">
          <p>{errorMsg}</p>
        </Callout>
      )}
      {successMsg && (
        <Callout title="Support Assist Completed" tone="ok">
          <p>{successMsg}</p>
        </Callout>
      )}
      <DevInviteBanner
        inviteUrl={devInviteUrl}
        label="Fresh Onboarding / Activation Link (Dev Preview)"
        onDismiss={() => setDevInviteUrl(null)}
      />

      <div className="grid g-4 mb-20">
        <KPICard
          label="Pending Partner Invites"
          value={loading ? "…" : totalPartnerInvites}
          delta={`${expiredPartnerInvitesCount} expired · Ready for resend`}
          accent="green"
          hint="Review invites →"
          onClick={() => setQueueTab("PARTNER_INVITES")}
        />
        <KPICard
          label="Member Activations"
          value={loading ? "…" : invitedMembersCount}
          delta="INVITED users awaiting setup"
          accent="blue"
          hint="Assist onboarding →"
          onClick={() => setQueueTab("MEMBER_INVITES")}
        />
        <KPICard
          label="Consumer Claims"
          value={loading ? "…" : openReports}
          delta="OTP verified · Route to Fraud"
          accent="gold"
          to="/admin/fraud-reports?status=OPEN"
          hint="Review claims →"
        />
        <KPICard
          label="Active Tenants"
          value={loading ? "…" : activeCompanies}
          delta={`${suspendedCompanies} suspended · Read-only dossier`}
          accent="purple"
          to="/admin/companies"
          hint="Browse tenants →"
        />
      </div>

      <div className="admin-console-grid">
        <div className="admin-console-main">
          <Card>
            <div className="flex-between mb-12">
              <div>
                <h3 style={{ margin: 0 }}>Support Workload Breakdown</h3>
                <span className="muted" style={{ fontSize: 12 }}>
                  Open onboarding assists, consumer OTP claims, and active fraud escalations
                </span>
              </div>
              <Badge tone="neutral">{totalWorkload} open items</Badge>
            </div>

            <StockProgress
              segments={workloadTiles.map((t) => ({
                label: t.label,
                value: t.count,
                color: t.color,
              }))}
            />

            <div className="support-mix-grid">
              {workloadTiles.map((tile) => {
                const share =
                  totalWorkload > 0 ? ((tile.count / totalWorkload) * 100).toFixed(1) : "0.0";
                return tile.onClick ? (
                  <button
                    key={tile.key}
                    type="button"
                    className="tier-mix-tile support-mix-btn"
                    onClick={tile.onClick}
                  >
                    <span className="tier-mix-name">
                      <i style={{ background: tile.color }} />
                      {tile.label}
                    </span>
                    <strong className="tier-mix-count">{tile.count}</strong>
                    <span className="tier-mix-share">{share}% share</span>
                  </button>
                ) : (
                  <Link key={tile.key} to="/admin/alerts" className="tier-mix-tile">
                    <span className="tier-mix-name">
                      <i style={{ background: tile.color }} />
                      {tile.label}
                    </span>
                    <strong className="tier-mix-count">{tile.count}</strong>
                    <span className="tier-mix-share">{share}% share</span>
                  </Link>
                );
              })}
            </div>
          </Card>

          <div ref={queueSectionRef}>
            <Card flush>
              <div className="card-head">
                <div>
                  <h3>Support &amp; Assist Queue</h3>
                  <span className="sub">
                    Select an invite, pending member, or consumer report to view context and
                    trigger a safe assist action.
                  </span>
                </div>
                <Link to="/admin/companies" className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
                  All tenants →
                </Link>
              </div>

              <div className="triage-toolbar">
                <div className="triage-tabs" role="tablist" aria-label="Support assist queue">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={queueTab === "PARTNER_INVITES"}
                    className={`triage-tab ${queueTab === "PARTNER_INVITES" ? "active" : ""}`}
                    onClick={() => setQueueTab("PARTNER_INVITES")}
                  >
                    Partner Invites ({partnerInvites.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={queueTab === "MEMBER_INVITES"}
                    className={`triage-tab ${queueTab === "MEMBER_INVITES" ? "active" : ""}`}
                    onClick={() => setQueueTab("MEMBER_INVITES")}
                  >
                    Member Activations ({memberInvites.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={queueTab === "REPORTS"}
                    className={`triage-tab ${queueTab === "REPORTS" ? "active" : ""}`}
                    onClick={() => setQueueTab("REPORTS")}
                  >
                    Consumer Reports ({reports.length})
                  </button>
                </div>
              </div>

              {queueTab === "PARTNER_INVITES" && (
                <>
                  <div className="triage-list">
                    {partnerInvites.length === 0 ? (
                      <div className="card-body muted" style={{ fontSize: 13 }}>
                        {loading
                          ? "Loading partner onboarding invites…"
                          : "No pending or expired partner onboarding links."}
                      </div>
                    ) : (
                      partnerInvites.slice(0, 6).map((inv) => {
                        const isSelected = selectedPartner?.id === inv.id;
                        return (
                          <div
                            key={inv.id}
                            role="button"
                            tabIndex={0}
                            className={`triage-row support-selectable-row ${
                              isSelected ? "selected" : ""
                            }`}
                            onClick={() => setSelectedPartnerId(inv.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setSelectedPartnerId(inv.id);
                              }
                            }}
                          >
                            <div className="triage-row-main">
                              <div className="triage-row-top">
                                <strong>{inv.brand_name}</strong>
                                <Badge tone="neutral">{TIER_LABELS[inv.target_type]}</Badge>
                                <span className="muted" style={{ fontSize: 12 }}>
                                  Invited by {inv.inviter_name}
                                </span>
                              </div>
                              <div className="triage-row-meta mono">
                                {inv.invited_email ?? inv.invited_phone ?? "Open onboarding link"} ·{" "}
                                {inv.used_count}/{inv.max_uses} used · Expires{" "}
                                {formatUtcTimestamp(inv.expires_at)}
                              </div>
                            </div>
                            <div className="triage-row-actions">
                              <Badge tone={INVITE_STATUS_TONES[inv.invite_status]} dot>
                                {inv.invite_status}
                              </Badge>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                  {selectedPartner && (
                    <div className="support-assist-bar">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 700, fontSize: 13 }}>
                          {selectedPartner.brand_name} — {TIER_LABELS[selectedPartner.target_type]}{" "}
                          Onboarding Link
                        </div>
                        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                          Invited by {selectedPartner.inviter_name} · Status:{" "}
                          {selectedPartner.invite_status} · Expires{" "}
                          {formatUtcTimestamp(selectedPartner.expires_at)}
                        </div>
                      </div>
                      <Button
                        variant="pri"
                        size="sm"
                        disabled={
                          selectedPartner.invite_status === "REVOKED" ||
                          selectedPartner.invite_status === "EXHAUSTED"
                        }
                        onClick={() =>
                          setResendTarget({ kind: "PARTNER", invite: selectedPartner })
                        }
                      >
                        Resend onboarding link
                      </Button>
                    </div>
                  )}
                </>
              )}

              {queueTab === "MEMBER_INVITES" && (
                <>
                  <div className="triage-list">
                    {memberInvites.length === 0 ? (
                      <div className="card-body muted" style={{ fontSize: 13 }}>
                        {loading
                          ? "Loading pending member activations…"
                          : "No INVITED tenant members awaiting password setup."}
                      </div>
                    ) : (
                      memberInvites.slice(0, 6).map((m) => {
                        const rowKey = `${m.company_id}:${m.user_id}`;
                        const isSelected =
                          selectedMember &&
                          `${selectedMember.company_id}:${selectedMember.user_id}` === rowKey;
                        return (
                          <div
                            key={rowKey}
                            role="button"
                            tabIndex={0}
                            className={`triage-row support-selectable-row ${
                              isSelected ? "selected" : ""
                            }`}
                            onClick={() => setSelectedMemberKey(rowKey)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setSelectedMemberKey(rowKey);
                              }
                            }}
                          >
                            <div className="triage-row-main">
                              <div className="triage-row-top">
                                <strong>{m.email ?? m.phone ?? shortHash(m.user_id)}</strong>
                                <Badge tone="neutral">{m.role}</Badge>
                                <span className="muted" style={{ fontSize: 12 }}>
                                  · {m.company_name}
                                </span>
                              </div>
                              <div className="triage-row-meta mono">
                                {TIER_LABELS[m.company_type]} · Invited{" "}
                                {formatUtcTimestamp(m.created_at)}
                              </div>
                            </div>
                            <div className="triage-row-actions">
                              <Badge tone="warn" dot>
                                INVITED
                              </Badge>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                  {selectedMember && (
                    <div className="support-assist-bar">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 700, fontSize: 13 }}>
                          {selectedMember.email ?? selectedMember.phone ?? "Invited User"} —{" "}
                          {selectedMember.company_name}
                        </div>
                        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                          Role: {selectedMember.role} · Account awaits initial password activation
                        </div>
                      </div>
                      <div className="row-actions">
                        <Link
                          to={`/admin/companies/${selectedMember.company_id}`}
                          className="btn btn-line btn-sm"
                        >
                          View dossier
                        </Link>
                        <Button
                          variant="pri"
                          size="sm"
                          disabled={!selectedMember.email}
                          onClick={() =>
                            setResendTarget({ kind: "MEMBER", member: selectedMember })
                          }
                        >
                          Resend activation link
                        </Button>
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
                        {loading
                          ? "Loading consumer OTP reports…"
                          : "No open consumer OTP fraud reports."}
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
                                  <button
                                    type="button"
                                    className="link-btn mono"
                                    style={{ fontSize: 11.5 }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setInspectUnitId(rep.qr_unit_id as string);
                                    }}
                                  >
                                    Unit {shortHash(rep.qr_unit_id)}
                                  </button>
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
                        <Button
                          variant="pri"
                          size="sm"
                          onClick={() =>
                            openEscalateModal({
                              targetTeam: "FRAUD_ANALYST",
                              entityType: "fraud_report",
                              entityId: selectedReport.id,
                              titleLabel: `Report ${shortHash(selectedReport.id)}`,
                              defaultSummary: `Consumer OTP report: ${selectedReport.description.slice(0, 90)}`,
                            })
                          }
                        >
                          Escalate to Fraud Analyst
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </Card>
          </div>
        </div>

        <div className="admin-console-rail">
          <Card>
            <h3 style={{ marginBottom: 4 }}>Read-Only UUID &amp; Tenant Lookup</h3>
            <p className="muted mb-12" style={{ fontSize: 12.5, marginTop: 0 }}>
              Verify company status or unit scan history for callers.
            </p>
            <form onSubmit={handleLookupSubmit}>
              <div className="field" style={{ marginBottom: 10 }}>
                <label htmlFor="support-lookup-input">
                  Company Name, GSTIN, or QR Unit UUID
                </label>
                <div className="quick-jump-row">
                  <input
                    ref={lookupInputRef}
                    id="support-lookup-input"
                    value={lookupQuery}
                    onChange={(e) => setLookupQuery(e.target.value)}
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
                  Try:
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
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    Read-only access
                  </span>
                  <div className="row-actions">
                    <Button
                      variant="line"
                      size="sm"
                      onClick={() =>
                        openEscalateModal({
                          targetTeam: "PLATFORM_OPS",
                          entityType: "company",
                          entityId: previewCompany.id,
                          titleLabel: previewCompany.name,
                          defaultSummary: `Tenant assist review for ${previewCompany.name}`,
                        })
                      }
                    >
                      Escalate
                    </Button>
                    <Link
                      to={`/admin/companies/${previewCompany.id}`}
                      className="btn btn-pri btn-sm"
                    >
                      View tenant dossier
                    </Link>
                  </div>
                </div>
              </div>
            )}
          </Card>

          <Card flush>
            <div className="card-head">
              <div>
                <h3>Escalation Handoffs</h3>
                <span className="sub">Cases routed to Fraud Analyst or Platform Ops</span>
              </div>
              <Link to="/admin/alerts" className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
                Fraud Queue →
              </Link>
            </div>
            <div className="audit-feed">
              {escalations.length === 0 ? (
                <div className="card-body muted" style={{ fontSize: 13 }}>
                  {loading
                    ? "Loading escalation handoffs…"
                    : "No support escalations logged yet. Route a consumer report or tenant issue from the queue."}
                </div>
              ) : (
                escalations.map((esc) => (
                  <div key={esc.id} className="audit-feed-row">
                    <div className="audit-feed-top">
                      <span style={{ fontWeight: 700, fontSize: 12.5 }}>
                        {shortHash(esc.entity_id)} →{" "}
                        {esc.target_team === "FRAUD_ANALYST" ? "Fraud Analyst" : "Platform Ops"}
                      </span>
                      <Badge tone={ESCALATION_STATUS_TONES[esc.live_status]}>
                        {esc.live_status.replace("_", " ")}
                      </Badge>
                    </div>
                    <div className="audit-feed-detail">{esc.summary}</div>
                    <div className="audit-feed-reason">
                      {esc.company_name ? `${esc.company_name} · ` : ""}
                      {esc.assigned_to_email ? `Assigned ${esc.assigned_to_email} · ` : ""}
                      {formatUtcTimestamp(esc.created_at)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>

      {resendTarget && (
        <ReasonModal
          title={
            resendTarget.kind === "PARTNER"
              ? "Resend Partner Onboarding Link"
              : "Resend Member Activation Link"
          }
          description={
            resendTarget.kind === "PARTNER"
              ? `Rotate and extend the 7-day self-onboarding link for ${resendTarget.invite.brand_name} (${TIER_LABELS[resendTarget.invite.target_type]}).`
              : `Re-issue a 7-day password activation link to ${resendTarget.member.email} at ${resendTarget.member.company_name}.`
          }
          confirmLabel="Send Fresh Link"
          placeholder="Caller verified identity and requested a fresh onboarding link..."
          onCancel={() => setResendTarget(null)}
          onConfirm={confirmResend}
        />
      )}

      {escalateTarget && (
        <ModalDialog
          title={`Escalate ${escalateTarget.titleLabel}`}
          subtitle="Route this case to Fraud Analyst or Platform Ops with an audit trail."
          onClose={() => setEscalateTarget(null)}
        >
          <form onSubmit={submitEscalation}>
            {escError && (
              <Callout title="Escalation Failed" tone="bad">
                <p>{escError}</p>
              </Callout>
            )}
            <div className="field">
              <label htmlFor="esc-target-team">Route To Team</label>
              <select
                id="esc-target-team"
                value={escTeam}
                onChange={(e) => setEscTeam(e.target.value as SupportEscalateTarget)}
              >
                <option value="FRAUD_ANALYST">Fraud Analyst (OTP claims, anomalies)</option>
                <option value="PLATFORM_OPS">Platform Ops (Tenant status, rejected links)</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="esc-summary">
                Handoff Summary <span className="req">*</span>
              </label>
              <input
                id="esc-summary"
                value={escSummary}
                onChange={(e) => setEscSummary(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="esc-reason">
                Support Context &amp; Audit Reason <span className="req">*</span>
              </label>
              <textarea
                id="esc-reason"
                rows={3}
                value={escReason}
                onChange={(e) => setEscReason(e.target.value)}
                placeholder="Describe what you verified with the caller and what action is needed..."
                required
              />
            </div>
            <div className="row-actions" style={{ justifyContent: "flex-end" }}>
              <Button
                variant="line"
                onClick={() => setEscalateTarget(null)}
                disabled={escalating}
              >
                Cancel
              </Button>
              <Button variant="pri" type="submit" disabled={escalating}>
                {escalating ? "Routing…" : "Route Escalation"}
              </Button>
            </div>
          </form>
        </ModalDialog>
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
