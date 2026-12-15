import { useEffect, useState, type FormEvent } from "react";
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
}

export interface DispatchPanelProps {
  companyType: CompanyType;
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
  packageIds: string[];
}

export function DispatchPanel({
  companyType,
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

  const [mode, setMode] = useState<"batch" | "qr" | "container">("batch");
  const [receiverId, setReceiverId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [count, setCount] = useState("10");
  const [qrCodes, setQrCodes] = useState<string[]>([]);
  const [containerStops, setContainerStops] = useState<ContainerStopDraft[]>([
    { receiverId: "", packageIds: [] },
  ]);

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
            setContainerStops([{ receiverId: receiverList[0].id, packageIds: [] }]);
          }
        }

        const pkgRes = await apiRequest<PackageItem[]>("/api/v1/packages?limit=200", {
          onCompanySuspended,
        }).catch(() => [] as PackageItem[]);
        if (active) {
          setHeldPackages(
            pkgRes.filter(
              (p) =>
                p.parent_package_id === null &&
                p.package_type !== "CONTAINER" &&
                (p.status === "PACKED" || p.status === "IN_CUSTODY"),
            ),
          );
        }
      } catch (err) {
        if (active) setFeedback(extractProblemFeedback(err));
      }
    })();
    return () => {
      active = false;
    };
  }, [companyType, isManufacturer, onCompanySuspended]);

  function toggleStopPackage(stopIdx: number, pkgId: string) {
    setContainerStops((prev) =>
      prev.map((stop, idx) => {
        if (idx === stopIdx) {
          const exists = stop.packageIds.includes(pkgId);
          return {
            ...stop,
            packageIds: exists
              ? stop.packageIds.filter((id) => id !== pkgId)
              : [...stop.packageIds, pkgId],
          };
        }
        // Ensure a package is only assigned to one stop in the same container
        return {
          ...stop,
          packageIds: stop.packageIds.filter((id) => id !== pkgId),
        };
      }),
    );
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
              shipments: containerStops.map((s) => ({
                receiver_company_id: s.receiverId,
                package_ids: s.packageIds,
                unit_ids: [],
              })),
            },
            onCompanySuspended,
            onBrandLinkBlocked: (err) => setBrandBlockedMsg(err.message),
          },
        );
        setContainerStops([{ receiverId: receivers[0]?.id ?? "", packageIds: [] }]);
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
          variant={mode === "batch" ? "pri" : "line"}
          size="sm"
          onClick={() => setMode("batch")}
        >
          By Batch &amp; Quantity
        </Button>
        <Button variant={mode === "qr" ? "pri" : "line"} size="sm" onClick={() => setMode("qr")}>
          By Scanned QR Codes
        </Button>
        <Button
          variant={mode === "container" ? "pri" : "line"}
          size="sm"
          onClick={() => setMode("container")}
        >
          Container Truck (Cartons / Pallets)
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
                    {r.name} ({TIER_LABELS[r.type]})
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
              Load held Cartons (<code>CTN</code>), Pallets (<code>PLT</code>), or Inner Boxes (
              <code>BOX</code>) into a single Container Truck (<code>TRK</code>) for one or more
              downstream receivers.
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
                {containerStops.map((stop, stopIdx) => (
                  <div
                    key={stopIdx}
                    className="mb-12"
                    style={{
                      border: "1px solid var(--border, #e2e8f0)",
                      borderRadius: 8,
                      padding: 12,
                    }}
                  >
                    <div className="page-head" style={{ marginBottom: 8 }}>
                      <strong>Receiver Stop #{stopIdx + 1}</strong>
                      {containerStops.length > 1 && (
                        <Button
                          type="button"
                          variant="line"
                          size="sm"
                          onClick={() =>
                            setContainerStops((prev) => prev.filter((_, i) => i !== stopIdx))
                          }
                        >
                          Remove Stop
                        </Button>
                      )}
                    </div>
                    <div className="field mb-12">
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
                            {r.name} ({TIER_LABELS[r.type]})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div style={{ maxHeight: 180, overflowY: "auto" }}>
                      {heldPackages.map((pkg) => {
                        const checked = stop.packageIds.includes(pkg.id);
                        return (
                          <label
                            key={pkg.id}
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
                              checked={checked}
                              onChange={() => toggleStopPackage(stopIdx, pkg.id)}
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
                      })}
                    </div>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="line"
                  size="sm"
                  onClick={() =>
                    setContainerStops((prev) => [
                      ...prev,
                      { receiverId: receivers[0]?.id ?? "", packageIds: [] },
                    ])
                  }
                >
                  + Add Another Receiver Stop
                </Button>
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

        <Button
          type="submit"
          variant="pri"
          disabled={
            submitting ||
            (mode === "container"
              ? heldPackages.length === 0 ||
                containerStops.some((s) => !s.receiverId || s.packageIds.length === 0)
              : !receiverId || (mode === "batch" ? !batchId : qrCodes.length === 0))
          }
        >
          {submitting
            ? "Dispatching..."
            : mode === "container"
              ? "Dispatch Container Truck"
              : "Create Shipment"}
        </Button>
      </form>
    </Card>
  );
}
