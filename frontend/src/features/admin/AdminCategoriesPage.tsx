import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  ReasonModal,
  type TableColumn,
} from "../../components/ui";
import { apiRequest } from "../../lib/api";
import { formatUtcTimestamp } from "../../lib/format";
import { extractProblemFeedback, type FormFeedback } from "../../lib/formErrors";
import type { CategoryItem, PageResponse } from "../../lib/types";
import { useDebouncedValue } from "../../lib/useDebouncedValue";
import { useAuth } from "../auth/AuthContext";
import { AdminLayout } from "./AdminLayout";
import { ModalDialog } from "./AdminShared";

function toSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function AdminCategoriesPage() {
  const { me } = useAuth();
  const canMutate =
    me?.user.platform_role === "SUPER_ADMIN" || me?.user.platform_role === "PLATFORM_OPS";

  const [items, setItems] = useState<CategoryItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [filterActive, setFilterActive] = useState<string>("");
  const [searchQ, setSearchQ] = useState<string>("");
  const debouncedSearch = useDebouncedValue(searchQ, 300);
  const [loading, setLoading] = useState(true);

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [newDesc, setNewDesc] = useState("");
  const [newReason, setNewReason] = useState("");
  const [createFeedback, setCreateFeedback] = useState<FormFeedback | null>(null);
  const [creating, setCreating] = useState(false);

  const [editTarget, setEditTarget] = useState<CategoryItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editReason, setEditReason] = useState("");
  const [editFeedback, setEditFeedback] = useState<FormFeedback | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [toggleTarget, setToggleTarget] = useState<CategoryItem | null>(null);

  const [feedback, setFeedback] = useState<FormFeedback | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadCategories = useCallback(
    async (cursor?: string) => {
      setFeedback(null);
      if (!cursor) setLoading(true);
      const params = new URLSearchParams({ limit: "30" });
      if (filterActive) params.set("is_active", filterActive);
      if (debouncedSearch.trim()) params.set("q", debouncedSearch.trim());
      if (cursor) params.set("cursor", cursor);

      try {
        const res = await apiRequest<PageResponse<CategoryItem>>(
          `/api/v1/admin/categories?${params.toString()}`,
        );
        setItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.next_cursor);
      } catch (err) {
        setFeedback(extractProblemFeedback(err));
      } finally {
        setLoading(false);
      }
    },
    [debouncedSearch, filterActive],
  );

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  async function handleCreate(ev: FormEvent) {
    ev.preventDefault();
    setCreating(true);
    setCreateFeedback(null);
    setSuccessMsg(null);
    try {
      const created = await apiRequest<CategoryItem>("/api/v1/admin/categories", {
        method: "POST",
        body: {
          name: newName.trim(),
          slug: newSlug.trim().toLowerCase(),
          description: newDesc.trim() || null,
          reason: newReason.trim(),
        },
      });
      setSuccessMsg(`Created category "${created.name}".`);
      setNewName("");
      setNewSlug("");
      setSlugTouched(false);
      setNewDesc("");
      setNewReason("");
      setShowCreate(false);
      await loadCategories();
    } catch (err) {
      setCreateFeedback(extractProblemFeedback(err));
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveEdit(ev: FormEvent) {
    ev.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    setEditFeedback(null);
    setSuccessMsg(null);
    try {
      const updated = await apiRequest<CategoryItem>(
        `/api/v1/admin/categories/${editTarget.id}`,
        {
          method: "PATCH",
          body: {
            name: editName.trim(),
            description: editDesc.trim() || null,
            reason: editReason.trim(),
          },
        },
      );
      setItems((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
      setSuccessMsg(`Updated category "${updated.name}".`);
      setEditTarget(null);
    } catch (err) {
      setEditFeedback(extractProblemFeedback(err));
    } finally {
      setSavingEdit(false);
    }
  }

  async function confirmToggleActive(reason: string) {
    if (!toggleTarget) return;
    const updated = await apiRequest<CategoryItem>(
      `/api/v1/admin/categories/${toggleTarget.id}`,
      {
        method: "PATCH",
        body: {
          is_active: !toggleTarget.is_active,
          reason,
        },
      },
    );
    setItems((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
    setSuccessMsg(
      `Category "${updated.name}" is now ${updated.is_active ? "ACTIVE" : "INACTIVE"}.`,
    );
    setToggleTarget(null);
  }

  const columns: TableColumn<CategoryItem>[] = [
    {
      key: "name",
      header: "Category",
      render: (row) => (
        <div>
          <strong>{row.name}</strong>
          <div className="mono muted" style={{ fontSize: 11 }}>
            {row.slug}
          </div>
        </div>
      ),
    },
    {
      key: "desc",
      header: "Description",
      render: (row) => row.description ?? "—",
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <Badge tone={row.is_active ? "ok" : "bad"} dot>
          {row.is_active ? "ACTIVE" : "INACTIVE"}
        </Badge>
      ),
    },
    {
      key: "updated",
      header: "Updated",
      render: (row) => (
        <span style={{ fontSize: 12 }}>{formatUtcTimestamp(row.updated_at)}</span>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) =>
        canMutate ? (
          <div className="row-actions">
            <Button
              variant="line"
              size="sm"
              onClick={() => {
                setEditFeedback(null);
                setEditTarget(row);
                setEditName(row.name);
                setEditDesc(row.description ?? "");
                setEditReason("");
              }}
            >
              Edit
            </Button>
            <Button
              variant={row.is_active ? "danger" : "pri"}
              size="sm"
              onClick={() => setToggleTarget(row)}
            >
              {row.is_active ? "Deactivate" : "Activate"}
            </Button>
          </div>
        ) : (
          <span className="muted">Read-only</span>
        ),
    },
  ];

  return (
    <AdminLayout title="Industry Categories" crumb="Admin / Categories">
      <div className="page-head">
        <div>
          <h1>Product Categories</h1>
          <p>
            Reference industry categories selectable by Manufacturers for product SKUs and public
            verify labels.
          </p>
        </div>
        {canMutate && (
          <Button
            variant="pri"
            onClick={() => {
              setCreateFeedback(null);
              setShowCreate(true);
            }}
          >
            + Add Category
          </Button>
        )}
      </div>

      {feedback && (
        <Callout title="Category Error" tone="bad">
          <p>{feedback.banner}</p>
        </Callout>
      )}
      {successMsg && (
        <Callout title="Saved" tone="ok">
          <p>{successMsg}</p>
        </Callout>
      )}

      <Card flush>
        <div className="card-body">
          <div className="filter-bar">
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="cat-flt-q">Search Name or Slug</label>
              <input
                id="cat-flt-q"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Name or slug..."
              />
            </div>
            <div className="field">
              <label htmlFor="cat-flt-active">Status</label>
              <select
                id="cat-flt-active"
                value={filterActive}
                onChange={(e) => setFilterActive(e.target.value)}
              >
                <option value="">All Categories</option>
                <option value="true">Active Only</option>
                <option value="false">Inactive Only</option>
              </select>
            </div>
          </div>
        </div>
        <DataTable
          columns={columns}
          rows={items}
          rowKey={(row) => row.id}
          nextCursor={nextCursor}
          onLoadMore={(c) => void loadCategories(c)}
          emptyText={loading ? "Loading categories..." : "No categories found."}
        />
      </Card>

      {showCreate && canMutate && (
        <ModalDialog
          title="Create Industry Category"
          subtitle="Categories appear in Manufacturer SKU creation and organization onboarding."
          onClose={() => setShowCreate(false)}
        >
          {createFeedback && (
            <Callout title="Creation Failed" tone="bad">
              <p>{createFeedback.banner}</p>
            </Callout>
          )}
          <form onSubmit={handleCreate}>
            <div className="form-grid">
              <div className={`field ${createFeedback?.fields.name ? "has-error" : ""}`}>
                <label htmlFor="cat-name">
                  Category Name <span className="req">*</span>
                </label>
                <input
                  id="cat-name"
                  value={newName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewName(val);
                    if (!slugTouched) setNewSlug(toSlug(val));
                  }}
                  placeholder="Personal Care & Cosmetics"
                  required
                />
                {createFeedback?.fields.name && (
                  <span className="field-error">{createFeedback.fields.name}</span>
                )}
              </div>
              <div className={`field ${createFeedback?.fields.slug ? "has-error" : ""}`}>
                <label htmlFor="cat-slug">
                  URL Slug <span className="req">*</span>
                </label>
                <input
                  id="cat-slug"
                  value={newSlug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setNewSlug(e.target.value.toLowerCase());
                  }}
                  placeholder="personal-care"
                  required
                />
                {createFeedback?.fields.slug && (
                  <span className="field-error">{createFeedback.fields.slug}</span>
                )}
              </div>
              <div className="field full">
                <label htmlFor="cat-desc">Description</label>
                <input
                  id="cat-desc"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Skincare, haircare, and personal hygiene products"
                />
              </div>
              <div className="field full">
                <label htmlFor="cat-reason">
                  Audit Reason <span className="req">*</span>
                </label>
                <input
                  id="cat-reason"
                  value={newReason}
                  onChange={(e) => setNewReason(e.target.value)}
                  placeholder="Requested by new onboarding brand"
                  required
                />
              </div>
            </div>
            <div className="row-actions" style={{ justifyContent: "flex-end" }}>
              <Button variant="line" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="pri" disabled={creating}>
                {creating ? "Creating..." : "Create Category"}
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}

      {editTarget && canMutate && (
        <ModalDialog
          title={`Edit Category — ${editTarget.slug}`}
          onClose={() => setEditTarget(null)}
        >
          {editFeedback && (
            <Callout title="Update Failed" tone="bad">
              <p>{editFeedback.banner}</p>
            </Callout>
          )}
          <form onSubmit={handleSaveEdit}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="edit-cat-name">
                  Category Name <span className="req">*</span>
                </label>
                <input
                  id="edit-cat-name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="edit-cat-desc">Description</label>
                <input
                  id="edit-cat-desc"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                />
              </div>
              <div className="field full">
                <label htmlFor="edit-cat-reason">
                  Audit Reason <span className="req">*</span>
                </label>
                <input
                  id="edit-cat-reason"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="Clarified category description"
                  required
                />
              </div>
            </div>
            <div className="row-actions" style={{ justifyContent: "flex-end" }}>
              <Button variant="line" onClick={() => setEditTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="pri" disabled={savingEdit}>
                {savingEdit ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          </form>
        </ModalDialog>
      )}

      {toggleTarget && (
        <ReasonModal
          title={`${toggleTarget.is_active ? "Deactivate" : "Activate"} "${toggleTarget.name}"`}
          description={
            toggleTarget.is_active
              ? "Deactivating prevents new SKUs from selecting this category while keeping existing products intact."
              : "Reactivating allows Manufacturers to select this category on new and edited SKUs."
          }
          confirmLabel={toggleTarget.is_active ? "Confirm Deactivate" : "Confirm Activate"}
          confirmVariant={toggleTarget.is_active ? "danger" : "pri"}
          onCancel={() => setToggleTarget(null)}
          onConfirm={confirmToggleActive}
        />
      )}
    </AdminLayout>
  );
}
