import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  DevInviteBanner,
  KPICard,
  ReasonModal,
  UnitDetailCard,
  type TableColumn,
} from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { TIER_LABELS, formatUtcTimestamp, type CompanyType } from "../../lib/format";
import { extractProblemFeedback } from "../../lib/formErrors";
import type {
  AdminCompanyDetail,
  AdminCompanyMemberItem,
  AdminCompanyPartnerLinkItem,
  AdminUnitDetailItem,
  CompanyRole,
  PageResponse,
  PartnerLinkStatus,
  SupportResendMemberInviteResponse,
} from "../../lib/types";
import { useAuth } from "../auth/AuthContext";
import { AdminLayout } from "./AdminLayout";
import { IdChip, ModalDialog, PARTNER_LINK_TONES } from "./AdminShared";

type DossierTab = "PARTNERS" | "MEMBERS" | "UNIT";

export function AdminCompanyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useAuth();
  const canMutate =
    me?.user.platform_role === "SUPER_ADMIN" || me?.user.platform_role === "PLATFORM_OPS";
  const canSupportAssist = canMutate || me?.user.platform_role === "SUPPORT";

  const [company, setCompany] = useState<AdminCompanyDetail | null>(null);
  const [partners, setPartners] = useState<AdminCompanyPartnerLinkItem[]>([]);
  const [partnersCursor, setPartnersCursor] = useState<string | null>(null);
  const [partnerStatusFilter, setPartnerStatusFilter] = useState<string>("");
  const [partnerTierFilter, setPartnerTierFilter] = useState<string>("");
  const [members, setMembers] = useState<AdminCompanyMemberItem[]>([]);

  const [tab, setTab] = useState<DossierTab>("PARTNERS");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [devInviteUrl, setDevInviteUrl] = useState<string | null>(null);

  const [statusModalTarget, setStatusModalTarget] = useState<"SUSPENDED" | "ACTIVE" | null>(null);
  const [clearLinkTarget, setClearLinkTarget] = useState<AdminCompanyPartnerLinkItem | null>(null);
  const [resendMemberTarget, setResendMemberTarget] = useState<AdminCompanyMemberItem | null>(
    null,
  );

  // Invite Member modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState<CompanyRole>("COMPANY_ADMIN");
  const [memberReason, setMemberReason] = useState("");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  // Scoped Unit Lookup
  const [unitInput, setUnitInput] = useState("");
  const [inspectedUnit, setInspectedUnit] = useState<AdminUnitDetailItem | null>(null);
  const [inspectingUnit, setInspectingUnit] = useState(false);
  const [unitRevokeOpen, setUnitRevokeOpen] = useState(false);

  const loadCompanyAndMembers = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [detailRes, membersRes] = await Promise.all([
        apiRequest<AdminCompanyDetail>(`/api/v1/admin/companies/${id}`),
        apiRequest<AdminCompanyMemberItem[]>(`/api/v1/admin/companies/${id}/members`),
      ]);
      setCompany(detailRes);
      setMembers(membersRes);
    } catch (err) {
      setErrorMsg(extractProblemFeedback(err).banner);
    } finally {
      setLoading(false);
    }
  }, [id]);

  const loadPartners = useCallback(
    async (cursor?: string) => {
      if (!id) return;
      const params = new URLSearchParams({ limit: "25" });
      if (partnerStatusFilter) params.set("status", partnerStatusFilter);
      if (partnerTierFilter) params.set("partner_type", partnerTierFilter);
      if (cursor) params.set("cursor", cursor);
      try {
        const res = await apiRequest<PageResponse<AdminCompanyPartnerLinkItem>>(
          `/api/v1/admin/companies/${id}/partners?${params.toString()}`,
        );
        setPartners((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setPartnersCursor(res.next_cursor);
      } catch (err) {
        setErrorMsg(extractProblemFeedback(err).banner);
      }
    },
    [id, partnerStatusFilter, partnerTierFilter],
  );

  useEffect(() => {
    void loadCompanyAndMembers();
  }, [loadCompanyAndMembers]);

  useEffect(() => {
    void loadPartners();
  }, [loadPartners]);

  async function confirmStatusChange(reason: string) {
    if (!company || !statusModalTarget) return;
    const action = statusModalTarget === "SUSPENDED" ? "suspend" : "reactivate";
    const updated = await apiRequest<AdminCompanyDetail>(
      `/api/v1/admin/companies/${company.id}/${action}`,
      {
        method: "POST",
        body: { reason },
      },
    );
    setCompany((prev) => (prev ? { ...prev, ...updated } : updated));
    setSuccessMsg(`Company "${updated.name}" is now ${updated.status}.`);
    setStatusModalTarget(null);
  }

  async function confirmClearRejected(reason: string) {
    if (!clearLinkTarget) return;
    await apiRequest(
      `/api/v1/admin/companies/${clearLinkTarget.brand_company_id}/partners/${clearLinkTarget.partner_company_id}/clear-rejected`,
      {
        method: "POST",
        body: { reason },
      },
    );
    setSuccessMsg(
      `Cleared rejected link between ${clearLinkTarget.brand_name} and ${clearLinkTarget.partner_name}.`,
    );
    setClearLinkTarget(null);
    await Promise.all([loadPartners(), loadCompanyAndMembers()]);
  }

  async function confirmResendMemberInvite(reason: string) {
    if (!company || !resendMemberTarget) return;
    setDevInviteUrl(null);
    const res = await apiRequest<SupportResendMemberInviteResponse>(
      `/api/v1/admin/support/companies/${company.id}/members/${resendMemberTarget.user_id}/resend-invite`,
      {
        method: "POST",
        body: { reason },
      },
    );
    setSuccessMsg(`Fresh activation link sent to ${res.email}.`);
    setDevInviteUrl(res.dev_invite_url ?? null);
    setResendMemberTarget(null);
  }

  async function handleInviteMember(ev: FormEvent) {
    ev.preventDefault();
    if (!company) return;
    setInviting(true);
    setInviteError(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{ email: string; role: CompanyRole; dev_invite_url?: string }>(
        `/api/v1/admin/companies/${company.id}/members`,
        {
          method: "POST",
          body: {
            email: memberEmail.trim(),
            role: memberRole,
            reason: memberReason.trim(),
          },
        },
      );
      setSuccessMsg(`Invited ${res.email} (${res.role}) to "${company.name}".`);
      setDevInviteUrl(res.dev_invite_url ?? null);
      setInviteOpen(false);
      setMemberEmail("");
      setMemberReason("");
      await loadCompanyAndMembers();
    } catch (err) {
      setInviteError(extractProblemFeedback(err).banner);
    } finally {
      setInviting(false);
    }
  }

  async function handleInspectUnit(ev: FormEvent) {
    ev.preventDefault();
    if (!company || !unitInput.trim()) return;
    setInspectingUnit(true);
    setErrorMsg(null);
    try {
      const detail = await apiRequest<AdminUnitDetailItem>(
        `/api/v1/admin/companies/${company.id}/units/${unitInput.trim()}`,
      );
      setInspectedUnit(detail);
    } catch (err) {
      setErrorMsg(extractProblemFeedback(err).banner);
      setInspectedUnit(null);
    } finally {
      setInspectingUnit(false);
    }
  }

  async function confirmEmergencyUnitRevoke(reason: string) {
    if (!company || !inspectedUnit) return;
    await apiRequest(
      `/api/v1/admin/companies/${company.id}/units/${inspectedUnit.id}/revoke`,
      {
        method: "POST",
        body: { reason },
      },
    );
    const refreshed = await apiRequest<AdminUnitDetailItem>(
      `/api/v1/admin/companies/${company.id}/units/${inspectedUnit.id}`,
    );
    setInspectedUnit(refreshed);
    setSuccessMsg(`Emergency revoked unit ${refreshed.id}.`);
    setUnitRevokeOpen(false);
  }

  const isBrand = company?.type === "MANUFACTURER";

  const partnerColumns: TableColumn<AdminCompanyPartnerLinkItem>[] = isBrand
    ? [
        {
          key: "partner",
          header: "Downstream Partner",
          render: (row) => (
            <div>
              <Link to={`/admin/companies/${row.partner_company_id}`} className="table-link">
                {row.partner_name}
              </Link>
              <div className="muted" style={{ fontSize: 11.5 }}>
                {[row.partner_city, row.partner_state, row.partner_country]
                  .filter(Boolean)
                  .join(", ") || "—"}
              </div>
            </div>
          ),
        },
        {
          key: "tier",
          header: "Tier",
          render: (row) => <Badge tone="info">{TIER_LABELS[row.partner_type]}</Badge>,
        },
        {
          key: "inviter",
          header: "Invited By",
          render: (row) => row.invited_by_company_name ?? row.brand_name,
        },
        {
          key: "linkStatus",
          header: "Link Status",
          render: (row) => (
            <div>
              <Badge tone={PARTNER_LINK_TONES[row.status]} dot>
                {row.status}
              </Badge>
              {(row.suspension_reason || row.rejection_reason) && (
                <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                  {row.suspension_reason ?? row.rejection_reason}
                </div>
              )}
            </div>
          ),
        },
        {
          key: "orgStatus",
          header: "Org Status",
          render: (row) => (
            <Badge tone={row.partner_status === "ACTIVE" ? "ok" : "bad"}>
              {row.partner_status}
            </Badge>
          ),
        },
        {
          key: "created",
          header: "Linked At",
          render: (row) => (
            <span style={{ fontSize: 12 }}>{formatUtcTimestamp(row.created_at)}</span>
          ),
        },
        {
          key: "actions",
          header: "Actions",
          render: (row) => (
            <div className="row-actions">
              <Link to={`/admin/companies/${row.partner_company_id}`} className="btn btn-sm btn-line">
                Inspect
              </Link>
              {canMutate && row.status === "REJECTED" && (
                <Button
                  variant="gold"
                  size="sm"
                  onClick={() => setClearLinkTarget(row)}
                >
                  Clear Rejected
                </Button>
              )}
            </div>
          ),
        },
      ]
    : [
        {
          key: "brand",
          header: "Authorized Brand",
          render: (row) => (
            <Link to={`/admin/companies/${row.brand_company_id}`} className="table-link">
              {row.brand_name}
            </Link>
          ),
        },
        {
          key: "inviter",
          header: "Invited By",
          render: (row) => row.invited_by_company_name ?? row.brand_name,
        },
        {
          key: "linkStatus",
          header: "Link Status",
          render: (row) => (
            <div>
              <Badge tone={PARTNER_LINK_TONES[row.status]} dot>
                {row.status}
              </Badge>
              {(row.suspension_reason || row.rejection_reason) && (
                <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                  {row.suspension_reason ?? row.rejection_reason}
                </div>
              )}
            </div>
          ),
        },
        {
          key: "approved",
          header: "Approved At",
          render: (row) => (
            <span style={{ fontSize: 12 }}>{formatUtcTimestamp(row.approved_at)}</span>
          ),
        },
        {
          key: "actions",
          header: "Actions",
          render: (row) => (
            <div className="row-actions">
              <Link to={`/admin/companies/${row.brand_company_id}`} className="btn btn-sm btn-line">
                Open Brand
              </Link>
              {canMutate && row.status === "REJECTED" && (
                <Button
                  variant="gold"
                  size="sm"
                  onClick={() => setClearLinkTarget(row)}
                >
                  Clear Rejected
                </Button>
              )}
            </div>
          ),
        },
      ];

  const memberColumns: TableColumn<AdminCompanyMemberItem>[] = [
    {
      key: "contact",
      header: "Member",
      render: (row) => (
        <div>
          <strong>{row.email ?? "—"}</strong>
          <div className="mono muted" style={{ fontSize: 11 }}>
            {row.phone ?? row.user_id}
          </div>
        </div>
      ),
    },
    {
      key: "role",
      header: "Workspace Role",
      render: (row) => <Badge tone="info">{row.role}</Badge>,
    },
    {
      key: "status",
      header: "Account Status",
      render: (row) => (
        <Badge tone={row.status === "ACTIVE" ? "ok" : row.status === "INVITED" ? "warn" : "bad"}>
          {row.status}
        </Badge>
      ),
    },
    {
      key: "created",
      header: "Added",
      render: (row) => (
        <span style={{ fontSize: 12 }}>{formatUtcTimestamp(row.created_at)}</span>
      ),
    },
    ...(canSupportAssist
      ? [
          {
            key: "actions",
            header: "Assist",
            render: (row: AdminCompanyMemberItem) =>
              row.status === "INVITED" && row.email ? (
                <Button
                  variant="line"
                  size="sm"
                  onClick={() => setResendMemberTarget(row)}
                >
                  Resend Invite
                </Button>
              ) : (
                <span className="muted" style={{ fontSize: 12 }}>
                  —
                </span>
              ),
          },
        ]
      : []),
  ];

  return (
    <AdminLayout
      title={company ? company.name : "Company Dossier"}
      crumb={`Admin / Companies / ${company ? company.name : "Dossier"}`}
    >
      <div className="page-head">
        <div>
          <div className="row-actions" style={{ marginBottom: 6 }}>
            <h1>{company ? company.name : "Loading Organization…"}</h1>
            {company && (
              <>
                <Badge tone={company.type === "MANUFACTURER" ? "gold" : "info"}>
                  {TIER_LABELS[company.type]}
                </Badge>
                <Badge tone={company.status === "ACTIVE" ? "ok" : "bad"} dot>
                  {company.status}
                </Badge>
              </>
            )}
          </div>
          {company && (
            <div className="row-actions">
              <IdChip id={company.id} label="ID" />
              <span className="muted" style={{ fontSize: 12.5 }}>
                {[company.city, company.state, company.country].filter(Boolean).join(", ") ||
                  "No location"}
                {company.gstin ? ` · GSTIN ${company.gstin}` : ""}
              </span>
            </div>
          )}
        </div>
        <div className="row-actions">
          <Link to="/admin/companies" className="btn btn-line">
            ← All Companies
          </Link>
          {company && (
            <>
              <Link
                to={`/admin/alerts?company_id=${company.id}`}
                className="btn btn-line"
              >
                Fraud Alerts
              </Link>
              {canMutate && (
                <Link
                  to={`/admin/audit-logs?company_id=${company.id}`}
                  className="btn btn-line"
                >
                  Audit Logs
                </Link>
              )}
              {canMutate &&
                (company.status === "ACTIVE" ? (
                  <Button variant="danger" onClick={() => setStatusModalTarget("SUSPENDED")}>
                    Suspend Company
                  </Button>
                ) : (
                  <Button variant="pri" onClick={() => setStatusModalTarget("ACTIVE")}>
                    Reactivate Company
                  </Button>
                ))}
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <Callout title="Dossier Error" tone="bad">
          <p>{errorMsg}</p>
        </Callout>
      )}
      {successMsg && (
        <Callout title="Saved" tone="ok">
          <p>{successMsg}</p>
        </Callout>
      )}
      <DevInviteBanner
        inviteUrl={devInviteUrl}
        label="Dev Mode Invite Activation Link"
        onDismiss={() => setDevInviteUrl(null)}
      />

      {loading || !company ? (
        <Card>
          <div className="card-body muted">Loading organization dossier…</div>
        </Card>
      ) : (
        <>
          <div className="grid g-4 mb-20">
            <KPICard
              label={isBrand ? "Downstream Partners" : "Authorized Brands"}
              value={company.partner_link_count}
              accent="gold"
            />
            <KPICard label="Workspace Members" value={company.member_count} accent="blue" />
            <KPICard
              label="Created"
              value={formatUtcTimestamp(company.created_at)}
              accent="green"
            />
            <KPICard
              label="Updated"
              value={formatUtcTimestamp(company.updated_at)}
            />
          </div>

          <div className="tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "PARTNERS"}
              className={`tab ${tab === "PARTNERS" ? "active" : ""}`}
              onClick={() => setTab("PARTNERS")}
            >
              {isBrand
                ? `Downstream Partners (${company.partner_link_count})`
                : `Authorized Brands (${company.partner_link_count})`}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "MEMBERS"}
              className={`tab ${tab === "MEMBERS" ? "active" : ""}`}
              onClick={() => setTab("MEMBERS")}
            >
              Team Members ({members.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "UNIT"}
              className={`tab ${tab === "UNIT" ? "active" : ""}`}
              onClick={() => setTab("UNIT")}
            >
              QR Unit Inspector
            </button>
          </div>

          {tab === "PARTNERS" && (
            <Card flush>
              <div className="card-body">
                <div className="filter-bar">
                  {isBrand && (
                    <div className="field">
                      <label htmlFor="prt-tier">Partner Tier</label>
                      <select
                        id="prt-tier"
                        value={partnerTierFilter}
                        onChange={(e) => setPartnerTierFilter(e.target.value as CompanyType | "")}
                      >
                        <option value="">All Downstream Tiers</option>
                        <option value="DISTRIBUTOR">Distributor</option>
                        <option value="SUPPLIER">Supplier</option>
                        <option value="DEALER">Dealer</option>
                        <option value="RETAILER">Retailer</option>
                      </select>
                    </div>
                  )}
                  <div className="field">
                    <label htmlFor="prt-status">Link Status</label>
                    <select
                      id="prt-status"
                      value={partnerStatusFilter}
                      onChange={(e) =>
                        setPartnerStatusFilter(e.target.value as PartnerLinkStatus | "")
                      }
                    >
                      <option value="">All Link Statuses</option>
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
                      <option value="SUSPENDED">SUSPENDED</option>
                      <option value="REJECTED">REJECTED</option>
                    </select>
                  </div>
                </div>
              </div>
              <DataTable
                columns={partnerColumns}
                rows={partners}
                rowKey={(r) => r.link_id}
                nextCursor={partnersCursor}
                onLoadMore={(c) => void loadPartners(c)}
                emptyText={
                  isBrand
                    ? "No downstream partners linked to this brand yet."
                    : "This organization is not linked to any brands yet."
                }
              />
            </Card>
          )}

          {tab === "MEMBERS" && (
            <Card flush>
              <div className="card-head">
                <div>
                  <h3>Workspace Members</h3>
                  <span className="sub">Users with access to this organization&apos;s portal</span>
                </div>
                {canMutate && (
                  <Button
                    variant="pri"
                    size="sm"
                    onClick={() => {
                      setInviteError(null);
                      setInviteOpen(true);
                    }}
                  >
                    + Invite Member
                  </Button>
                )}
              </div>
              <DataTable
                columns={memberColumns}
                rows={members}
                rowKey={(r) => r.user_id}
                emptyText="No members found for this organization."
              />
            </Card>
          )}

          {tab === "UNIT" && (
            <Card>
              <h3>Inspect Unit for {company.name}</h3>
              <p className="muted" style={{ marginBottom: 14 }}>
                Look up any serialized QR unit owned or currently held by this organization.
              </p>
              <form onSubmit={handleInspectUnit}>
                <div className="filter-bar">
                  <div className="field" style={{ flex: 1 }}>
                    <label htmlFor="dos-unit-id">
                      QR Unit UUID <span className="req">*</span>
                    </label>
                    <input
                      id="dos-unit-id"
                      value={unitInput}
                      onChange={(e) => setUnitInput(e.target.value)}
                      placeholder="Paste serialized qr_unit_id UUID..."
                      required
                    />
                  </div>
                  <Button type="submit" variant="pri" disabled={inspectingUnit}>
                    {inspectingUnit ? "Loading..." : "Lookup Unit"}
                  </Button>
                </div>
              </form>
              {inspectedUnit && (
                <UnitDetailCard
                  unit={inspectedUnit}
                  canRevoke={canMutate}
                  onRevoke={() => setUnitRevokeOpen(true)}
                />
              )}
            </Card>
          )}
        </>
      )}

      {inviteOpen && company && canMutate && (
        <ModalDialog
          title={`Invite Member — ${company.name}`}
          onClose={() => setInviteOpen(false)}
        >
          {inviteError && (
            <Callout title="Invite Failed" tone="bad">
              <p>{inviteError}</p>
            </Callout>
          )}
          <form onSubmit={handleInviteMember}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="dos-inv-email">
                  Member Email <span className="req">*</span>
                </label>
                <input
                  id="dos-inv-email"
                  type="email"
                  value={memberEmail}
                  onChange={(e) => setMemberEmail(e.target.value)}
                  placeholder="operator@company.example"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="dos-inv-role">
                  Role <span className="req">*</span>
                </label>
                <select
                  id="dos-inv-role"
                  value={memberRole}
                  onChange={(e) => setMemberRole(e.target.value as CompanyRole)}
                >
                  <option value="COMPANY_ADMIN">COMPANY_ADMIN</option>
                  <option value="MANAGER">MANAGER</option>
                  <option value="STAFF">STAFF</option>
                </select>
              </div>
              <div className="field full">
                <label htmlFor="dos-inv-reason">
                  Audit Reason <span className="req">*</span>
                </label>
                <input
                  id="dos-inv-reason"
                  value={memberReason}
                  onChange={(e) => setMemberReason(e.target.value)}
                  placeholder="Admin team onboarding"
                  required
                />
              </div>
            </div>
            <div className="row-actions" style={{ justifyContent: "flex-end" }}>
              <Button variant="line" onClick={() => setInviteOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="pri" disabled={inviting}>
                {inviting ? "Inviting..." : "Send Member Invite"}
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}

      {statusModalTarget && company && (
        <ReasonModal
          title={
            statusModalTarget === "SUSPENDED"
              ? `Suspend ${company.name}`
              : `Reactivate ${company.name}`
          }
          description={
            statusModalTarget === "SUSPENDED"
              ? "Suspending this company revokes all active user refresh tokens immediately and locks write routes platform-wide."
              : "Reactivating restores full write access to authorized company users."
          }
          confirmLabel={
            statusModalTarget === "SUSPENDED" ? "Confirm Global Suspend" : "Confirm Reactivate"
          }
          confirmVariant={statusModalTarget === "SUSPENDED" ? "danger" : "pri"}
          onCancel={() => setStatusModalTarget(null)}
          onConfirm={confirmStatusChange}
        />
      )}

      {clearLinkTarget && (
        <ReasonModal
          title="Clear Terminal Rejected Link"
          description={`Clear the REJECTED brand link between ${clearLinkTarget.brand_name} and ${clearLinkTarget.partner_name} so they can be re-invited?`}
          confirmLabel="Clear Rejected Link"
          confirmVariant="gold"
          onCancel={() => setClearLinkTarget(null)}
          onConfirm={confirmClearRejected}
        />
      )}

      {unitRevokeOpen && company && inspectedUnit && (
        <ReasonModal
          title={`Emergency Unit Revoke — ${company.name}`}
          description="Immediately marks this unit REVOKED across verification and custody inventory."
          confirmLabel="Confirm Emergency Revoke"
          confirmVariant="danger"
          onCancel={() => setUnitRevokeOpen(false)}
          onConfirm={confirmEmergencyUnitRevoke}
        />
      )}

      {resendMemberTarget && company && (
        <ReasonModal
          title="Resend Member Activation Link"
          description={`Issue a fresh 7-day password activation link to ${resendMemberTarget.email} at ${company.name}.`}
          confirmLabel="Send Fresh Link"
          placeholder="Caller requested a new activation email..."
          onCancel={() => setResendMemberTarget(null)}
          onConfirm={confirmResendMemberInvite}
        />
      )}
    </AdminLayout>
  );
}
