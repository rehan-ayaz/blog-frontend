"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, type AdminMessage } from "@/components/admin/AdminPage";
import { AdminSearchInput } from "@/components/admin/AdminSearchInput";
import { MenuPreviewModal, type EditorMenuItem } from "@/components/admin/MenuPreviewModal";
import { adminFetch } from "@/lib/admin-api";
import type { DbMenuItem } from "@/lib/types";

interface SourcePage {
  id: number;
  title: string;
  slug: string;
}

interface SourceTaxonomy {
  id: number;
  name: string;
  slug: string;
}

interface MenuRecord {
  id: number;
  name: string;
  description: string;
  location: "" | "header" | "footer" | "mobile";
  status: "active" | "draft";
}



function dbToEditorItem(row: DbMenuItem, idToClient: Map<number, string>): EditorMenuItem {
  return {
    client_id: idToClient.get(row.id)!,
    parent_client_id: row.parent_id ? (idToClient.get(row.parent_id) ?? null) : null,
    sort_order: row.sort_order,
    content_type: row.content_type,
    content_ref_id: row.content_ref_id,
    label: row.label,
    original_title: row.original_title,
    url: row.url,
    title_attr: row.title_attr,
    description: row.description,
    target: row.target,
    rel: row.rel,
    external_indicator: row.external_indicator,
    css_class: row.css_class,
    icon: row.icon,
    icon_position: row.icon_position,
    show_dropdown_indicator: row.show_dropdown_indicator,
    badge_text: row.badge_text,
    badge_style: row.badge_style,
    enabled: row.enabled,
    vis_desktop: row.vis_desktop,
    vis_tablet: row.vis_tablet,
    vis_mobile: row.vis_mobile,
    custom_attrs: row.custom_attrs || {},
    mega_menu: row.mega_menu,
    mega_columns: row.mega_columns
  };
}

