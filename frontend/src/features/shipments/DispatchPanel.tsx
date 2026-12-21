import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Callout, Card } from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { ApiProblemError } from "../../lib/errors";
import { TIER_LABELS, type CompanyType } from "../../lib/format";
import { extractProblemFeedback, type FormFeedback } from "../../lib/formErrors";
import type {
  BatchItem,
  DispatchContainerResponse,
  InventorySummaryItem,
  PackageItem,
  PageResponse,
  PartnerLinkItem,
  ProductItem,
  ShipmentDetailRecord,
} from "../../lib/types";
import { ScannerInput } from "../scanner/ScannerInput";

interface ReceiverOption {
  id: string;
  name: string;
  type: CompanyType;
  brandId: string;
  city: string | null;
  state: string | null;
}

function formatReceiverLabel(r: ReceiverOption): string {
  const location = [r.city, r.state].filter(Boolean).join(", ");
  return `${r.name} (${TIER_LABELS[r.type]}${location ? ` · ${location}` : ""})`;
}

export interface DispatchPanelProps {
  companyType: CompanyType;
  initialMode?: "batch" | "qr" | "container";
  initialPackageIds?: string[];
  onDispatched: (shipment: ShipmentDetailRecord) => Promise<void>;
  onContainerDispatched?: (res: DispatchContainerResponse) => Promise<void>;
  onCompanySuspended: (error: ApiProblemError) => void;
  onClose?: () => void;
}

const TIER_RANK: Record<CompanyType, number> = {
  MANUFACTURER: 1,
  DISTRIBUTOR: 2,
  SUPPLIER: 3,
  DEALER: 4,
  RETAILER: 5,
};

interface ContainerStopDraft {
  receiverId: string;
}

