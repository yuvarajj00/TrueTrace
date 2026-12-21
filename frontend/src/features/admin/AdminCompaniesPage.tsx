import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  DevInviteBanner,
  LocationFields,
  ReasonModal,
  type TableColumn,
} from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { TIER_LABELS, formatUtcTimestamp, type CompanyType } from "../../lib/format";
import { extractProblemFeedback, type FormFeedback } from "../../lib/formErrors";
import type {
  AdminCompanyItem,
  CategoryItem,
  CompanyRole,
  CompanyStatus,
  PageResponse,
  PartnerLinkStatus,
} from "../../lib/types";
import { useDebouncedValue } from "../../lib/useDebouncedValue";
import { useAuth } from "../auth/AuthContext";
import { AdminLayout } from "./AdminLayout";
import {
  EntityPicker,
  IdChip,
  LinkedBrandsBadges,
  ModalDialog,
  UnitInspectorModal,
} from "./AdminShared";

type StatusAction = { company: AdminCompanyItem; target: "SUSPENDED" | "ACTIVE" } | null;
type CompaniesTab = "ALL" | "BRANDS" | "DOWNSTREAM";

export function AdminCompaniesPage() {
  const { me } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const canMutate =
    me?.user.platform_role === "SUPER_ADMIN" || me?.user.platform_role === "PLATFORM_OPS";

  const initialTabParam = searchParams.get("tab");
  const initialTab: CompaniesTab =
    initialTabParam === "BRANDS" || initialTabParam === "DOWNSTREAM" ? initialTabParam : "ALL";

  const [tab, setTab] = useState<CompaniesTab>(initialTab);
  const [items, setItems] = useState<AdminCompanyItem[]>([]);
  const [brandOptions, setBrandOptions] = useState<AdminCompanyItem[]>([]);
  const [allCompanyOptions, setAllCompanyOptions] = useState<AdminCompanyItem[]>([]);
  const [categoryOptions, setCategoryOptions] = useState<CategoryItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [filterType, setFilterType] = useState<string>(searchParams.get("type") ?? "");
  const [filterStatus, setFilterStatus] = useState<string>(searchParams.get("status") ?? "");
  const [filterBrandId, setFilterBrandId] = useState<string>(searchParams.get("brand_id") ?? "");
  const [filterLinkStatus, setFilterLinkStatus] = useState<string>(
    searchParams.get("link_status") ?? "",
  );
  const [searchQ, setSearchQ] = useState<string>(searchParams.get("q") ?? "");
  const debouncedSearch = useDebouncedValue(searchQ, 300);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [devInviteUrl, setDevInviteUrl] = useState<string | null>(null);

  // Create Company modal
  const [showCreate, setShowCreate] = useState(
    () => canMutate && searchParams.get("create") === "1",
  );
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<CompanyType>(
    initialTab === "DOWNSTREAM" ? "RETAILER" : "MANUFACTURER",
  );
  const [newCategoryId, setNewCategoryId] = useState("");
  const [newCity, setNewCity] = useState("");
  const [newState, setNewState] = useState("");
  const [newCountry, setNewCountry] = useState("");
  const [newGstin, setNewGstin] = useState("");
  const [newAdminEmail, setNewAdminEmail] = useState("");
  const [newAdminPhone, setNewAdminPhone] = useState("");
  const [newReason, setNewReason] = useState("");
  const [createFeedback, setCreateFeedback] = useState<FormFeedback | null>(null);
  const [creating, setCreating] = useState(false);

  // Invite Member modal
  const [inviteTargetCompany, setInviteTargetCompany] = useState<AdminCompanyItem | null>(null);
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState<CompanyRole>("COMPANY_ADMIN");
  const [memberReason, setMemberReason] = useState("");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [invitingMember, setInvitingMember] = useState(false);

  // Clear Rejected Brand Link modal
  const [showClearRejected, setShowClearRejected] = useState(false);
  const [clearBrandId, setClearBrandId] = useState("");
  const [clearPartnerId, setClearPartnerId] = useState("");
  const [clearReason, setClearReason] = useState("");
  const [clearError, setClearError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  // Resolve Missing Found modal
  const [showResolveFound, setShowResolveFound] = useState(false);
  const [rfCompanyId, setRfCompanyId] = useState("");
  const [rfShipmentId, setRfShipmentId] = useState("");
  const [rfUnitId, setRfUnitId] = useState("");
  const [rfReason, setRfReason] = useState("");
  const [rfError, setRfError] = useState<string | null>(null);
  const [resolvingFound, setResolvingFound] = useState(false);

  // Unit Lookup prompt + modal
  const [unitPromptCompany, setUnitPromptCompany] = useState<AdminCompanyItem | null>(null);
  const [unitPromptInput, setUnitPromptInput] = useState("");
  const [activeInspectUnit, setActiveInspectUnit] = useState<{
    unitId: string;
    companyId: string;
  } | null>(null);

  const [statusModal, setStatusModal] = useState<StatusAction>(null);

  // Load reference options (brands, categories, recent companies for pickers)
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [brandsRes, allRes, catsRes] = await Promise.all([
          apiRequest<PageResponse<AdminCompanyItem>>(
            "/api/v1/admin/companies?type=MANUFACTURER&limit=100",
          ),
          apiRequest<PageResponse<AdminCompanyItem>>("/api/v1/admin/companies?limit=100"),
          apiRequest<PageResponse<CategoryItem>>(
            "/api/v1/admin/categories?is_active=true&limit=100",
          ),
        ]);
        if (!active) return;
        setBrandOptions(brandsRes.items);
        setAllCompanyOptions(allRes.items);
        setCategoryOptions(catsRes.items);
      } catch {
        // Supplemental picker options; never block directory table
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const loadCompanies = useCallback(
    async (cursor?: string) => {
      setErrorMsg(null);
      if (!cursor) setLoading(true);
      const params = new URLSearchParams({ limit: "25" });

      if (tab === "BRANDS") {
        params.set("type", "MANUFACTURER");
      } else if (tab === "DOWNSTREAM") {
        if (filterType && filterType !== "MANUFACTURER") {
          params.set("type", filterType);
        } else {
          params.set("downstream_only", "true");
        }
      } else if (filterType) {
        params.set("type", filterType);
      }

      if (filterStatus) params.set("status", filterStatus);
      if (debouncedSearch.trim()) params.set("q", debouncedSearch.trim());
      if (tab !== "BRANDS" && filterBrandId) {
        params.set("brand_company_id", filterBrandId);
      }
      if (tab !== "BRANDS" && filterLinkStatus) {
        params.set("link_status", filterLinkStatus);
      }
      if (cursor) params.set("cursor", cursor);

      try {
        const res = await apiRequest<PageResponse<AdminCompanyItem>>(
          `/api/v1/admin/companies?${params.toString()}`,
        );
        setItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.next_cursor);
      } catch (err) {
        setErrorMsg(extractProblemFeedback(err).banner);
      } finally {
        setLoading(false);
      }
    },
    [debouncedSearch, filterBrandId, filterLinkStatus, filterStatus, filterType, tab],
  );

  useEffect(() => {
    void loadCompanies();
  }, [loadCompanies]);

  function handleTabChange(nextTab: CompaniesTab) {
    setTab(nextTab);
    if (nextTab === "BRANDS") {
      setFilterType("");
      setFilterBrandId("");
      setFilterLinkStatus("");
    } else if (nextTab === "DOWNSTREAM" && filterType === "MANUFACTURER") {
      setFilterType("");
    }
    const nextParams = new URLSearchParams(searchParams);
    if (nextTab === "ALL") nextParams.delete("tab");
    else nextParams.set("tab", nextTab);
    setSearchParams(nextParams, { replace: true });
  }

  const brandPickerOptions = useMemo(
    () =>
      brandOptions.map((b) => ({
        id: b.id,
        label: [b.name, b.city, b.gstin].filter(Boolean).join(" · "),
      })),
    [brandOptions],
  );

  const partnerPickerOptions = useMemo(
    () =>
      allCompanyOptions
        .filter((c) => c.type !== "MANUFACTURER")
        .map((c) => ({
          id: c.id,
          label: `${c.name} (${TIER_LABELS[c.type]})`,
        })),
    [allCompanyOptions],
  );

  const anyCompanyPickerOptions = useMemo(
    () =>
      allCompanyOptions.map((c) => ({
        id: c.id,
        label: `${c.name} (${TIER_LABELS[c.type]})`,
      })),
    [allCompanyOptions],
  );

  async function handleCreateCompany(ev: FormEvent) {
    ev.preventDefault();
    setCreateFeedback(null);
    setSuccessMsg(null);

    const trimmedName = newName.trim();
    const trimmedEmail = newAdminEmail.trim();
    const trimmedPhone = newAdminPhone.trim();
    const trimmedGstin = newGstin.trim().toUpperCase();
    const trimmedReason = newReason.trim();

    const localFields: Record<string, string> = {};
    if (trimmedName.length < 2) {
      localFields.name = "Company name must be at least 2 characters.";
    }
    if (!trimmedEmail && !trimmedPhone) {
      localFields.admin_email = "Provide either an Initial Admin Email or Phone.";
      localFields.admin_phone = "Provide either an Initial Admin Email or Phone.";
    }
    if (trimmedPhone && !/^\+[1-9][0-9]{6,14}$/.test(trimmedPhone)) {
      localFields.admin_phone = "Use E.164 format starting with + (e.g. +919820001234).";
    }
    if (
      trimmedGstin &&
      !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(trimmedGstin)
    ) {
      localFields.gstin = "GSTIN must be 15 characters (e.g. 27ABCDE1234F1Z5).";
    }
    if (!trimmedReason) {
      localFields.reason = "Audit reason is required.";
    }
    if (Object.keys(localFields).length > 0) {
      const firstMsg = Object.values(localFields)[0] ?? "Please fix the highlighted fields.";
      setCreateFeedback({ banner: firstMsg, fields: localFields });
      return;
    }

    setCreating(true);
    try {
      const created = await apiRequest<AdminCompanyItem>("/api/v1/admin/companies", {
        method: "POST",
        body: {
          name: trimmedName,
          type: newType,
          primary_category_id: newCategoryId || null,
          city: newCity.trim() || null,
          state: newState.trim() || null,
          country: newCountry.trim() || null,
          gstin: trimmedGstin || null,
          admin_email: trimmedEmail || null,
          admin_phone: trimmedPhone || null,
          reason: trimmedReason,
        },
      });
      setSuccessMsg(`Created company "${created.name}" (${TIER_LABELS[created.type]}).`);
      setDevInviteUrl(created.dev_invite_url ?? null);
      setNewName("");
      setNewCategoryId("");
      setNewCity("");
      setNewState("");
      setNewCountry("");
      setNewGstin("");
      setNewAdminEmail("");
      setNewAdminPhone("");
      setNewReason("");
      setShowCreate(false);
      await loadCompanies();
    } catch (err) {
      setCreateFeedback(extractProblemFeedback(err));
    } finally {
      setCreating(false);
    }
  }

  async function handleInviteCompanyMember(ev: FormEvent) {
    ev.preventDefault();
    if (!inviteTargetCompany) return;
    setInvitingMember(true);
    setInviteError(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{ email: string; role: CompanyRole; dev_invite_url?: string }>(
        `/api/v1/admin/companies/${inviteTargetCompany.id}/members`,
        {
          method: "POST",
          body: {
            email: memberEmail.trim(),
            role: memberRole,
            reason: memberReason.trim(),
          },
        },
      );
      setSuccessMsg(`Invited ${res.email} (${res.role}) to "${inviteTargetCompany.name}".`);
      setDevInviteUrl(res.dev_invite_url ?? null);
      setInviteTargetCompany(null);
      setMemberEmail("");
      setMemberReason("");
    } catch (err) {
      setInviteError(extractProblemFeedback(err).banner);
    } finally {
      setInvitingMember(false);
    }
  }

  async function handleClearRejected(ev: FormEvent) {
    ev.preventDefault();
    if (!clearBrandId || !clearPartnerId) {
      setClearError("Please select both a Brand Manufacturer and a Partner Company.");
      return;
    }
    setClearing(true);
    setClearError(null);
    setSuccessMsg(null);
    try {
      await apiRequest(
        `/api/v1/admin/companies/${clearBrandId.trim()}/partners/${clearPartnerId.trim()}/clear-rejected`,
        {
          method: "POST",
          body: { reason: clearReason.trim() },
        },
      );
      setSuccessMsg("Cleared rejected partner brand link. The partner can be re-invited.");
      setClearPartnerId("");
      setClearReason("");
      setShowClearRejected(false);
      await loadCompanies();
    } catch (err) {
      setClearError(extractProblemFeedback(err).banner);
    } finally {
      setClearing(false);
    }
  }

  async function handleResolveFound(ev: FormEvent) {
    ev.preventDefault();
    if (!rfCompanyId) {
      setRfError("Please select a party company.");
      return;
    }
    setResolvingFound(true);
    setRfError(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{
        qr_unit_id: string;
        resolution: string;
        unit_status: string;
      }>(
        `/api/v1/admin/companies/${rfCompanyId.trim()}/shipments/${rfShipmentId.trim()}/items/${rfUnitId.trim()}/resolve-found`,
        {
          method: "POST",
          body: { reason: rfReason.trim() },
        },
      );
      setSuccessMsg(
        `Resolved missing unit ${res.qr_unit_id} as ${res.resolution} (${res.unit_status} at receiver).`,
      );
      setRfShipmentId("");
      setRfUnitId("");
      setRfReason("");
      setShowResolveFound(false);
    } catch (err) {
      setRfError(extractProblemFeedback(err).banner);
    } finally {
      setResolvingFound(false);
    }
  }

  async function confirmStatusChange(reason: string) {
    if (!statusModal) return;
    const action = statusModal.target === "SUSPENDED" ? "suspend" : "reactivate";
    const updated = await apiRequest<AdminCompanyItem>(
      `/api/v1/admin/companies/${statusModal.company.id}/${action}`,
      {
        method: "POST",
        body: { reason },
      },
    );
    setItems((prev) =>
      prev.map((row) => (row.id === updated.id ? { ...row, ...updated } : row)),
    );
    setSuccessMsg(`Company "${updated.name}" is now ${updated.status}.`);
    setStatusModal(null);
  }

  const columns: TableColumn<AdminCompanyItem>[] = [
    {
      key: "name",
      header: "Organization",
      render: (row) => (
        <div>
          <div style={{ marginBottom: 4 }}>
            <Link to={`/admin/companies/${row.id}`} className="table-link">
              {row.name}
            </Link>
          </div>
          <div className="row-actions" style={{ gap: 6 }}>
            <IdChip id={row.id} />
            {row.gstin && (
              <span className="mono muted" style={{ fontSize: 11 }}>
                GSTIN: {row.gstin}
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "type",
      header: "Tier",
      render: (row) => (
        <Badge tone={row.type === "MANUFACTURER" ? "gold" : "info"}>
          {TIER_LABELS[row.type]}
        </Badge>
      ),
    },
    {
      key: "network",
      header: tab === "BRANDS" ? "Downstream Network" : "Brand & Network",
      render: (row) =>
        row.type === "MANUFACTURER" ? (
          <Link to={`/admin/companies/${row.id}`} style={{ textDecoration: "none" }}>
            <div className="row-actions" style={{ gap: 6 }}>
              <Badge tone="info">{row.partner_link_count ?? 0} partners</Badge>
              <Badge tone="neutral">{row.member_count ?? 0} members</Badge>
            </div>
          </Link>
        ) : (
          <div>
            <LinkedBrandsBadges brands={row.linked_brands} />
            <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
              {row.member_count ?? 0} member{(row.member_count ?? 0) === 1 ? "" : "s"}
            </div>
          </div>
        ),
    },
    {
      key: "location",
      header: "Location",
      render: (row) => [row.city, row.state, row.country].filter(Boolean).join(", ") || "—",
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <Badge tone={row.status === "ACTIVE" ? "ok" : "bad"} dot>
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
      render: (row) => (
        <div className="row-actions">
          <Link to={`/admin/companies/${row.id}`} className="btn btn-sm btn-line">
            Open Dossier
          </Link>
          <Button
            variant="line"
            size="sm"
            onClick={() => {
              setUnitPromptCompany(row);
              setUnitPromptInput("");
            }}
          >
            Unit Lookup
          </Button>
          {canMutate && (
            <>
              <Button
                variant="line"
                size="sm"
                onClick={() => {
                  setInviteTargetCompany(row);
                  setMemberEmail("");
                  setMemberRole("COMPANY_ADMIN");
                  setMemberReason("");
                  setInviteError(null);
                }}
              >
                Invite
              </Button>
              {row.status === "ACTIVE" ? (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setStatusModal({ company: row, target: "SUSPENDED" })}
                >
                  Suspend
                </Button>
              ) : (
                <Button
                  variant="pri"
                  size="sm"
                  onClick={() => setStatusModal({ company: row, target: "ACTIVE" })}
                >
                  Reactivate
                </Button>
              )}
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <AdminLayout title="Companies & Network" crumb="Admin / Companies & Network">
      <div className="page-head">
        <div>
          <h1>Registered Companies</h1>
          <p>
            Inspect Brand Manufacturers and their authorized downstream Distributors, Suppliers,
            Dealers, and Retailers.
          </p>
        </div>
        {canMutate && (
          <div className="row-actions">
            <Button
              variant="line"
              onClick={() => {
                setRfError(null);
                setShowResolveFound(true);
              }}
            >
              Resolve Missing Found
            </Button>
            <Button
              variant="line"
              onClick={() => {
                setClearError(null);
                setShowClearRejected(true);
              }}
            >
              Clear Rejected Link
            </Button>
            <Button
              variant="pri"
              onClick={() => {
                setCreateFeedback(null);
                setNewType(tab === "DOWNSTREAM" ? "RETAILER" : "MANUFACTURER");
                setShowCreate(true);
              }}
            >
              + Create Company
            </Button>
          </div>
        )}
      </div>

      {errorMsg && (
        <Callout title="Request Error" tone="bad">
          <p>{errorMsg}</p>
        </Callout>
      )}
      {successMsg && (
        <Callout title="Success" tone="ok">
          <p>{successMsg}</p>
        </Callout>
      )}
      <DevInviteBanner
        inviteUrl={devInviteUrl}
        label="Dev Mode Invite Activation Link"
        onDismiss={() => setDevInviteUrl(null)}
      />

      <div className="tabs" role="tablist" aria-label="Organization scope">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "ALL"}
          className={`tab ${tab === "ALL" ? "active" : ""}`}
          onClick={() => handleTabChange("ALL")}
        >
          All Organizations
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "BRANDS"}
          className={`tab ${tab === "BRANDS" ? "active" : ""}`}
          onClick={() => handleTabChange("BRANDS")}
        >
          Brands (Manufacturers)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "DOWNSTREAM"}
          className={`tab ${tab === "DOWNSTREAM" ? "active" : ""}`}
          onClick={() => handleTabChange("DOWNSTREAM")}
        >
          Downstream Partners
        </button>
      </div>

      <Card flush>
        <div className="card-body">
          <div className="filter-bar">
            <div className="field" style={{ flex: 1, minWidth: "min(200px, 100%)" }}>
              <label htmlFor="flt-search">Search Name / GSTIN</label>
              <input
                id="flt-search"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search company name or GSTIN..."
              />
            </div>

            {tab !== "BRANDS" && (
              <div style={{ minWidth: "min(240px, 100%)" }}>
                <EntityPicker
                  id="flt-brand"
                  label="Filter by Parent Brand"
                  valueId={filterBrandId}
                  options={brandPickerOptions}
                  onChangeId={setFilterBrandId}
                  placeholder="All Brands..."
                />
              </div>
            )}

            {tab !== "BRANDS" && (
              <div className="field">
                <label htmlFor="flt-type">Tier</label>
                <select
                  id="flt-type"
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value)}
                >
                  <option value="">{tab === "DOWNSTREAM" ? "All Downstream Tiers" : "All Tiers"}</option>
                  {tab === "ALL" && <option value="MANUFACTURER">Manufacturer</option>}
                  <option value="DISTRIBUTOR">Distributor</option>
                  <option value="SUPPLIER">Supplier</option>
                  <option value="DEALER">Dealer</option>
                  <option value="RETAILER">Retailer</option>
                </select>
              </div>
            )}

            {tab !== "BRANDS" && (
              <div className="field">
                <label htmlFor="flt-link-status">Brand Link Status</label>
                <select
                  id="flt-link-status"
                  value={filterLinkStatus}
                  onChange={(e) => setFilterLinkStatus(e.target.value as PartnerLinkStatus | "")}
                >
                  <option value="">Any Link Status</option>
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
                  <option value="SUSPENDED">SUSPENDED</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
              </div>
            )}

            <div className="field">
              <label htmlFor="flt-status">Org Status</label>
              <select
                id="flt-status"
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as CompanyStatus | "")}
              >
                <option value="">All Statuses</option>
                <option value="ACTIVE">ACTIVE</option>
                <option value="SUSPENDED">SUSPENDED</option>
              </select>
            </div>
          </div>
        </div>
        <DataTable
          columns={columns}
          rows={items}
          rowKey={(row) => row.id}
          nextCursor={nextCursor}
          onLoadMore={(c) => void loadCompanies(c)}
          emptyText={loading ? "Loading organizations..." : "No companies match the active filters."}
        />
      </Card>

      {showCreate && canMutate && (
        <ModalDialog
          title="Create B2B Company & Initial Admin"
          subtitle="Onboard a Manufacturer or downstream organization and invite its first Company Admin."
          size="lg"
          onClose={() => setShowCreate(false)}
        >
          {createFeedback && (
            <Callout title="Creation Failed" tone="bad">
              <p>{createFeedback.banner}</p>
              {Object.keys(createFeedback.fields).length > 0 && (
                <ul style={{ margin: "6px 0 0 18px", padding: 0, fontSize: 12 }}>
                  {Object.entries(createFeedback.fields).map(([field, msg]) => (
                    <li key={field}>
                      <strong>{field}</strong>: {msg}
                    </li>
                  ))}
                </ul>
              )}
            </Callout>
          )}
          <form onSubmit={handleCreateCompany}>
            <div className="form-grid">
              <div className={`field ${createFeedback?.fields.name ? "has-error" : ""}`}>
                <label htmlFor="co-name">
                  Company Name <span className="req">*</span>
                </label>
                <input
                  id="co-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Acme Pharma Pvt Ltd"
                  required
                />
                {createFeedback?.fields.name && (
                  <span className="field-error">{createFeedback.fields.name}</span>
                )}
              </div>
              <div className="field">
                <label htmlFor="co-type">
                  Supply Chain Tier <span className="req">*</span>
                </label>
                <select
                  id="co-type"
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as CompanyType)}
                >
                  <option value="MANUFACTURER">Manufacturer (Brand Owner)</option>
                  <option value="DISTRIBUTOR">Distributor</option>
                  <option value="SUPPLIER">Supplier</option>
                  <option value="DEALER">Dealer</option>
                  <option value="RETAILER">Retailer</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="co-category">Primary Industry Category</label>
                <select
                  id="co-category"
                  value={newCategoryId}
                  onChange={(e) => setNewCategoryId(e.target.value)}
                >
                  <option value="">Optional — Select Category</option>
                  {categoryOptions.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className={`field ${createFeedback?.fields.gstin ? "has-error" : ""}`}>
                <label htmlFor="co-gstin">GSTIN</label>
                <input
                  id="co-gstin"
                  value={newGstin}
                  onChange={(e) => setNewGstin(e.target.value.toUpperCase())}
                  placeholder="27ABCDE1234F1Z5"
                />
                {createFeedback?.fields.gstin && (
                  <span className="field-error">{createFeedback.fields.gstin}</span>
                )}
              </div>
              <LocationFields
                idPrefix="co"
                country={newCountry}
                state={newState}
                city={newCity}
                onCountryChange={setNewCountry}
                onStateChange={setNewState}
                onCityChange={setNewCity}
              />
              <div className={`field ${createFeedback?.fields.admin_email ? "has-error" : ""}`}>
                <label htmlFor="co-admin-email">Initial Company Admin Email</label>
                <input
                  id="co-admin-email"
                  type="email"
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  placeholder="admin@company.example"
                />
                {createFeedback?.fields.admin_email ? (
                  <span className="field-error">{createFeedback.fields.admin_email}</span>
                ) : (
                  <span className="hint">Provide at least an admin email or E.164 phone.</span>
                )}
              </div>
              <div
                className={`field ${
                  createFeedback?.fields.admin_phone || createFeedback?.fields.phone
                    ? "has-error"
                    : ""
                }`}
              >
                <label htmlFor="co-admin-phone">Initial Admin Phone (E.164)</label>
                <input
                  id="co-admin-phone"
                  value={newAdminPhone}
                  onChange={(e) => setNewAdminPhone(e.target.value)}
                  placeholder="+919820001234"
                />
                {(createFeedback?.fields.admin_phone || createFeedback?.fields.phone) && (
                  <span className="field-error">
                    {createFeedback.fields.admin_phone ?? createFeedback.fields.phone}
                  </span>
                )}
              </div>
              <div className={`field full ${createFeedback?.fields.reason ? "has-error" : ""}`}>
                <label htmlFor="co-reason">
                  Audit Reason <span className="req">*</span>
                </label>
                <input
                  id="co-reason"
                  value={newReason}
                  onChange={(e) => setNewReason(e.target.value)}
                  placeholder="KYB verified manufacturer onboarding"
                  required
                />
                {createFeedback?.fields.reason && (
                  <span className="field-error">{createFeedback.fields.reason}</span>
                )}
              </div>
            </div>
            <div className="row-actions" style={{ justifyContent: "flex-end" }}>
              <Button variant="line" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="pri" disabled={creating}>
                {creating ? "Creating..." : "Create Company"}
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}

      {inviteTargetCompany && canMutate && (
        <ModalDialog
          title={`Invite Member — ${inviteTargetCompany.name}`}
          subtitle="Send an activation invite or grant workspace access to an existing user."
          onClose={() => setInviteTargetCompany(null)}
        >
          {inviteError && (
            <Callout title="Invite Failed" tone="bad">
              <p>{inviteError}</p>
            </Callout>
          )}
          <form onSubmit={handleInviteCompanyMember}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="adm-inv-email">
                  Member Email <span className="req">*</span>
                </label>
                <input
                  id="adm-inv-email"
                  type="email"
                  value={memberEmail}
                  onChange={(e) => setMemberEmail(e.target.value)}
                  placeholder="operator@company.example"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="adm-inv-role">
                  Role <span className="req">*</span>
                </label>
                <select
                  id="adm-inv-role"
                  value={memberRole}
                  onChange={(e) => setMemberRole(e.target.value as CompanyRole)}
                >
                  <option value="COMPANY_ADMIN">COMPANY_ADMIN</option>
                  <option value="MANAGER">MANAGER</option>
                  <option value="STAFF">STAFF</option>
                </select>
              </div>
              <div className="field full">
                <label htmlFor="adm-inv-reason">
                  Audit Reason <span className="req">*</span>
                </label>
                <input
                  id="adm-inv-reason"
                  value={memberReason}
                  onChange={(e) => setMemberReason(e.target.value)}
                  placeholder="Initial admin onboarding"
                  required
                />
              </div>
            </div>
            <div className="row-actions" style={{ justifyContent: "flex-end" }}>
              <Button variant="line" onClick={() => setInviteTargetCompany(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="pri" disabled={invitingMember}>
                {invitingMember ? "Inviting..." : "Send Member Invite"}
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}

      {showClearRejected && canMutate && (
        <ModalDialog
          title="Clear Terminal Rejected Brand Link"
          subtitle="Allows a previously rejected downstream partner to be re-invited by the Brand."
          size="lg"
          onClose={() => setShowClearRejected(false)}
        >
          {clearError && (
            <Callout title="Override Failed" tone="bad">
              <p>{clearError}</p>
            </Callout>
          )}
          <form onSubmit={handleClearRejected}>
            <div className="form-grid">
              <EntityPicker
                id="clr-brand-id"
                label="Brand Manufacturer"
                valueId={clearBrandId}
                options={brandPickerOptions}
                onChangeId={setClearBrandId}
                placeholder="Search Brand name or paste UUID..."
                required
              />
              <EntityPicker
                id="clr-partner-id"
                label="Downstream Partner"
                valueId={clearPartnerId}
                options={partnerPickerOptions}
                onChangeId={setClearPartnerId}
                placeholder="Search Partner name or paste UUID..."
                required
              />
              <div className="field full">
                <label htmlFor="clr-reason">
                  Audit Reason <span className="req">*</span>
                </label>
                <input
                  id="clr-reason"
                  value={clearReason}
                  onChange={(e) => setClearReason(e.target.value)}
                  placeholder="Compliance dispute resolved per ticket"
                  required
                />
              </div>
            </div>
            <div className="row-actions" style={{ justifyContent: "flex-end" }}>
              <Button variant="line" onClick={() => setShowClearRejected(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="gold" disabled={clearing}>
                {clearing ? "Clearing..." : "Clear Rejected Link"}
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}

      {showResolveFound && canMutate && (
        <ModalDialog
          title="Resolve Missing Shipment Unit as Found"
          subtitle="Platform Operations recovery: moves a MISSING shipment unit into the receiver's active custody inventory."
          size="lg"
          onClose={() => setShowResolveFound(false)}
        >
          {rfError && (
            <Callout title="Resolution Failed" tone="bad">
              <p>{rfError}</p>
            </Callout>
          )}
          <form onSubmit={handleResolveFound}>
            <div className="form-grid">
              <EntityPicker
                id="rf-comp-id"
                label="Party Company ID / Name (Brand, Sender, or Receiver)"
                valueId={rfCompanyId}
                options={anyCompanyPickerOptions}
                onChangeId={setRfCompanyId}
                placeholder="Search company name or paste UUID..."
                required
              />
              <div className="field">
                <label htmlFor="rf-ship-id">
                  Shipment ID (UUID) <span className="req">*</span>
                </label>
                <input
                  id="rf-ship-id"
                  value={rfShipmentId}
                  onChange={(e) => setRfShipmentId(e.target.value)}
                  placeholder="UUID of shipment"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="rf-unit-id">
                  Missing QR Unit ID (UUID) <span className="req">*</span>
                </label>
                <input
                  id="rf-unit-id"
                  value={rfUnitId}
                  onChange={(e) => setRfUnitId(e.target.value)}
                  placeholder="UUID of missing qr_unit"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="rf-reason">
                  Audit Reason <span className="req">*</span>
                </label>
                <input
                  id="rf-reason"
                  value={rfReason}
                  onChange={(e) => setRfReason(e.target.value)}
                  placeholder="Carton located at receiver receiving bay"
                  required
                />
              </div>
            </div>
            <div className="row-actions" style={{ justifyContent: "flex-end" }}>
              <Button variant="line" onClick={() => setShowResolveFound(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="pri" disabled={resolvingFound}>
                {resolvingFound ? "Resolving..." : "Confirm Resolve Found"}
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}

      {unitPromptCompany && (
        <ModalDialog
          title={`Unit Lookup — ${unitPromptCompany.name}`}
          subtitle="Enter a serialized QR Unit UUID owned or held by this organization."
          onClose={() => setUnitPromptCompany(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!unitPromptInput.trim()) return;
              setActiveInspectUnit({
                unitId: unitPromptInput.trim(),
                companyId: unitPromptCompany.id,
              });
              setUnitPromptCompany(null);
            }}
          >
            <div className="field">
              <label htmlFor="adm-unit-id">
                QR Unit UUID <span className="req">*</span>
              </label>
              <input
                id="adm-unit-id"
                value={unitPromptInput}
                onChange={(e) => setUnitPromptInput(e.target.value)}
                placeholder="Paste serialized qr_unit_id UUID..."
                required
              />
            </div>
            <div className="row-actions" style={{ justifyContent: "flex-end" }}>
              <Button variant="line" onClick={() => setUnitPromptCompany(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="pri">
                Inspect Unit
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}

      {activeInspectUnit && (
        <UnitInspectorModal
          unitId={activeInspectUnit.unitId}
          companyId={activeInspectUnit.companyId}
          canRevoke={canMutate}
          onClose={() => setActiveInspectUnit(null)}
          onRevoked={() => setSuccessMsg(`Emergency revoked unit ${activeInspectUnit.unitId}.`)}
        />
      )}

      {statusModal && (
        <ReasonModal
          title={
            statusModal.target === "SUSPENDED"
              ? `Suspend ${statusModal.company.name}`
              : `Reactivate ${statusModal.company.name}`
          }
          description={
            statusModal.target === "SUSPENDED"
              ? "Suspending this company revokes all active user refresh tokens immediately and locks write routes platform-wide."
              : "Reactivating restores full write access to authorized company users."
          }
          confirmLabel={
            statusModal.target === "SUSPENDED" ? "Confirm Global Suspend" : "Confirm Reactivate"
          }
          confirmVariant={statusModal.target === "SUSPENDED" ? "danger" : "pri"}
          onCancel={() => setStatusModal(null)}
          onConfirm={confirmStatusChange}
        />
      )}
    </AdminLayout>
  );
}