export function MenuEditorWorkspace({
  menuId,
  onBack,
  onDeleted,
  onDuplicated
}: {
  menuId: number;
  onBack: () => void;
  onDeleted: () => void;
  onDuplicated: (newMenuId: number) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<AdminMessage>();
  const [dirty, setDirty] = useState(false);

  const [menu, setMenu] = useState<MenuRecord>({ id: menuId, name: "", description: "", location: "", status: "active" });
  const [items, setItems] = useState<EditorMenuItem[]>([]);
  const [initialSnapshot, setInitialSnapshot] = useState<string>("");

  const [pages, setPages] = useState<SourcePage[]>([]);
  const [posts, setPosts] = useState<SourcePage[]>([]);
  const [categories, setCategories] = useState<SourceTaxonomy[]>([]);
  const [tags, setTags] = useState<SourceTaxonomy[]>([]);

  const [openAccordion, setOpenAccordion] = useState<"pages" | "posts" | "categories" | "tags" | "custom">("pages");
  const [pageSearch, setPageSearch] = useState("");
  const [postSearch, setPostSearch] = useState("");
  const [tagSearch, setTagSearch] = useState("");

  const [selectedPages, setSelectedPages] = useState<number[]>([]);
  const [selectedPosts, setSelectedPosts] = useState<number[]>([]);
  const [selectedCats, setSelectedCats] = useState<number[]>([]);
  const [selectedTags, setSelectedTags] = useState<number[]>([]);

  const [customUrl, setCustomUrl] = useState("https://");
  const [customLabel, setCustomLabel] = useState("");

  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [itemDraft, setItemDraft] = useState<EditorMenuItem | null>(null);
  const [customAttrText, setCustomAttrText] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  async function loadEditor() {
    setLoading(true);
    setMessage(undefined);
    try {
      const res = await adminFetch<{
        menu: MenuRecord;
        items: DbMenuItem[];
        sources: { pages: SourcePage[]; posts: SourcePage[]; categories: SourceTaxonomy[]; tags: SourceTaxonomy[] };
      }>(`/api/admin/menus/${menuId}`);

      const idMap = new Map<number, string>();
      for (const r of res.items) idMap.set(r.id, `item-${r.id}`);
      const mappedItems = res.items.map((r) => dbToEditorItem(r, idMap));

      setMenu(res.menu);
      setItems(mappedItems);
      setPages(res.sources.pages);
      setPosts(res.sources.posts);
      setCategories(res.sources.categories);
      setTags(res.sources.tags);
      setInitialSnapshot(JSON.stringify({ menu: res.menu, items: mappedItems }));
      setDirty(false);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not load menu.", error: true });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadEditor();
  }, [menuId]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  function markDirty(nextItems: EditorMenuItem[], nextMenu = menu) {
    setItems(nextItems);
    setMenu(nextMenu);
    setDirty(true);
  }

  function makeNewItem(partial: Partial<EditorMenuItem> & { label: string; url: string }): EditorMenuItem {
    return {
      client_id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      parent_client_id: null,
      sort_order: items.length,
      content_type: partial.content_type ?? "custom",
      content_ref_id: partial.content_ref_id ?? null,
      label: partial.label,
      original_title: partial.original_title ?? partial.label,
      url: partial.url,
      title_attr: "",
      description: "",
      target: "_self",
      rel: "",
      external_indicator: partial.url.startsWith("http"),
      css_class: "",
      icon: "",
      icon_position: "left",
      show_dropdown_indicator: true,
      badge_text: "",
      badge_style: "primary",
      enabled: true,
      vis_desktop: true,
      vis_tablet: true,
      vis_mobile: true,
      custom_attrs: {},
      mega_menu: false,
      mega_columns: 2
    };
  }

  function addSelectedPages() {
    const toAdd = pages
      .filter((p) => selectedPages.includes(p.id))
      .map((p) => makeNewItem({ content_type: "page", content_ref_id: p.id, label: p.title, original_title: p.title, url: `/${p.slug === "home" ? "" : p.slug}` }));
    if (toAdd.length === 0) return;
    markDirty([...items, ...toAdd]);
    setSelectedPages([]);
  }

  function addSelectedPosts() {
    const toAdd = posts
      .filter((p) => selectedPosts.includes(p.id))
      .map((p) => makeNewItem({ content_type: "post", content_ref_id: p.id, label: p.title, original_title: p.title, url: `/blog/${p.slug}` }));
    if (toAdd.length === 0) return;
    markDirty([...items, ...toAdd]);
    setSelectedPosts([]);
  }

  function addSelectedCategories() {
    const toAdd = categories
      .filter((c) => selectedCats.includes(c.id))
      .map((c) => makeNewItem({ content_type: "category", content_ref_id: c.id, label: c.name, original_title: c.name, url: `/category/${c.slug}` }));
    if (toAdd.length === 0) return;
    markDirty([...items, ...toAdd]);
    setSelectedCats([]);
  }

  function addSelectedTags() {
    const toAdd = tags
      .filter((t) => selectedTags.includes(t.id))
      .map((t) => makeNewItem({ content_type: "tag", content_ref_id: t.id, label: t.name, original_title: t.name, url: `/tag/${t.slug}` }));
    if (toAdd.length === 0) return;
    markDirty([...items, ...toAdd]);
    setSelectedTags([]);
  }

  function addCustomLink(e: FormEvent) {
    e.preventDefault();
    const label = customLabel.trim();
    const url = customUrl.trim();
    if (!label || !url) return;
    if (!url.startsWith("/") && !url.startsWith("#") && !/^https?:\/\//i.test(url)) {
      setMessage({ text: "Custom URL must start with /, #, http://, or https://", error: true });
      return;
    }
    markDirty([...items, makeNewItem({ content_type: "custom", label, url })]);
    setCustomLabel("");
    setCustomUrl("https://");
  }

  const depthMap = useMemo(() => {
    const map = new Map<string, number>();
    const parentLookup = new Map(items.map((i) => [i.client_id, i.parent_client_id]));
    for (const it of items) {
      let d = 0;
      let cur = it.parent_client_id;
      const seen = new Set<string>([it.client_id]);
      while (cur && !seen.has(cur) && d < 3) {
        seen.add(cur);
        cur = parentLookup.get(cur) ?? null;
        d += 1;
      }
      map.set(it.client_id, d);
    }
    return map;
  }, [items]);

  function moveItem(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[index], next[target]] = [next[target]!, next[index]!];
    markDirty(next);
  }

  function reorderByDrop(sourceId: string, targetId: string) {
    if (sourceId === targetId) return;
    const srcIdx = items.findIndex((i) => i.client_id === sourceId);
    const tgtIdx = items.findIndex((i) => i.client_id === targetId);
    if (srcIdx === -1 || tgtIdx === -1) return;
    const next = [...items];
    const [moved] = next.splice(srcIdx, 1);
    next.splice(tgtIdx, 0, moved!);
    markDirty(next);
  }

  function indentItem(index: number) {
    if (index === 0) return;
    const cur = items[index]!;
    const prev = items[index - 1]!;
    const prevDepth = depthMap.get(prev.client_id) ?? 0;
    if (prevDepth >= 2) return; // keep max depth 3 levels (0,1,2)
    markDirty(items.map((it, i) => (i === index ? { ...it, parent_client_id: prev.client_id } : it)));
    if (itemDraft?.client_id === cur.client_id) {
      setItemDraft({ ...itemDraft, parent_client_id: prev.client_id });
    }
  }

  function outdentItem(index: number) {
    const cur = items[index]!;
    if (!cur.parent_client_id) return;
    const parent = items.find((i) => i.client_id === cur.parent_client_id);
    const nextParent = parent?.parent_client_id ?? null;
    markDirty(items.map((it, i) => (i === index ? { ...it, parent_client_id: nextParent } : it)));
    if (itemDraft?.client_id === cur.client_id) {
      setItemDraft({ ...itemDraft, parent_client_id: nextParent });
    }
  }

  function duplicateItem(item: EditorMenuItem) {
    const copy: EditorMenuItem = {
      ...item,
      client_id: `dup-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      label: `${item.label} (Copy)`
    };
    const idx = items.findIndex((i) => i.client_id === item.client_id);
    const next = [...items];
    next.splice(idx + 1, 0, copy);
    markDirty(next);
  }

  function removeItem(clientId: string) {
    const next = items
      .filter((i) => i.client_id !== clientId)
      .map((i) => (i.parent_client_id === clientId ? { ...i, parent_client_id: null } : i));
    if (expandedItemId === clientId) {
      setExpandedItemId(null);
      setItemDraft(null);
    }
    markDirty(next);
  }

  function openItemSettings(item: EditorMenuItem) {
    if (expandedItemId === item.client_id) {
      setExpandedItemId(null);
      setItemDraft(null);
      return;
    }
    setExpandedItemId(item.client_id);
    setItemDraft({ ...item });
    setCustomAttrText(
      Object.entries(item.custom_attrs || {})
        .map(([k, v]) => `${k}=${v}`)
        .join(", ")
    );
  }

  function saveItemDraft() {
    if (!itemDraft) return;
    const parsedAttrs: Record<string, string> = {};
    for (const pair of customAttrText.split(",")) {
      const [k, ...rest] = pair.split("=");
      if (k && rest.length > 0) {
        const cleanKey = k.trim().toLowerCase();
        if (/^(data|aria)-[a-z0-9-]+$/.test(cleanKey)) {
          parsedAttrs[cleanKey] = rest.join("=").trim();
        }
      }
    }
    const previous = items.find((item) => item.client_id === itemDraft.client_id);
    const updated: EditorMenuItem = { ...itemDraft, custom_attrs: parsedAttrs };
    if (previous && previous.url !== updated.url) {
      updated.content_type = "custom";
      updated.content_ref_id = null;
    }
    markDirty(items.map((i) => (i.client_id === updated.client_id ? updated : i)));
    setExpandedItemId(null);
    setItemDraft(null);
  }

  async function saveMenu() {
    setSaving(true);
    setMessage(undefined);
    try {
      await adminFetch(`/api/admin/menus/${menu.id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: menu.name,
          description: menu.description,
          location: menu.location,
          status: menu.status,
          items: items.map((it, idx) => ({ ...it, sort_order: idx }))
        })
      });
      setMessage({ text: "Menu saved and synchronized with the website." });
      await loadEditor();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not save menu.", error: true });
    } finally {
      setSaving(false);
    }
  }

  function resetUnsaved() {
    if (!initialSnapshot) return;
    if (dirty && !confirm("Discard all unsaved changes?")) return;
    const parsed = JSON.parse(initialSnapshot) as { menu: MenuRecord; items: EditorMenuItem[] };
    setMenu(parsed.menu);
    setItems(parsed.items);
    setExpandedItemId(null);
    setItemDraft(null);
    setDirty(false);
  }

  async function duplicateMenu() {
    const res = await adminFetch<{ menu: { id: number } }>(`/api/admin/menus/${menu.id}/duplicate`, { method: "POST" });
    onDuplicated(res.menu.id);
  }

  async function deleteMenu() {
    if (!confirm(`Delete menu "${menu.name}" permanently?`)) return;
    await adminFetch(`/api/admin/menus/${menu.id}`, { method: "DELETE" });
    onDeleted();
  }

  if (loading) {
    return <div className="cf-panel p-4">Loading menu editor…</div>;
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader
        title={`Edit Menu: ${menu.name || "Untitled"}`}
        description="Add pages, posts, categories, tags, or custom links and organize your navigation hierarchy."
        actions={
          <>
            <button
              type="button"
              className="cf-button"
              onClick={() => {
                if (dirty && !confirm("Leave without saving unsaved menu changes?")) return;
                onBack();
              }}
            >
              ← All Menus
            </button>
            <button type="button" className="cf-button" onClick={() => setPreviewOpen(true)}>
              Preview Menu
            </button>
            {dirty && (
              <button type="button" className="cf-button" onClick={resetUnsaved}>
                Reset Changes
              </button>
            )}
            <button type="button" className="cf-button" onClick={duplicateMenu}>
              Duplicate
            </button>
            <button type="button" className="cf-button cf-button-danger" onClick={deleteMenu}>
              Delete Menu
            </button>
            <button type="button" className="cf-button cf-button-primary" disabled={saving} onClick={saveMenu}>
              <AdminOutlineIcon name="check" size={16} /> {saving ? "Saving…" : "Save Menu"}
            </button>
          </>
        }
      />

      {message && <AdminFeedback message={message} />}

      {/* Menu Metadata Bar */}
      <section className="cf-panel">
        <div className="cf-panel-body cf-menu-meta-grid" style={{ paddingTop: "var(--cf-panel-pad)" }}>
          <div className="cf-field">
            <label htmlFor="menu-meta-name">Menu Name</label>
            <input
              id="menu-meta-name"
              className="cf-input"
              value={menu.name}
              onChange={(e) => markDirty(items, { ...menu, name: e.target.value })}
              required
            />
          </div>
          <div className="cf-field">
            <label htmlFor="menu-meta-loc">Display Location</label>
            <select
              id="menu-meta-loc"
              className="cf-input"
              value={menu.location}
              onChange={(e) => markDirty(items, { ...menu, location: e.target.value as MenuRecord["location"] })}
            >
              <option value="">Unassigned</option>
              <option value="header">Header Navigation</option>
              <option value="footer">Footer Navigation</option>
              <option value="mobile">Mobile Navigation</option>
            </select>
          </div>
          <div className="cf-field">
            <label htmlFor="menu-meta-status">Status</label>
            <select
              id="menu-meta-status"
              className="cf-input"
              value={menu.status}
              onChange={(e) => markDirty(items, { ...menu, status: e.target.value as "active" | "draft" })}
            >
              <option value="active">Active</option>
              <option value="draft">Draft</option>
            </select>
          </div>
          <div className="cf-field">
            <label htmlFor="menu-meta-desc">Description</label>
            <input
              id="menu-meta-desc"
              className="cf-input"
              value={menu.description}
              onChange={(e) => markDirty(items, { ...menu, description: e.target.value })}
              placeholder="Optional description"
            />
          </div>
        </div>
      </section>

      {/* Two-Panel Visual Editor */}
      <div className="cf-menu-editor-grid">
        {/* Left Panel: Add Menu Items */}
        <section className="cf-panel">
          <AdminPanelHeader title="Add Menu Items" icon="plus" />
          <div className="cf-panel-body cf-menu-accordion">
            {/* A. Pages */}
            <div className="cf-menu-accordion-item">
              <button
                type="button"
                className="cf-menu-accordion-trigger"
                aria-expanded={openAccordion === "pages"}
                onClick={() => setOpenAccordion("pages")}
              >
                <span>Pages</span>
                <AdminOutlineIcon name="chevron-down" size={14} />
              </button>
              {openAccordion === "pages" && (
                <div className="cf-menu-accordion-body">
                  <AdminSearchInput placeholder="Search pages..." value={pageSearch} onChange={setPageSearch} />
                  <div className="cf-menu-checklist">
                    {pages
                      .filter((p) => p.title.toLowerCase().includes(pageSearch.toLowerCase()))
                      .map((p) => (
                        <label key={p.id} className="cf-menu-check-row">
                          <input
                            type="checkbox"
                            checked={selectedPages.includes(p.id)}
                            onChange={(e) =>
                              setSelectedPages((prev) => (e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)))
                            }
                          />
                          <span>{p.title}</span>
                        </label>
                      ))}
                  </div>
                  <button type="button" className="cf-button cf-button-small" onClick={addSelectedPages} disabled={selectedPages.length === 0}>
                    Add to Menu
                  </button>
                </div>
              )}
            </div>

            {/* B. Blog Posts */}
            <div className="cf-menu-accordion-item">
              <button
                type="button"
                className="cf-menu-accordion-trigger"
                aria-expanded={openAccordion === "posts"}
                onClick={() => setOpenAccordion("posts")}
              >
                <span>Blog Posts</span>
                <AdminOutlineIcon name="chevron-down" size={14} />
              </button>
              {openAccordion === "posts" && (
                <div className="cf-menu-accordion-body">
                  <AdminSearchInput placeholder="Search posts..." value={postSearch} onChange={setPostSearch} />
                  <div className="cf-menu-checklist">
                    {posts
                      .filter((p) => p.title.toLowerCase().includes(postSearch.toLowerCase()))
                      .map((p) => (
                        <label key={p.id} className="cf-menu-check-row">
                          <input
                            type="checkbox"
                            checked={selectedPosts.includes(p.id)}
                            onChange={(e) =>
                              setSelectedPosts((prev) => (e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)))
                            }
                          />
                          <span>{p.title}</span>
                        </label>
                      ))}
                  </div>
                  <button type="button" className="cf-button cf-button-small" onClick={addSelectedPosts} disabled={selectedPosts.length === 0}>
                    Add to Menu
                  </button>
                </div>
              )}
            </div>

            {/* C. Categories */}
            <div className="cf-menu-accordion-item">
              <button type="button" className="cf-menu-accordion-trigger" onClick={() => setOpenAccordion("categories")}>
                <span>Categories</span>
                <AdminOutlineIcon name="chevron-down" size={14} />
              </button>
              {openAccordion === "categories" && (
                <div className="cf-menu-accordion-body">
                  <div className="cf-menu-checklist">
                    {categories.map((c) => (
                      <label key={c.id} className="cf-menu-check-row">
                        <input
                          type="checkbox"
                          checked={selectedCats.includes(c.id)}
                          onChange={(e) =>
                            setSelectedCats((prev) => (e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)))
                          }
                        />
                        <span>{c.name}</span>
                      </label>
                    ))}
                  </div>
                  <button type="button" className="cf-button cf-button-small" onClick={addSelectedCategories} disabled={selectedCats.length === 0}>
                    Add to Menu
                  </button>
                </div>
              )}
            </div>

            {/* D. Tags */}
            <div className="cf-menu-accordion-item">
              <button type="button" className="cf-menu-accordion-trigger" onClick={() => setOpenAccordion("tags")}>
                <span>Tags</span>
                <AdminOutlineIcon name="chevron-down" size={14} />
              </button>
              {openAccordion === "tags" && (
                <div className="cf-menu-accordion-body">
                  <AdminSearchInput placeholder="Search tags..." value={tagSearch} onChange={setTagSearch} />
                  <div className="cf-menu-checklist">
                    {tags
                      .filter((t) => t.name.toLowerCase().includes(tagSearch.toLowerCase()))
                      .map((t) => (
                        <label key={t.id} className="cf-menu-check-row">
                          <input
                            type="checkbox"
                            checked={selectedTags.includes(t.id)}
                            onChange={(e) =>
                              setSelectedTags((prev) => (e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id)))
                            }
                          />
                          <span>{t.name}</span>
                        </label>
                      ))}
                  </div>
                  <button type="button" className="cf-button cf-button-small" onClick={addSelectedTags} disabled={selectedTags.length === 0}>
                    Add to Menu
                  </button>
                </div>
              )}
            </div>

            {/* E. Custom Links */}
            <div className="cf-menu-accordion-item">
              <button type="button" className="cf-menu-accordion-trigger" onClick={() => setOpenAccordion("custom")}>
                <span>Custom Links</span>
                <AdminOutlineIcon name="chevron-down" size={14} />
              </button>
              {openAccordion === "custom" && (
                <form className="cf-menu-accordion-body" onSubmit={addCustomLink}>
                  <div className="cf-field">
                    <label htmlFor="custom-link-url">URL</label>
                    <input id="custom-link-url" className="cf-input" value={customUrl} onChange={(e) => setCustomUrl(e.target.value)} placeholder="/about or https://..." required />
                  </div>
                  <div className="cf-field">
                    <label htmlFor="custom-link-label">Navigation Label</label>
                    <input id="custom-link-label" className="cf-input" value={customLabel} onChange={(e) => setCustomLabel(e.target.value)} placeholder="Menu Label" required />
                  </div>
                  <button type="submit" className="cf-button cf-button-small">
                    Add Custom Link
                  </button>
                </form>
              )}
            </div>
          </div>
        </section>

        {/* Right Panel: Menu Structure */}
        <section className="cf-panel">
          <AdminPanelHeader
            title={`Menu Structure (${items.length} items)`}
            description="Drag items to reorder, indent to create dropdowns, or expand an item to edit its settings."
            icon="content"
          />
          <div className="cf-panel-body">
            {items.length === 0 ? (
              <p className="cf-muted" style={{ margin: 0 }}>No menu items yet. Add items from the left panel to start building this menu.</p>
            ) : (
              <div className="cf-menu-tree">
                {items.map((item, idx) => {
                  const depth = depthMap.get(item.client_id) ?? 0;
                  const isExpanded = expandedItemId === item.client_id && itemDraft;

                  return (
                    <div
                      key={item.client_id}
                      className="cf-menu-node"
                      style={{ marginLeft: depth * 26 }}
                      draggable
                      data-dragging={draggedId === item.client_id}
                      data-drop-target={dropTargetId === item.client_id}
                      onDragStart={() => setDraggedId(item.client_id)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (draggedId && draggedId !== item.client_id) setDropTargetId(item.client_id);
                      }}
                      onDragLeave={() => setDropTargetId(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggedId) reorderByDrop(draggedId, item.client_id);
                        setDraggedId(null);
                        setDropTargetId(null);
                      }}
                      onDragEnd={() => {
                        setDraggedId(null);
                        setDropTargetId(null);
                      }}
                    >
                      <div className="cf-menu-node-head">
                        <div className="cf-menu-node-left">
                          <span className="cf-menu-drag-handle" title="Drag to reorder">⋮⋮</span>
                          {item.icon ? <AdminOutlineIcon name={item.icon} size={15} /> : null}
                          <span className="cf-menu-node-title">{item.label}</span>
                          <span className="cf-menu-node-type">{item.content_type}</span>
                          {item.target === "_blank" ? <span className="cf-menu-node-type">New Tab</span> : null}
                        </div>

                        <div className="cf-menu-node-actions">
                          <button type="button" className="cf-button cf-button-small" title="Move up" onClick={() => moveItem(idx, -1)} disabled={idx === 0}>↑</button>
                          <button type="button" className="cf-button cf-button-small" title="Move down" onClick={() => moveItem(idx, 1)} disabled={idx === items.length - 1}>↓</button>
                          <button type="button" className="cf-button cf-button-small" title="Outdent (promote)" onClick={() => outdentItem(idx)} disabled={depth === 0}>←</button>
                          <button type="button" className="cf-button cf-button-small" title="Indent (make submenu)" onClick={() => indentItem(idx)} disabled={idx === 0 || depth >= 2}>→</button>
                          <button type="button" className="cf-button cf-button-small" onClick={() => duplicateItem(item)}>Copy</button>
                          <button type="button" className="cf-button cf-button-small" onClick={() => openItemSettings(item)}>
                            {isExpanded ? "Close" : "Edit"}
                          </button>
                          <button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => removeItem(item.client_id)}>
                            Remove
                          </button>
                        </div>
                      </div>

                      {isExpanded && itemDraft && (
                        <div className="cf-menu-node-settings">
                          <div className="cf-menu-item-form-grid">
                            <div className="cf-field">
                              <label htmlFor={`item-label-${item.client_id}`}>Navigation Label</label>
                              <input
                                id={`item-label-${item.client_id}`}
                                className="cf-input"
                                value={itemDraft.label}
                                onChange={(e) => setItemDraft({ ...itemDraft, label: e.target.value })}
                              />
                            </div>
                            <div className="cf-field">
                              <label htmlFor={`item-url-${item.client_id}`}>Destination URL</label>
                              <input
                                id={`item-url-${item.client_id}`}
                                className="cf-input"
                                value={itemDraft.url}
                                onChange={(e) => setItemDraft({ ...itemDraft, url: e.target.value })}
                              />
                            </div>
                          </div>

                          <label className="cf-menu-checkbox-label">
                            <input
                              type="checkbox"
                              className="cf-check-input"
                              checked={itemDraft.target === "_blank"}
                              onChange={(e) =>
                                setItemDraft({
                                  ...itemDraft,
                                  target: e.target.checked ? "_blank" : "_self",
                                  rel: e.target.checked ? "noopener noreferrer" : ""
                                })
                              }
                            />
                            Open link in a new tab
                          </label>

                          <div className="cf-actions-row">
                            <button type="button" className="cf-button cf-button-small" onClick={() => { setExpandedItemId(null); setItemDraft(null); }}>
                              Cancel
                            </button>
                            <button type="button" className="cf-button cf-button-small cf-button-primary" onClick={saveItemDraft}>
                              Apply Item Settings
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {previewOpen && (
        <MenuPreviewModal menuName={menu.name} items={items} onClose={() => setPreviewOpen(false)} />
      )}
    </div>
  );
}