export function DispatchPanel({
  companyType,
  initialMode,
  initialPackageIds,
  onDispatched,
  onContainerDispatched,
  onCompanySuspended,
  onClose,
}: DispatchPanelProps) {
  const isManufacturer = companyType === "MANUFACTURER";
  const [receivers, setReceivers] = useState<ReceiverOption[]>([]);
  const [mfrBatches, setMfrBatches] = useState<BatchItem[]>([]);
  const [productsById, setProductsById] = useState<Map<string, ProductItem>>(new Map());
  const [holderSummary, setHolderSummary] = useState<InventorySummaryItem[]>([]);
  const [heldPackages, setHeldPackages] = useState<PackageItem[]>([]);

  const [mode, setMode] = useState<"batch" | "qr" | "container">(initialMode ?? "batch");
  const userSelectedModeRef = useRef(Boolean(initialMode) || Boolean(initialPackageIds?.length));
  const [receiverId, setReceiverId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [count, setCount] = useState("10");
  const [qrCodes, setQrCodes] = useState<string[]>([]);

  // Container Truck state: Step 1 (loaded packages) -> Step 2 (1 or more delivery stops)
  const [loadedPackageIds, setLoadedPackageIds] = useState<string[]>(initialPackageIds ?? []);
  const [multiStopEnabled, setMultiStopEnabled] = useState(false);
  const [containerStops, setContainerStops] = useState<ContainerStopDraft[]>([{ receiverId: "" }]);
  const [stopByPkgId, setStopByPkgId] = useState<Record<string, number>>({});
  const [pkgSearch, setPkgSearch] = useState("");
  const [pkgBatchFilter, setPkgBatchFilter] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<FormFeedback | null>(null);
  const [brandBlockedMsg, setBrandBlockedMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const partnerRes = await apiRequest<PageResponse<PartnerLinkItem>>(
          "/api/v1/partners?status=ACTIVE&limit=100",
          { onCompanySuspended },
        );
        const myRank = TIER_RANK[companyType];
        const downstreamMap = new Map<string, ReceiverOption>();
        for (const link of partnerRes.items) {
          if (TIER_RANK[link.partner.type] > myRank && link.partner.status === "ACTIVE") {
            downstreamMap.set(link.partner.id, {
              id: link.partner.id,
              name: link.partner.name,
              type: link.partner.type,
              brandId: link.brand_company_id,
              city: link.partner.city,
              state: link.partner.state,
            });
          }
        }
        const receiverList = [...downstreamMap.values()];

        if (isManufacturer) {
          const [prodRes, batRes] = await Promise.all([
            apiRequest<PageResponse<ProductItem>>("/api/v1/products?limit=100", {
              onCompanySuspended,
            }),
            apiRequest<PageResponse<BatchItem>>("/api/v1/batches?limit=100", {
              onCompanySuspended,
            }),
          ]);
          if (!active) return;
          setProductsById(new Map(prodRes.items.map((p) => [p.id, p])));
          const activeBatches = batRes.items.filter(
            (b) => !b.revoked_at && b.generated_units > 0,
          );
          setMfrBatches(activeBatches);
          if (activeBatches[0]) setBatchId(activeBatches[0].id);
        } else {
          const invRes = await apiRequest<PageResponse<InventorySummaryItem>>(
            "/api/v1/inventory/summary?limit=100",
            { onCompanySuspended },
          );
          if (!active) return;
          const avail = invRes.items.filter((row) => row.available_qty > 0);
          setHolderSummary(avail);
          if (avail[0]) setBatchId(avail[0].batch_id);
        }

        if (active) {
          setReceivers(receiverList);
          if (receiverList[0]) {
            setReceiverId(receiverList[0].id);
            setContainerStops((prev) =>
              prev.map((s, idx) =>
                idx === 0 && !s.receiverId ? { ...s, receiverId: receiverList[0]!.id } : s,
              ),
            );
          }
        }

        const pkgRes = await apiRequest<PackageItem[]>("/api/v1/packages?limit=200", {
          onCompanySuspended,
        }).catch(() => [] as PackageItem[]);
        if (active) {
          const readyPkgs = pkgRes.filter(
            (p) =>
              p.parent_package_id === null &&
              p.package_type !== "CONTAINER" &&
              (p.status === "PACKED" || p.status === "IN_CUSTODY"),
          );
          setHeldPackages(readyPkgs);
          if (readyPkgs.length > 0 && !userSelectedModeRef.current) {
            setMode("container");
          }
          const readyIdSet = new Set(readyPkgs.map((p) => p.id));
          setLoadedPackageIds((prev) => prev.filter((id) => readyIdSet.has(id)));
          setStopByPkgId((prev) => {
            const next: Record<string, number> = {};
            for (const [pid, idx] of Object.entries(prev)) {
              if (readyIdSet.has(pid)) next[pid] = idx;
            }
            return next;
          });
        }
      } catch (err) {
        if (active) setFeedback(extractProblemFeedback(err));
      }
    })();
    return () => {
      active = false;
    };
  }, [companyType, isManufacturer, onCompanySuspended]);

  const pkgById = useMemo(() => new Map(heldPackages.map((p) => [p.id, p])), [heldPackages]);

  const loadedSet = useMemo(() => new Set(loadedPackageIds), [loadedPackageIds]);

  const effectiveStops = useMemo(() => {
    return containerStops.map((stop, idx) => {
      const packageIds = !multiStopEnabled
        ? idx === 0
          ? loadedPackageIds
          : []
        : loadedPackageIds.filter((pid) => (stopByPkgId[pid] ?? 0) === idx);
      return { receiverId: stop.receiverId, packageIds };
    });
  }, [containerStops, loadedPackageIds, multiStopEnabled, stopByPkgId]);

  const unassignedLoadedPkgIds = useMemo(() => {
    if (!multiStopEnabled) return [];
    return loadedPackageIds.filter((pid) => {
      const idx = stopByPkgId[pid];
      return idx === undefined || idx < 0 || idx >= containerStops.length;
    });
  }, [containerStops.length, loadedPackageIds, multiStopEnabled, stopByPkgId]);

  const receiverCountInStops = useMemo(() => {
    const counts = new Map<string, number>();
    for (const stop of containerStops) {
      if (stop.receiverId) {
        counts.set(stop.receiverId, (counts.get(stop.receiverId) ?? 0) + 1);
      }
    }
    return counts;
  }, [containerStops]);

  const availablePkgGroups = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of heldPackages) {
      const key = p.batch_id ?? "__MIXED__";
      if (!map.has(key)) {
        map.set(
          key,
          p.batch_id
            ? `${p.product_name ?? "Product"} — ${p.batch_number ?? p.batch_id}`
            : "Mixed / Pallets",
        );
      }
    }
    return [...map.entries()].map(([id, label]) => ({ id, label }));
  }, [heldPackages]);

  const filteredHeldPackages = useMemo(() => {
    const q = pkgSearch.trim().toLowerCase();
    return heldPackages.filter((pkg) => {
      if (pkgBatchFilter) {
        const key = pkg.batch_id ?? "__MIXED__";
        if (key !== pkgBatchFilter) return false;
      }
      if (!q) return true;
      return (
        pkg.package_code.toLowerCase().includes(q) ||
        (pkg.product_name ?? "").toLowerCase().includes(q) ||
        (pkg.batch_number ?? "").toLowerCase().includes(q) ||
        pkg.package_type.toLowerCase().includes(q)
      );
    });
  }, [heldPackages, pkgBatchFilter, pkgSearch]);

  const containerManifestTotals = useMemo(() => {
    let totalPackages = 0;
    let totalUnits = 0;
    const perStop = effectiveStops.map((stop, idx) => {
      const units = stop.packageIds.reduce(
        (sum, pid) => sum + (pkgById.get(pid)?.unit_count ?? 0),
        0,
      );
      const codes = stop.packageIds
        .map((pid) => pkgById.get(pid)?.package_code)
        .filter((code): code is string => Boolean(code));
      totalPackages += stop.packageIds.length;
      totalUnits += units;
      const receiver = receivers.find((r) => r.id === stop.receiverId);
      const receiverName = receiver ? formatReceiverLabel(receiver) : "Select receiver";
      return { idx, receiverName, pkgCount: stop.packageIds.length, units, codes };
    });
    return { totalPackages, totalUnits, perStop };
  }, [effectiveStops, pkgById, receivers]);

  const loadedTotalUnits = useMemo(
    () => loadedPackageIds.reduce((sum, pid) => sum + (pkgById.get(pid)?.unit_count ?? 0), 0),
    [loadedPackageIds, pkgById],
  );

  const containerDisabledReason = useMemo(() => {
    if (heldPackages.length === 0) return "No held packages available to load.";
    if (loadedPackageIds.length === 0) {
      return "Step 1: Select at least 1 carton, box, or pallet to load onto the truck.";
    }
    if (unassignedLoadedPkgIds.length > 0) {
      return `Step 2: Assign the remaining ${unassignedLoadedPkgIds.length} loaded package(s) to a delivery stop.`;
    }
    const missingReceiverIdx = effectiveStops.findIndex((s) => !s.receiverId);
    if (missingReceiverIdx >= 0) {
      return `Step 2: Choose a downstream receiver for Stop #${missingReceiverIdx + 1}.`;
    }
    const emptyStopIdx = effectiveStops.findIndex((s) => s.packageIds.length === 0);
    if (emptyStopIdx >= 0) {
      return `Step 2: Stop #${emptyStopIdx + 1} has 0 packages — assign packages or remove that stop.`;
    }
    return null;
  }, [effectiveStops, heldPackages.length, loadedPackageIds.length, unassignedLoadedPkgIds.length]);

  function selectMode(nextMode: "batch" | "qr" | "container") {
    userSelectedModeRef.current = true;
    setMode(nextMode);
  }

  function toggleLoadedPackage(pkgId: string) {
    setLoadedPackageIds((prev) => {
      if (prev.includes(pkgId)) {
        setStopByPkgId((map) => {
          if (!(pkgId in map)) return map;
          const next = { ...map };
          delete next[pkgId];
          return next;
        });
        return prev.filter((id) => id !== pkgId);
      }
      if (!multiStopEnabled || containerStops.length === 1) {
        setStopByPkgId((map) => ({ ...map, [pkgId]: 0 }));
      }
      return [...prev, pkgId];
    });
  }

  function selectAllFilteredPackages() {
    const filteredIds = filteredHeldPackages.map((p) => p.id);
    if (filteredIds.length === 0) return;
    setLoadedPackageIds((prev) => [...new Set([...prev, ...filteredIds])]);
    if (!multiStopEnabled || containerStops.length === 1) {
      setStopByPkgId((prev) => {
        const next = { ...prev };
        for (const id of filteredIds) {
          if (next[id] === undefined) next[id] = 0;
        }
        return next;
      });
    }
  }

  function clearLoadedPackages() {
    setLoadedPackageIds([]);
    setStopByPkgId({});
  }

  function enableMultiStopMode() {
    setMultiStopEnabled(true);
    setStopByPkgId((prev) => {
      const next = { ...prev };
      for (const pid of loadedPackageIds) {
        if (next[pid] === undefined) next[pid] = 0;
      }
      return next;
    });
    if (containerStops.length < 2 && receivers.length > 1) {
      const used = new Set(containerStops.map((s) => s.receiverId).filter(Boolean));
      const second = receivers.find((r) => !used.has(r.id)) ?? receivers[0];
      setContainerStops((prev) => [...prev, { receiverId: second?.id ?? "" }]);
    }
  }

  function switchToSingleStopMode() {
    setMultiStopEnabled(false);
    setContainerStops((prev) => [{ receiverId: prev[0]?.receiverId ?? receivers[0]?.id ?? "" }]);
    setStopByPkgId(() => {
      const next: Record<string, number> = {};
      for (const pid of loadedPackageIds) next[pid] = 0;
      return next;
    });
  }

  function addDeliveryStop() {
    setMultiStopEnabled(true);
    setContainerStops((prev) => {
      const used = new Set(prev.map((s) => s.receiverId).filter(Boolean));
      const nextReceiver = receivers.find((r) => !used.has(r.id)) ?? receivers[0];
      return [...prev, { receiverId: nextReceiver?.id ?? "" }];
    });
  }

  function removeDeliveryStop(stopIdx: number) {
    if (containerStops.length <= 1) return;
    setContainerStops((prev) => prev.filter((_, idx) => idx !== stopIdx));
    setStopByPkgId((prev) => {
      const next: Record<string, number> = {};
      for (const [pid, idx] of Object.entries(prev)) {
        if (idx === stopIdx) {
          // Leave package unassigned so user explicitly picks or removes
          next[pid] = -1;
        } else if (idx > stopIdx) {
          next[pid] = idx - 1;
        } else {
          next[pid] = idx;
        }
      }
      return next;
    });
    if (containerStops.length - 1 === 1) {
      setMultiStopEnabled(false);
    }
  }

  function assignPackageToStop(pkgId: string, stopIdx: number) {
    setStopByPkgId((prev) => ({ ...prev, [pkgId]: stopIdx }));
  }

  function assignAllUnassignedToStop(stopIdx: number) {
    setStopByPkgId((prev) => {
      const next = { ...prev };
      for (const pid of loadedPackageIds) {
        const cur = next[pid];
        if (cur === undefined || cur < 0 || cur >= containerStops.length) {
          next[pid] = stopIdx;
        }
      }
      return next;
    });
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    setBrandBlockedMsg(null);

    if (mode === "container") {
      try {
        const res = await apiRequest<DispatchContainerResponse>(
          "/api/v1/packages/dispatch-container",
          {
            method: "POST",
            body: {
              shipments: effectiveStops.map((s) => ({
                receiver_company_id: s.receiverId,
                package_ids: s.packageIds,
                unit_ids: [],
              })),
            },
            onCompanySuspended,
            onBrandLinkBlocked: (err) => setBrandBlockedMsg(err.message),
          },
        );
        setLoadedPackageIds([]);
        setStopByPkgId({});
        setMultiStopEnabled(false);
        setContainerStops([{ receiverId: receivers[0]?.id ?? "" }]);
        if (onContainerDispatched) {
          await onContainerDispatched(res);
        }
      } catch (err) {
        setFeedback(extractProblemFeedback(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const body =
      mode === "batch"
        ? {
            receiver_company_id: receiverId,
            batch_id: batchId,
            count: Number(count),
          }
        : {
            receiver_company_id: receiverId,
            qr_codes: qrCodes,
          };

    try {
      const created = await apiRequest<ShipmentDetailRecord>("/api/v1/shipments", {
        method: "POST",
        body,
        onCompanySuspended,
        onBrandLinkBlocked: (err) => setBrandBlockedMsg(err.message),
      });
      setQrCodes([]);
      await onDispatched(created);
    } catch (err) {
      if (err instanceof ApiProblemError && err.code === "UNITS_NOT_AVAILABLE") {
        const idxs = err.problem.unavailable ?? [];
        setFeedback({
          banner: `${err.message} Problem code index(es): [${idxs.join(", ")}]`,
          fields: {},
        });
      } else if (
        err instanceof ApiProblemError &&
        err.code === "INSUFFICIENT_UNITS" &&
        err.problem.available !== undefined
      ) {
        setFeedback({
          banner: `${err.message} Available in batch: ${err.problem.available}.`,
          fields: { count: `Only ${err.problem.available} unit(s) available.` },
        });
      } else {
        setFeedback(extractProblemFeedback(err));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card className="mb-16">
      <div className="page-head" style={{ marginBottom: 12 }}>
        <div>
          <h3>Dispatch Downstream Shipment</h3>
          <p className="muted">
            Transfer held/manufactured stock strictly downstream to an active authorized partner.
          </p>
        </div>
        {onClose && (
          <Button variant="line" size="sm" onClick={onClose}>
            Close Dispatch Form
          </Button>
        )}
      </div>

      {brandBlockedMsg && (
        <Callout title="Brand Authorization Blocked" tone="bad">
          <p>{brandBlockedMsg}</p>
        </Callout>
      )}
      {feedback && (
        <Callout title="Dispatch Rejected" tone="bad">
          <p>{feedback.banner}</p>
        </Callout>
      )}

      <div className="row-actions mb-16">
        <Button
          type="button"
          variant={mode === "batch" ? "pri" : "line"}
          size="sm"
          onClick={() => selectMode("batch")}
        >
          By Batch &amp; Quantity
        </Button>
        <Button
          type="button"
          variant={mode === "qr" ? "pri" : "line"}
          size="sm"
          onClick={() => selectMode("qr")}
        >
          By Scanned QR Codes
        </Button>
        <Button
          type="button"
          variant={mode === "container" ? "pri" : "line"}
          size="sm"
          onClick={() => selectMode("container")}
        >
          {heldPackages.length > 0
            ? `Container Truck (Cartons / Pallets) · ${heldPackages.length} ready`
            : "Container Truck (Cartons / Pallets)"}
        </Button>
      </div>

      <form onSubmit={handleSubmit}>
        {mode !== "container" && (
          <div className="form-grid">
            <div className="field">
              <label htmlFor="disp-receiver">
                Downstream Receiver <span className="req">*</span>
              </label>
              <select
                id="disp-receiver"
                value={receiverId}
                onChange={(e) => setReceiverId(e.target.value)}
                required
              >
                <option value="">Select Active Partner...</option>
                {receivers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {formatReceiverLabel(r)}
                  </option>
                ))}
              </select>
            </div>

            {mode === "batch" && (
              <>
                <div className="field">
                  <label htmlFor="disp-batch">
                    Source Batch <span className="req">*</span>
                  </label>
                  <select
                    id="disp-batch"
                    value={batchId}
                    onChange={(e) => setBatchId(e.target.value)}
                    required
                  >
                    <option value="">Select Batch...</option>
                    {isManufacturer
                      ? mfrBatches.map((b) => {
                          const prod = productsById.get(b.product_id);
                          return (
                            <option key={b.id} value={b.id}>
                              {b.batch_number} — {prod?.sku ?? b.product_id} (reserved:{" "}
                              {b.generated_units})
                            </option>
                          );
                        })
                      : holderSummary.map((row) => (
                          <option key={row.batch_id} value={row.batch_id}>
                            {row.batch_number} — {row.product_sku} ({row.available_qty} avail, exp{" "}
                            {row.exp_date})
                          </option>
                        ))}
                  </select>
                </div>
                <div className={`field ${feedback?.fields.count ? "has-error" : ""}`}>
                  <label htmlFor="disp-count">
                    Quantity (Units) <span className="req">*</span>
                  </label>
                  <input
                    id="disp-count"
                    type="number"
                    min={1}
                    max={5000}
                    value={count}
                    onChange={(e) => setCount(e.target.value)}
                    required
                  />
                  {feedback?.fields.count && (
                    <span className="field-error">{feedback.fields.count}</span>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {mode === "container" && (
          <div className="mb-16">
            <p className="muted mb-12" style={{ fontSize: 13 }}>
              First load Cartons (<code>CTN</code>), Pallets (<code>PLT</code>), or Inner Boxes (
              <code>BOX</code>) onto the Container Truck (<code>TRK</code>), then assign a
              downstream partner (or split across multiple stops).
            </p>
            {heldPackages.length === 0 ? (
              <Callout title="No Held Packages Available" tone="warn">
                <p>
                  No top-level Cartons, Pallets, or Inner Boxes are currently packed and available
                  to load. Auto-pack during Batch QR generation or pack items in{" "}
                  <strong>Cartons &amp; Packages</strong>.
                </p>
              </Callout>
            ) : (
              <>
                <div
                  className="mb-12"
                  style={{
                    border: "1px solid var(--ln, #e2e8f0)",
                    borderRadius: 8,
                    padding: 12,
                    background: "var(--panel-2, #f8fafc)",
                  }}
                >
                  <div className="flex-between mb-8" style={{ flexWrap: "wrap", gap: 8 }}>
                    <div>
                      <strong>1. Load Cartons / Pallets onto Truck</strong>
                      <div className="muted" style={{ fontSize: 12 }}>
                        Select the packed packages physically going into this container truck.
                      </div>
                    </div>
                    <div className="row-actions">
                      <Badge tone={loadedPackageIds.length > 0 ? "ok" : "neutral"}>
                        {loadedPackageIds.length} / {heldPackages.length} loaded · {loadedTotalUnits} units
                      </Badge>
                      {filteredHeldPackages.length > 0 && (
                        <Button
                          type="button"
                          variant="line"
                          size="sm"
                          onClick={selectAllFilteredPackages}
                        >
                          Select Filtered ({filteredHeldPackages.length})
                        </Button>
                      )}
                      {loadedPackageIds.length > 0 && (
                        <Button
                          type="button"
                          variant="line"
                          size="sm"
                          onClick={clearLoadedPackages}
                        >
                          Clear Loaded
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="form-grid mb-12" style={{ alignItems: "end" }}>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label htmlFor="disp-pkg-search">Search Available Cartons / Pallets</label>
                      <input
                        id="disp-pkg-search"
                        value={pkgSearch}
                        onChange={(e) => setPkgSearch(e.target.value)}
                        placeholder="Filter by CTN code, product name, or batch..."
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label htmlFor="disp-pkg-batch">Filter by Product / Batch</label>
                      <select
                        id="disp-pkg-batch"
                        value={pkgBatchFilter}
                        onChange={(e) => setPkgBatchFilter(e.target.value)}
                      >
                        <option value="">All Products &amp; Batches ({heldPackages.length})</option>
                        {availablePkgGroups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div style={{ maxHeight: 220, overflowY: "auto" }}>
                    {filteredHeldPackages.length === 0 ? (
                      <p className="muted" style={{ fontSize: 13, margin: 0 }}>
                        No packages match the current filter.
                      </p>
                    ) : (
                      filteredHeldPackages.map((pkg) => {
                        const checked = loadedSet.has(pkg.id);
                        return (
                          <label
                            key={pkg.id}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              padding: "5px 4px",
                              fontSize: 13,
                              cursor: "pointer",
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleLoadedPackage(pkg.id)}
                            />
                            <span className="mono">
                              <strong>{pkg.package_code}</strong>
                            </span>
                            <Badge tone="info">{pkg.package_type.replace("_", " ")}</Badge>
                            <span>
                              {pkg.product_name ?? "Mixed"} ({pkg.batch_number ?? "—"}) ·{" "}
                              {pkg.unit_count} units
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>

                <div
                  className="mb-12"
                  style={{
                    border: "1px solid var(--ln, #e2e8f0)",
                    borderRadius: 8,
                    padding: 12,
                  }}
                >
                  <div className="flex-between mb-8" style={{ flexWrap: "wrap", gap: 8 }}>
                    <div>
                      <strong>2. Assign Destination Partner(s)</strong>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {multiStopEnabled
                          ? "Each delivery stop becomes a separate shipment inside this container truck."
                          : "Send the whole truckload to one partner, or split it across multiple stops."}
                      </div>
                    </div>
                    <div className="row-actions">
                      {receivers.length > 1 && !multiStopEnabled && (
                        <Button
                          type="button"
                          variant="line"
                          size="sm"
                          onClick={enableMultiStopMode}
                        >
                          + Split Across Multiple Stops
                        </Button>
                      )}
                      {multiStopEnabled && (
                        <>
                          <Button
                            type="button"
                            variant="line"
                            size="sm"
                            onClick={addDeliveryStop}
                          >
                            + Add Delivery Stop
                          </Button>
                          <Button
                            type="button"
                            variant="line"
                            size="sm"
                            onClick={switchToSingleStopMode}
                          >
                            Use Single Receiver
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {receivers.length === 0 ? (
                    <p className="muted" style={{ fontSize: 13, margin: 0 }}>
                      No active downstream partners found. Add or activate partners first.
                    </p>
                  ) : !multiStopEnabled ? (
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label htmlFor="stop-recv-0">
                        Downstream Receiver <span className="req">*</span>
                      </label>
                      <select
                        id="stop-recv-0"
                        value={containerStops[0]?.receiverId ?? ""}
                        onChange={(e) =>
                          setContainerStops([{ receiverId: e.target.value }])
                        }
                        required
                      >
                        <option value="">Select Active Partner...</option>
                        {receivers.map((r) => (
                          <option key={r.id} value={r.id}>
                            {formatReceiverLabel(r)}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <>
                      <div className="grid g-2 mb-12" style={{ gap: 10 }}>
                        {effectiveStops.map((stop, stopIdx) => {
                          const stopUnits = stop.packageIds.reduce(
                            (sum, pid) => sum + (pkgById.get(pid)?.unit_count ?? 0),
                            0,
                          );
                          const isDuplicateReceiver =
                            Boolean(stop.receiverId) &&
                            (receiverCountInStops.get(stop.receiverId) ?? 0) > 1;
                          return (
                            <div
                              key={stopIdx}
                              style={{
                                border: "1px solid var(--ln, #e2e8f0)",
                                borderRadius: 8,
                                padding: 10,
                                background: "var(--panel-2, #f8fafc)",
                              }}
                            >
                              <div className="flex-between mb-8" style={{ gap: 6 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                  <strong>Stop #{stopIdx + 1}</strong>
                                  <Badge tone={stop.packageIds.length > 0 ? "ok" : "warn"}>
                                    {stop.packageIds.length} pkg · {stopUnits} units
                                  </Badge>
                                  {isDuplicateReceiver && (
                                    <Badge tone="warn">Duplicate receiver</Badge>
                                  )}
                                </div>
                                <div className="row-actions">
                                  {unassignedLoadedPkgIds.length > 0 && (
                                    <Button
                                      type="button"
                                      variant="line"
                                      size="sm"
                                      onClick={() => assignAllUnassignedToStop(stopIdx)}
                                    >
                                      Assign Unassigned ({unassignedLoadedPkgIds.length})
                                    </Button>
                                  )}
                                  {containerStops.length > 1 && (
                                    <Button
                                      type="button"
                                      variant="line"
                                      size="sm"
                                      onClick={() => removeDeliveryStop(stopIdx)}
                                    >
                                      Remove Stop
                                    </Button>
                                  )}
                                </div>
                              </div>
                              <div className="field" style={{ marginBottom: 0 }}>
                                <label htmlFor={`stop-recv-${stopIdx}`}>
                                  Downstream Receiver <span className="req">*</span>
                                </label>
                                <select
                                  id={`stop-recv-${stopIdx}`}
                                  value={stop.receiverId}
                                  onChange={(e) =>
                                    setContainerStops((prev) =>
                                      prev.map((s, i) =>
                                        i === stopIdx ? { ...s, receiverId: e.target.value } : s,
                                      ),
                                    )
                                  }
                                  required
                                >
                                  <option value="">Select Active Partner...</option>
                                  {receivers.map((r) => (
                                    <option key={r.id} value={r.id}>
                                      {formatReceiverLabel(r)}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {loadedPackageIds.length === 0 ? (
                        <p className="muted" style={{ fontSize: 13, margin: 0 }}>
                          Load packages in Step 1 above, then assign each package to Stop #1, #2, etc.
                        </p>
                      ) : (
                        <div>
                          <div className="muted mb-8" style={{ fontSize: 12 }}>
                            Assign each loaded package to its destination stop:
                          </div>
                          <div style={{ maxHeight: 210, overflowY: "auto" }}>
                            {loadedPackageIds.map((pid) => {
                              const pkg = pkgById.get(pid);
                              if (!pkg) return null;
                              const assignedIdx = stopByPkgId[pid];
                              const validAssigned =
                                assignedIdx !== undefined &&
                                assignedIdx >= 0 &&
                                assignedIdx < containerStops.length
                                  ? String(assignedIdx)
                                  : "";
                              return (
                                <div
                                  key={pid}
                                  className="flex-between"
                                  style={{
                                    padding: "6px 0",
                                    borderBottom: "1px solid var(--ln, #e2e8f0)",
                                    gap: 8,
                                    flexWrap: "wrap",
                                  }}
                                >
                                  <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                                    <span className="mono">
                                      <strong>{pkg.package_code}</strong>
                                    </span>
                                    <Badge tone="info">{pkg.package_type.replace("_", " ")}</Badge>
                                    <span>
                                      {pkg.product_name ?? "Mixed"} ({pkg.unit_count} units)
                                    </span>
                                  </div>
                                  <select
                                    aria-label={`Assign ${pkg.package_code} to delivery stop`}
                                    className="input"
                                    value={validAssigned}
                                    onChange={(e) =>
                                      assignPackageToStop(pid, Number(e.target.value))
                                    }
                                    style={{ minWidth: "min(220px, 100%)", maxWidth: "100%", padding: "6px 10px" }}
                                  >
                                    <option value="" disabled>
                                      Choose Delivery Stop...
                                    </option>
                                    {containerStops.map((s, idx) => {
                                      const recv = receivers.find((r) => r.id === s.receiverId);
                                      return (
                                        <option key={idx} value={String(idx)}>
                                          Stop #{idx + 1} — {recv?.name ?? "Select receiver"}
                                        </option>
                                      );
                                    })}
                                  </select>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {containerManifestTotals.totalPackages > 0 && (
                  <Callout
                    title={`Truck Manifest: ${effectiveStops.length} Stop(s) · ${containerManifestTotals.totalPackages} Package(s) · ${containerManifestTotals.totalUnits} Total Units`}
                    tone="default"
                  >
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
                      {containerManifestTotals.perStop.map((s) => (
                        <li key={s.idx}>
                          <strong>Stop #{s.idx + 1}</strong> → {s.receiverName}: {s.pkgCount}{" "}
                          package(s), {s.units} unit(s)
                          {s.codes.length > 0 && (
                            <span className="mono muted"> ({s.codes.join(", ")})</span>
                          )}
                        </li>
                      ))}
                    </ul>
                    {heldPackages.length > loadedPackageIds.length && (
                      <p className="muted" style={{ marginTop: 6, fontSize: 12 }}>
                        {heldPackages.length - loadedPackageIds.length} held package(s) are not
                        loaded and will stay in your warehouse.
                      </p>
                    )}
                  </Callout>
                )}
              </>
            )}
          </div>
        )}

        {mode === "qr" && (
          <div className="mb-16">
            <ScannerInput
              id="disp-qr-scan"
              label="Scanned QR Units to Dispatch (max 5,000)"
              codes={qrCodes}
              onChange={setQrCodes}
            />
          </div>
        )}

        <div className="row-actions" style={{ alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <Button
            type="submit"
            variant="pri"
            disabled={
              submitting ||
              (mode === "container"
                ? containerDisabledReason !== null
                : !receiverId || (mode === "batch" ? !batchId : qrCodes.length === 0))
            }
          >
            {submitting
              ? "Loading & Dispatching..."
              : mode === "container"
                ? loadedPackageIds.length > 0
                  ? `Load & Dispatch Container Truck (${loadedPackageIds.length} pkg · ${loadedTotalUnits} units)`
                  : "Load & Dispatch Container Truck"
                : "Create Shipment"}
          </Button>
          {mode === "container" && containerDisabledReason && (
            <span className="muted" style={{ fontSize: 13 }}>
              {containerDisabledReason}
            </span>
          )}
        </div>
      </form>
    </Card>
  );
}
