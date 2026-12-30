"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { homepagePostIds, homepageSchema, readHomepageConfig, type HomepageConfig } from "@/backend/src/homepage";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, type AdminMessage } from "@/components/admin/AdminPage";
import { AdminSearchInput } from "@/components/admin/AdminSearchInput";
import { ListingSeoPreview } from "@/components/admin/ContentSeoFields";
import { AdminImageUploadField } from "@/components/admin/AdminImageUploadField";
import { homepageListingFields, blogListingFields } from "@/lib/public-seo-audit";
import { adminFetch } from "@/lib/admin-api";
import type { PublicSettings } from "@/lib/types";

type Choice = { id: number; title: string };
type PageChoice = { slug: string; title: string; status: string };
type Options = { categories: Choice[]; tags: Choice[]; pages: PageChoice[] };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="cf-panel"><AdminPanelHeader title={title} /><div className="cf-panel-body cf-form-stack">{children}</div></section>;
}

function TextField({ label, value, onChange, max = 100, optional = false }: {
  label: string; value: string; onChange: (value: string) => void; max?: number; optional?: boolean;
}) {
  return <label className="cf-field"><span>{label}</span><input className="cf-input" value={value} maxLength={max} required={!optional} onChange={(event) => onChange(event.target.value)} /></label>;
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return <label className="cf-check"><input className="cf-check-input" type="checkbox" checked={value} onChange={(event) => onChange(event.target.checked)} /> {label}</label>;
}

