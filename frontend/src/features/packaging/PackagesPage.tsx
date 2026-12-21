import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Badge,
  Button,
  Callout,
  Card,
  KPICard,
  type BadgeTone,
} from "../../components/ui";
import { apiRequest, downloadFileWithAuth } from "../../lib/api";
import { TIER_LABELS, formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback, type FormFeedback } from "../../lib/formErrors";
import type {
  BatchItem,
  InventorySummaryItem,
  PackBatchResponse,
  PackageDetailItem,
  PackageItem,
  PackageStatus,
  PackageType,
  PageResponse,
  ProductItem,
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
type StatusViewFilter = "" | "READY" | PackageStatus;

export function PackagesPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { me, notifyCompanySuspended } = useAuth();
  const company = me?.active_company;
  const companyType = company?.type ?? "MANUFACTURER";
  const role = company?.role;
  const isManufacturer = companyType === "MANUFACTURER";
  const canOperate =
    role === "COMPANY_ADMIN" || role === "MANAGER" || role === "STAFF";
  const canDispatch = companyType !== "RETAILER" && canOperate;

  const initialTypeParam = searchParams.get("type");
  const validInitialType: PackageType | "" =
    initialTypeParam === "INNER_BOX" ||
    initialTypeParam === "MASTER_CARTON" ||
    initialTypeParam === "PALLET" ||
    initialTypeParam === "CONTAINER"
      ? initialTypeParam
      : "";

  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [allTypeCounts, setAllTypeCounts] = useState<Record<PackageType, number>>({
    INNER_BOX: 0,
    MASTER_CARTON: 0,
    PALLET: 0,
    CONTAINER: 0,
  });
  const [loading, setLoading] = useState(false);
  const [typeFilter, setTypeFilter] = useState<PackageType | "">(validInitialType);
  const [statusFilter, setStatusFilter] = useState<StatusViewFilter>("READY");
  const [topLevelOnly, setTopLevelOnly] = useState(validInitialType === "");

  const [showPackPanel, setShowPackPanel] = useState(false);
  const [packTarget, setPackTarget] = useState<PackTargetType>("INNER_BOX");
  const [selectedChildIds, setSelectedChildIds] = useState<string[]>([]);
  const [packBatchFilter, setPackBatchFilter] = useState("");
  const [includeLooseBoxesInPallet, setIncludeLooseBoxesInPallet] = useState(false);
  const [packing, setPacking] = useState(false);

  // Step 1: Loose Units -> Inner Box (Quick Quantity vs Manual Pick)
  const [unitPackMode, setUnitPackMode] = useState<"quantity" | "manual">("quantity");
  const [unitBatches, setUnitBatches] = useState<{ id: string; label: string }[]>([]);
  const [unitBatchId, setUnitBatchId] = useState("");
  const [qtyPackAll, setQtyPackAll] = useState(true);
  const [qtyTotalUnits, setQtyTotalUnits] = useState("20");
  const [qtyUnitsPerBox, setQtyUnitsPerBox] = useState("10");
  const [qtyBoxesPerCarton, setQtyBoxesPerCarton] = useState("2");
  const [looseUnits, setLooseUnits] = useState<UnitItem[]>([]);
  const [hasMoreLooseUnits, setHasMoreLooseUnits] = useState(false);
  const [loadingUnits, setLoadingUnits] = useState(false);

  // Inline tree expansion & dispatch selection
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [childrenCache, setChildrenCache] = useState<Record<string, PackageItem[]>>({});
  const [loadingExpandId, setLoadingExpandId] = useState<string | null>(null);
  const [selectedDispatchIds, setSelectedDispatchIds] = useState<string[]>([]);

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
      if (statusFilter && statusFilter !== "READY") {
        params.set("status", statusFilter);
      }
      const res = await apiRequest<PackageItem[]>(
        `/api/v1/packages?${params.toString()}`,
        { onCompanySuspended: notifyCompanySuspended },
      );
      setPackages(res);
      setChildrenCache({});
      setExpandedIds({});

      const countSource = !typeFilter
        ? res
        : await apiRequest<PackageItem[]>(
            `/api/v1/packages?${new URLSearchParams({
              limit: "200",
              ...(statusFilter && statusFilter !== "READY" ? { status: statusFilter } : {}),
            }).toString()}`,
            { onCompanySuspended: notifyCompanySuspended },
          ).catch(() => res);
      const counts: Record<PackageType, number> = {
        INNER_BOX: 0,
        MASTER_CARTON: 0,
        PALLET: 0,
        CONTAINER: 0,
      };
      for (const p of countSource) {
        if (p.status !== "UNPACKED" && p.status !== "REVOKED") {
          counts[p.package_type] += 1;
        }
      }
      setAllTypeCounts(counts);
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

  // Load batches when Step 1 (Loose Units -> Inner Box) is open
  useEffect(() => {
    if (!showPackPanel || packTarget !== "INNER_BOX") return;
    let active = true;
    (async () => {
      try {
        if (isManufacturer) {
          const [prodRes, batchRes] = await Promise.all([
            apiRequest<PageResponse<ProductItem>>("/api/v1/products?limit=100", {
              onCompanySuspended: notifyCompanySuspended,
            }),
            apiRequest<PageResponse<BatchItem>>("/api/v1/batches?limit=100", {
              onCompanySuspended: notifyCompanySuspended,
            }),
          ]);
          if (!active) return;
          const prodMap = new Map(prodRes.items.map((p) => [p.id, p]));
          const opts = batchRes.items
            .filter((b) => !b.revoked_at && b.generated_units > 0)
            .map((b) => {
              const prod = prodMap.get(b.product_id);
              const prodLabel = prod ? `${prod.name} (${prod.sku})` : "Product";
              return {
                id: b.id,
                label: `${prodLabel} — ${b.batch_number} (${b.generated_units} minted, exp ${b.exp_date})`,
              };
            });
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
              label: `${r.product_name} (${r.product_sku}) — ${r.batch_number} (${r.available_qty} avail)`,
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

  // Load ONLY truly unpacked loose units for the chosen batch
  const loadLooseUnits = useCallback(async () => {
    if (!showPackPanel || packTarget !== "INNER_BOX" || !unitBatchId) {
      setLooseUnits([]);
      setHasMoreLooseUnits(false);
      return;
    }
    setLoadingUnits(true);
    try {
      const params = new URLSearchParams({
        batch_id: unitBatchId,
        status: isManufacturer ? "MANUFACTURED" : "IN_CUSTODY",
        unpacked_only: "true",
        limit: "100",
      });
      const res = await apiRequest<PageResponse<UnitItem>>(
        `/api/v1/units?${params.toString()}`,
        { onCompanySuspended: notifyCompanySuspended },
      );
      setLooseUnits(res.items);
      setHasMoreLooseUnits(Boolean(res.next_cursor));
    } catch (err) {
      setFeedback(extractProblemFeedback(err));
    } finally {
      setLoadingUnits(false);
    }
  }, [isManufacturer, notifyCompanySuspended, packTarget, showPackPanel, unitBatchId]);

  useEffect(() => {
    void loadLooseUnits();
  }, [loadLooseUnits]);

  const activeCounts = allTypeCounts;

  function togglePackageTypeCard(targetType: PackageType) {
    setTypeFilter((prev) => {
      const next = prev === targetType ? "" : targetType;
      if (next !== "" && next !== "CONTAINER") {
        setTopLevelOnly(false);
      }
      return next;
    });
  }

  const visiblePackages = useMemo(() => {
    return packages.filter((p) => {
      if (statusFilter === "READY") {
        if (p.status !== "PACKED" && p.status !== "IN_CUSTODY") return false;
      }
      if (topLevelOnly && p.parent_package_id !== null) {
        return false;
      }
      return true;
    });
  }, [packages, statusFilter, topLevelOnly]);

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
          `${p.product_name ?? "Product"} — ${p.batch_number ?? p.batch_id}`,
        );
      }
    }
    return [...map.entries()].map(([id, label]) => ({ id, label }));
  }, [packages]);

  const eligibleChildPackages = useMemo(() => {
    const allowedStatuses = new Set<PackageStatus>(["PACKED", "IN_CUSTODY"]);
    const allowedTypes: Set<PackageType> =
      packTarget === "MASTER_CARTON"
        ? new Set(["INNER_BOX"])
        : packTarget === "PALLET"
          ? includeLooseBoxesInPallet
            ? new Set(["MASTER_CARTON", "INNER_BOX"])
            : new Set(["MASTER_CARTON"])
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
  }, [includeLooseBoxesInPallet, packBatchFilter, packTarget, packages]);

  // Enforce same-batch selection visually when packing Inner Boxes into a Master Carton
  const lockedCartonBatchId = useMemo(() => {
    if (packTarget !== "MASTER_CARTON" || selectedChildIds.length === 0) return null;
    const first = packages.find((p) => p.id === selectedChildIds[0]);
    return first?.batch_id ?? null;
  }, [packTarget, packages, selectedChildIds]);

  const dispatchablePackages = useMemo(() => {
    const set = new Set<string>();
    for (const p of packages) {
      if (
        p.parent_package_id === null &&
        p.package_type !== "CONTAINER" &&
        (p.status === "PACKED" || p.status === "IN_CUSTODY")
      ) {
        set.add(p.id);
      }
    }
    return set;
  }, [packages]);

  const validSelectedDispatchIds = useMemo(
    () => selectedDispatchIds.filter((id) => dispatchablePackages.has(id)),
    [dispatchablePackages, selectedDispatchIds],
  );

  function toggleChildSelection(id: string) {
    setSelectedChildIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function toggleDispatchSelection(id: string) {
    setSelectedDispatchIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function toggleExpandRow(pkg: PackageItem) {
    if (expandedIds[pkg.id]) {
      setExpandedIds((prev) => ({ ...prev, [pkg.id]: false }));
      return;
    }
    if (childrenCache[pkg.id]) {
      setExpandedIds((prev) => ({ ...prev, [pkg.id]: true }));
      return;
    }
    setLoadingExpandId(pkg.id);
    setFeedback(null);
    try {
      const detail = await apiRequest<PackageDetailItem>(`/api/v1/packages/${pkg.id}`, {
        onCompanySuspended: notifyCompanySuspended,
      });
      setChildrenCache((prev) => ({ ...prev, [pkg.id]: detail.children }));
      setExpandedIds((prev) => ({ ...prev, [pkg.id]: true }));
    } catch (err) {
      setFeedback(extractProblemFeedback(err));
    } finally {
      setLoadingExpandId(null);
    }
  }

  async function handleQuickBatchPack(ev: FormEvent) {
    ev.preventDefault();
    if (!unitBatchId) return;
    setPacking(true);
    setFeedback(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<PackBatchResponse>("/api/v1/packages/pack-batch", {
        method: "POST",
        body: {
          batch_id: unitBatchId,
          total_units: qtyPackAll ? null : Number(qtyTotalUnits),
          units_per_inner_box: Number(qtyUnitsPerBox),
          inner_boxes_per_master_carton:
            qtyBoxesPerCarton.trim() && Number(qtyBoxesPerCarton) > 0
              ? Number(qtyBoxesPerCarton)
              : null,
        },
        onCompanySuspended: notifyCompanySuspended,
      });
      const boxSummary = `${res.inner_boxes.length} Inner Box(es)`;
      const ctnSummary =
        res.master_cartons.length > 0
          ? ` and ${res.master_cartons.length} Master Carton(s)`
          : "";
      setSuccessMsg(`Packed ${res.packed_units} loose unit(s) into ${boxSummary}${ctnSummary}.`);
      await Promise.all([loadPackages(), loadLooseUnits()]);
    } catch (err) {
      setFeedback(extractProblemFeedback(err));
    } finally {
      setPacking(false);
    }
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
      await Promise.all([loadPackages(), loadLooseUnits()]);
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
      setSuccessMsg(
        `Unpacked ${pkg.package_code}; its direct contents are now top-level and ready to repack.`,
      );
      if (detailPkg?.id === pkg.id) setDetailPkg(null);
      await Promise.all([loadPackages(), loadLooseUnits()]);
    } catch (err) {
      setFeedback(extractProblemFeedback(err));
    } finally {
      setUnpackingId(null);
    }
  }

  function goToContainerDispatch(packageIds: string[]) {
    const base = isManufacturer ? "/manufacturer/shipments" : "/custody/dispatch";
    const params = new URLSearchParams({ dispatch: "container" });
    if (packageIds.length > 0) {
      params.set("pkgs", packageIds.join(","));
    }
    navigate(`${base}?${params.toString()}`);
  }

  const quantityPreview = useMemo(() => {
    const avail = looseUnits.length;
    const total = qtyPackAll ? avail : Math.min(avail, Math.max(0, Number(qtyTotalUnits) || 0));
    const perBox = Math.max(1, Number(qtyUnitsPerBox) || 1);
    const boxesPerCarton =
      qtyBoxesPerCarton.trim() && Number(qtyBoxesPerCarton) > 0
        ? Number(qtyBoxesPerCarton)
        : 0;
    if (total <= 0) return null;
    const boxCount = Math.ceil(total / perBox);
    const cartonCount = boxesPerCarton > 0 ? Math.ceil(boxCount / boxesPerCarton) : 0;
    return { total, boxCount, cartonCount };
  }, [looseUnits.length, qtyBoxesPerCarton, qtyPackAll, qtyTotalUnits, qtyUnitsPerBox]);

  function renderPackageRow(row: PackageItem, isNestedChild = false) {
    const canSelectForDispatch =
      !isNestedChild && canDispatch && dispatchablePackages.has(row.id);
    const isExpandable =
      !isNestedChild && row.package_type !== "INNER_BOX" && row.children_count > 0;
    const isExpanded = Boolean(expandedIds[row.id]);
    const children = childrenCache[row.id] ?? [];

    return (
      <Fragment key={row.id}>
        <tr style={isNestedChild ? { background: "var(--panel-2)" } : undefined}>
          <td>
            {canSelectForDispatch ? (
              <input
                type="checkbox"
                aria-label={`Select ${row.package_code} for dispatch`}
                checked={validSelectedDispatchIds.includes(row.id)}
                onChange={() => toggleDispatchSelection(row.id)}
              />
            ) : null}
          </td>
          <td>
            <div style={{ display: "flex", alignItems: "center", gap: 6, paddingLeft: isNestedChild ? 18 : 0 }}>
              {isExpandable && (
                <button
                  type="button"
                  className="btn btn-line btn-sm"
                  style={{ padding: "2px 6px", minWidth: 26 }}
                  onClick={() => void toggleExpandRow(row)}
                  disabled={loadingExpandId === row.id}
                  title={isExpanded ? "Collapse contents" : "Expand contents"}
                >
                  {loadingExpandId === row.id ? "…" : isExpanded ? "▾" : "▸"}
                </button>
              )}
              <div>
                <div className="mono">
                  <strong>{row.package_code}</strong>
                </div>
                {row.parent_package_id && !isNestedChild && (
                  <div className="muted mono" style={{ fontSize: 12 }}>
                    Inside {row.parent_package_code ?? "parent package"}
                  </div>
                )}
              </div>
            </div>
          </td>
          <td>
            <Badge tone="info">{PACKAGE_TYPE_LABELS[row.package_type]}</Badge>
          </td>
          <td>
            {row.product_name ? (
              <div>
                <div>{row.product_name}</div>
                <div className="muted mono" style={{ fontSize: 12 }}>
                  {row.batch_number ?? "—"}
                </div>
              </div>
            ) : (
              <span className="muted">Mixed Manifest</span>
            )}
          </td>
          <td>
            <div className="mono">
              {row.unit_count} unit(s)
              {row.package_type !== "INNER_BOX" && (
                <div className="muted" style={{ fontSize: 12 }}>
                  {row.children_count} child pkg(s)
                </div>
              )}
            </div>
          </td>
          <td>
            <Badge tone={PACKAGE_STATUS_TONE[row.status]} dot>
              {row.status}
            </Badge>
          </td>
          <td>{formatUtcTimestamp(row.created_at)}</td>
          <td>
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
                    title="Dissolve this wrapper and release its contents back to top-level"
                  >
                    {unpackingId === row.id ? "Unpacking..." : "Unpack"}
                  </Button>
                )}
            </div>
          </td>
        </tr>
        {isExpanded && children.map((child) => renderPackageRow(child, true))}
      </Fragment>
    );
  }

  return (
    <PortalLayout
      title="Cartons & Packages"
      crumb={`${TIER_LABELS[companyType]} / Cartons & Packages`}
    >
      <div className="page-head">
        <div>
          <h1>Cartons &amp; Hierarchical Packages</h1>
          <p>
            Follow the flow: <strong>1. Units → Inner Box</strong> →{" "}
            <strong>2. Boxes → Master Carton</strong> (same batch) →{" "}
            <strong>3. Cartons → Pallet</strong> (optional, mixed) →{" "}
            <strong>4. Load Container Truck</strong>.
          </p>
        </div>
        <div className="row-actions">
          {canDispatch && validSelectedDispatchIds.length > 0 && (
            <Button
              variant="gold"
              onClick={() => goToContainerDispatch(validSelectedDispatchIds)}
            >
              Dispatch Selected ({validSelectedDispatchIds.length}) in Truck →
            </Button>
          )}
          {canOperate && (
            <Button
              variant={showPackPanel ? "line" : "pri"}
              onClick={() => {
                setShowPackPanel((prev) => !prev);
                setSelectedChildIds([]);
              }}
            >
              {showPackPanel ? "Hide Pack Builder" : "+ Pack Units / Cartons"}
            </Button>
          )}
        </div>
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

      <div className="grid g-4 mb-20">
        <KPICard
          label="Inner Boxes (BOX)"
          value={activeCounts.INNER_BOX}
          active={typeFilter === "INNER_BOX"}
          hint={typeFilter === "INNER_BOX" ? "Clear filter ×" : "Filter boxes →"}
          onClick={() => togglePackageTypeCard("INNER_BOX")}
        />
        <KPICard
          label="Master Cartons (CTN)"
          value={activeCounts.MASTER_CARTON}
          accent="green"
          active={typeFilter === "MASTER_CARTON"}
          hint={typeFilter === "MASTER_CARTON" ? "Clear filter ×" : "Filter cartons →"}
          onClick={() => togglePackageTypeCard("MASTER_CARTON")}
        />
        <KPICard
          label="Pallets (PLT)"
          value={activeCounts.PALLET}
          active={typeFilter === "PALLET"}
          hint={typeFilter === "PALLET" ? "Clear filter ×" : "Filter pallets →"}
          onClick={() => togglePackageTypeCard("PALLET")}
        />
        <KPICard
          label="Container Trucks (TRK)"
          value={activeCounts.CONTAINER}
          active={typeFilter === "CONTAINER"}
          hint={typeFilter === "CONTAINER" ? "Clear filter ×" : "Filter trucks →"}
          onClick={() => togglePackageTypeCard("CONTAINER")}
        />
      </div>

      {showPackPanel && canOperate && (
        <Card className="mb-20">
          <div className="page-head" style={{ marginBottom: 12 }}>
            <div>
              <h3>Guided Packing Builder</h3>
              <p className="muted">
                Inner Boxes &amp; Master Cartons hold <strong>one Product &amp; one Batch</strong>.
                Pallets &amp; Trucks can mix multiple products and batches.
              </p>
            </div>
          </div>

          <div className="row-actions mb-16" style={{ flexWrap: "wrap" }}>
            <Button
              size="sm"
              variant={packTarget === "INNER_BOX" ? "pri" : "line"}
              onClick={() => {
                setPackTarget("INNER_BOX");
                setSelectedChildIds([]);
              }}
            >
              1. Units → Inner Box
            </Button>
            <Button
              size="sm"
              variant={packTarget === "MASTER_CARTON" ? "pri" : "line"}
              onClick={() => {
                setPackTarget("MASTER_CARTON");
                setSelectedChildIds([]);
              }}
            >
              2. Inner Boxes → Master Carton
            </Button>
            <Button
              size="sm"
              variant={packTarget === "PALLET" ? "pri" : "line"}
              onClick={() => {
                setPackTarget("PALLET");
                setSelectedChildIds([]);
              }}
            >
              3. Cartons → Pallet (Mixed)
            </Button>
            {canDispatch && (
              <Button
                size="sm"
                variant="line"
                onClick={() => goToContainerDispatch(validSelectedDispatchIds)}
              >
                4. Load Truck &amp; Dispatch →
              </Button>
            )}
          </div>

          {packTarget === "INNER_BOX" && (
            <div>
              <div className="row-actions mb-12">
                <Button
                  size="sm"
                  variant={unitPackMode === "quantity" ? "pri" : "line"}
                  onClick={() => setUnitPackMode("quantity")}
                >
                  Quick Pack by Quantity (Recommended)
                </Button>
                <Button
                  size="sm"
                  variant={unitPackMode === "manual" ? "pri" : "line"}
                  onClick={() => {
                    setUnitPackMode("manual");
                    setSelectedChildIds([]);
                  }}
                >
                  Pick Individual Loose Units
                </Button>
              </div>

              <div className="field mb-12">
                <label htmlFor="pack-unit-batch">Source Product &amp; Batch</label>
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

              {unitBatchId && (
                <p className="muted mb-12" style={{ fontSize: 13 }}>
                  Loose unpacked units available in this batch:{" "}
                  <strong>{loadingUnits ? "Checking..." : looseUnits.length}</strong>
                  {!loadingUnits && hasMoreLooseUnits ? "+" : ""}
                </p>
              )}

              {unitPackMode === "quantity" ? (
                <form onSubmit={handleQuickBatchPack}>
                  <div className="form-grid mb-12">
                    <div className="field">
                      <label htmlFor="qty-total">Units to Pack</label>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                          <input
                            type="checkbox"
                            checked={qtyPackAll}
                            onChange={(e) => setQtyPackAll(e.target.checked)}
                          />
                          All loose ({looseUnits.length}
                          {hasMoreLooseUnits ? "+" : ""})
                        </label>
                        {!qtyPackAll && (
                          <input
                            id="qty-total"
                            type="number"
                            min={1}
                            max={hasMoreLooseUnits ? 5000 : Math.max(1, looseUnits.length)}
                            value={qtyTotalUnits}
                            onChange={(e) => setQtyTotalUnits(e.target.value)}
                            required
                          />
                        )}
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor="qty-per-box">Units per Inner Box</label>
                      <input
                        id="qty-per-box"
                        type="number"
                        min={1}
                        max={5000}
                        value={qtyUnitsPerBox}
                        onChange={(e) => setQtyUnitsPerBox(e.target.value)}
                        required
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="qty-per-carton">
                        Inner Boxes per Master Carton (Optional)
                      </label>
                      <input
                        id="qty-per-carton"
                        type="number"
                        min={1}
                        max={1000}
                        placeholder="Blank = Boxes only"
                        value={qtyBoxesPerCarton}
                        onChange={(e) => setQtyBoxesPerCarton(e.target.value)}
                      />
                    </div>
                  </div>

                  {quantityPreview && (
                    <p className="muted mb-12" style={{ fontSize: 13 }}>
                      Preview: Packs <strong>{quantityPreview.total}</strong> loose unit(s) into{" "}
                      <strong>{quantityPreview.boxCount}</strong> Inner Box(es)
                      {quantityPreview.cartonCount > 0
                        ? ` and ${quantityPreview.cartonCount} Master Carton(s)`
                        : ""}.
                    </p>
                  )}

                  <Button
                    type="submit"
                    variant="pri"
                    disabled={packing || !unitBatchId || looseUnits.length === 0}
                  >
                    {packing ? "Packing..." : "Pack Loose Units Now"}
                  </Button>
                </form>
              ) : (
                <form onSubmit={handlePackSubmit}>
                  {loadingUnits ? (
                    <p className="muted">Loading loose unpacked units...</p>
                  ) : looseUnits.length === 0 ? (
                    <p className="muted">
                      No loose unpacked units left in this batch. All units are already packed or
                      dispatched.
                    </p>
                  ) : (
                    <div
                      className="mb-16"
                      style={{
                        maxHeight: 240,
                        overflowY: "auto",
                        border: "1px solid var(--ln)",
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
                          Select All Loose ({looseUnits.length})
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
                      {looseUnits.map((u, idx) => (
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
                          <span className="muted" style={{ minWidth: 32 }}>
                            #{idx + 1}
                          </span>
                          <span className="mono">{u.id.slice(0, 8)}…</span>
                          <Badge tone="neutral">{u.status}</Badge>
                        </label>
                      ))}
                    </div>
                  )}
                  <Button
                    type="submit"
                    variant="pri"
                    disabled={packing || selectedChildIds.length === 0}
                  >
                    {packing
                      ? "Packing..."
                      : `Pack ${selectedChildIds.length} Loose Unit(s) into Inner Box`}
                  </Button>
                </form>
              )}
            </div>
          )}

          {packTarget !== "INNER_BOX" && (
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
                      <option value="">All Batches (select one batch below)</option>
                      {availableCartonBatches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {packTarget === "PALLET" && (
                <div className="mb-12">
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={includeLooseBoxesInPallet}
                      onChange={(e) => {
                        setIncludeLooseBoxesInPallet(e.target.checked);
                        setSelectedChildIds([]);
                      }}
                    />
                    Also show loose Inner Boxes (normally pack Inner Boxes into a Master Carton first)
                  </label>
                </div>
              )}

              <div className="mb-16">
                {eligibleChildPackages.length === 0 ? (
                  <p className="muted">
                    No eligible top-level{" "}
                    {packTarget === "MASTER_CARTON"
                      ? "Inner Boxes"
                      : includeLooseBoxesInPallet
                        ? "Master Cartons or Inner Boxes"
                        : "Master Cartons"}{" "}
                    available to pack.
                  </p>
                ) : (
                  <div
                    style={{
                      maxHeight: 240,
                      overflowY: "auto",
                      border: "1px solid var(--ln)",
                      borderRadius: 8,
                      padding: 10,
                    }}
                  >
                    <div className="row-actions mb-8">
                      <Button
                        type="button"
                        size="sm"
                        variant="line"
                        onClick={() => {
                          if (packTarget === "MASTER_CARTON") {
                            const targetBatch =
                              lockedCartonBatchId ??
                              packBatchFilter ??
                              eligibleChildPackages[0]?.batch_id ??
                              "";
                            setSelectedChildIds(
                              eligibleChildPackages
                                .filter((p) => p.batch_id === targetBatch)
                                .map((p) => p.id),
                            );
                          } else {
                            setSelectedChildIds(eligibleChildPackages.map((p) => p.id));
                          }
                        }}
                      >
                        Select All Matching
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
                    {eligibleChildPackages.map((p) => {
                      const batchLockedOut =
                        packTarget === "MASTER_CARTON" &&
                        lockedCartonBatchId !== null &&
                        p.batch_id !== lockedCartonBatchId;
                      return (
                        <label
                          key={p.id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 10,
                            padding: "4px 0",
                            fontSize: 13,
                            opacity: batchLockedOut ? 0.5 : 1,
                          }}
                        >
                          <input
                            type="checkbox"
                            disabled={batchLockedOut}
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
                          {batchLockedOut && (
                            <span className="muted" style={{ fontSize: 12 }}>
                              (Different batch)
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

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
          )}
        </Card>
      )}

      <Card className="mb-16">
        <div className="filter-bar" style={{ marginBottom: 0, alignItems: "end" }}>
          <div className="field">
            <label htmlFor="pkg-type-filter">Package Level</label>
            <select
              id="pkg-type-filter"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as PackageType | "")}
            >
              <option value="">All Levels</option>
              <option value="MASTER_CARTON">Master Carton (CTN)</option>
              <option value="PALLET">Pallet (PLT)</option>
              <option value="INNER_BOX">Inner Box (BOX)</option>
              <option value="CONTAINER">Container Truck (TRK)</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="pkg-status-filter">Status</label>
            <select
              id="pkg-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusViewFilter)}
            >
              <option value="READY">Ready to Pack / Ship (PACKED &amp; IN_CUSTODY)</option>
              <option value="">All Statuses</option>
              <option value="PACKED">PACKED</option>
              <option value="IN_CUSTODY">IN_CUSTODY</option>
              <option value="IN_TRANSIT">IN_TRANSIT</option>
              <option value="AT_RETAILER">AT_RETAILER</option>
              <option value="UNPACKED">UNPACKED</option>
            </select>
          </div>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              fontSize: 13,
              paddingBottom: 8,
            }}
          >
            <input
              type="checkbox"
              checked={topLevelOnly}
              onChange={(e) => setTopLevelOnly(e.target.checked)}
            />
            Top-Level Tree View (hide nested boxes)
          </label>
          <Button variant="line" onClick={() => void loadPackages()} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </Button>
        </div>
      </Card>

      <Card flush>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th style={{ width: 32 }} />
                <th>Package Code</th>
                <th>Level</th>
                <th>Product / Batch</th>
                <th>Contents</th>
                <th>Status</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visiblePackages.length === 0 ? (
                <tr>
                  <td colSpan={8} className="muted" style={{ textAlign: "center", padding: 24 }}>
                    {loading
                      ? "Loading packages..."
                      : "No matching packages found. Use + Pack Units / Cartons above or switch filters."}
                  </td>
                </tr>
              ) : (
                visiblePackages.map((row) => renderPackageRow(row, false))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {detailPkg && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Package detail"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailPkg(null);
          }}
        >
          <div
            className="modal-card"
            style={{ maxWidth: 680, maxHeight: "90vh", overflowY: "auto" }}
          >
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
                <Button
                  variant="line"
                  size="sm"
                  className="btn-close-x"
                  aria-label="Close"
                  onClick={() => setDetailPkg(null)}
                >
                  ✕
                </Button>
              </div>
            </div>

            <div className="grid g-2 mb-16">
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
                    maxHeight: 220,
                    overflowY: "auto",
                    border: "1px solid var(--ln, #e2e8f0)",
                    borderRadius: 8,
                    padding: 10,
                  }}
                >
                  {detailPkg.children.map((child) => (
                    <div
                      key={child.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        padding: "6px 0",
                        fontSize: 13,
                        borderBottom: "1px solid var(--ln, #f1f5f9)",
                      }}
                    >
                      <div>
                        <span className="mono">
                          <strong>{child.package_code}</strong>
                        </span>{" "}
                        <Badge tone="info">{PACKAGE_TYPE_LABELS[child.package_type]}</Badge>
                        {child.product_name && (
                          <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>
                            {child.product_name} ({child.batch_number ?? "—"})
                          </span>
                        )}
                      </div>
                      <div className="row-actions">
                        <span className="muted">{child.unit_count} units</span>
                        <Button
                          variant="line"
                          size="sm"
                          onClick={() => void handleInspect(child)}
                        >
                          Inspect
                        </Button>
                      </div>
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
                    border: "1px solid var(--ln, #e2e8f0)",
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
