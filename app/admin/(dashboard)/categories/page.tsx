"use client";

import { ArchiveSeoPreview } from "@/components/admin/ContentSeoFields";
import { AdminSeoScore } from "@/components/admin/AdminSeoScore";
import { analyzeArchiveSeo } from "@/lib/public-seo-audit";
import { hasActiveSeoRedirect, seoPublicPath, type SeoRedirect } from "@/backend/src/seo-analysis";

import { useState, type FormEvent } from "react";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminImageUploadField } from "@/components/admin/AdminImageUploadField";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, AdminTable, type AdminMessage } from "@/components/admin/AdminPage";
import { AdminSlugField, toSlug } from "@/components/admin/AdminSlugField";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";

interface CategoryRow {
  seo_controls?: unknown;
  id: number;
  name: string;
  slug: string;
  description: string;
  parent_id?: number | null;
  parent_name?: string | null;
  image_url?: string;
  meta_title?: string;
  meta_description?: string;
  post_count: number;
}

export default function AdminCategoriesPage() {
  const categories = useAdminResource<{ items: CategoryRow[] }>("/api/categories");
  const seoSettings = useAdminResource<{ settings: { seo_robots_index?: boolean; robots_txt?: string; site_title?: string } }>("/api/settings/public?view=current");
  const redirects=useAdminResource<{items:SeoRedirect[]}>("/api/admin/redirects");
  const items = categories.data?.items ?? [];

  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [parentId, setParentId] = useState<string>("");
  const [imageUrl, setImageUrl] = useState("");
  const [metaTitle, setMetaTitle] = useState("");
  const [metaDescription, setMetaDescription] = useState("");

  const [pending, setPending] = useState<"save" | number>();
  const [message, setMessage] = useState<AdminMessage>();

  function startEdit(c: CategoryRow) {
    setEditingId(c.id);
    setName(c.name);
    setSlug(c.slug);
    setSlugTouched(true);
    setDescription(c.description || "");
    setParentId(c.parent_id ? String(c.parent_id) : "");
    setImageUrl(c.image_url || "");
    setMetaTitle(c.meta_title || "");
    setMetaDescription(c.meta_description || "");
    setMessage(undefined);
  }

  function resetForm() {
    setEditingId(null);
    setName("");
    setSlug("");
    setSlugTouched(false);
    setDescription("");
    setParentId("");
    setImageUrl("");
    setMetaTitle("");
    setMetaDescription("");
  }

  const categoriesById = new Map(items.map(category => [category.id, category]));
  const availableParents = items.filter(category => {
    const seen = new Set<number>();
    let candidate: typeof category | undefined = category;
    while (candidate) {
      if (candidate.id === editingId || seen.has(candidate.id)) return false;
      seen.add(candidate.id);
      candidate = candidate.parent_id == null ? undefined : categoriesById.get(candidate.parent_id);
    }
    return true;
  });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending("save");
    setMessage(undefined);
    try {
      const payload = {
        name: name.trim(),
        slug: slug.trim() || toSlug(name),
        description: description.trim(),
        parent_id: parentId ? Number(parentId) : null,
        image_url: imageUrl.trim(),
        meta_title: metaTitle.trim(),
        meta_description: metaDescription.trim(),
      };
      if (editingId) {
        await adminFetch(`/api/admin/categories/${editingId}`, { method: "PUT", body: JSON.stringify(payload) });
        setMessage({ text: "Category updated." });
      } else {
        await adminFetch("/api/admin/categories", { method: "POST", body: JSON.stringify(payload) });
        setMessage({ text: "Category created." });
      }
      resetForm();
      categories.reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not save the category.", error: true });
    } finally {
      setPending(undefined);
    }
  }

  async function onDelete(id: number) {
    if (!confirm("Delete this category?")) return;
    setPending(id);
    setMessage(undefined);
    try {
      await adminFetch(`/api/admin/categories/${id}`, { method: "DELETE" });
      if (editingId === id) resetForm();
      setMessage({ text: "Category deleted." });
      categories.reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not delete the category.", error: true });
    } finally {
      setPending(undefined);
    }
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader title="Categories" description="Organize posts into nested topics, subcategories, images, and SEO metadata." />
      {message && <AdminFeedback message={message} />}
      <div className="cf-detail-grid cf-detail-grid-form-first">
        <section className="cf-panel" aria-label="Category editor">
          <AdminPanelHeader title={editingId ? "Edit Category" : "Add Category"} icon={editingId ? "edit" : "plus"} />
          <form className="cf-form-stack cf-panel-body" onSubmit={onSubmit}>
            <div className="cf-field">
              <label htmlFor="category-name">Name</label>
              <input
                id="category-name"
                className="cf-input"
                value={name}
                onChange={(e) => {
                  const next = e.target.value;
                  setName(next);
                  if (!slugTouched) setSlug(toSlug(next));
                }}
                minLength={2}
                maxLength={100}
                required
              />
            </div>
            <AdminSlugField
              id="category-slug"
              label="Category Slug"
              prefix="/category/"
              value={slug}
              onChange={(v) => {
                setSlugTouched(Boolean(v));
                setSlug(v);
              }}
            />
            <div className="cf-field">
              <label htmlFor="category-parent">Parent Category (Optional)</label>
              <select id="category-parent" className="cf-input" value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">None (Top Level)</option>
                {availableParents.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <AdminImageUploadField id="category-img" label="Category Image" value={imageUrl} onChange={setImageUrl} folder="Categories" />
            <div className="cf-field">
              <label htmlFor="category-description">Description</label>
              <textarea id="category-description" className="cf-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
            </div>
            <div className="cf-field">
              <label htmlFor="category-mtitle">SEO Meta Title</label>
              <input id="category-mtitle" className="cf-input" value={metaTitle} onChange={(e) => setMetaTitle(e.target.value)} maxLength={255} />
            </div>
            <div className="cf-field">
              <label htmlFor="category-mdesc">SEO Meta Description</label>
              <textarea id="category-mdesc" className="cf-input" rows={2} value={metaDescription} onChange={(e) => setMetaDescription(e.target.value)} maxLength={500} />
            </div>
            <ArchiveSeoPreview kind="category" slug={slug || toSlug(name)} contentId={editingId} onSaved={categories.reload} archive={{
              name: name.trim(), description: description.trim(), meta_title: metaTitle.trim(), meta_description: metaDescription.trim(), image_url: imageUrl,
              seo_controls: categoriesById.get(editingId ?? -1)?.seo_controls,
              post_count: editingId === null ? 0 : categoriesById.get(editingId)?.post_count,
            }} />
            <div className="cf-row-actions">
              <button type="submit" className="cf-button cf-button-primary" disabled={pending !== undefined || name.trim().length < 2}>
                <AdminOutlineIcon name={editingId ? "check" : "plus"} size={17} />
                {pending === "save" ? "Saving…" : editingId ? "Update Category" : "Create Category"}
              </button>
              {editingId && (
                <button type="button" className="cf-button" onClick={resetForm}>Cancel</button>
              )}
            </div>
          </form>
        </section>

        <section className="cf-panel" aria-label="Category list" aria-busy={categories.loading}>
          <AdminPanelHeader title="All Categories" icon="tag" />
          <AdminResult {...categories} empty="No categories yet" icon="tag">
            {items.length > 0 && (
              <AdminTable
                label="Categories" searchFields={["name","slug","description"]}
                rows={items}
                columns={[
                  {
                    title: "Name",
                    layout: "wide",
                    cell: (category) => (
                      <div>
                        <span className="cf-cell-title">{category.parent_name ? `${category.parent_name} → ${category.name}` : category.name}</span>
                        {category.description && <span className="cf-cell-meta">{category.description}</span>}
                      </div>
                    ),
                  },
                  { title: "Slug", cell: (category) => <code>{category.slug}</code> },
                  { title: "Posts", cell: (category) => <a href={`/category/${category.slug}`} target="_blank" rel="noopener noreferrer">{category.post_count}</a> },
                  { title: "SEO Score", cell: (category) => {
                    if (!seoSettings.data) return <AdminSeoScore unavailable="Waiting for site SEO settings."/>;
                    const settings=seoSettings.data.settings;
                    const report=analyzeArchiveSeo("category", category.slug, category, {globalIndexEnabled:settings.seo_robots_index!==false,siteTitle:settings.site_title??"",robotsTxt:settings.robots_txt??"",redirectConfigured:hasActiveSeoRedirect(redirects.data?.items,seoPublicPath("category",category.slug))});
                    return <AdminSeoScore score={report.score} unavailable={report.unavailable}/>;
                  } },
                  {
                    title: "Actions",
                    layout: "actions",
                    cell: (category) => (
                      <div className="cf-row-actions">
                        <button type="button" className="cf-button cf-button-small" onClick={() => startEdit(category)}>
                          <AdminOutlineIcon name="edit" size={14} /> Edit
                        </button>
                        <button type="button" className="cf-button cf-button-small cf-button-danger" disabled={pending !== undefined} onClick={() => void onDelete(category.id)}>
                          <AdminOutlineIcon name="trash" size={14} /> Delete
                        </button>
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </AdminResult>
        </section>
      </div>
    </div>
  );
}