function OrderedChoices({ label, ids, options, limit, automatic, onChange, names }: {
  label: string;
  ids: number[];
  options: Choice[];
  limit: number;
  automatic: string;
  onChange: (ids: number[]) => void;
  names?: Map<number, string>;
}) {
  const titles = names ?? new Map(options.map(({ id, title }) => [id, title]));

  function move(index: number, direction: number) {
    const next = ids.slice();
    const target = index + direction;
    const currentId = next[index];
    const targetId = next[target];
    if (currentId === undefined || targetId === undefined) return;
    next[index] = targetId;
    next[target] = currentId;
    onChange(next);
  }

  function add(value: string) {
    const id = Number(value);
    if (ids.length < limit && !ids.includes(id) && options.some((option) => option.id === id)) {
      onChange([...ids, id]);
    }
  }

  return (
    <div className="cf-form-stack">
      <label className="cf-field">
        <span>{label}</span>
        <select className="cf-input" value="" disabled={ids.length >= limit} onChange={(event) => add(event.currentTarget.value)}>
          <option value="" disabled>{ids.length >= limit ? `Limit reached (${limit})` : "Add an item"}</option>
          {options.filter(({ id }) => !ids.includes(id)).map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
        </select>
      </label>
      {ids.length ? (
        <ol className="ps-3 mb-0">
          {ids.map((id, index) => (
            <li key={id} className="mb-2">
              <div className="d-flex gap-2 flex-wrap align-items-center">
                <span className="me-auto">{titles.get(id) ?? `Unavailable item #${id}`}</span>
                {limit > 1 && <>
                  <button type="button" className="cf-button cf-button-small" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Move item ${index + 1} up`}>Up</button>
                  <button type="button" className="cf-button cf-button-small" disabled={index + 1 === ids.length} onClick={() => move(index, 1)} aria-label={`Move item ${index + 1} down`}>Down</button>
                </>}
                <button type="button" className="cf-button cf-button-small" onClick={() => onChange(ids.filter((entry) => entry !== id))} aria-label={`Remove item ${index + 1}`}>Remove</button>
              </div>
            </li>
          ))}
        </ol>
      ) : <small>{automatic}</small>}
    </div>
  );
}

export default function HomepageManagementPage() {
  const [config, setConfig] = useState<HomepageConfig>();
  const [options, setOptions] = useState<Options>({ categories: [], tags: [], pages: [] });
  const [postOptions, setPostOptions] = useState<Choice[]>([]);
  const [postNames, setPostNames] = useState<Map<number, string>>(() => new Map());
  const [postSearch, setPostSearch] = useState("");
  const [postLoading, setPostLoading] = useState(false);
  const [postError, setPostError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<AdminMessage>();

  async function load() {
    setLoadError("");
    try {
      const [{ settings }, categories, tags, pages] = await Promise.all([
        adminFetch<{ settings: PublicSettings }>("/api/admin/settings"),
        adminFetch<{ items: { id: number; name: string }[] }>("/api/categories"),
        adminFetch<{ items: { id: number; name: string }[] }>("/api/tags"),
        adminFetch<{ items: PageChoice[] }>("/api/admin/pages")
      ]);
      const next = readHomepageConfig(settings);
      const ids = homepagePostIds(next);
      if (ids.length) {
        const { items } = await adminFetch<{ items: Choice[] }>(`/api/posts?limit=50&ids=${ids.join(",")}`);
        setPostNames(new Map(items.map(({ id, title }) => [id, title])));
      }
      setOptions({
        categories: categories.items.map(({ id, name }) => ({ id, title: name })),
        tags: tags.items.map(({ id, name }) => ({ id, title: name })),
        pages: pages.items.filter(({ status }) => status === "published")
      });
      setConfig(next);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load the homepage settings.");
    }
  }

  useEffect(() => { void load(); }, []);

  const ready = Boolean(config);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setPostLoading(true);
    setPostError("");
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ limit: "50", search: postSearch.trim() });
      void adminFetch<{ items: Choice[] }>(`/api/posts?${query}`, { signal: controller.signal }).then(({ items }) => {
        if (controller.signal.aborted) return;
        setPostOptions(items);
        setPostNames((current) => new Map([...current, ...items.map(({ id, title }) => [id, title] as const)]));
      }).catch(() => {
        if (!controller.signal.aborted) setPostError("Could not load posts. Change the search to try again.");
      }).finally(() => {
        if (!controller.signal.aborted) setPostLoading(false);
      });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [ready, postSearch]);

  function update<K extends keyof HomepageConfig>(key: K, change: Partial<HomepageConfig[K]>) {
    setConfig((current) => current && ({ ...current, [key]: { ...current[key], ...change } }));
  }

  function updateWidget<K extends "about" | "popular" | "topics" | "newsletter" | "tags">(key: K, change: Partial<HomepageConfig["sidebar"][K]>) {
    setConfig((current) => current && ({
      ...current, sidebar: { ...current.sidebar, [key]: { ...current.sidebar[key], ...change } }
    }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const parsed = homepageSchema.safeParse(config);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setMessage({ text: issue ? `${issue.path.join(" → ")}: ${issue.message}` : "Check homepage settings before saving.", error: true });
      return;
    }
    setSaving(true);
    setMessage(undefined);
    try {
      await adminFetch("/api/admin/settings", { method: "PUT", body: JSON.stringify({ homepage: parsed.data }) });
      setConfig(parsed.data);
      setMessage({ text: "Homepage saved." });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not save the homepage.", error: true });
    } finally {
      setSaving(false);
    }
  }

  if (!config) return (
    <div className="cf-workspace">
      <AdminPageHeader title="Homepage" />
      <AdminResult loading={!loadError} error={loadError} reload={load} empty="Homepage settings are unavailable" icon="globe">{null}</AdminResult>
    </div>
  );

  const { hero, editors, latest, blogArchive, sidebar, seo } = config;
  const { about, popular, topics, newsletter, tags } = sidebar;
  const postChoices = { options: postOptions, names: postNames };

  return (
    <form className="cf-workspace" onSubmit={save}>
      <AdminPageHeader title="Homepage" actions={<>
        <Link className="cf-button" href="/" target="_blank" rel="noopener noreferrer">View Homepage</Link>
        <button className="cf-button cf-button-primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Save Homepage"}</button>
      </>} />
      {message && <AdminFeedback message={message} />}

      <fieldset className="border-0 m-0 p-0 cf-form-stack" disabled={saving}>
        <Section title="Published Posts">
          <AdminSearchInput value={postSearch} onChange={setPostSearch} placeholder="Search posts for the section pickers" />
          <small role="status">{postLoading ? "Searching posts…" : postError || `${postOptions.length} posts available to select`}</small>
        </Section>

        <div className="cf-field-pair">
          <Section title="Hero">
            <Toggle label="Show Hero" value={hero.visible} onChange={(visible) => update("hero", { visible })} />
            <OrderedChoices label="Featured post" ids={hero.postId === null ? [] : [hero.postId]} limit={1} automatic="Featured posts are selected automatically." onChange={([postId]) => update("hero", { postId: postId ?? null })} {...postChoices} />
            <Toggle label="Show Popular and Recent Tabs" value={hero.tabsVisible} onChange={(tabsVisible) => update("hero", { tabsVisible })} />
            <TextField label="Popular tab label" value={hero.popularLabel} onChange={(popularLabel) => update("hero", { popularLabel })} />
            <OrderedChoices label="Popular tab posts" ids={hero.popularIds} limit={4} automatic="Trending stories are shown first." onChange={(popularIds) => update("hero", { popularIds })} {...postChoices} />
            <TextField label="Recent tab label" value={hero.recentLabel} onChange={(recentLabel) => update("hero", { recentLabel })} />
            <OrderedChoices label="Recent tab posts" ids={hero.recentIds} limit={4} automatic="Most recent stories are shown first." onChange={(recentIds) => update("hero", { recentIds })} {...postChoices} />
          </Section>

          <div className="cf-form-stack">
            <Section title="Editor’s Pick">
              <Toggle label="Show Editor’s Pick" value={editors.visible} onChange={(visible) => update("editors", { visible })} />
              <TextField label="Editor’s Pick heading" value={editors.title} onChange={(title) => update("editors", { title })} />
              <OrderedChoices label="Editor’s Pick posts" ids={editors.postIds} limit={5} automatic="Posts marked Editor’s Pick are used automatically." onChange={(postIds) => update("editors", { postIds })} {...postChoices} />
            </Section>
            <Section title="Latest Posts and Search">
              <Toggle label="Show Latest Posts on Homepage" value={latest.visible} onChange={(visible) => update("latest", { visible })} />
              <TextField label="Latest Posts heading" value={latest.title} onChange={(title) => update("latest", { title })} />
              <div className="cf-field-pair">
                <label className="cf-field"><span>Layout</span><select className="cf-input" value={latest.layout} onChange={(event) => update("latest", { layout: event.target.value === "grid" ? "grid" : "list" })}><option value="list">List</option><option value="grid">Grid</option></select></label>
                <label className="cf-field"><span>Maximum posts</span><input className="cf-input" type="number" min={1} max={24} required value={latest.limit || ""} onChange={(event) => update("latest", { limit: Number(event.target.value) })} /></label>
              </div>
              <OrderedChoices label="Latest Posts selection" ids={latest.postIds} limit={24} automatic="Most recent stories are shown first." onChange={(postIds) => update("latest", { postIds })} {...postChoices} />
              <TextField label="Search heading before query" value={latest.searchTitle} onChange={(searchTitle) => update("latest", { searchTitle })} />
              <TextField label="Search results heading" value={latest.matchingTitle} onChange={(matchingTitle) => update("latest", { matchingTitle })} />
              <TextField label="Empty results message" value={latest.emptyText} max={200} onChange={(emptyText) => update("latest", { emptyText })} />
            </Section>
          </div>
        </div>

        <Section title="Sidebar">
          <Toggle label="Show Homepage Sidebar" value={sidebar.visible} onChange={(visible) => update("sidebar", { visible })} />
          <Toggle label="Allow Sidebar Ad" value={sidebar.adVisible} onChange={(adVisible) => update("sidebar", { adVisible })} />
          <Link href="/admin/google-integrations">Manage ad placements</Link>
        </Section>

        <div className="cf-field-pair">
          <Section title="About Widget">
            <Toggle label="Show About Widget" value={about.visible} onChange={(visible) => updateWidget("about", { visible })} />
            <label className="cf-field"><span>About text</span><textarea className="cf-input" rows={3} maxLength={500} placeholder="Use the shared About copy" value={about.text ?? ""} onChange={(event) => updateWidget("about", { text: event.target.value || null })} /></label>
            <Toggle label="Show Social Icons" value={about.showSocial} onChange={(showSocial) => updateWidget("about", { showSocial })} />
            <Link href="/admin/social-media">Manage social profiles</Link>
          </Section>
          <Section title="Popular Posts Widget">
            <Toggle label="Show Popular Posts Widget" value={popular.visible} onChange={(visible) => updateWidget("popular", { visible })} />
            <TextField label="Popular Posts heading" value={popular.title} onChange={(title) => updateWidget("popular", { title })} />
            <OrderedChoices label="Sidebar popular posts" ids={popular.postIds} limit={3} automatic="Trending stories are shown first." onChange={(postIds) => updateWidget("popular", { postIds })} {...postChoices} />
          </Section>
          <Section title="Explore Topics">
            <Toggle label="Show Explore Topics" value={topics.visible} onChange={(visible) => updateWidget("topics", { visible })} />
            <TextField label="Explore Topics heading" value={topics.title} onChange={(title) => updateWidget("topics", { title })} />
            <OrderedChoices label="Topic categories" ids={topics.categoryIds} options={options.categories} limit={30} automatic="All available categories are shown." onChange={(categoryIds) => updateWidget("topics", { categoryIds })} />
          </Section>
          <Section title="Newsletter">
            <Toggle label="Show Newsletter" value={newsletter.visible} onChange={(visible) => updateWidget("newsletter", { visible })} />
            <TextField label="Newsletter heading" value={newsletter.title} onChange={(title) => updateWidget("newsletter", { title })} />
            <TextField label="Newsletter copy (blank uses shared copy)" value={newsletter.headline ?? ""} max={160} optional onChange={(value) => updateWidget("newsletter", { headline: value || null })} />
            <TextField label="Email placeholder" value={newsletter.placeholder} onChange={(placeholder) => updateWidget("newsletter", { placeholder })} />
            <TextField label="Sign-up button" value={newsletter.buttonLabel} onChange={(buttonLabel) => updateWidget("newsletter", { buttonLabel })} />
            <label className="cf-field"><span>Privacy page</span><select className="cf-input" value={newsletter.privacySlug ?? ""} onChange={(event) => updateWidget("newsletter", { privacySlug: event.target.value || null })}>
              <option value="">Hide privacy link</option>
              {newsletter.privacySlug && !options.pages.some(({ slug }) => slug === newsletter.privacySlug) && <option value={newsletter.privacySlug}>Unavailable: {newsletter.privacySlug}</option>}
              {options.pages.map(({ slug, title }) => <option key={slug} value={slug}>{title}</option>)}
            </select></label>
            <TextField label="Privacy line" value={newsletter.privacyText} max={160} optional onChange={(privacyText) => updateWidget("newsletter", { privacyText })} />
            <TextField label="Privacy link label" value={newsletter.privacyLabel} onChange={(privacyLabel) => updateWidget("newsletter", { privacyLabel })} />
          </Section>
          <Section title="Tag Clouds">
            <Toggle label="Show Tag Clouds" value={tags.visible} onChange={(visible) => updateWidget("tags", { visible })} />
            <TextField label="Tag Clouds heading" value={tags.title} onChange={(title) => updateWidget("tags", { title })} />
            <OrderedChoices label="Tag selection" ids={tags.tagIds} options={options.tags} limit={30} automatic="All available tags are shown." onChange={(tagIds) => updateWidget("tags", { tagIds })} />
          </Section>
          <Section title="Homepage SEO">
            <TextField label="Page title" value={seo.title} max={255} onChange={(title) => update("seo", { title })} />
            <label className="cf-field"><span>Page description</span><textarea className="cf-input" rows={3} maxLength={500} required value={seo.description} onChange={(event) => update("seo", { description: event.target.value })} /></label>
            <TextField label="Social title" value={seo.socialTitle} max={255} optional onChange={socialTitle => update("seo", { socialTitle })} />
            <label className="cf-field"><span>Social description</span><textarea className="cf-input" rows={2} maxLength={500} value={seo.socialDescription} onChange={event => update("seo", { socialDescription: event.target.value })} /></label>
            <AdminImageUploadField id="home-seo-image" label="Social image" value={seo.socialImage} onChange={socialImage => update("seo", { socialImage })} folder="SEO" />
            <ListingSeoPreview kind="homepage" slug="" contentId={0} preferredPostId={hero.visible?hero.postId:null} fields={homepageListingFields(seo)} />
          </Section>
          <Section title="Blog Archive Display">
            <div className="cf-field-pair">
              <label className="cf-field"><span>Blog layout</span><select className="cf-input" value={blogArchive.layout} onChange={(event) => update("blogArchive", { layout: event.target.value === "list" ? "list" : "grid" })}><option value="grid">Grid</option><option value="list">List</option></select></label>
              <label className="cf-field"><span>Posts per page</span><input className="cf-input" type="number" min={1} max={50} step={1} required value={blogArchive.limit || ""} onChange={(event) => update("blogArchive", { limit: Number(event.target.value) })} /></label>
            </div>
            <p className="cf-muted small mb-0">Controls the public Blog archive independently of the homepage&apos;s latest posts.</p>
            <Link className="cf-button" href="/blog" target="_blank" rel="noopener noreferrer">View Blog</Link>
          </Section>
          <Section title="Blog Archive SEO">
            <TextField label="Blog SEO title" value={seo.blogTitle} max={255} onChange={blogTitle => update("seo", { blogTitle })} />
            <label className="cf-field"><span>Blog meta description</span><textarea className="cf-input" rows={3} maxLength={500} required value={seo.blogDescription} onChange={event => update("seo", { blogDescription: event.target.value })} /></label>
            <TextField label="Blog social title" value={seo.blogSocialTitle} max={255} optional onChange={blogSocialTitle => update("seo", { blogSocialTitle })} />
            <label className="cf-field"><span>Blog social description</span><textarea className="cf-input" rows={2} maxLength={500} value={seo.blogSocialDescription} onChange={event => update("seo", { blogSocialDescription: event.target.value })} /></label>
            <AdminImageUploadField id="blog-seo-image" label="Blog social image" value={seo.blogSocialImage} onChange={blogSocialImage => update("seo", { blogSocialImage })} folder="SEO" />
            <ListingSeoPreview kind="blog" slug="" contentId={0} fields={blogListingFields(seo)} />
          </Section>
        </div>

        <Section title="Shared Website Sections">
          <div className="d-flex gap-3 flex-wrap">
            <Link href="/admin/header">Header</Link><Link href="/admin/menus">Menus</Link><Link href="/admin/footer">Footer and Instagram</Link><Link href="/admin/social-media">Social profiles</Link>
          </div>
        </Section>
      </fieldset>
    </form>
  );
}
