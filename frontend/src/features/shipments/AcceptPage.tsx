import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Callout, Card, KPICard } from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { ApiProblemError } from "../../lib/errors";
import { TIER_LABELS, formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback, type FormFeedback } from "../../lib/formErrors";
import type {
  AcceptShipmentResponse,
  PackageScanAcceptResponse,
  ShipmentDetailRecord,
} from "../../lib/types";
import { useAuth } from "../auth/AuthContext";
import { PortalLayout } from "../portal/PortalLayout";
import { ScannerInput } from "../scanner/ScannerInput";
import {
  clearAcceptDraft,
  loadAcceptDraft,
  rotateDraftIdempotencyKey,
  saveAcceptDraft,
} from "../scanner/scanBuffer";

export function AcceptPage() {
  const { shipmentId = "" } = useParams();
  return <AcceptPageContent key={shipmentId} shipmentId={shipmentId} />;
}

function AcceptPageContent({ shipmentId }: { shipmentId: string }) {
  const { me, notifyCompanySuspended } = useAuth();
  const company = me?.active_company;
  const backRoute = company?.type === "RETAILER" ? "/retailer/shipments" : "/custody/shipments";

  const [initialDraft] = useState(() =>
    shipmentId ? loadAcceptDraft(shipmentId) : { codes: [], idempotencyKey: "" },
  );
  const [shipment, setShipment] = useState<ShipmentDetailRecord | null>(null);
  const [scannedCodes, setScannedCodes] = useState<string[]>(initialDraft.codes);
  const [idemKey, setIdemKey] = useState<string>(initialDraft.idempotencyKey);

  const [submitting, setSubmitting] = useState(false);
  const [missingCountPrompt, setMissingCountPrompt] = useState<number | null>(null);
  const [result, setResult] = useState<AcceptShipmentResponse | null>(null);
  const [pkgCode, setPkgCode] = useState("");
  const [pkgAccepting, setPkgAccepting] = useState(false);
  const [pkgResult, setPkgResult] = useState<PackageScanAcceptResponse | null>(null);
  const [feedback, setFeedback] = useState<FormFeedback | null>(null);
  const [brandBlockedMsg, setBrandBlockedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!shipmentId) return;
    let active = true;
    (async () => {
      try {
        const res = await apiRequest<ShipmentDetailRecord>(`/api/v1/shipments/${shipmentId}`, {
          onCompanySuspended: notifyCompanySuspended,
        });
        if (active) setShipment(res);
      } catch (err) {
        if (active) setFeedback(extractProblemFeedback(err));
      }
    })();
    return () => {
      active = false;
    };
  }, [notifyCompanySuspended, shipmentId]);

  function handleCodesChange(nextCodes: string[]) {
    setScannedCodes(nextCodes);
    setMissingCountPrompt(null);
    if (shipmentId) {
      saveAcceptDraft(shipmentId, { codes: nextCodes, idempotencyKey: idemKey });
    }
  }

  async function submitPackageScan() {
    if (!pkgCode.trim()) return;
    setPkgAccepting(true);
    setFeedback(null);
    setBrandBlockedMsg(null);
    try {
      const res = await apiRequest<PackageScanAcceptResponse>("/api/v1/packages/scan-accept", {
        method: "POST",
        body: { qr_code: pkgCode.trim() },
        onCompanySuspended: notifyCompanySuspended,
        onBrandLinkBlocked: (err) => setBrandBlockedMsg(err.message),
      });
      setPkgResult(res);
      setPkgCode("");
    } catch (err) {
      setFeedback(extractProblemFeedback(err));
    } finally {
      setPkgAccepting(false);
    }
  }

  async function submitAcceptance(confirmMissing: boolean) {
    if (!shipmentId) return;
    setSubmitting(true);
    setFeedback(null);
    setBrandBlockedMsg(null);

    const activeKey = idemKey || rotateDraftIdempotencyKey(shipmentId, scannedCodes).idempotencyKey;

    try {
      const res = await apiRequest<AcceptShipmentResponse>(
        `/api/v1/shipments/${shipmentId}/accept`,
        {
          method: "POST",
          idempotencyKey: activeKey,
          body: {
            qr_codes: scannedCodes,
            confirm_missing: confirmMissing,
          },
          onCompanySuspended: notifyCompanySuspended,
          onBrandLinkBlocked: (err) => setBrandBlockedMsg(err.message),
        },
      );
      clearAcceptDraft(shipmentId);
      setResult(res);
      setMissingCountPrompt(null);
    } catch (err) {
      // Rotate Idempotency-Key after any 4xx response so corrected resubmission uses a fresh key
      if (err instanceof ApiProblemError && err.status >= 400 && err.status < 500) {
        const rotated = rotateDraftIdempotencyKey(shipmentId, scannedCodes);
        setIdemKey(rotated.idempotencyKey);
        if (err.code === "MISSING_NOT_CONFIRMED") {
          setMissingCountPrompt(err.problem.missing_count ?? 1);
          return;
        }
      }
      setFeedback(extractProblemFeedback(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PortalLayout title="Accept Shipment" crumb="Custody / Accept Delivery">
      <div className="page-head">
        <div>
          <h1>Accept Incoming Shipment</h1>
          <p>
            Scan received QR labels before confirming delivery. Scans remain buffered locally in
            your browser session until submission succeeds.
          </p>
        </div>
        <Link to={backRoute} className="btn btn-line">
          Back to Shipments
        </Link>
      </div>

      {brandBlockedMsg && (
        <Callout title="Brand Authorization Blocked" tone="bad">
          <p>{brandBlockedMsg}</p>
        </Callout>
      )}
      {feedback && (
        <Callout title="Acceptance Error" tone="bad">
          <p>{feedback.banner}</p>
        </Callout>
      )}

      {shipment && (
        <Card className="mb-16">
          <div className="flex-between" style={{ flexWrap: "wrap", gap: 10 }}>
            <div>
              <h3>
                {shipment.brand.name} — from {shipment.sender.name} (
                {TIER_LABELS[shipment.sender.type]})
              </h3>
              <div className="muted mono" style={{ fontSize: 12 }}>
                Shipment {shipment.id} · Dispatched {formatUtcTimestamp(shipment.dispatched_at)}
              </div>
            </div>
            <div className="row-actions">
              <Badge tone={shipment.status === "DISPATCHED" ? "warn" : "ok"} dot>
                {shipment.status}
              </Badge>
              <span className="badge b-neutral mono">Expected: {shipment.expected_qty}</span>
            </div>
          </div>
        </Card>
      )}

      {pkgResult && (
        <Callout
          title={`Accepted ${pkgResult.package_type.replace("_", " ")} (${pkgResult.package_code})`}
          tone="ok"
        >
          <p>
            Accepted <strong>{pkgResult.accepted_units}</strong> unit(s) across{" "}
            <strong>{pkgResult.accepted_shipments.length}</strong> shipment(s).
            {pkgResult.skipped_other_receiver_units > 0 &&
              ` (${pkgResult.skipped_other_receiver_units} units for other receivers on this truck were left in transit.)`}
          </p>
        </Callout>
      )}

      {shipment && shipment.status !== "DISPATCHED" && !result && !pkgResult && (
        <Callout title="Shipment Already Finalized" tone="warn">
          <p>
            This shipment currently has status <strong>{shipment.status}</strong> and cannot be
            accepted again.
          </p>
        </Callout>
      )}

      {result ? (
        <Card>
          <Callout
            title={
              result.summary.missing === 0
                ? "Shipment Accepted Completely"
                : "Shipment Accepted with Discrepancy"
            }
            tone={result.summary.missing === 0 && result.summary.rejected === 0 ? "ok" : "warn"}
          >
            <p>
              Reconciliation saved atomically. Inventory has been updated for accepted units.
            </p>
          </Callout>

          <div className="grid g-3 mb-16">
            <KPICard
              label="Accepted"
              value={result.summary.accepted}
              accent="green"
              to={company?.type === "RETAILER" ? "/retailer/inventory" : "/custody/inventory"}
              hint="Inventory →"
            />
            <KPICard
              label="Marked Missing"
              value={result.summary.missing}
              accent="red"
              to={backRoute}
              hint="Shipments →"
            />
            <KPICard
              label="Rejected Scans"
              value={result.summary.rejected}
              accent="gold"
              to={result.rejected.length > 0 ? undefined : backRoute}
              onClick={
                result.rejected.length > 0
                  ? () =>
                      document
                        .getElementById("accept-rejected-scans")
                        ?.scrollIntoView?.({ behavior: "smooth", block: "start" })
                  : undefined
              }
              hint={result.rejected.length > 0 ? "View details ↓" : "Shipments →"}
            />
          </div>

          {result.rejected.length > 0 && (
            <div id="accept-rejected-scans" className="mb-16">
              <h4>Rejected Scans</h4>
              <ul>
                {result.rejected.map((rej) => (
                  <li key={`${rej.index}-${rej.reason}`} className="mono">
                    Scan #{rej.index + 1}: {rej.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Link to={backRoute} className="btn btn-pri">
            Return to Shipments
          </Link>
        </Card>
      ) : (
        <>
          <Card className="mb-16">
            <h3>Scan Container, Pallet, Master Carton, or Inner Box QR</h3>
            <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
              Scan a single packaging QR (`/p/...`) to accept all contained units assigned to your
              company in one step.
            </p>
            <div className="filter-bar" style={{ marginBottom: 0 }}>
              <div className="field" style={{ flex: 1, minWidth: "min(260px, 100%)" }}>
                <label htmlFor="pkg-qr-scan">Package / Container QR</label>
                <input
                  id="pkg-qr-scan"
                  value={pkgCode}
                  onChange={(e) => setPkgCode(e.target.value)}
                  placeholder="https://verify.productensure.com/p/1.token.sig"
                />
              </div>
              <Button
                variant="pri"
                disabled={pkgAccepting || !pkgCode.trim()}
                onClick={() => void submitPackageScan()}
              >
                {pkgAccepting ? "Accepting..." : "Accept Package"}
              </Button>
            </div>
          </Card>

          <Card>
            <ScannerInput
            id="accept-qr-scan"
            label={`Scan Received Labels (${scannedCodes.length} buffered / ${
              shipment?.expected_qty ?? "?"
            } expected)`}
            codes={scannedCodes}
            onChange={handleCodesChange}
            disabled={submitting || (shipment !== null && shipment.status !== "DISPATCHED")}
          />

          {missingCountPrompt !== null && (
            <div className="mt-24">
              <Callout title="Unscanned Units Detected" tone="warn">
                <p>
                  <strong>{missingCountPrompt}</strong> expected unit(s) were not scanned. If you
                  confirm now, those unscanned items will be marked <strong>MISSING</strong> and
                  held pending brand or admin resolution.
                </p>
                <div className="row-actions" style={{ marginTop: 10 }}>
                  <Button
                    variant="gold"
                    disabled={submitting}
                    onClick={() => void submitAcceptance(true)}
                  >
                    {submitting
                      ? "Submitting..."
                      : `Confirm & Accept With ${missingCountPrompt} Missing`}
                  </Button>
                  <Button variant="line" onClick={() => setMissingCountPrompt(null)}>
                    Keep Scanning
                  </Button>
                </div>
              </Callout>
            </div>
          )}

          <div className="row-actions mt-24">
            <Button
              variant="pri"
              disabled={submitting || (shipment !== null && shipment.status !== "DISPATCHED")}
              onClick={() => void submitAcceptance(false)}
            >
              {submitting ? "Reconciling..." : "Submit Acceptance"}
            </Button>
          </div>
          </Card>
        </>
      )}
    </PortalLayout>
  );
}
