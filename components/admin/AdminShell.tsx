"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { preloadMonacoForRoute } from "./monacoLoader";
import { AdminEmptyState } from "@/components/admin/AdminPage";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import { notificationCountsChanged, refreshNotificationCounts, type AdminNotificationCounts } from "@/lib/admin-notifications";

interface NavChild {
  label?: string;
  href?: string;
  group?: string;
  adminOnly?: boolean;
}

interface NavSection {
  id: string;
  label: string;
  group: "Workspace" | "Tools" | "Administration";
  icon?: string;
  href?: string;
  children?: NavChild[];
}

const NAV_SECTIONS: NavSection[] = [
  { id: "dashboard", label: "Dashboard", group: "Workspace", href: "/admin" },
  {
    id: "posts",
    label: "All Posts",
    group: "Workspace",
    icon: "content",
    children: [
      { label: "All Posts", href: "/admin/posts?status=all" },
      { label: "Add New Post", href: "/admin/post-editor" },
      { label: "Categories", href: "/admin/categories" },
      { label: "Tags", href: "/admin/tags" },
      { label: "Authors", href: "/admin/authors" }
    ]
  },
  { id: "pages", label: "Pages", group: "Workspace", icon: "website", href: "/admin/pages" },
  { id: "forms", label: "Forms", group: "Workspace", icon: "zap", href: "/admin/forms" },
  {
    id: "media",
    label: "Media Library",
    group: "Workspace",
    children: [
      { label: "All Media", href: "/admin/media?type=all" },
      { label: "Images", href: "/admin/media?type=image" },
      { label: "Documents", href: "/admin/media?type=document" },
      { label: "Cloudinary", href: "/admin/media?tab=cloudinary", adminOnly: true }
    ]
  },
  { id: "people", label: "Users", group: "Workspace", href: "/admin/users" },
  {
    id: "engagement",
    label: "Engagement",
    group: "Workspace",
    children: [
      { label: "All Comments", href: "/admin/comments?status=all" },
      { label: "Pending Comments", href: "/admin/comments?status=pending" },
      { label: "Subscribers", href: "/admin/newsletter" }
    ]
  },
  { id: "wordpress-import", label: "WordPress Import", group: "Tools", href: "/admin/posts/wordpress-import", icon: "content" },
  { id: "database-optimizer", label: "Database Optimizer", group: "Tools", href: "/admin/database-optimizer", icon: "database" },
  { id: "backup", label: "Backup", group: "Tools", href: "/admin/backup", icon: "database" },
  { id: "seo", label: "SEO Settings", group: "Tools", href: "/admin/seo" },
  { id: "article-reader", label: "Article Reader", group: "Tools", href: "/admin/article-reader" },
  {
    id: "website",
    label: "Website Management",
    group: "Administration",
    children: [
      { label: "Menu", href: "/admin/menus" },
      { label: "Header", href: "/admin/header" },
      { label: "Footer", href: "/admin/footer" },
      { label: "Social Media", href: "/admin/social-media" }
    ]
  },
  { id: "settings", label: "Settings", group: "Administration", href: "/admin/setting" },
  { id: "code-manager", label: "Custom Code", group: "Administration", icon: "code", href: "/admin/code-manager" },
  {
    id: "integrations",
    label: "Google Integrations",
    group: "Administration",
    children: [
      { label: "Search Console", href: "/admin/google-integrations?service=search_console" },
      { label: "Google Analytics 4", href: "/admin/google-integrations?service=ga4" },
      { label: "AdSense", href: "/admin/google-integrations?service=adsense" },
      { label: "Ad Manager", href: "/admin/google-integrations?service=ad_manager" },
      { label: "reCAPTCHA", href: "/admin/google-integrations?service=recaptcha" }
    ]
  },
  { id: "palette", label: "Design Settings", group: "Administration", href: "/admin/design-system" },
  { id: "security", label: "Security Settings", group: "Administration", href: "/admin/security" }
];

type SearchHit = { id: number; label: string; kind: "post" | "page" | "form" | "media" };
type SearchTarget = { label: string; href: string; keywords?: string; adminOnly?: boolean };

