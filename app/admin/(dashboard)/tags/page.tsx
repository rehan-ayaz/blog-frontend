"use client";

import { ArchiveSeoPreview } from "@/components/admin/ContentSeoFields";
import { AdminSeoScore } from "@/components/admin/AdminSeoScore";
import { analyzeArchiveSeo } from "@/lib/public-seo-audit";
import { hasActiveSeoRedirect, seoPublicPath, type SeoRedirect } from "@/backend/src/seo-analysis";

import { useState, type FormEvent } from "react";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, AdminTable, type AdminMessage } from "@/components/admin/AdminPage";
import { AdminSlugField, toSlug } from "@/components/admin/AdminSlugField";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";

interface TagRow {
  seo_controls?: unknown;
  id: number;
  name: string;
  slug: string;
  description?: string;
  meta_title?: string;
  meta_description?: string;
  post_count?: number;
  published_post_count?: number;
}

export default function AdminTagsPage() {
  const tags = useAdminResource<{ items: TagRow[] }>("/api/tags");
  const seoSettings = useAdminResource<{ settings: { seo_robots_index?: boolean; robots_txt?: string; site_title?: string } }>("/api/settings/public?view=current");
  const redirects=useAdminResource<{items:SeoRedirect[]}>("/api/admin/redirects");
  const items = tags.data?.items ?? [];

  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [metaTitle, setMetaTitle] = useState("");
  const [metaDescription, setMetaDescription] = useState("");

  const [message, setMessage] = useState<AdminMessage>();
  const [pending, setPending] = useState<"save" | number>();

  function startEdit(t: TagRow) {
    setEditingId(t.id);
    setName(t.name);
    setSlug(t.slug);
    setSlugTouched(true);
    setDescription(t.description || "");
    setMetaTitle(t.meta_title || "");
    setMetaDescription(t.meta_description || "");
    setMessage(undefined);
  }

  function resetForm() {
    setEditingId(null);
    setName("");
    setSlug("");
    setSlugTouched(false);
    setDescription("");
    setMetaTitle("");
    setMetaDescription("");
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setPending("save");
    setMessage(undefined);
    try {
      const payload = {
        name: name.trim(),
        slug: slug.trim() || toSlug(name),
        description: description.trim(),
        meta_title: metaTitle.trim(),
        meta_description: metaDescription.trim(),
      };
      if (editingId) {
        await adminFetch(`/api/admin/tags/${editingId}`, { method: "PUT", body: JSON.stringify(payload) });
        setMessage({ text: "Tag updated." });
      } else {
        await adminFetch("/api/admin/tags", { method: "POST", body: JSON.stringify(payload) });
        setMessage({ text: "Tag created." });
      }
      resetForm();
      tags.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not save tag.", error: true });
    } finally {
      setPending(undefined);
    }
  }

  async function onDelete(id: number) {
    if (!confirm("Delete this tag?")) return;
    setPending(id);
    setMessage(undefined);
    try {
      await adminFetch(`/api/admin/tags/${id}`, { method: "DELETE" });
      if (editingId === id) resetForm();
      setMessage({ text: "Tag deleted." });
      tags.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not delete tag.", error: true });
    } finally {
      setPending(undefined);
    }
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader title="Tags" description="Manage topic tags, descriptions, SEO metadata, and tag archives." />
      {message && <AdminFeedback message={message} />}
      <div className="cf-detail-grid cf-detail-grid-form-first">
        <section className="cf-panel">
          <AdminPanelHeader title={editingId ? "Edit Tag" : "Add Tag"} icon={editingId ? "edit" : "plus"} />
          <form className="cf-form-stack cf-panel-body" onSubmit={onSubmit}>
            <div className="cf-field">
              <label htmlFor="tag-name">Name</label>
              <input
                id="tag-name"
                className="cf-input"
                value={name}
                onChange={(e) => {
                  const next = e.target.value;
                  setName(next);
                  if (!slugTouched) setSlug(toSlug(next));
                }}
                minLength={2}
                required
              />
            </div>
            <AdminSlugField
              id="tag-slug"
              label="Tag Slug"
              prefix="/tag/"
              value={slug}
              onChange={(v) => {
                setSlugTouched(Boolean(v));
                setSlug(v);
              }}
            />
            <div className="cf-field">
              <label htmlFor="tag-desc">Description</label>
              <textarea id="tag-desc" className="cf-input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
            </div>
            <div className="cf-field">
              <label htmlFor="tag-mtitle">SEO Meta Title</label>
              <input id="tag-mtitle" className="cf-input" value={metaTitle} onChange={(e) => setMetaTitle(e.target.value)} maxLength={255} />
            </div>
            <div className="cf-field">
              <label htmlFor="tag-mdesc">SEO Meta Description</label>
              <textarea id="tag-mdesc" className="cf-input" rows={2} value={metaDescription} onChange={(e) => setMetaDescription(e.target.value)} maxLength={500} />
            </div>
            <ArchiveSeoPreview kind="tag" slug={slug || toSlug(name)} contentId={editingId} onSaved={tags.reload} archive={{
              name: name.trim(), description: description.trim(), meta_title: metaTitle.trim(), meta_description: metaDescription.trim(),
              seo_controls: items.find(t => t.id === editingId)?.seo_controls,
              published_post_count: editingId === null ? 0 : items.find(t => t.id === editingId)?.published_post_count,
              post_count: editingId === null ? 0 : items.find(t => t.id === editingId)?.post_count,
            }} />
            <div className="cf-row-actions">
              <button type="submit" className="cf-button cf-button-primary" disabled={pending !== undefined || name.trim().length < 2}>
                <AdminOutlineIcon name={editingId ? "check" : "plus"} size={17} />
                {pending === "save" ? "Saving…" : editingId ? "Update Tag" : "Create Tag"}
              </button>
              {editingId && (
                <button type="button" className="cf-button" onClick={resetForm}>Cancel</button>
              )}
            </div>
          </form>
        </section>

        <section className="cf-panel">
          <AdminPanelHeader title="All Tags" icon="tag" />
          <AdminResult {...tags} empty="No tags yet" icon="tag">
            {items.length > 0 && (
              <AdminTable
                label="Tags" searchFields={["name","slug","description"]}
                rows={items}
                columns={[
                  {
                    title: "Name",
                    layout: "wide",
                    cell: (t) => (
                      <div>
                        <span className="cf-cell-title">{t.name}</span>
                        {t.description && <span className="cf-cell-meta">{t.description}</span>}
                      </div>
                    ),
                  },
                  { title: "Slug", cell: (t) => <code>{t.slug}</code> },
                  { title: "Posts", cell: (t) => <a href={`/tag/${t.slug}`} target="_blank" rel="noopener noreferrer">{t.post_count ?? 0}</a> },
                  { title: "SEO Score", cell: (t) => {
                    if (!seoSettings.data) return <AdminSeoScore unavailable="Waiting for site SEO settings."/>;
                    const settings=seoSettings.data.settings;
                    const report=analyzeArchiveSeo("tag", t.slug, t, {globalIndexEnabled:settings.seo_robots_index!==false,siteTitle:settings.site_title??"",robotsTxt:settings.robots_txt??"",redirectConfigured:hasActiveSeoRedirect(redirects.data?.items,seoPublicPath("tag",t.slug))});
                    return <AdminSeoScore score={report.score} unavailable={report.unavailable}/>;
                  } },
                  {
                    title: "Actions",
                    layout: "actions",
                    cell: (t) => (
                      <div className="cf-row-actions">
                        <button type="button" className="cf-button cf-button-small" onClick={() => startEdit(t)}>
                          <AdminOutlineIcon name="edit" size={14} /> Edit
                        </button>
                        <button type="button" className="cf-button cf-button-small cf-button-danger" disabled={pending !== undefined} onClick={() => void onDelete(t.id)}>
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
