"use client";

import { useState, useEffect, type FormEvent } from "react";
import {
  AdminPageHeader,
  AdminPanelHeader,
  AdminFeedback,
  AdminResult,
  AdminStatus,
  AdminTable,
  type AdminMessage,
} from "@/components/admin/AdminPage";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { MenuEditorWorkspace } from "@/components/admin/MenuEditorWorkspace";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";

export type MenuLocationKey = "" | "header" | "footer" | "mobile";

export interface AdminMenuSummary {
  id: number;
  name: string;
  description: string;
  location: MenuLocationKey;
  status: "active" | "draft";
  item_count: number;
  created_at: string;
  updated_at: string;
}

const LOCATION_LABELS: Record<Exclude<MenuLocationKey, "">, string> = {
  header: "Header Navigation",
  footer: "Footer Navigation",
  mobile: "Mobile Navigation",
};

const LOCATION_DESCRIPTIONS: Record<Exclude<MenuLocationKey, "">, string> = {
  header: "Primary horizontal navigation bar in the website header.",
  footer: "Quick navigation links rendered inside the website footer.",
  mobile: "Slide-out mobile canvas drawer navigation (falls back to Header if unassigned).",
};

function formatDate(value: string) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export default function MenusPage() {
  const { data, loading, error, reload } = useAdminResource<{ items: AdminMenuSummary[] }>("/api/admin/menus");
  const menus = data?.items ?? [];

  const [editingMenuId, setEditingMenuId] = useState<number | null>(null);
  const [message, setMessage] = useState<AdminMessage | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  // Create New Menu Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createDescription, setCreateDescription] = useState("");
  const [createLocation, setCreateLocation] = useState<MenuLocationKey>("");
  const [createStatus, setCreateStatus] = useState<"active" | "draft">("active");
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);

  // Delete Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<AdminMenuSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Menu Locations Assignment
  const [locations, setLocations] = useState<{
    header: number | "";
    footer: number | "";
    mobile: number | "";
  }>({ header: "", footer: "", mobile: "" });
  const [savingLocations, setSavingLocations] = useState(false);

  useEffect(() => {
    const next: { header: number | ""; footer: number | ""; mobile: number | "" } = {
      header: "",
      footer: "",
      mobile: "",
    };
    for (const m of menus) {
      if (m.location === "header") next.header = m.id;
      else if (m.location === "footer") next.footer = m.id;
      else if (m.location === "mobile") next.mobile = m.id;
    }
    setLocations(next);
  }, [menus]);

  function openCreateModal() {
    setCreateName("");
    setCreateDescription("");
    setCreateLocation("");
    setCreateStatus("active");
    setCreateError("");
    setCreateOpen(true);
  }

  async function handleCreateMenu(e: FormEvent) {
    e.preventDefault();
    const trimmed = createName.trim();
    if (!trimmed) {
      setCreateError("Menu name is required.");
      return;
    }
    if (menus.some((m) => m.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      setCreateError(`A menu named "${trimmed}" already exists.`);
      return;
    }

    setCreating(true);
    setCreateError("");
    try {
      const created = await adminFetch<{ menu: AdminMenuSummary }>("/api/admin/menus", {
        method: "POST",
        body: JSON.stringify({
          name: trimmed,
          description: createDescription.trim(),
          location: createLocation,
          status: createStatus,
        }),
      });
      setCreateOpen(false);
      setMessage({ text: `Created menu "${created.menu.name}".` });
      await reload();
      setEditingMenuId(created.menu.id);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Could not create menu.");
    } finally {
      setCreating(false);
    }
  }

  async function handleDuplicateMenu(menu: AdminMenuSummary) {
    setBusyId(menu.id);
    setMessage(null);
    try {
      const duplicated = await adminFetch<{ menu: AdminMenuSummary }>(`/api/admin/menus/${menu.id}/duplicate`, {
        method: "POST",
      });
      setMessage({ text: `Duplicated "${menu.name}" as "${duplicated.menu.name}".` });
      await reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not duplicate menu.", error: true });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteMenu() {
    if (!deleteTarget) return;
    setDeleting(true);
    setMessage(null);
    try {
      await adminFetch(`/api/admin/menus/${deleteTarget.id}`, { method: "DELETE" });
      setMessage({ text: `Deleted menu "${deleteTarget.name}".` });
      setDeleteTarget(null);
      await reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not delete menu.", error: true });
    } finally {
      setDeleting(false);
    }
  }

  function handleLocationSelect(loc: Exclude<MenuLocationKey, "">, value: string) {
    const parsed = value ? Number(value) : "";
    setLocations((prev) => {
      const next = { ...prev, [loc]: parsed };
      // Prevent assigning the same menu to multiple locations simultaneously
      if (parsed !== "") {
        (["header", "footer", "mobile"] as const).forEach((other) => {
          if (other !== loc && next[other] === parsed) {
            next[other] = "";
          }
        });
      }
      return next;
    });
  }

  async function handleSaveLocations(e: FormEvent) {
    e.preventDefault();
    setSavingLocations(true);
    setMessage(null);
    try {
      await adminFetch("/api/admin/menus/locations", {
        method: "PUT",
        body: JSON.stringify({
          header: locations.header === "" ? null : locations.header,
          footer: locations.footer === "" ? null : locations.footer,
          mobile: locations.mobile === "" ? null : locations.mobile,
        }),
      });
      setMessage({ text: "Menu locations updated and published." });
      await reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not update menu locations.", error: true });
    } finally {
      setSavingLocations(false);
    }
  }

  if (editingMenuId !== null) {
    return (
      <MenuEditorWorkspace
        menuId={editingMenuId}
        onBack={() => {
          setEditingMenuId(null);
          reload();
        }}
        onDeleted={() => {
          setEditingMenuId(null);
          setMessage({ text: "Menu deleted." });
          reload();
        }}
        onDuplicated={(newId) => {
          setEditingMenuId(newId);
          setMessage({ text: "Menu duplicated. Now editing the copy." });
          reload();
        }}
      />
    );
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader
        title="Menu"
        description="Edit the menus used in the header, footer and mobile navigation."
        actions={
          <button type="button" className="cf-button cf-button-primary" onClick={openCreateModal}>
            <AdminOutlineIcon name="plus" size={16} />
            Create New Menu
          </button>
        }
      />

      {message && <AdminFeedback message={message} />}

      <section className="cf-panel">
        <AdminPanelHeader
          title="Existing Menus"
          description="Select a menu to edit it, or use its actions to duplicate or delete it."
          icon="list"
        />

        <AdminResult
          loading={loading}
          error={error}
          reload={reload}
          empty="No menus created yet"
          description="Create your first navigation menu to get started."
          icon="list"
        >
          {menus.length > 0 && (
            <AdminTable
              label="Navigation menus" searchFields={["name","description"]} filter={{ label: "Location", value: (menu) => menu.location ? LOCATION_LABELS[menu.location] : "Unassigned" }}
              rows={menus}
              columns={[
                {
                  title: "Menu Name",
                  layout: "wide",
                  cell: (menu) => (
                    <div className="cf-table-primary">
                      <button
                        type="button"
                        className="cf-link-button"
                        onClick={() => setEditingMenuId(menu.id)}
                      >
                        {menu.name}
                      </button>
                      {menu.description && (
                        <span className="cf-muted" style={{ fontSize: "0.78rem", display: "block", marginTop: 2 }}>
                          {menu.description}
                        </span>
                      )}
                    </div>
                  ),
                },
                {
                  title: "Location",
                  cell: (menu) =>
                    menu.location ? (
                      <span className="cf-badge" data-status="published">
                        {LOCATION_LABELS[menu.location]}
                      </span>
                    ) : (
                      <span className="cf-muted">Unassigned</span>
                    ),
                },
                {
                  title: "Items",
                  cell: (menu) => (
                    <span>
                      {menu.item_count} {menu.item_count === 1 ? "item" : "items"}
                    </span>
                  ),
                },
                {
                  title: "Status",
                  cell: (menu) => <AdminStatus value={menu.status} />,
                },
                {
                  title: "Last Updated",
                  cell: (menu) => <span className="cf-muted">{formatDate(menu.updated_at)}</span>,
                },
                {
                  title: "Actions",
                  layout: "actions",
                  cell: (menu) => (
                    <div className="cf-row-actions">
                      <button
                        type="button"
                        className="cf-button cf-button-small"
                        onClick={() => setEditingMenuId(menu.id)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="cf-button cf-button-small"
                        disabled={busyId === menu.id}
                        onClick={() => handleDuplicateMenu(menu)}
                      >
                        {busyId === menu.id ? "Copying…" : "Duplicate"}
                      </button>
                      <button
                        type="button"
                        className="cf-button cf-button-small cf-button-danger"
                        disabled={busyId === menu.id}
                        onClick={() => setDeleteTarget(menu)}
                      >
                        Delete
                      </button>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </AdminResult>
      </section>

      <section className="cf-panel">
        <AdminPanelHeader
          title="Menu Locations"
          description="Assign which active menu appears in each theme navigation slot. Each menu can occupy one location at a time."
          icon="compass"
        />
        <form onSubmit={handleSaveLocations} className="cf-panel-body cf-stack">
          <div className="cf-form-grid">
            {(["header", "footer", "mobile"] as const).map((loc) => (
              <div key={loc} className="cf-menu-location-card">
                <label htmlFor={`loc-${loc}`}>{LOCATION_LABELS[loc]}</label>
                <select
                  id={`loc-${loc}`}
                  className="cf-input"
                  value={locations[loc]}
                  onChange={(e) => handleLocationSelect(loc, e.target.value)}
                >
                  <option value="">— None (Unassigned) —</option>
                  {menus.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} {m.status === "draft" ? "(Draft)" : ""}
                    </option>
                  ))}
                </select>
                <p className="cf-menu-location-desc">{LOCATION_DESCRIPTIONS[loc]}</p>
              </div>
            ))}
          </div>

          <div className="cf-actions-row">
            <button type="submit" className="cf-button cf-button-primary" disabled={savingLocations || menus.length === 0}>
              {savingLocations ? "Saving…" : "Save Menu Locations"}
            </button>
          </div>
        </form>
      </section>

      {createOpen && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="create-menu-title">
          <div className="cf-menu-modal" style={{ maxWidth: 500 }}>
            <header className="cf-menu-modal-header">
              <div>
                <h2 id="create-menu-title">Create New Menu</h2>
                <p>Define a new navigation menu and open it in the visual editor.</p>
              </div>
              <button type="button" className="cf-button cf-button-small" onClick={() => setCreateOpen(false)}>
                <AdminOutlineIcon name="close" size={16} />
              </button>
            </header>

            <form onSubmit={handleCreateMenu} className="cf-menu-modal-body cf-stack">
              {createError && <AdminFeedback message={{ text: createError, error: true }} />}

              <div className="cf-field">
                <label htmlFor="new-menu-name">Menu Name *</label>
                <input
                  id="new-menu-name"
                  className="cf-input"
                  placeholder="e.g. Header Main Menu"
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                  autoFocus
                  required
                />
              </div>

              <div className="cf-field">
                <label htmlFor="new-menu-desc">Description</label>
                <textarea
                  id="new-menu-desc"
                  className="cf-textarea"
                  rows={2}
                  placeholder="Optional internal note about where this menu is used"
                  value={createDescription}
                  onChange={(e) => setCreateDescription(e.target.value)}
                />
              </div>

              <div className="cf-menu-item-form-grid">
                <div className="cf-field">
                  <label htmlFor="new-menu-loc">Assign Location</label>
                  <select
                    id="new-menu-loc"
                    className="cf-input"
                    value={createLocation}
                    onChange={(e) => setCreateLocation(e.target.value as MenuLocationKey)}
                  >
                    <option value="">Unassigned</option>
                    <option value="header">Header Navigation</option>
                    <option value="footer">Footer Navigation</option>
                    <option value="mobile">Mobile Navigation</option>
                  </select>
                </div>

                <div className="cf-field">
                  <label htmlFor="new-menu-status">Status</label>
                  <select
                    id="new-menu-status"
                    className="cf-input"
                    value={createStatus}
                    onChange={(e) => setCreateStatus(e.target.value as "active" | "draft")}
                  >
                    <option value="active">Active</option>
                    <option value="draft">Draft</option>
                  </select>
                </div>
              </div>

              <footer className="cf-menu-modal-footer">
                <button type="button" className="cf-button" onClick={() => setCreateOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="cf-button cf-button-primary" disabled={creating}>
                  {creating ? "Creating…" : "Create Menu"}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="delete-menu-title">
          <div className="cf-menu-modal" style={{ maxWidth: 440 }}>
            <header className="cf-menu-modal-header">
              <div>
                <h2 id="delete-menu-title">Delete Menu</h2>
                <p>This action cannot be undone.</p>
              </div>
              <button type="button" className="cf-button cf-button-small" onClick={() => setDeleteTarget(null)}>
                <AdminOutlineIcon name="close" size={16} />
              </button>
            </header>
            <div className="cf-menu-modal-body">
              <p style={{ margin: 0, fontSize: "0.9rem", lineHeight: 1.55 }}>
                Are you sure you want to permanently delete <strong>{deleteTarget.name}</strong> and all{" "}
                {deleteTarget.item_count} of its menu items?
                {deleteTarget.location
                  ? ` It is currently assigned to ${LOCATION_LABELS[deleteTarget.location]}.`
                  : ""}
              </p>
            </div>
            <footer className="cf-menu-modal-footer">
              <button type="button" className="cf-button" onClick={() => setDeleteTarget(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="cf-button cf-button-danger"
                disabled={deleting}
                onClick={handleDeleteMenu}
              >
                {deleting ? "Deleting…" : "Delete Menu"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
