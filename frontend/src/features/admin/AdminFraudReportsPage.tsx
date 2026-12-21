import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  KPICard,
  ReasonModal,
  type TableColumn,
} from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback } from "../../lib/formErrors";
import { REPORT_STATUS_TONES, canManageFraudRole, shortHash } from "../../lib/fraudDisplay";
import type {
  AdminFraudReportItem,
  AdminOverviewResponse,
  PageResponse,
} from "../../lib/types";
import { useDebouncedValue } from "../../lib/useDebouncedValue";
import { useAuth } from "../auth/AuthContext";
import { AdminLayout } from "./AdminLayout";
import { UnitInspectorModal } from "./AdminShared";

export function AdminFraudReportsPage() {
  const { me } = useAuth();
  const [searchParams] = useSearchParams();
  const canManageFraud = canManageFraudRole(me?.user.platform_role);

  const [items, setItems] = useState<AdminFraudReportItem[]>([]);
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState(searchParams.get("status") ?? "OPEN");
  const [searchQ, setSearchQ] = useState("");
  const debouncedSearch = useDebouncedValue(searchQ, 300);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [resolveTarget, setResolveTarget] = useState<AdminFraudReportItem | null>(null);
  const [inspectUnitId, setInspectUnitId] = useState<string | null>(null);

  const loadOverview = useCallback(() => {
    apiRequest<AdminOverviewResponse>("/api/v1/admin/overview")
      .then((ov) => {
        if (ov && ov.fraud_reports) setOverview(ov);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const loadReports = useCallback(
    async (cursor?: string) => {
      setErrorMsg(null);
      if (!cursor) setLoading(true);
      const params = new URLSearchParams({ limit: "25" });
      if (statusFilter) params.set("status", statusFilter);
      if (debouncedSearch.trim()) params.set("q", debouncedSearch.trim());
      if (cursor) params.set("cursor", cursor);
      try {
        const res = await apiRequest<PageResponse<AdminFraudReportItem>>(
          `/api/v1/admin/fraud-reports?${params.toString()}`,
        );
        setItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.next_cursor);
      } catch (err) {
        setErrorMsg(extractProblemFeedback(err).banner);
      } finally {
        setLoading(false);
      }
    },
    [debouncedSearch, statusFilter],
  );

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  async function confirmResolve(reason: string) {
    if (!resolveTarget) return;
    await apiRequest<AdminFraudReportItem>(`/api/v1/admin/fraud-reports/${resolveTarget.id}`, {
      method: "PATCH",
      body: { status: "RESOLVED", reason },
    });
    setSuccessMsg(`Fraud report ${shortHash(resolveTarget.id)} marked RESOLVED.`);
    setResolveTarget(null);
    loadOverview();
    await loadReports();
  }

  const columns: TableColumn<AdminFraudReportItem>[] = [
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <Badge tone={REPORT_STATUS_TONES[row.status]} dot>
          {row.status}
        </Badge>
      ),
    },
    {
      key: "unit",
      header: "Unit / Brand",
      render: (row) => (
        <div>
          {row.qr_unit_id ? (
            <button
              type="button"
              className="link-btn mono"
              style={{ fontSize: 12 }}
              onClick={() => setInspectUnitId(row.qr_unit_id as string)}
            >
              Unit {shortHash(row.qr_unit_id)}
            </button>
          ) : (
            <span className="mono muted" style={{ fontSize: 12 }}>
              Unmatched Code
            </span>
          )}
          {row.brand_company_id && row.brand_name && (
            <div style={{ marginTop: 4, fontSize: 12 }}>
              <Link to={`/admin/companies/${row.brand_company_id}`} className="table-link">
                {row.brand_name}
              </Link>
            </div>
          )}
          <div style={{ marginTop: 4 }}>
            <Badge tone={row.reported_code_present ? "info" : "neutral"}>
              {row.reported_code_present ? "Code Hash Recorded" : "No Unknown Hash"}
            </Badge>
          </div>
        </div>
      ),
    },
    {
      key: "description",
      header: "Consumer Report Description",
      render: (row) => <div style={{ maxWidth: 420 }}>{row.description}</div>,
    },
    {
      key: "created",
      header: "Submitted At",
      render: (row) => (
        <span style={{ fontSize: 12 }}>{formatUtcTimestamp(row.created_at)}</span>
      ),
    },
    {
      key: "action",
      header: "Action",
      render: (row) => (
        <div className="row-actions">
          {row.brand_company_id && (
            <Link
              to={`/admin/alerts?company_id=${row.brand_company_id}`}
              className="btn btn-sm btn-line"
            >
              Brand Alerts
            </Link>
          )}
          {canManageFraud && row.status === "OPEN" ? (
            <Button variant="pri" size="sm" onClick={() => setResolveTarget(row)}>
              Resolve
            </Button>
          ) : (
            <span className="muted" style={{ fontSize: 12 }}>
              {row.status === "RESOLVED" ? "Resolved" : "Read-only"}
            </span>
          )}
        </div>
      ),
    },
  ];

  const openCount =
    overview?.fraud_reports.open ?? items.filter((r) => r.status === "OPEN").length;
  const resolvedCount =
    overview?.fraud_reports.resolved ?? items.filter((r) => r.status === "RESOLVED").length;

  return (
    <AdminLayout title="Consumer Fraud Reports" crumb="Admin / Fraud Reports">
      <div className="page-head">
        <div>
          <h1>Consumer OTP Fraud Reports</h1>
          <p>
            Public incident reports verified via consumer OTP. Phone numbers and unknown code hashes
            are redacted from platform displays.
          </p>
        </div>
      </div>

      {errorMsg && (
        <Callout title="Failed to load reports" tone="bad">
          <p>{errorMsg}</p>
        </Callout>
      )}
      {successMsg && (
        <Callout title="Report Resolved" tone="ok">
          <p>{successMsg}</p>
        </Callout>
      )}

      <div className="grid g-2 mb-20">
        <KPICard
          label="Open Consumer Reports"
          value={openCount}
          accent="gold"
          active={statusFilter === "OPEN"}
          hint={statusFilter === "OPEN" ? "Clear filter ×" : "Filter open →"}
          onClick={() => setStatusFilter((prev) => (prev === "OPEN" ? "" : "OPEN"))}
        />
        <KPICard
          label="Resolved Reports"
          value={resolvedCount}
          accent="green"
          active={statusFilter === "RESOLVED"}
          hint={statusFilter === "RESOLVED" ? "Clear filter ×" : "Filter resolved →"}
          onClick={() => setStatusFilter((prev) => (prev === "RESOLVED" ? "" : "RESOLVED"))}
        />
      </div>

      <Card flush>
        <div className="card-body">
          <div className="filter-bar">
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="report-search">Search Description or Brand</label>
              <input
                id="report-search"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search report text or brand name..."
              />
            </div>
            <div className="field">
              <label htmlFor="report-status-filter">Status</label>
              <select
                id="report-status-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">All Statuses</option>
                <option value="OPEN">OPEN</option>
                <option value="RESOLVED">RESOLVED</option>
              </select>
            </div>
            <Button variant="line" size="sm" onClick={() => void loadReports()}>
              Refresh
            </Button>
          </div>
        </div>
        <DataTable
          columns={columns}
          rows={items}
          rowKey={(r) => r.id}
          nextCursor={nextCursor}
          onLoadMore={(c) => void loadReports(c)}
          emptyText={loading ? "Loading fraud reports..." : "No consumer fraud reports found."}
        />
      </Card>

      {resolveTarget && (
        <ReasonModal
          title="Resolve Consumer Fraud Report"
          description={`Resolve report ${shortHash(resolveTarget.id)} after review or escalation.`}
          confirmLabel="Resolve Report"
          confirmVariant="pri"
          onCancel={() => setResolveTarget(null)}
          onConfirm={confirmResolve}
        />
      )}

      {inspectUnitId && (
        <UnitInspectorModal
          unitId={inspectUnitId}
          canRevoke={
            me?.user.platform_role === "SUPER_ADMIN" || me?.user.platform_role === "PLATFORM_OPS"
          }
          onClose={() => setInspectUnitId(null)}
        />
      )}
    </AdminLayout>
  );
}
