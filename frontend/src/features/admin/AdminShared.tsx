import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Badge,
  Button,
  Callout,
  Combobox,
  ReasonModal,
  UnitDetailCard,
  type BadgeTone,
} from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { extractProblemFeedback } from "../../lib/formErrors";
import { shortHash } from "../../lib/fraudDisplay";
import type {
  AdminCompanyBrandSummary,
  AdminUnitDetailItem,
  PartnerLinkStatus,
  UnitDetailItem,
} from "../../lib/types";

export const PARTNER_LINK_TONES: Record<PartnerLinkStatus, BadgeTone> = {
  ACTIVE: "ok",
  PENDING_APPROVAL: "warn",
  SUSPENDED: "bad",
  REJECTED: "bad",
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(val: string): boolean {
  return UUID_PATTERN.test(val.trim());
}

export function IdChip({
  id,
  label,
}: {
  id: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable in non-HTTPS test contexts
    }
  }

  return (
    <span className="id-chip" title={id}>
      {label ? <span>{label}:</span> : null}
      <span>{shortHash(id)}</span>
      <button type="button" onClick={() => void handleCopy()} aria-label={`Copy ${id}`}>
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}

export function LinkedBrandsBadges({
  brands,
  emptyLabel = "Unlinked",
}: {
  brands?: AdminCompanyBrandSummary[];
  emptyLabel?: string;
}) {
  if (!brands || brands.length === 0) {
    return (
      <span className="muted" style={{ fontSize: 12 }}>
        {emptyLabel}
      </span>
    );
  }
  const visible = brands.slice(0, 2);
  const extra = brands.length - visible.length;
  return (
    <div className="row-actions" style={{ gap: 4 }}>
      {visible.map((b) => (
        <Link
          key={b.link_id}
          to={`/admin/companies/${b.brand_company_id}`}
          style={{ textDecoration: "none" }}
          title={`${b.brand_name} (${b.status})`}
        >
          <Badge tone={PARTNER_LINK_TONES[b.status]}>
            {b.brand_name}
            {b.status !== "ACTIVE" ? ` · ${b.status}` : ""}
          </Badge>
        </Link>
      ))}
      {extra > 0 && (
        <Badge tone="neutral" >
          +{extra} more
        </Badge>
      )}
    </div>
  );
}

export function ModalDialog({
  title,
  subtitle,
  size = "md",
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  size?: "md" | "lg";
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`modal-card ${size === "lg" ? "modal-lg" : ""}`.trim()}>
        <div className="modal-head">
          <div>
            <h3>{title}</h3>
            {subtitle && (
              <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
                {subtitle}
              </p>
            )}
          </div>
          <Button
            variant="line"
            size="sm"
            className="btn-close-x"
            aria-label="Close"
            onClick={onClose}
          >
            ✕
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

export interface PickerOption {
  id: string;
  label: string;
}

export function EntityPicker({
  id,
  label,
  valueId,
  options,
  onChangeId,
  placeholder,
  required,
  disabled,
  emptyMessage,
}: {
  id: string;
  label: ReactNode;
  valueId: string;
  options: PickerOption[];
  onChangeId: (id: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  emptyMessage?: string;
}) {
  const [text, setText] = useState("");

  const labelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of options) {
      map.set(opt.id, opt.label);
    }
    return map;
  }, [options]);

  const idByLabel = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of options) {
      map.set(opt.label.toLowerCase(), opt.id);
    }
    return map;
  }, [options]);

  useEffect(() => {
    if (!valueId) {
      setText("");
      return;
    }
    const matched = labelById.get(valueId);
    if (matched) {
      setText(matched);
    } else {
      setText(valueId);
    }
  }, [labelById, valueId]);

  const optionLabels = useMemo(() => options.map((o) => o.label), [options]);

  return (
    <Combobox
      id={id}
      label={label}
      value={text}
      options={optionLabels}
      placeholder={placeholder}
      required={required}
      disabled={disabled}
      emptyMessage={emptyMessage ?? "No matching records"}
      onChange={(nextText) => {
        setText(nextText);
        const trimmed = nextText.trim();
        if (!trimmed) {
          onChangeId("");
          return;
        }
        const matchedId = idByLabel.get(trimmed.toLowerCase());
        if (matchedId) {
          onChangeId(matchedId);
        } else if (isUuid(trimmed)) {
          onChangeId(trimmed);
        } else {
          onChangeId("");
        }
      }}
      onSelectOption={(chosenLabel) => {
        setText(chosenLabel);
        const matchedId = idByLabel.get(chosenLabel.toLowerCase());
        if (matchedId) onChangeId(matchedId);
      }}
    />
  );
}

