import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  KPICard,
  type BadgeTone,
  type TableColumn,
} from "../../components/ui";
import { apiRequest, downloadFileWithAuth } from "../../lib/api";
import { TIER_LABELS, formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback, type FormFeedback } from "../../lib/formErrors";
import type {
  BatchItem,
  InventorySummaryItem,
  PackageDetailItem,
  PackageItem,
  PackageStatus,
  PackageType,
  PageResponse,
  UnitItem,
} from "../../lib/types";
import { useAuth } from "../auth/AuthContext";
import { PortalLayout } from "../portal/PortalLayout";

const PACKAGE_TYPE_LABELS: Record<PackageType, string> = {
  INNER_BOX: "Inner Box",
  MASTER_CARTON: "Master Carton",
  PALLET: "Pallet",
  CONTAINER: "Container Truck",
};

const PACKAGE_STATUS_TONE: Record<PackageStatus, BadgeTone> = {
  PACKED: "ok",
  IN_CUSTODY: "ok",
  IN_TRANSIT: "info",
  AT_RETAILER: "info",
  UNPACKED: "neutral",
  REVOKED: "bad",
};

type PackTargetType = "INNER_BOX" | "MASTER_CARTON" | "PALLET";

export function PackagesPage() {
  const { me, notifyCompanySuspended } = useAuth();
  const company = me?.active_company;
  const companyType = company?.type ?? "MANUFACTURER";
  const role = company?.role;
  const isManufacturer = companyType === "MANUFACTURER";
  const canOperate =
    role === "COMPANY_ADMIN" || role === "MANAGER" || role === "STAFF";

  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [typeFilter, setTypeFilter] = useState<PackageType | "">("");
  const [statusFilter, setStatusFilter] = useState<PackageStatus | "">("");

  const [showPackPanel, setShowPackPanel] = useState(false);
  const [packTarget, setPackTarget] = useState<PackTargetType>("MASTER_CARTON");
  const [selectedChildIds, setSelectedChildIds] = useState<string[]>([]);
  const [packBatchFilter, setPackBatchFilter] = useState("");
  const [packing, setPacking] = useState(false);

  // For packing loose units into INNER_BOX
  const [unitBatches, setUnitBatches] = useState<{ id: string; label: string }[]>([]);
  const [unitBatchId, setUnitBatchId] = useState("");
  const [looseUnits, setLooseUnits] = useState<UnitItem[]>([]);
  const [loadingUnits, setLoadingUnits] = useState(false);

  const [unpackingId, setUnpackingId] = useState<string | null>(null);
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [detailPkg, setDetailPkg] = useState<PackageDetailItem | null>(null);

  const [feedback, setFeedback] = useState<FormFeedback | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadPackages = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const params = new URLSearchParams({ limit: "200" });
      if (typeFilter) params.set("package_type", typeFilter);
      if (statusFilter) params.set("status", statusFilter);
      const res = await apiRequest<PackageItem[]>(
        `/api/v1/packages?${params.toString()}`,
        { onCompanySuspended: notifyCompanySuspended },
      );
      setPackages(res);
    } catch (err) {
      setFeedback(extractProblemFeedback(err));
    } finally {
      setLoading(false);
    }
  }, [notifyCompanySuspended, statusFilter, typeFilter]);

  useEffect(() => {
    void loadPackages();
  }, [loadPackages]);

  useEffect(() => {
    if (!detailPkg) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setDetailPkg(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [detailPkg]);

  // Load batches when user opens Pack Panel and switches to INNER_BOX
  useEffect(() => {
    if (!showPackPanel || packTarget !== "INNER_BOX") return;
    let active = true;
    (async () => {
      try {
        if (isManufacturer) {
          const res = await apiRequest<PageResponse<BatchItem>>("/api/v1/batches?limit=100", {
            onCompanySuspended: notifyCompanySuspended,
          });
          if (!active) return;
          const opts = res.items
            .filter((b) => !b.revoked_at && b.generated_units > 0)
            .map((b) => ({
              id: b.id,
              label: `${b.batch_number} (${b.generated_units} units, exp ${b.exp_date})`,
            }));
          setUnitBatches(opts);
          if (opts[0] && !unitBatchId) setUnitBatchId(opts[0].id);
        } else {
          const res = await apiRequest<PageResponse<InventorySummaryItem>>(
            "/api/v1/inventory/summary?limit=100",
            { onCompanySuspended: notifyCompanySuspended },
          );
          if (!active) return;
          const opts = res.items
            .filter((r) => r.available_qty > 0)
            .map((r) => ({
              id: r.batch_id,
              label: `${r.batch_number} — ${r.product_sku} (${r.available_qty} avail)`,
            }));
          setUnitBatches(opts);
          if (opts[0] && !unitBatchId) setUnitBatchId(opts[0].id);
        }
      } catch (err) {
        if (active) setFeedback(extractProblemFeedback(err));
      }
    })();
    return () => {
      active = false;
    };
  }, [isManufacturer, notifyCompanySuspended, packTarget, showPackPanel, unitBatchId]);

  useEffect(() => {
    if (!showPackPanel || packTarget !== "INNER_BOX" || !unitBatchId) {
      setLooseUnits([]);
      return;
    }
    let active = true;
    setLoadingUnits(true);
    (async () => {
      try {
        const params = new URLSearchParams({
          batch_id: unitBatchId,
          status: isManufacturer ? "MANUFACTURED" : "IN_CUSTODY",
          limit: "100",
        });
        const res = await apiRequest<PageResponse<UnitItem>>(
          `/api/v1/units?${params.toString()}`,
          { onCompanySuspended: notifyCompanySuspended },
        );
        if (active) setLooseUnits(res.items);
      } catch (err) {
        if (active) setFeedback(extractProblemFeedback(err));
      } finally {
        if (active) setLoadingUnits(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isManufacturer, notifyCompanySuspended, packTarget, showPackPanel, unitBatchId]);

  const activeCounts = useMemo(() => {
    const counts = {
      INNER_BOX: 0,
      MASTER_CARTON: 0,
      PALLET: 0,
      CONTAINER: 0,
    };
    for (const p of packages) {
      if (p.status !== "UNPACKED" && p.status !== "REVOKED") {
        counts[p.package_type] += 1;
      }
    }
    return counts;
  }, [packages]);

  const eligibleChildPackages = useMemo(() => {
    const allowedStatuses = new Set<PackageStatus>(["PACKED", "IN_CUSTODY"]);
    const allowedTypes: Set<PackageType> =
      packTarget === "MASTER_CARTON"
        ? new Set(["INNER_BOX"])
        : packTarget === "PALLET"
          ? new Set(["MASTER_CARTON", "INNER_BOX"])
          : new Set();

    return packages.filter((p) => {
      if (p.parent_package_id !== null) return false;
      if (!allowedStatuses.has(p.status)) return false;
      if (!allowedTypes.has(p.package_type)) return false;
      if (packTarget === "MASTER_CARTON" && packBatchFilter && p.batch_id !== packBatchFilter) {
        return false;
      }
      return true;
    });
  }, [packBatchFilter, packTarget, packages]);

  const availableCartonBatches = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of packages) {
      if (
        p.package_type === "INNER_BOX" &&
        p.parent_package_id === null &&
        (p.status === "PACKED" || p.status === "IN_CUSTODY") &&
        p.batch_id
      ) {
        map.set(
          p.batch_id,
          `${p.batch_number ?? p.batch_id}${p.product_name ? ` — ${p.product_name}` : ""}`,
        );
      }
    }
    return [...map.entries()].map(([id, label]) => ({ id, label }));
  }, [packages]);

  function toggleChildSelection(id: string) {
    setSelectedChildIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function handlePackSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (selectedChildIds.length === 0) return;
    setPacking(true);
    setFeedback(null);
    setSuccessMsg(null);
    try {
      const created = await apiRequest<PackageItem>("/api/v1/packages/pack", {
        method: "POST",
        body: {
          package_type: packTarget,
          child_ids: selectedChildIds,
        },
        onCompanySuspended: notifyCompanySuspended,
      });
      setSelectedChildIds([]);
      setSuccessMsg(
        `Created ${PACKAGE_TYPE_LABELS[created.package_type]} ${created.package_code} (${created.unit_count} units).`,
      );
      await loadPackages();
    } catch (err) {
      setFeedback(extractProblemFeedback(err));
    } finally {
      setPacking(false);
    }
  }

  async function handleInspect(pkg: PackageItem) {
    setInspectingId(pkg.id);
    setFeedback(null);
    try {
      const detail = await apiRequest<PackageDetailItem>(`/api/v1/packages/${pkg.id}`, {
        onCompanySuspended: notifyCompanySuspended,
      });
      setDetailPkg(detail);
    } catch (err) {
      setFeedback(extractProblemFeedback(err));
    } finally {
      setInspectingId(null);
    }
  }

  async function handleUnpack(pkg: PackageItem) {
    setUnpackingId(pkg.id);
    setFeedback(null);
    setSuccessMsg(null);
    try {
      await apiRequest<PackageItem>(`/api/v1/packages/${pkg.id}/unpack`, {
        method: "POST",
        body: {},
        onCompanySuspended: notifyCompanySuspended,
      });
      setSuccessMsg(`Unpacked ${pkg.package_code}; its direct contents are now top-level.`);
      if (detailPkg?.id === pkg.id) setDetailPkg(null);
      await loadPackages();
    } catch (err) {
      setFeedback(extractProblemFeedback(err));
    } finally {
      setUnpackingId(null);
    }
  }

  const columns: TableColumn<PackageItem>[] = [
    {
      key: "code",
      header: "Package Code",
      render: (row) => (
        <div>
          <div className="mono">
            <strong>{row.package_code}</strong>
          </div>
          {row.parent_package_id && (
            <div className="muted" style={{ fontSize: 12 }}>
              Inside parent package
            </div>
          )}
        </div>
      ),
    },
    {
      key: "type",
      header: "Level",
      render: (row) => <Badge tone="info">{PACKAGE_TYPE_LABELS[row.package_type]}</Badge>,
    },
    {
      key: "contents",
      header: "Product / Batch",
      render: (row) =>
        row.product_name ? (
          <div>
            <div>{row.product_name}</div>
            <div className="muted mono" style={{ fontSize: 12 }}>
              {row.batch_number ?? "—"}
            </div>
          </div>
        ) : (
          <span className="muted">Mixed Manifest</span>
        ),
    },
    {
      key: "counts",
      header: "Contents",
      render: (row) => (
        <div className="mono">
          {row.unit_count} unit(s)
          {row.package_type !== "INNER_BOX" && (
            <div className="muted" style={{ fontSize: 12 }}>
              {row.children_count} child pkg(s)
            </div>
          )}
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <Badge tone={PACKAGE_STATUS_TONE[row.status]} dot>
          {row.status}
        </Badge>
      ),
    },
    {
      key: "created",
      header: "Created",
      render: (row) => formatUtcTimestamp(row.created_at),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="row-actions">
          <Button
            variant="line"
            size="sm"
            disabled={inspectingId === row.id}
            onClick={() => void handleInspect(row)}
          >
            {inspectingId === row.id ? "Loading..." : "Inspect"}
          </Button>
          <Button
            variant="line"
            size="sm"
            onClick={() =>
              void downloadFileWithAuth(
                `/api/v1/packages/${row.id}/label.pdf`,
                `${row.package_code}.pdf`,
                { onCompanySuspended: notifyCompanySuspended },
              )
            }
          >
            Label PDF
          </Button>
          {canOperate &&
            (row.status === "PACKED" ||
              row.status === "IN_CUSTODY" ||
              row.status === "AT_RETAILER") && (
              <Button
                variant="line"
                size="sm"
                disabled={unpackingId === row.id}
                onClick={() => void handleUnpack(row)}
              >
                {unpackingId === row.id ? "Unpacking..." : "Unpack"}
              </Button>
            )}
        </div>
      ),
    },
  ];

  return (
    <PortalLayout
      title="Cartons & Packages"
      crumb={`${TIER_LABELS[companyType]} / Cartons & Packages`}
    >
      <div className="page-head">
        <div>
          <h1>Cartons &amp; Hierarchical Packages</h1>
          <p>
            Manage Inner Boxes (<code>BOX</code>), Master Cartons (<code>CTN</code>), Pallets (
            <code>PLT</code>), and Container Trucks (<code>TRK</code>).
          </p>
        </div>
        {canOperate && (
          <Button
            variant={showPackPanel ? "line" : "pri"}
            onClick={() => {
              setShowPackPanel((prev) => !prev);
              setSelectedChildIds([]);
            }}
          >
            {showPackPanel ? "Hide Pack Builder" : "+ Pack Cartons / Pallets"}
          </Button>
        )}
      </div>

      {feedback && (
        <Callout title="Packaging Error" tone="bad">
          <p>{feedback.banner}</p>
        </Callout>
      )}
      {successMsg && (
        <Callout title="Packaging Updated" tone="ok">
          <p>{successMsg}</p>
        </Callout>
      )}

      <div className="kpi-grid mb-20">
        <KPICard label="Inner Boxes (BOX)" value={activeCounts.INNER_BOX} />
        <KPICard label="Master Cartons (CTN)" value={activeCounts.MASTER_CARTON} accent="green" />
        <KPICard label="Pallets (PLT)" value={activeCounts.PALLET} />
        <KPICard label="Container Trucks (TRK)" value={activeCounts.CONTAINER} />
      </div>

      {showPackPanel && canOperate && (
        <Card className="mb-20">
          <div className="page-head" style={{ marginBottom: 12 }}>
            <div>
              <h3>Pack Items into Higher-Tier Package</h3>
              <p className="muted">
                Master Cartons require Inner Boxes from a single Product &amp; Batch. Pallets can
                combine cartons/boxes from multiple batches.
              </p>
            </div>
          </div>

          <div className="row-actions mb-16">
            <Button
              size="sm"
              variant={packTarget === "MASTER_CARTON" ? "pri" : "line"}
              onClick={() => {
                setPackTarget("MASTER_CARTON");
                setSelectedChildIds([]);
              }}
            >
              Inner Boxes → Master Carton
            </Button>
            <Button
              size="sm"
              variant={packTarget === "PALLET" ? "pri" : "line"}
              onClick={() => {
                setPackTarget("PALLET");
                setSelectedChildIds([]);
              }}
            >
              Cartons / Boxes → Pallet
            </Button>
            <Button
              size="sm"
              variant={packTarget === "INNER_BOX" ? "pri" : "line"}
              onClick={() => {
                setPackTarget("INNER_BOX");
                setSelectedChildIds([]);
              }}
            >
              Loose Units → Inner Box
            </Button>
          </div>

          <form onSubmit={handlePackSubmit}>
            {packTarget === "MASTER_CARTON" && availableCartonBatches.length > 0 && (
              <div className="filter-bar mb-12">
                <div className="field">
                  <label htmlFor="pack-batch-filter">Filter Inner Boxes by Batch</label>
                  <select
                    id="pack-batch-filter"
                    value={packBatchFilter}
                    onChange={(e) => {
                      setPackBatchFilter(e.target.value);
                      setSelectedChildIds([]);
                    }}
                  >
                    <option value="">All Batches</option>
                    {availableCartonBatches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {packTarget === "INNER_BOX" ? (
              <div className="mb-16">
                <div className="field mb-12">
                  <label htmlFor="pack-unit-batch">Source Batch</label>
                  <select
                    id="pack-unit-batch"
                    value={unitBatchId}
                    onChange={(e) => {
                      setUnitBatchId(e.target.value);
                      setSelectedChildIds([]);
                    }}
                  >
                    <option value="">Select Batch...</option>
                    {unitBatches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>

                {loadingUnits ? (
                  <p className="muted">Loading units...</p>
                ) : looseUnits.length === 0 ? (
                  <p className="muted">No eligible units found in this batch.</p>
                ) : (
                  <div
                    style={{
                      maxHeight: 240,
                      overflowY: "auto",
                      border: "1px solid var(--border, #e2e8f0)",
                      borderRadius: 8,
                      padding: 10,
                    }}
                  >
                    <div className="row-actions mb-8">
                      <Button
                        type="button"
                        size="sm"
                        variant="line"
                        onClick={() => setSelectedChildIds(looseUnits.map((u) => u.id))}
                      >
                        Select All ({looseUnits.length})
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="line"
                        onClick={() => setSelectedChildIds([])}
                      >
                        Clear
                      </Button>
                    </div>
                    {looseUnits.map((u) => (
                      <label
                        key={u.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          padding: "4px 0",
                          fontSize: 13,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={selectedChildIds.includes(u.id)}
                          onChange={() => toggleChildSelection(u.id)}
                        />
                        <span className="mono">{u.id}</span>
                        <Badge tone="neutral">{u.status}</Badge>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="mb-16">
                {eligibleChildPackages.length === 0 ? (
                  <p className="muted">
                    No eligible top-level{" "}
                    {packTarget === "MASTER_CARTON"
                      ? "Inner Boxes"
                      : "Master Cartons or Inner Boxes"}{" "}
                    available to pack.
                  </p>
                ) : (
                  <div
                    style={{
                      maxHeight: 240,
                      overflowY: "auto",
                      border: "1px solid var(--border, #e2e8f0)",
                      borderRadius: 8,
                      padding: 10,
                    }}
                  >
                    <div className="row-actions mb-8">
                      <Button
                        type="button"
                        size="sm"
                        variant="line"
                        onClick={() =>
                          setSelectedChildIds(eligibleChildPackages.map((p) => p.id))
                        }
                      >
                        Select All ({eligibleChildPackages.length})
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="line"
                        onClick={() => setSelectedChildIds([])}
                      >
                        Clear
                      </Button>
                    </div>
                    {eligibleChildPackages.map((p) => (
                      <label
                        key={p.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          padding: "4px 0",
                          fontSize: 13,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={selectedChildIds.includes(p.id)}
                          onChange={() => toggleChildSelection(p.id)}
                        />
                        <span className="mono">
                          <strong>{p.package_code}</strong>
                        </span>
                        <Badge tone="info">{PACKAGE_TYPE_LABELS[p.package_type]}</Badge>
                        <span>
                          {p.product_name ?? "Mixed"} ({p.batch_number ?? "—"}) · {p.unit_count}{" "}
                          units
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}

            <Button
              type="submit"
              variant="pri"
              disabled={packing || selectedChildIds.length === 0}
            >
              {packing
                ? "Packing..."
                : `Pack ${selectedChildIds.length} Selected into ${PACKAGE_TYPE_LABELS[packTarget]}`}
            </Button>
          </form>
        </Card>
      )}

      <Card className="mb-16">
        <div className="filter-bar" style={{ marginBottom: 0 }}>
          <div className="field">
            <label htmlFor="pkg-type-filter">Package Level</label>
            <select
              id="pkg-type-filter"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as PackageType | "")}
            >
              <option value="">All Levels</option>
              <option value="INNER_BOX">Inner Box (BOX)</option>
              <option value="MASTER_CARTON">Master Carton (CTN)</option>
              <option value="PALLET">Pallet (PLT)</option>
              <option value="CONTAINER">Container Truck (TRK)</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="pkg-status-filter">Status</label>
            <select
              id="pkg-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as PackageStatus | "")}
            >
              <option value="">All Statuses</option>
              <option value="PACKED">PACKED</option>
              <option value="IN_CUSTODY">IN_CUSTODY</option>
              <option value="IN_TRANSIT">IN_TRANSIT</option>
              <option value="AT_RETAILER">AT_RETAILER</option>
              <option value="UNPACKED">UNPACKED</option>
            </select>
          </div>
          <Button variant="line" onClick={() => void loadPackages()} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </Button>
        </div>
      </Card>

      <Card flush>
        <DataTable
          columns={columns}
          rows={packages}
          rowKey={(row) => row.id}
          emptyText={
            loading
              ? "Loading packages..."
              : "No packages held yet. Auto-pack during Batch QR generation or use + Pack Cartons / Pallets."
          }
        />
      </Card>

      {detailPkg && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Package detail">
          <div className="modal-panel" style={{ maxWidth: 680 }}>
            <div className="page-head" style={{ marginBottom: 12 }}>
              <div>
                <h2 className="mono">{detailPkg.package_code}</h2>
                <p className="muted">
                  {PACKAGE_TYPE_LABELS[detailPkg.package_type]} ·{" "}
                  <Badge tone={PACKAGE_STATUS_TONE[detailPkg.status]}>{detailPkg.status}</Badge>
                </p>
              </div>
              <div className="row-actions">
                <Button
                  variant="line"
                  size="sm"
                  onClick={() =>
                    void downloadFileWithAuth(
                      `/api/v1/packages/${detailPkg.id}/label.pdf`,
                      `${detailPkg.package_code}.pdf`,
                      { onCompanySuspended: notifyCompanySuspended },
                    )
                  }
                >
                  Download Label PDF
                </Button>
                <Button variant="line" size="sm" onClick={() => setDetailPkg(null)}>
                  Close
                </Button>
              </div>
            </div>

            <div className="kpi-grid mb-16">
              <KPICard label="Total Units" value={detailPkg.unit_count} />
              <KPICard label="Direct Children" value={detailPkg.children.length} />
            </div>

            <p className="mb-12" style={{ fontSize: 13 }}>
              <strong>Product / Batch:</strong>{" "}
              {detailPkg.product_name
                ? `${detailPkg.product_name} (${detailPkg.batch_number ?? "—"})`
                : "Mixed Manifest"}
            </p>

            {detailPkg.children.length > 0 && (
              <div className="mb-16">
                <h4 className="mb-8">Child Packages ({detailPkg.children.length})</h4>
                <div
                  style={{
                    maxHeight: 200,
                    overflowY: "auto",
                    border: "1px solid var(--border, #e2e8f0)",
                    borderRadius: 8,
                    padding: 10,
                  }}
                >
                  {detailPkg.children.map((child) => (
                    <div
                      key={child.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        padding: "4px 0",
                        fontSize: 13,
                      }}
                    >
                      <span className="mono">
                        {child.package_code} ({PACKAGE_TYPE_LABELS[child.package_type]})
                      </span>
                      <span className="muted">{child.unit_count} units</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {detailPkg.unit_ids.length > 0 && (
              <div>
                <h4 className="mb-8">Contained Units ({detailPkg.unit_ids.length})</h4>
                <div
                  style={{
                    maxHeight: 160,
                    overflowY: "auto",
                    border: "1px solid var(--border, #e2e8f0)",
                    borderRadius: 8,
                    padding: 10,
                    fontSize: 12,
                  }}
                  className="mono"
                >
                  {detailPkg.unit_ids.map((uid) => (
                    <div key={uid}>{uid}</div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </PortalLayout>
  );
}