const searchSections: SearchTarget[] = [
    { label: "Homepage", href: "/admin/homepage", keywords: "home page front page hero editor picks" },
  { label: "Pages", href: "/admin/pages", keywords: "site pages static pages" },
  { label: "SEO Settings", href: "/admin/seo", keywords: "seo management search optimization AEO GEO" },
  { label: "Article Reader", href: "/admin/article-reader", keywords: "text to speech audio read aloud" },
  { label: "Design Settings", href: "/admin/design-system", keywords: "design system global theme colors fonts typography" },
  { label: "Media Library", href: "/admin/media?type=all", keywords: "uploads assets photos files" },
  { label: "Google Integrations", href: "/admin/google-integrations?service=search_console" },
  { label: "Form Submissions", href: "/admin/forms?view=submissions", keywords: "responses entries" },
  { label: "Settings", href: "/admin/setting", keywords: "general site name logo favicon branding custom css cache clear indexing" },
  { label: "SMTP", href: "/admin/setting?tab=smtp", keywords: "email provider mail settings" },
  { label: "API Management", href: "/admin/setting?tab=api-management", keywords: "api keys permissions" },
  { label: "Cloudinary", href: "/admin/media?tab=cloudinary", keywords: "cloudinary image uploads media migration", adminOnly: true },
  { label: "Campaigns & Templates", href: "/admin/newsletter?tab=campaigns", keywords: "newsletter email templates" },
  { label: "Contact Messages", href: "/admin/newsletter?tab=messages", keywords: "inbox contact submissions" },
  { label: "SEO Analyzer", href: "/admin/seo?tab=analyzer", keywords: "seo score audit" },
  { label: "SEO & Structured Data", href: "/admin/seo?tab=schema", keywords: "schema JSON-LD metadata" },
  { label: "XML Sitemap", href: "/admin/seo?tab=sitemap" },
  { label: "Robots.txt", href: "/admin/seo?tab=robots", keywords: "crawler indexing robots" },
  { label: "Redirects & 404s", href: "/admin/seo?tab=redirects", keywords: "broken links redirects 404" },
  { label: "Internal Linking", href: "/admin/seo?tab=linking", keywords: "related links" },
  { label: "Security Alerts", href: "/admin/security?filter=security", keywords: "audit logs" }
];

const searchKinds = [
  { kind: "post", label: "Posts", icon: "posts", route: "/admin/post-editor?id=" },
  { kind: "page", label: "Site Pages", icon: "website", route: "/admin/pages?find=" },
  { kind: "form", label: "Forms", icon: "zap", route: "/admin/forms?edit=" },
  { kind: "media", label: "Media", icon: "content", route: "/admin/media/" }
] as const;

const normalizeSearch = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function sectionMatches(item: SearchTarget, terms: string) {
  const label = normalizeSearch(item.label);
  const words = normalizeSearch(item.label + " " + (item.keywords ?? "") + " " + item.href);
  if (!terms || !terms.split(" ").every((term) => words.includes(term))) return -1;
  return label === terms ? 0 : label.startsWith(terms) ? 1 : label.includes(terms) ? 2 : 3;
}

type Theme = "light" | "dark" | "system";
type HeaderPanel = "theme" | "notifications" | "account";

const themes = [
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "system", label: "System", icon: "monitor" }
] as const;

const navGroups = [
  { title: "Workspace", items: NAV_SECTIONS.filter((s) => s.group === "Workspace") },
  { title: "Tools", items: NAV_SECTIONS.filter((s) => s.group === "Tools") },
  { title: "Administration", items: NAV_SECTIONS.filter((s) => s.group === "Administration") }
];

const menuId = (panel: HeaderPanel) => 'cf-' + panel + '-panel';

const AdminRoleContext = createContext<string | undefined>(undefined);
export const useAdminRole = () => useContext(AdminRoleContext);

