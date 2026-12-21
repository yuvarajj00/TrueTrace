import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  DevInviteBanner,
  KPICard,
  ReasonModal,
  type TableColumn,
} from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback } from "../../lib/formErrors";
import type { AdminStaffItem, PageResponse, PlatformRole, UserStatus } from "../../lib/types";
import { useAuth } from "../auth/AuthContext";
import { AdminLayout } from "./AdminLayout";
import { IdChip, ModalDialog } from "./AdminShared";

type PendingStaffEdit = {
  staff: AdminStaffItem;
  nextRole?: PlatformRole;
  nextStatus?: UserStatus;
} | null;

const ROLE_LABELS: Record<PlatformRole, string> = {
  SUPER_ADMIN: "SUPER_ADMIN",
  PLATFORM_OPS: "PLATFORM_OPS",
  FRAUD_ANALYST: "FRAUD_ANALYST",
  SUPPORT: "SUPPORT",
  NONE: "NONE (Revoke Platform Access)",
};

export function AdminStaffPage() {
  const { me } = useAuth();
  const [staffList, setStaffList] = useState<AdminStaffItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [devInviteUrl, setDevInviteUrl] = useState<string | null>(null);

  const [searchQ, setSearchQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [roleFilter, setRoleFilter] = useState<string>("");

  const [showInvite, setShowInvite] = useState(false);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [platformRole, setPlatformRole] = useState<PlatformRole>("PLATFORM_OPS");
  const [reason, setReason] = useState("");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [roleEditTarget, setRoleEditTarget] = useState<AdminStaffItem | null>(null);
  const [roleDraft, setRoleDraft] = useState<PlatformRole>("PLATFORM_OPS");
  const [pendingEdit, setPendingEdit] = useState<PendingStaffEdit>(null);

  const loadStaff = useCallback(async (cursor?: string) => {
    setErrorMsg(null);
    if (!cursor) setLoading(true);
    const params = new URLSearchParams({ limit: "50" });
    if (cursor) params.set("cursor", cursor);
    try {
      const res = await apiRequest<PageResponse<AdminStaffItem>>(
        `/api/v1/admin/staff?${params.toString()}`,
      );
      setStaffList((prev) => (cursor ? [...prev, ...res.items] : res.items));
      setNextCursor(res.next_cursor);
    } catch (err) {
      setErrorMsg(extractProblemFeedback(err).banner);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  async function handleInviteStaff(ev: FormEvent) {
    ev.preventDefault();
    setCreating(true);
    setInviteError(null);
    setSuccessMsg(null);
    try {
      const created = await apiRequest<AdminStaffItem>("/api/v1/admin/staff", {
        method: "POST",
        body: {
          email: email.trim(),
          phone: phone.trim() || null,
          platform_role: platformRole,
          reason: reason.trim(),
        },
      });
      setSuccessMsg(`Invited / promoted ${created.email} as ${created.platform_role}.`);
      setDevInviteUrl(created.dev_invite_url ?? null);
      setEmail("");
      setPhone("");
      setReason("");
      setShowInvite(false);
      await loadStaff();
    } catch (err) {
      setInviteError(extractProblemFeedback(err).banner);
    } finally {
      setCreating(false);
    }
  }

  async function confirmStaffPatch(auditReason: string) {
    if (!pendingEdit) return;
    const updated = await apiRequest<AdminStaffItem>(
      `/api/v1/admin/staff/${pendingEdit.staff.id}`,
      {
        method: "PATCH",
        body: {
          ...(pendingEdit.nextRole ? { platform_role: pendingEdit.nextRole } : {}),
          ...(pendingEdit.nextStatus ? { status: pendingEdit.nextStatus } : {}),
          reason: auditReason,
        },
      },
    );
    setStaffList((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
    setSuccessMsg(`Updated staff user ${updated.email ?? updated.id}.`);
    setPendingEdit(null);
  }

  const filteredStaff = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return staffList.filter((row) => {
      if (statusFilter && row.status !== statusFilter) return false;
      if (roleFilter && row.platform_role !== roleFilter) return false;
      if (q) {
        const hay = `${row.email ?? ""} ${row.phone ?? ""} ${row.platform_role}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [roleFilter, searchQ, staffList, statusFilter]);

  const activeCount = staffList.filter((s) => s.status === "ACTIVE").length;
  const invitedCount = staffList.filter((s) => s.status === "INVITED").length;
  const suspendedCount = staffList.filter((s) => s.status === "SUSPENDED").length;

  const columns: TableColumn<AdminStaffItem>[] = [
    {
      key: "contact",
      header: "Staff Member",
      render: (row) => (
        <div>
          <strong>{row.email ?? "—"}</strong>
          <div className="row-actions" style={{ marginTop: 4, gap: 6 }}>
            <IdChip id={row.id} />
            {row.phone && (
              <span className="mono muted" style={{ fontSize: 11 }}>
                {row.phone}
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "role",
      header: "Platform Role",
      render: (row) => (
        <Badge tone={row.platform_role === "SUPER_ADMIN" ? "gold" : "info"}>
          {row.platform_role}
        </Badge>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <Badge tone={row.status === "ACTIVE" ? "ok" : row.status === "INVITED" ? "warn" : "bad"} dot>
          {row.status}
        </Badge>
      ),
    },
    {
      key: "created",
      header: "Created",
      render: (row) => (
        <span style={{ fontSize: 12 }}>{formatUtcTimestamp(row.created_at)}</span>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) =>
        row.id === me?.user.id ? (
          <span className="muted" style={{ fontSize: 12 }}>
            Current operator
          </span>
        ) : (
          <div className="row-actions">
            <Button
              variant="line"
              size="sm"
              onClick={() => {
                setRoleEditTarget(row);
                setRoleDraft(row.platform_role);
              }}
            >
              Change Role
            </Button>
            {row.status === "SUSPENDED" ? (
              <Button
                variant="pri"
                size="sm"
                onClick={() => setPendingEdit({ staff: row, nextStatus: "ACTIVE" })}
              >
                Activate
              </Button>
            ) : (
              <Button
                variant="danger"
                size="sm"
                onClick={() => setPendingEdit({ staff: row, nextStatus: "SUSPENDED" })}
              >
                Suspend
              </Button>
            )}
          </div>
        ),
    },
  ];

  return (
    <AdminLayout title="Platform Staff" crumb="Admin / Platform Staff">
      <div className="page-head">
        <div>
          <h1>Internal Platform Staff</h1>
          <p>SUPER_ADMIN governance for internal operators, fraud analysts, and support.</p>
        </div>
        <Button
          variant="pri"
          onClick={() => {
            setInviteError(null);
            setShowInvite(true);
          }}
        >
          + Invite / Promote Staff
        </Button>
      </div>

      {errorMsg && (
        <Callout title="Staff Governance Error" tone="bad">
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
        label="Dev Mode Staff Invite Link"
        onDismiss={() => setDevInviteUrl(null)}
      />

      <div className="grid g-3 mb-20">
        <KPICard
          label="Active Staff"
          value={loading ? "…" : activeCount}
          accent="green"
          active={statusFilter === "ACTIVE"}
          hint={statusFilter === "ACTIVE" ? "Clear filter ×" : "Filter active →"}
          onClick={() => setStatusFilter((prev) => (prev === "ACTIVE" ? "" : "ACTIVE"))}
        />
        <KPICard
          label="Pending Invites"
          value={loading ? "…" : invitedCount}
          accent="gold"
          active={statusFilter === "INVITED"}
          hint={statusFilter === "INVITED" ? "Clear filter ×" : "Filter invited →"}
          onClick={() => setStatusFilter((prev) => (prev === "INVITED" ? "" : "INVITED"))}
        />
        <KPICard
          label="Suspended"
          value={loading ? "…" : suspendedCount}
          accent="red"
          active={statusFilter === "SUSPENDED"}
          hint={statusFilter === "SUSPENDED" ? "Clear filter ×" : "Filter suspended →"}
          onClick={() =>
            setStatusFilter((prev) => (prev === "SUSPENDED" ? "" : "SUSPENDED"))
          }
        />
      </div>

      <Card flush>
        <div className="card-body">
          <div className="filter-bar">
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="staff-search">Search Email or Phone</label>
              <input
                id="staff-search"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search staff email or phone..."
              />
            </div>
            <div className="field">
              <label htmlFor="staff-flt-role">Role</label>
              <select
                id="staff-flt-role"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
              >
                <option value="">All Roles</option>
                <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                <option value="PLATFORM_OPS">PLATFORM_OPS</option>
                <option value="FRAUD_ANALYST">FRAUD_ANALYST</option>
                <option value="SUPPORT">SUPPORT</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="staff-flt-status">Status</label>
              <select
                id="staff-flt-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">All Statuses</option>
                <option value="ACTIVE">ACTIVE</option>
                <option value="INVITED">INVITED</option>
                <option value="SUSPENDED">SUSPENDED</option>
              </select>
            </div>
          </div>
        </div>
        <DataTable
          columns={columns}
          rows={filteredStaff}
          rowKey={(row) => row.id}
          nextCursor={nextCursor}
          onLoadMore={(c) => void loadStaff(c)}
          emptyText={loading ? "Loading staff..." : "No internal staff accounts match filters."}
        />
      </Card>

      {showInvite && (
        <ModalDialog
          title="Invite or Promote Platform Staff"
          subtitle="Send an internal platform invite or promote an existing account."
          onClose={() => setShowInvite(false)}
        >
          {inviteError && (
            <Callout title="Invite Failed" tone="bad">
              <p>{inviteError}</p>
            </Callout>
          )}
          <form onSubmit={handleInviteStaff}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="staff-email">
                  Work Email <span className="req">*</span>
                </label>
                <input
                  id="staff-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ops.member@productensure.local"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="staff-role">
                  Platform Role <span className="req">*</span>
                </label>
                <select
                  id="staff-role"
                  value={platformRole}
                  onChange={(e) => setPlatformRole(e.target.value as PlatformRole)}
                >
                  <option value="PLATFORM_OPS">PLATFORM_OPS</option>
                  <option value="FRAUD_ANALYST">FRAUD_ANALYST</option>
                  <option value="SUPPORT">SUPPORT</option>
                  <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="staff-phone">Mobile Phone (Optional E.164)</label>
                <input
                  id="staff-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+919820001122"
                />
              </div>
              <div className="field">
                <label htmlFor="staff-reason">
                  Audit Reason <span className="req">*</span>
                </label>
                <input
                  id="staff-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Approved security/ops appointment"
                  required
                />
              </div>
            </div>
            <div className="row-actions" style={{ justifyContent: "flex-end" }}>
              <Button variant="line" onClick={() => setShowInvite(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="pri" disabled={creating}>
                {creating ? "Submitting..." : "Invite / Promote Staff"}
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}

      {roleEditTarget && (
        <ModalDialog
          title={`Change Role — ${roleEditTarget.email ?? roleEditTarget.id}`}
          subtitle="Select the new platform role before recording the audit confirmation."
          onClose={() => setRoleEditTarget(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (roleDraft === roleEditTarget.platform_role) {
                setRoleEditTarget(null);
                return;
              }
              setPendingEdit({ staff: roleEditTarget, nextRole: roleDraft });
              setRoleEditTarget(null);
            }}
          >
            <div className="field">
              <label htmlFor="edit-staff-role">Platform Role</label>
              <select
                id="edit-staff-role"
                value={roleDraft}
                onChange={(e) => setRoleDraft(e.target.value as PlatformRole)}
              >
                <option value="SUPER_ADMIN">{ROLE_LABELS.SUPER_ADMIN}</option>
                <option value="PLATFORM_OPS">{ROLE_LABELS.PLATFORM_OPS}</option>
                <option value="FRAUD_ANALYST">{ROLE_LABELS.FRAUD_ANALYST}</option>
                <option value="SUPPORT">{ROLE_LABELS.SUPPORT}</option>
                <option value="NONE">{ROLE_LABELS.NONE}</option>
              </select>
            </div>
            <div className="row-actions" style={{ justifyContent: "flex-end" }}>
              <Button variant="line" onClick={() => setRoleEditTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={roleDraft === "NONE" ? "danger" : "pri"}
              >
                Continue
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}

      {pendingEdit && (
        <ReasonModal
          title={`Update ${pendingEdit.staff.email ?? pendingEdit.staff.id}`}
          description="Platform role and suspension updates take effect immediately and record an immutable audit trail entry."
          confirmLabel="Apply Change"
          confirmVariant={
            pendingEdit.nextStatus === "SUSPENDED" || pendingEdit.nextRole === "NONE"
              ? "danger"
              : "pri"
          }
          onCancel={() => setPendingEdit(null)}
          onConfirm={confirmStaffPatch}
        />
      )}
    </AdminLayout>
  );
}
