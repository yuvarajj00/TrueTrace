import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  type TableColumn,
} from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback } from "../../lib/formErrors";
import { shortHash } from "../../lib/fraudDisplay";
import type { AdminCompanyItem, AuditLogItem, PageResponse } from "../../lib/types";
import { AdminLayout } from "./AdminLayout";
import { EntityPicker, IdChip, ModalDialog } from "./AdminShared";

const KNOWN_ENTITY_TYPES = [
  "company",
  "company_member",
  "partner_brand_link",
  "category",
  "user",
  "qr_unit",
  "shipment",
  "fraud_alert",
  "fraud_report",
  "device_blocklist",
  "companies_list",
  "audit_logs",
];

function formatJson(val: unknown): string {
  if (val === null || val === undefined) return "null";
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

export function AdminAuditLogsPage() {
  const [searchParams] = useSearchParams();
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [companyOptions, setCompanyOptions] = useState<AdminCompanyItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [entityType, setEntityType] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [companyId, setCompanyId] = useState(searchParams.get("company_id") ?? "");
  const [excludeReads, setExcludeReads] = useState(true);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [diffTarget, setDiffTarget] = useState<AuditLogItem | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<PageResponse<AdminCompanyItem>>("/api/v1/admin/companies?limit=100")
      .then((res) => setCompanyOptions(res.items))
      .catch(() => undefined);
  }, []);

  const loadLogs = useCallback(
    async (cursor?: string) => {
      setErrorMsg(null);
      if (!cursor) setLoading(true);
      const params = new URLSearchParams({ limit: "30" });
      if (entityType.trim()) params.set("entity_type", entityType.trim());
      if (actionFilter.trim()) params.set("action", actionFilter.trim());
      if (companyId.trim()) params.set("company_id", companyId.trim());
      if (excludeReads) params.set("exclude_reads", "true");
      if (fromDate) params.set("from", new Date(`${fromDate}T00:00:00Z`).toISOString());
      if (toDate) params.set("to", new Date(`${toDate}T23:59:59Z`).toISOString());
      if (cursor) params.set("cursor", cursor);

      try {
        const res = await apiRequest<PageResponse<AuditLogItem>>(
          `/api/v1/admin/audit-logs?${params.toString()}`,
        );
        setLogs((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.next_cursor);
      } catch (err) {
        setErrorMsg(extractProblemFeedback(err).banner);
      } finally {
        setLoading(false);
      }
    },
    [actionFilter, companyId, entityType, excludeReads, fromDate, toDate],
  );

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const companyPickerOptions = useMemo(
    () =>
      companyOptions.map((c) => ({
        id: c.id,
        label: c.name,
      })),
    [companyOptions],
  );

  const columns: TableColumn<AuditLogItem>[] = [
    {
      key: "ts",
      header: "Timestamp",
      render: (row) => (
        <span className="mono" style={{ fontSize: 12 }}>
          {formatUtcTimestamp(row.created_at)}
        </span>
      ),
    },
    {
      key: "action",
      header: "Action",
      render: (row) => (
        <Badge tone={row.action === "ADMIN_READ" ? "neutral" : "info"}>{row.action}</Badge>
      ),
    },
    {
      key: "entity",
      header: "Target / Company",
      render: (row) => (
        <div>
          <strong>{row.entity_type}</strong>
          {row.company_id && (
            <div style={{ fontSize: 12, marginTop: 2 }}>
              <Link to={`/admin/companies/${row.company_id}`} className="table-link">
                {row.company_name ?? shortHash(row.company_id)}
              </Link>
            </div>
          )}
          {row.entity_id && (
            <div className="mono muted" style={{ fontSize: 11 }}>
              {shortHash(row.entity_id)}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "actor",
      header: "Actor",
      render: (row) => (
        <div>
          <span>{row.actor_email ?? row.actor_type}</span>
          <div className="muted" style={{ fontSize: 11 }}>
            {row.actor_email ? row.actor_type : row.actor_user_id ? shortHash(row.actor_user_id) : "—"}
          </div>
        </div>
      ),
    },
    {
      key: "reason",
      header: "Reason",
      render: (row) => <div style={{ maxWidth: 280 }}>{row.reason ?? "—"}</div>,
    },
    {
      key: "changes",
      header: "Details",
      render: (row) =>
        row.previous_value || row.new_value || row.reason ? (
          <Button variant="line" size="sm" onClick={() => setDiffTarget(row)}>
            View Diff
          </Button>
        ) : (
          <span className="muted" style={{ fontSize: 12 }}>
            —
          </span>
        ),
    },
  ];

  return (
    <AdminLayout title="Audit Logs" crumb="Admin / Audit Logs">
      <div className="page-head">
        <div>
          <h1>Immutable Audit Logs</h1>
          <p>Append-only governance ledger tracking platform mutations, overrides, and reads.</p>
        </div>
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={excludeReads}
            onChange={(e) => setExcludeReads(e.target.checked)}
          />
          Hide Read Events (ADMIN_READ)
        </label>
      </div>

      {errorMsg && (
        <Callout title="Failed to Load Audit Logs" tone="bad">
          <p>{errorMsg}</p>
        </Callout>
      )}

      <Card flush>
        <div className="card-body">
          <div className="filter-bar">
            <div className="field">
              <label htmlFor="audit-entity">Entity Type</label>
              <select
                id="audit-entity"
                value={entityType}
                onChange={(e) => setEntityType(e.target.value)}
              >
                <option value="">All Entities</option>
                {KNOWN_ENTITY_TYPES.map((et) => (
                  <option key={et} value={et}>
                    {et}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="audit-action">Action</label>
              <input
                id="audit-action"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
                placeholder="e.g. COMPANY_SUSPEND"
              />
            </div>
            <div style={{ minWidth: "min(220px, 100%)" }}>
              <EntityPicker
                id="audit-company"
                label="Company"
                valueId={companyId}
                options={companyPickerOptions}
                onChangeId={setCompanyId}
                placeholder="All Companies (or UUID)..."
              />
            </div>
            <div className="field">
              <label htmlFor="audit-from">From (UTC)</label>
              <input
                id="audit-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="audit-to">To (UTC)</label>
              <input
                id="audit-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={logs}
          rowKey={(row) => row.id}
          nextCursor={nextCursor}
          onLoadMore={(c) => void loadLogs(c)}
          emptyText={loading ? "Loading audit records..." : "No audit records match these filters."}
        />
      </Card>

      {diffTarget && (
        <ModalDialog
          title={`Audit Event — ${diffTarget.action}`}
          subtitle={`${formatUtcTimestamp(diffTarget.created_at)} · ${diffTarget.entity_type}`}
          size="lg"
          onClose={() => setDiffTarget(null)}
        >
          <div className="stat-pills mb-16">
            <span className="stat-pill">
              Actor: <strong>{diffTarget.actor_email ?? diffTarget.actor_type}</strong>
            </span>
            {diffTarget.company_name && (
              <span className="stat-pill">
                Company: <strong>{diffTarget.company_name}</strong>
              </span>
            )}
            {diffTarget.entity_id && <IdChip id={diffTarget.entity_id} label="Entity" />}
            {diffTarget.actor_user_id && <IdChip id={diffTarget.actor_user_id} label="Actor" />}
          </div>

          {diffTarget.reason && (
            <div className="mb-16">
              <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                Audit Reason
              </div>
              <pre className="json-pre">{diffTarget.reason}</pre>
            </div>
          )}

          <div className="json-diff-grid">
            <div>
              <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                Previous Value
              </div>
              <pre className="json-pre">{formatJson(diffTarget.previous_value)}</pre>
            </div>
            <div>
              <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                New Value
              </div>
              <pre className="json-pre">{formatJson(diffTarget.new_value)}</pre>
            </div>
          </div>
        </ModalDialog>
      )}
    </AdminLayout>
  );
}