export function AdminShell({ children, brand = "ContentFlow", logo, darkLogo }: {
  children: React.ReactNode;
  brand?: string;
  logo?: string;
  darkLogo?: string;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const path = pathname.replace(/\/$/, "");
  const route = path + "?" + searchParams.toString();
  useEffect(() => { preloadMonacoForRoute(path); }, [path]);
  const [miniSidebar, setMiniSidebar] = useState(false);
  const [desktop, setDesktop] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [navTooltip, setNavTooltip] = useState<{ label: string; top: number; target: HTMLElement } | null>(null);
  const compactDesktop = desktop && miniSidebar;
  const [expanded, setExpanded] = useState<{ route: string; id: string }>();
  const [theme, setTheme] = useState<Theme>("light");
  const [dark, setDark] = useState(false);
  const brandLogo = dark ? darkLogo : logo;
  const [failedLogo, setFailedLogo] = useState<string>();
  const [panel, setPanel] = useState<HeaderPanel | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [adminSearch, setAdminSearch] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [recordSearch, setRecordSearch] = useState<{ query: string; role: string; items: SearchHit[]; failed?: boolean }>();
  const [cmCanView, setCmCanView] = useState(true);
  const [cmSearchAllowed, setCmSearchAllowed] = useState(false);
  const { data: profile, loading: profileLoading, error: profileError, reload: reloadProfile } =
    useAdminResource<{ user: { avatar_url?: string; role: string } }>("/api/auth/me");
  const userRole = profile?.user.role;
  const canManageUsers = userRole === "admin";
  const editorial = canManageUsers || userRole === "editor";
  const writer = userRole === "author" || userRole === "contributor";
  const visibleGroups = editorial ? navGroups : [{ title: "Workspace", items: [
    ...(writer ? [{ ...NAV_SECTIONS[1]!, label: "My Posts", children: NAV_SECTIONS[1]!.children!.slice(0, 2) }] : []),
    { id: "profile", group: "Workspace" as const, label: "My Profile", href: "/admin/profile" }
  ] }];
  const usersPage = path === "/admin/users" || path === "/admin/roles" || path === "/admin/backup";
  const canOpen = (editorial && (!usersPage || canManageUsers)) ||
    path === "/admin/profile" || (writer && ["/admin/posts", "/admin/post-editor"].includes(path));
  const [notificationCounts, setNotificationCounts] = useState<AdminNotificationCounts>();
  const [notificationError, setNotificationError] = useState(false);
  const notificationTotal = notificationCounts &&
    notificationCounts.unreadForms + notificationCounts.pendingComments + (notificationCounts.securityAlerts ?? 0);

  useEffect(() => {
    window.addEventListener("contentflow:profile-changed", reloadProfile);
    return () => window.removeEventListener("contentflow:profile-changed", reloadProfile);
  }, [reloadProfile]);

  useEffect(() => {
    if (!editorial) return;
    let cancelled = false;
    void adminFetch<{ permissions?: { view?: boolean } }>("/api/admin/code-manager/me-permissions")
      .then((res) => {
        if (!cancelled && res.permissions) {
          setCmCanView(Boolean(res.permissions.view));
          setCmSearchAllowed(Boolean(res.permissions.view));
        }
      })
      .catch(() => {
        // Keep existing nav behavior on transient errors
      });
    return () => {
      cancelled = true;
    };
  }, [editorial]);

  useEffect(() => {
    if (!editorial) return;
    let request: AbortController | undefined;

    function refresh() {
      if (document.hidden) return;
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void adminFetch<AdminNotificationCounts>("/api/admin/notification-counts", { signal: controller.signal }).then(
        (counts) => {
          if (controller.signal.aborted) return;
          setNotificationCounts(counts);
          setNotificationError(false);
        },
        () => {
          if (!controller.signal.aborted) setNotificationError(true);
        }
      );
    }

    refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener(notificationCountsChanged, refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      window.removeEventListener(notificationCountsChanged, refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [editorial]);

  useEffect(() => {
    if (userRole && !canOpen) router.replace(path === "/admin" && writer ? "/admin/posts" : "/admin/profile");
  }, [canOpen, path, router, userRole, writer]);

  const headerControls = useRef<HTMLDivElement>(null);
  const searchWrap = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sidebarTrigger = useRef<HTMLButtonElement>(null);
  const sidebarClose = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const main = useRef<HTMLElement>(null);
  const panelTrigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem("sd-theme");
    if (saved === "dark" || saved === "system") setTheme(saved);
    setMiniSidebar(localStorage.getItem("sd-mini-sidebar") === "true");

    const layout = window.matchMedia("(min-width: 1200px)");
    function onDesktop() {
      setDesktop(layout.matches);
      setNavTooltip(null);
      if (layout.matches) setMobileOpen(false);
    }
    onDesktop();
    layout.addEventListener("change", onDesktop);
    return () => layout.removeEventListener("change", onDesktop);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const previousTheme = root.getAttribute("data-theme");
    const preference = window.matchMedia("(prefers-color-scheme: dark)");
    function updateTheme() {
      const useDark = theme === "system" ? preference.matches : theme === "dark";
      root.setAttribute("data-theme", useDark ? "dark" : "light");
      setDark(useDark);
    }
    updateTheme();
    if (theme === "system") preference.addEventListener("change", updateTheme);
    return () => {
      preference.removeEventListener("change", updateTheme);
      if (previousTheme) root.setAttribute("data-theme", previousTheme);
      else root.removeAttribute("data-theme");
    };
  }, [theme]);

  useEffect(() => {
    setPanel(null);
    setMobileOpen(false);
    setNavTooltip(null);
  }, [route]);

  useEffect(() => {
    if (!panel) return;

    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !headerControls.current?.contains(event.target)) setPanel(null);
      if (event.target instanceof Node && !searchWrap.current?.contains(event.target)) setSearchFocused(false);
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPanel(null);
        panelTrigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [panel]);

  useEffect(() => {
    function onShortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInputRef.current?.focus();
        setSearchFocused(true);
      }
    }
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, []);

  const searchQuery = adminSearch.trim();
  const canSearchRecords = Boolean(userRole && (editorial || writer));
  useEffect(() => {
    if (!searchFocused || !canSearchRecords || !userRole || searchQuery.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void adminFetch<{ items: SearchHit[] }>(
        "/api/admin/search?q=" + encodeURIComponent(searchQuery),
        { signal: controller.signal, cache: "no-store" },
        { sameOrigin: process.env.NODE_ENV === "development" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname) }
      ).then(
        (res) => {
          if (!controller.signal.aborted) setRecordSearch({ query: searchQuery, role: userRole, items: res.items });
        },
        () => {
          if (!controller.signal.aborted) setRecordSearch({ query: searchQuery, role: userRole, items: [], failed: true });
        }
      );
    }, 220);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [canSearchRecords, searchFocused, searchQuery, userRole]);

  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebarClose.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileOpen]);

  function setSidebarCompact(next: boolean) {
    setMiniSidebar(next);
    setNavTooltip(null);
    localStorage.setItem("sd-mini-sidebar", String(next));
  }

  function sidebarTooltipHandlers(label: string) {
    if (!compactDesktop) return {};

    function show(target: HTMLElement) {
      const bounds = sidebar.current?.getBoundingClientRect();
      if (!bounds) return;
      const item = target.getBoundingClientRect();
      setNavTooltip({ label, top: item.top + item.height / 2 - bounds.top, target });
    }

    return {
      onPointerEnter: (event: React.PointerEvent<HTMLElement>) => {
        if (event.pointerType !== "touch") show(event.currentTarget);
      },
      onPointerLeave: (event: React.PointerEvent<HTMLElement>) => {
        if (!event.currentTarget.matches(":focus-visible")) setNavTooltip(null);
      },
      onFocus: (event: React.FocusEvent<HTMLElement>) => {
        if (event.currentTarget.matches(":focus-visible")) show(event.currentTarget);
      },
      onBlur: () => setNavTooltip(null)
    };
  }

  function closeMobileSidebar(navigating = false) {
    setMobileOpen(false);
    requestAnimationFrame(() => (navigating ? main.current : sidebarTrigger.current)?.focus());
  }

  function togglePanel(next: HeaderPanel, trigger: HTMLButtonElement) {
    panelTrigger.current = trigger;
    setPanel(panel === next ? null : next);
  }

  function applyTheme(next: Theme) {
    setTheme(next);
    localStorage.setItem("sd-theme", next);
    setPanel(null);
    panelTrigger.current?.focus();
  }

  async function handleLogout() {
    setSigningOut(true);
    try {
      await adminFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Return to sign-in if the session has already expired.
    }
    router.push("/cf-panel");
  }

  function isCurrent(href: string) {
    const [destination, query] = href.split("?");
    if (destination !== path) return false;
    if (destination === "/admin/post-editor" && searchParams.get("id")) return false;
    if (destination === "/admin/media" && searchParams.get("tab") === "cloudinary" && new URLSearchParams(query).get("tab") !== "cloudinary") return false;
    if (!query) return true;
    return Array.from(new URLSearchParams(query)).every(([key, value]) => {
      const selected = searchParams.get(key);
      if (destination === "/admin/google-integrations" && key === "service") {
        const validServices = ["search_console", "ga4", "adsense", "ad_manager", "recaptcha"];
        return (selected && validServices.includes(selected) ? selected : "search_console") === value;
      }
      return (selected ?? "all") === value;
    });
  }

  const activeSection = visibleGroups.flatMap((group) => group.items).find((section) => section.children?.some((item) => item.href?.split("?")[0] === path));
  const openMenu = expanded?.route === route ? expanded.id : activeSection?.id;
  const selectedTheme = themes.find(({ value }) => value === theme) ?? themes[0];

  const searchableItems: SearchTarget[] = [
    ...visibleGroups.flatMap(({ items }) => items).flatMap((section) => {
      if (section.id === "code-manager" && !cmSearchAllowed) return [];
      if ((section.id === "people" || section.id === "database-optimizer" || section.id === "backup") && !canManageUsers) return [];
      if (section.href) return [{ label: section.label, href: section.href }];
      return (section.children ?? []).filter(item => !item.adminOnly || canManageUsers).flatMap((item) => item.href && item.label
        ? [{ label: item.label, href: item.href, keywords: section.label }]
        : []);
    }),
    ...(editorial ? [...searchSections.filter((item) => (!item.adminOnly && !item.href.includes("?filter=security")) || canManageUsers),
      { label: "My Profile", href: "/admin/profile" }] : [])
  ];
  const searchTerms = normalizeSearch(searchQuery);
  const matchingSections = [...new Map(searchableItems.map((item) => [item.href, item])).values()]
    .map((item) => ({ item, rank: sectionMatches(item, searchTerms) }))
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => item);
  const currentRecordSearch = recordSearch?.query === searchQuery && recordSearch.role === userRole ? recordSearch : undefined;
  const matchingRecords = (canSearchRecords ? currentRecordSearch?.items ?? [] : []).map((item) => ({
    ...item,
    href: searchKinds.find(({ kind }) => kind === item.kind)!.route + item.id
  }));
  const searchingRecords = canSearchRecords && searchQuery.length >= 2 && !currentRecordSearch;

  function closeSearch() {
    setSearchFocused(false);
    setAdminSearch("");
    setRecordSearch(undefined);
  }
  return (
    <div className="cf-admin" data-compact={miniSidebar} data-drawer-open={mobileOpen}>
      <a className="cf-skip-link" href="#cf-main" inert={mobileOpen}>Skip to content</a>
      {mobileOpen && <div className="cf-sidebar-backdrop" aria-hidden="true" onClick={() => closeMobileSidebar()} />}

      <aside
        aria-label="Admin navigation"
        className="cf-sidebar"
        id="cf-sidebar"
        ref={sidebar}
        onKeyDown={(event) => {
          if (event.key === "Escape") setNavTooltip(null);
          if (!mobileOpen) return;
          if (event.key === "Escape") closeMobileSidebar();
          if (event.key !== "Tab") return;

          const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("a[href], button")).filter((item) => item.getClientRects().length);
          const first = items.at(0);
          const last = items.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <div className="cf-sidebar-top">
          <Link href="/admin" className="cf-brand" aria-label={brand + " dashboard"} {...sidebarTooltipHandlers(brand + " dashboard")} onClick={() => mobileOpen && closeMobileSidebar(true)}>
            {brandLogo && brandLogo !== failedLogo ? (
              <img className="cf-brand-logo" src={brandLogo} alt={brand} onError={() => setFailedLogo(brandLogo)} />
            ) : (
              <>
                <span className="cf-brand-mark"><AdminOutlineIcon name="content" size={21} /></span>
                <span className="cf-brand-copy"><strong>{brand}</strong><small>Publishing CMS</small></span>
              </>
            )}
          </Link>
          <button ref={sidebarClose} type="button" className="cf-control cf-icon-button cf-sidebar-close" aria-label="Close navigation" onClick={() => closeMobileSidebar()}>
            <AdminOutlineIcon name="close" size={20} />
          </button>
        </div>
        <nav className="cf-nav" aria-label="Admin sections"
          onPointerOver={(event) => { const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]"); if (link) preloadMonacoForRoute(link.pathname); }}
          onFocus={(event) => { const link = event.target.closest<HTMLAnchorElement>("a[href]"); if (link) preloadMonacoForRoute(link.pathname); }}
          onScroll={compactDesktop ? (event) => {
          if (!navTooltip || !event.currentTarget.contains(navTooltip.target)) return;
          const bounds = sidebar.current?.getBoundingClientRect();
          const nav = event.currentTarget.getBoundingClientRect();
          const item = navTooltip.target.getBoundingClientRect();
          const center = item.top + item.height / 2;
          setNavTooltip(bounds && center >= nav.top && center <= nav.bottom
            ? { ...navTooltip, top: center - bounds.top }
            : null);
        } : undefined}>
          {visibleGroups.map(({ title, items }) => (
            <div className="cf-nav-group" key={title}>
              <p className="cf-nav-heading">{title}</p>
              <ul className="cf-nav-list">
                {items
                  .filter((section) => (section.id !== "code-manager" || cmCanView) &&
                    ((section.id !== "people" && section.id !== "database-optimizer" && section.id !== "backup") || canManageUsers))
                  .map((section) => {
                  const editingHomepage = section.id === "pages" && path === "/admin/homepage";
                  const active = section.id === "posts"
                    ? path === "/admin/posts" || path === "/admin/post-editor"
                    : section.id === "code-manager"
                      ? path === "/admin/code-manager"
                      : section.href
                        ? isCurrent(section.href)
                        : activeSection?.id === section.id;
                  const isOpen = openMenu === section.id && (!miniSidebar || mobileOpen);
                  const tooltipHandlers = sidebarTooltipHandlers(section.label);
                  const sectionLabel = (
                    <>
                      <AdminOutlineIcon name={section.icon ?? section.id} size={18} />
                      <span className="cf-nav-label">{section.label}</span>
                    </>
                  );

                  return (
                    <li key={section.id}>
                      {section.href ? (
                        <Link href={section.href} className="cf-nav-item" title={compactDesktop ? undefined : section.label} aria-label={section.label} aria-current={editingHomepage ? "location" : active ? "page" : undefined} {...tooltipHandlers} onClick={() => mobileOpen && closeMobileSidebar(true)}>
                          {sectionLabel}
                        </Link>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="cf-nav-item"
                            title={compactDesktop ? undefined : section.label}
                            aria-label={section.label}
                            {...tooltipHandlers}
                            aria-expanded={isOpen}
                            aria-controls={'cf-nav-' + section.id}
                            data-active={active || undefined}
                            onClick={() => {
                              if (miniSidebar && !mobileOpen) setSidebarCompact(false);
                              setExpanded({ route, id: isOpen ? "" : section.id });
                            }}
                          >
                            {sectionLabel}
                            <AdminOutlineIcon name="chevron-down" size={14} className="cf-nav-chevron" />
                          </button>
                          <ul className="cf-subnav" id={'cf-nav-' + section.id} hidden={!isOpen}>
                            {section.children?.filter(entry => !entry.adminOnly || canManageUsers).map((entry) => entry.href ? (
                              <li key={entry.href}>
                                <Link href={entry.href} aria-current={isCurrent(entry.href) ? "page" : undefined} onClick={() => mobileOpen && closeMobileSidebar(true)}>
                                  {entry.label}
                                </Link>
                              </li>
                            ) : <li key={entry.group} className="cf-subnav-heading">{entry.group}</li>)}
                          </ul>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        {compactDesktop && navTooltip && (
          <span key={navTooltip.label} className="cf-sidebar-tooltip" style={{ top: navTooltip.top }} aria-hidden="true">
            {navTooltip.label}
          </span>
        )}
      </aside>

      <header className="cf-header" inert={mobileOpen}>
        <div className="cf-header-start">
          <button
            ref={sidebarTrigger}
            type="button"
            className="cf-control cf-icon-button cf-sidebar-toggle"
            aria-label="Toggle navigation"
            aria-controls="cf-sidebar"
            aria-expanded={desktop ? !miniSidebar : mobileOpen}
            title="Toggle navigation"
            onClick={() => {
              setPanel(null);
              if (desktop) setSidebarCompact(!miniSidebar);
              else setMobileOpen(true);
            }}
          >
            <AdminOutlineIcon name="sidebar" size={19} />
          </button>
          <Link href="/admin" className="cf-header-home">{brand}</Link>
          <div className="cf-header-search" ref={searchWrap}>
            <form
              className="cf-header-search-form"
              onSubmit={(e) => {
                e.preventDefault();
                const first = matchingSections[0] ?? matchingRecords[0];
                if (first) {
                  closeSearch();
                  router.push(first.href);
                }
              }}
            >
              <span className="cf-header-search-icon" aria-hidden="true">
                <AdminOutlineIcon name="seo" size={15} />
              </span>
              <input
                ref={searchInputRef}
                type="text"
                className="cf-header-search-input"
                placeholder="Search admin panel…"
                aria-label="Search admin panel"
                maxLength={120}
                value={adminSearch}
                onFocus={() => setSearchFocused(true)}
                onChange={(e) => {
                  setAdminSearch(e.target.value);
                  setSearchFocused(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setSearchFocused(false);
                    searchInputRef.current?.blur();
                  }
                }}
              />
              {adminSearch ? (
                <button
                  type="button"
                  className="cf-header-search-clear"
                  aria-label="Clear search"
                  onClick={() => {
                    setAdminSearch("");
                    setRecordSearch(undefined);
                    searchInputRef.current?.focus();
                  }}
                >
                  ×
                </button>
              ) : (
                <kbd className="cf-header-search-kbd">Ctrl K</kbd>
              )}
            </form>
            {searchFocused && searchQuery ? (
              <div className="cf-header-search-popover">
                {matchingSections.length > 0 && (
                  <>
                    <div className="cf-search-group-label">Admin Sections</div>
                    {matchingSections.map((item) => (
                      <Link key={item.href} href={item.href} className="cf-popover-item" onClick={closeSearch}>
                        <AdminOutlineIcon name="content" size={14} />
                        <span className="text-truncate">{item.label}</span>
                      </Link>
                    ))}
                  </>
                )}
                {searchKinds.map(({ kind, label, icon }) => {
                  const items = matchingRecords.filter((item) => item.kind === kind);
                  return items.length > 0 && (
                    <div key={kind}>
                      <div className="cf-search-group-label">{label}</div>
                      {items.map((item) => (
                        <Link key={item.href} href={item.href} className="cf-popover-item" onClick={closeSearch}>
                          <AdminOutlineIcon name={icon} size={14} />
                          <span className="text-truncate">{item.label}</span>
                        </Link>
                      ))}
                    </div>
                  );
                })}
                <div role="status" className="px-2 small cf-muted">
                  {searchingRecords ? "Searching content…" : currentRecordSearch?.failed
                    ? "Content search is unavailable. You can still open admin sections."
                    : !matchingSections.length && !matchingRecords.length
                      ? searchQuery.length < 2 && canSearchRecords ? "Type at least 2 characters to search content." : "No matching sections or content."
                      : ""}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="cf-header-controls" ref={headerControls}>
          <a href="/" target="_blank" rel="noopener noreferrer" className="cf-control cf-site-link" aria-label="View Site (opens in a new tab)" title="Open the public site in a new tab" onClick={() => setPanel(null)}>
            <span>View Site</span><AdminOutlineIcon name="external" size={15} />
          </a>

          <div className="cf-header-group">
            <div className="cf-header-disclosure">
              <button type="button" className="cf-control cf-icon-button" aria-label={'Appearance: ' + selectedTheme.label} title="Change appearance"
                aria-expanded={panel === "theme"} aria-controls={menuId("theme")} onClick={(event) => togglePanel("theme", event.currentTarget)}>
                <AdminOutlineIcon name={selectedTheme.icon} size={19} />
              </button>
              <div className="cf-popover cf-theme-popover" id={menuId("theme")} hidden={panel !== "theme"}>
                <div className="cf-popover-title">Appearance</div>
                {themes.map(({ value, label, icon }) => (
                  <button key={value} type="button" className="cf-popover-item" aria-pressed={theme === value} onClick={() => applyTheme(value)}>
                    <AdminOutlineIcon name={icon} size={17} />
                    <span>{label}</span>
                    {theme === value && <AdminOutlineIcon name="check" size={16} className="cf-option-check" />}
                  </button>
                ))}
              </div>
            </div>

            {editorial && <><div className="cf-header-disclosure cf-alerts">
              <button type="button" className="cf-control cf-icon-button cf-alert-trigger"
                aria-label={notificationTotal === undefined ? "Notifications" : `Notifications (${notificationTotal})`} title="Notifications"
                aria-expanded={panel === "notifications"} aria-controls={menuId("notifications")} onClick={(event) => {
                  if (panel !== "notifications") refreshNotificationCounts();
                  togglePanel("notifications", event.currentTarget);
                }}>
                <AdminOutlineIcon name="bell" size={19} />
                {notificationTotal !== undefined && notificationTotal > 0 && (
                  <span className="cf-alert-badge" aria-hidden="true">{notificationTotal > 99 ? "99+" : notificationTotal}</span>
                )}
              </button>
              <div className="cf-popover cf-alert-popover" id={menuId("notifications")} hidden={panel !== "notifications"}>
                <div className="cf-popover-title">Notifications</div>
                {notificationError ? <p className="cf-alert-message" role="status">Could not refresh counts.</p>
                  : !notificationCounts && <p className="cf-alert-message" role="status">Loading counts…</p>}
                <Link className="cf-popover-item" href="/admin/forms?view=submissions&status=unread" onClick={() => setPanel(null)}>
                  <AdminOutlineIcon name="zap" size={17} /><span>Unread forms<small>Form submissions</small></span>
                  {notificationCounts && <span className="cf-alert-count">{notificationCounts.unreadForms}</span>}
                </Link>
                <Link className="cf-popover-item" href="/admin/comments?status=pending" onClick={() => setPanel(null)}>
                  <AdminOutlineIcon name="engagement" size={17} /><span>Pending comments<small>Awaiting moderation</small></span>
                  {notificationCounts && <span className="cf-alert-count">{notificationCounts.pendingComments}</span>}
                </Link>
                {notificationCounts && notificationCounts.securityAlerts !== null && (
                  <Link className="cf-popover-item" href="/admin/security?filter=security" onClick={() => setPanel(null)}>
                    <AdminOutlineIcon name="security" size={17} /><span>Security alerts<small>Last 24 hours</small></span>
                    <span className="cf-alert-count">{notificationCounts.securityAlerts}</span>
                  </Link>
                )}
                <Link className="cf-popover-item" href="/admin/setting#cache" onClick={() => setPanel(null)}>
                  <AdminOutlineIcon name="database" size={17} /><span>Cache controls<small>Manage the public site cache</small></span>
                </Link>
              </div>
            </div>

            <Link href="/admin/setting" className="cf-control cf-icon-button" aria-label="Settings" title="Settings" aria-current={path === "/admin/setting" ? "page" : undefined} onClick={() => setPanel(null)}>
              <AdminOutlineIcon name="gear" size={19} />
            </Link></>}
          </div>

          <div className="cf-header-disclosure">
            <button type="button" className="cf-control cf-account-button" aria-label="Admin account" title="Admin account"
              aria-expanded={panel === "account"} aria-controls={menuId("account")} onClick={(event) => togglePanel("account", event.currentTarget)}>
              <ProfileAvatar photo={profile?.user?.avatar_url} emailPhoto={profile?.user ? "/api/admin/avatars/me" : undefined} size={31} />
              <span className="cf-account-label">{editorial ? "Admin" : "Account"}</span><AdminOutlineIcon name="chevron-down" size={13} className="cf-account-label" />
            </button>
            <div className="cf-popover cf-account-popover" id={menuId("account")} hidden={panel !== "account"}>
              <div className="cf-popover-title">Admin account</div>
              <Link className="cf-popover-item" href="/admin/profile" onClick={() => setPanel(null)}><AdminOutlineIcon name="user" size={17} /> My profile</Link>
              {editorial && <><Link className="cf-popover-item" href="/admin/setting" onClick={() => setPanel(null)}><AdminOutlineIcon name="gear" size={17} /> CMS settings</Link>
              <Link className="cf-popover-item" href="/admin/security" onClick={() => setPanel(null)}><AdminOutlineIcon name="security" size={17} /> Audit logs</Link></>}
              <button type="button" className="cf-popover-item cf-sign-out" onClick={handleLogout} disabled={signingOut}><AdminOutlineIcon name="logout" size={17} /> {signingOut ? "Signing out…" : "Sign out"}</button>
            </div>
          </div>
        </div>
      </header>

      <main className="cf-main" id="cf-main" tabIndex={-1} inert={mobileOpen} ref={main} aria-busy={!canOpen && profileLoading}>
        {canOpen ? (
          <AdminRoleContext.Provider value={userRole}>{children}</AdminRoleContext.Provider>
        ) : profileLoading ? (
          <AdminEmptyState title="Loading your admin account…" icon="refresh" />
        ) : profileError ? (
          <AdminEmptyState
            title="Could not load your admin account"
            description={profileError}
            icon="alert"
            role="alert"
            action={<button type="button" className="cf-button cf-button-small" onClick={reloadProfile}>Retry</button>}
          />
        ) : null}
      </main>
    </div>
  );
}