export function UnitInspectorModal({
  unitId,
  companyId,
  canRevoke = false,
  onClose,
  onRevoked,
}: {
  unitId: string;
  companyId?: string;
  canRevoke?: boolean;
  onClose: () => void;
  onRevoked?: () => void;
}) {
  const [unit, setUnit] = useState<(UnitDetailItem & Partial<AdminUnitDetailItem>) | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);

  const loadUnit = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const path = companyId
        ? `/api/v1/admin/companies/${companyId}/units/${unitId}`
        : `/api/v1/admin/units/${unitId}`;
      const res = await apiRequest<AdminUnitDetailItem>(path);
      setUnit(res);
    } catch (err) {
      setErrorMsg(extractProblemFeedback(err).banner);
    } finally {
      setLoading(false);
    }
  }, [companyId, unitId]);

  useEffect(() => {
    void loadUnit();
  }, [loadUnit]);

  async function confirmEmergencyRevoke(reason: string) {
    if (!unit) return;
    const targetCompanyId = companyId ?? unit.brand_company_id;
    if (!targetCompanyId) {
      throw new Error("Missing brand company context for revocation.");
    }
    await apiRequest(`/api/v1/admin/companies/${targetCompanyId}/units/${unit.id}/revoke`, {
      method: "POST",
      body: { reason },
    });
    setRevokeOpen(false);
    await loadUnit();
    onRevoked?.();
  }

  return (
    <ModalDialog
      title="QR Unit Inspection"
      subtitle={unit ? `${unit.product_name ?? "Serialized Unit"} · ${unit.id}` : unitId}
      size="lg"
      onClose={onClose}
    >
      {errorMsg && (
        <Callout title="Lookup Failed" tone="bad">
          <p>{errorMsg}</p>
        </Callout>
      )}
      {loading ? (
        <p className="muted">Loading unit lifecycle...</p>
      ) : unit ? (
        <>
          {(unit.brand_name || unit.product_name || unit.current_holder_name) && (
            <div className="stat-pills mb-16">
              {unit.brand_name && (
                <span className="stat-pill">
                  Brand: <strong>{unit.brand_name}</strong>
                </span>
              )}
              {unit.product_name && (
                <span className="stat-pill">
                  Product:{" "}
                  <strong>
                    {unit.product_name} {unit.product_sku ? `(${unit.product_sku})` : ""}
                  </strong>
                </span>
              )}
              {unit.batch_number && (
                <span className="stat-pill">
                  Batch: <strong>{unit.batch_number}</strong>
                </span>
              )}
              {unit.current_holder_name && (
                <span className="stat-pill">
                  Current Holder: <strong>{unit.current_holder_name}</strong>
                </span>
              )}
            </div>
          )}
          <UnitDetailCard
            unit={unit}
            canRevoke={canRevoke}
            onRevoke={() => setRevokeOpen(true)}
          />
        </>
      ) : null}

      {revokeOpen && unit && (
        <ReasonModal
          title={`Emergency Unit Revoke`}
          description={`Immediately marks unit ${shortHash(unit.id)} REVOKED across verification and custody inventory.`}
          confirmLabel="Confirm Emergency Revoke"
          confirmVariant="danger"
          onCancel={() => setRevokeOpen(false)}
          onConfirm={confirmEmergencyRevoke}
        />
      )}
    </ModalDialog>
  );
}
