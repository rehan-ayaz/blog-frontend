"use client";

import { useCallback, useEffect, useRef, useState, type AnchorHTMLAttributes, type FormEvent } from "react";
import Link from "next/link";
import { isAdminNavigation } from "@/lib/content-security-policy";
import { usePathname, useRouter } from "next/navigation";
import { browserApiOrigin } from "@/lib/public-api-origin";
import {
  manualInstagramItems,
  defaultFooterConfig,
  defaultHeaderConfig,
  defaultSocialLinks,
  facebookPageHref,
  profileHref,
  safeSiteHref,
  resolveThemedSiteLogo,
  resolveThemedSiteFavicon,
  safeBrandImage,
  type FooterConfig,
  type HeaderConfig,
  type SocialLinkItem
} from "@/backend/src/site-config";
import type { DbMenuItem, PublicMenuLocations } from "@/lib/types";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { GoogleAdPlacement, GooglePrivacyChoices, HomepageAdPlacement } from "./GoogleWebsite";
import { SocialProfiles } from "./SocialProfileLink";
import { FacebookTimeline } from "./FacebookTimeline";
import { PublicThemeContext } from "./PublicThemeBranding";

function PublicDocumentLink({ href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return isAdminNavigation(href) ? <a href={href} {...props} /> : <Link href={href} {...props} />;
}

type LegacyHeaderMenuItem = HeaderConfig["menu_items"][number];

interface MenuTreeNode extends DbMenuItem {
  children: MenuTreeNode[];
}

function legacyItemsToTree(items: LegacyHeaderMenuItem[]): MenuTreeNode[] {
  return items
    .filter((item) => item.enabled)
    .map((item, idx) => ({
      id: idx + 1,
      menu_id: 0,
      parent_id: null,
      sort_order: idx,
      content_type: "custom",
      content_ref_id: null,
      label: item.label,
      original_title: item.label,
      url: item.href,
      title_attr: "",
      description: "",
      target: item.external ? "_blank" : "_self",
      rel: item.external ? "noopener noreferrer" : "",
      external_indicator: false,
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
      mega_columns: 3,
      children: (item.children ?? [])
        .map((sub, subIdx) => ({
          id: (idx + 1) * 100 + subIdx + 1,
          menu_id: 0,
          parent_id: idx + 1,
          sort_order: subIdx,
          content_type: "custom",
          content_ref_id: null,
          label: sub.label,
          original_title: sub.label,
          url: sub.href,
          title_attr: "",
          description: "",
          target: sub.external ? "_blank" : "_self",
          rel: sub.external ? "noopener noreferrer" : "",
          external_indicator: false,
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
          mega_columns: 3,
          children: [],
        })),
    }));
}

function buildMenuTree(items: DbMenuItem[]): MenuTreeNode[] {
  const enabled = items.filter((item) => item.enabled !== false);
  const byParent = new Map<number | null, DbMenuItem[]>();
  for (const item of enabled) {
    const key = item.parent_id ?? null;
    const list = byParent.get(key) ?? [];
    list.push(item);
    byParent.set(key, list);
  }
  const attach = (parentId: number | null, depth: number): MenuTreeNode[] => {
    const list = (byParent.get(parentId) ?? []).slice().sort((a, b) => a.sort_order - b.sort_order);
    return list.map((item) => ({
      ...item,
      children: depth < 3 ? attach(item.id, depth + 1) : [],
    }));
  };
  return attach(null, 1);
}

function getVisibilityClass(item: Pick<DbMenuItem, "vis_desktop" | "vis_tablet" | "vis_mobile">): string {
  const d = item.vis_desktop !== false;
  const t = item.vis_tablet !== false;
  const m = item.vis_mobile !== false;
  if (d && t && m) return "";
  const classes = [m ? "d-block" : "d-none"];
  if (t !== m) classes.push(t ? "d-md-block" : "d-md-none");
  if (d !== t) classes.push(d ? "d-lg-block" : "d-lg-none");
  return classes.join(" ");
}

function getSafeCustomAttrs(attrs?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!attrs || typeof attrs !== "object") return out;
  for (const [k, v] of Object.entries(attrs)) {
    if (/^(data|aria)-[a-z0-9-]+$/i.test(k) && typeof v === "string") {
      out[k] = v;
    }
  }
  return out;
}

function MenuLinkContent({ node }: { node: MenuTreeNode }) {
  return (
    <>
      {node.icon && node.icon_position !== "right" && (
        <span className="contentflow-menu-icon contentflow-menu-icon-left" aria-hidden="true">
          <AdminOutlineIcon name={node.icon} size={14} />
        </span>
      )}
      <span>{node.label}</span>
      {node.badge_text && (
        <span className={`contentflow-menu-badge contentflow-menu-badge-${node.badge_style || "accent"}`}>
          {node.badge_text}
        </span>
      )}
      {node.external_indicator && node.target === "_blank" && (
        <span className="contentflow-menu-ext" aria-hidden="true">↗</span>
      )}
      {node.icon && node.icon_position === "right" && (
        <span className="contentflow-menu-icon contentflow-menu-icon-right" aria-hidden="true">
          <AdminOutlineIcon name={node.icon} size={14} />
        </span>
      )}
    </>
  );
}

function MenuAnchor({
  node,
  className,
}: {
  node: MenuTreeNode;
  className?: string;
}) {
  const href = safeSiteHref(node.url);
  if (!href) {
    return <a className={[className, node.css_class].filter(Boolean).join(" ")}><MenuLinkContent node={node} /></a>;
  }
  const isExternal = node.target === "_blank" || /^https?:\/\//i.test(href) || href.startsWith("mailto:") || href.startsWith("tel:");
  const rel = node.target === "_blank"
    ? (node.rel ? `${node.rel} noopener noreferrer`.trim() : "noopener noreferrer")
    : (node.rel || undefined);
  const combinedClass = [className, node.css_class].filter(Boolean).join(" ") || undefined;
  const customAttrs = getSafeCustomAttrs(node.custom_attrs);

  if (isExternal || node.target === "_blank") {
    return (
      <a
        className={combinedClass}
        href={href}
        target={node.target === "_blank" ? "_blank" : undefined}
        rel={rel}
        title={node.title_attr || undefined}
        {...customAttrs}
      >
        <MenuLinkContent node={node} />
      </a>
    );
  }

  return (
    <PublicDocumentLink
      className={combinedClass}
      href={href}
      title={node.title_attr || undefined}
      rel={rel}
      {...customAttrs}
    >
      <MenuLinkContent node={node} />
    </PublicDocumentLink>
  );
}

export function PublicShell({
  children,
  header = defaultHeaderConfig,
  footer = defaultFooterConfig,
  socialLinks = defaultSocialLinks,
  menus,
  siteLogo,
  siteDarkLogo,
  siteFavicon,
  siteDarkFavicon,
}: {
  children: React.ReactNode;
  header?: HeaderConfig;
  footer?: FooterConfig;
  socialLinks?: SocialLinkItem[];
  menus?: PublicMenuLocations;
  siteLogo?: string;
  siteDarkLogo?: string;
  siteFavicon?: string;
  siteDarkFavicon?: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const canvasTriggerRef = useRef<HTMLButtonElement>(null);
  const searchPanelRef = useRef<HTMLDivElement>(null);
  const canvasPanelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const canvasCloseRef = useRef<HTMLButtonElement>(null);
  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    searchTriggerRef.current?.focus({ preventScroll: true });
  }, []);
  const closeCanvas = useCallback(() => {
    setCanvasOpen(false);
    canvasTriggerRef.current?.focus({ preventScroll: true });
  }, []);
  const [openMobileMenuId, setOpenMobileMenuId] = useState<string>("");
  const [darkMode, setDarkMode] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("cf_theme");
      if (saved === "dark") {
        document.documentElement.setAttribute("data-theme", "dark");
        setDarkMode(true);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  useEffect(() => {
    try {
      const apiBase = browserApiOrigin();
      let sid = window.sessionStorage.getItem("cf_sid");
      if (!sid) {
        sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
        window.sessionStorage.setItem("cf_sid", sid);
      }
      const w = window.innerWidth;
      const device_type = w < 768 ? "mobile" : w < 1024 ? "tablet" : "desktop";
      const category_slug = pathname.startsWith("/category/") ? pathname.split("/")[2] || "" : "";
      void fetch(`${apiBase}/api/public/analytics/track`, {
        credentials: "omit",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path: pathname || "/",
          category_slug,
          referrer: document.referrer || "",
          device_type,
          session_id: sid
        })
      }).catch(() => {});
    } catch {
      // Ignore analytics errors
    }
  }, [pathname]);

  useEffect(() => {
    // The public theme can differ from the OS theme. Update the actual tab icons.
    if (!darkMode || !safeBrandImage(siteDarkFavicon)) return;
    const icon = resolveThemedSiteFavicon(siteFavicon, siteDarkFavicon, true);
    if (!icon) return;
    const originals = new Map<HTMLLinkElement, string | null>();
    const update = () => {
      document.head.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"]').forEach(link => {
        if (!originals.has(link)) originals.set(link, link.getAttribute("href"));
        if (link.getAttribute("href") !== icon) link.setAttribute("href", icon);
      });
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
    return () => {
      observer.disconnect();
      originals.forEach((href, link) => {
        if (link.getAttribute("href") !== icon) return;
        if (href === null) link.removeAttribute("href");
        else link.setAttribute("href", href);
      });
    };
  }, [darkMode, siteFavicon, siteDarkFavicon, pathname]);

  function toggleTheme() {
    const next = !darkMode;
    setDarkMode(next);
    if (next) {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    try {
      window.localStorage.setItem("cf_theme", next ? "dark" : "light");
    } catch {
      // Ignore storage access errors
    }
  }

  const enabledSocials = socialLinks.filter((s) => s.enabled);
  const instagramHref = profileHref(footer.instagram_url);
  const facebookHref = footer.visible && footer.show_facebook ? facebookPageHref(footer.facebook_page_url) : undefined;
  const instagramItems = manualInstagramItems(footer.instagram_items);
  // Home is a direct navigation link, not a submenu trigger. Keep other menus configurable.
  const withoutHomeDropdown = (items: MenuTreeNode[]) =>
    items.map((item) => item.url === "/" && item.label.trim().toLowerCase() === "home"
      ? { ...item, children: [] }
      : item);
  const headerLogo = resolveThemedSiteLogo(header.logo_url, siteLogo, siteDarkLogo, darkMode);
  const footerLogo = resolveThemedSiteLogo(footer.logo_url, siteLogo, siteDarkLogo, darkMode);
  const themeBrand = darkMode && safeBrandImage(siteDarkLogo) ? "dark" : undefined;
  const headerTree = withoutHomeDropdown(menus?.header?.items ? buildMenuTree(menus.header.items) : legacyItemsToTree(header.menu_items));
  const mobileTree = menus?.mobile?.items ? withoutHomeDropdown(buildMenuTree(menus.mobile.items)) : headerTree;
  const footerTree = menus?.footer?.items ? buildMenuTree(menus.footer.items) : [];
  const hasFooterMenu = Boolean(menus?.footer && footerTree.length > 0);
  const footerMenuGroups = (() => {
    if (!hasFooterMenu) return [];
    const groups: Array<{ id: string; title: string; links: MenuTreeNode[] }> = [];
    const looseLinks: MenuTreeNode[] = [];
    for (const item of footerTree) {
      if (item.children.length > 0) {
        groups.push({ id: `fg-${item.id}`, title: item.label, links: item.children });
      } else {
        looseLinks.push(item);
      }
    }
    if (looseLinks.length > 0) {
      groups.unshift({ id: "fg-main", title: "Navigation", links: looseLinks });
    }
    return groups;
  })();

  useEffect(() => {
    // This is presentation-only state. Updating the class directly avoids
    // rerendering the complete navigation/footer tree on scroll.
    let down: boolean | undefined;
    const onScroll = () => {
      const next = window.scrollY > 300;
      if (next === down) return;
      down = next;
      document.body.classList.toggle("down", next);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.body.classList.remove("down");
    };
  }, []);

  useEffect(() => {
    const panel = searchOpen ? searchPanelRef.current : canvasOpen ? canvasPanelRef.current : null;
    if (!panel) return;
    (searchOpen ? searchInputRef.current : canvasCloseRef.current)?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (searchOpen) closeSearch();
        else closeCanvas();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = Array.from(panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]'
      )).filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0 &&
        getComputedStyle(element).visibility !== "hidden" && !element.closest("[inert]"));
      if (!controls.length) return;
      const first = controls[0]!;
      const last = controls[controls.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panel.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [searchOpen, canvasOpen, closeSearch, closeCanvas]);

  useEffect(() => {
    setCanvasOpen(false);
    setSearchOpen(false);
  }, [pathname]);

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    setSearchOpen(false);
    router.push(q ? `/?search=${encodeURIComponent(q)}` : "/");
  }

  return (
    <PublicThemeContext.Provider value={darkMode}>
    <div className="site-wrapper" id="top">
      <a className="cf-public-skip-link" href="#main-content">Skip to main content</a>
      <div
        className={`main-overlay ${canvasOpen ? "active" : ""}`}
        onClick={closeCanvas}
      />

      <header className="header-default">
        <nav className="navbar navbar-expand-lg" aria-label="Primary navigation">
          <div className="container-xl">
            {headerLogo && <PublicDocumentLink className="navbar-brand" href={safeSiteHref(header.logo_link) ?? "/"}>
              <img
                src={headerLogo}
                data-theme-brand={themeBrand}
                alt={header.logo_alt || "ContentFlow"}
                width={198}
                height={30}
                style={{ height: 28, width: "auto" }}
              />
            </PublicDocumentLink>}

            <div className="collapse navbar-collapse">
              <ul className="navbar-nav mr-auto">
                {headerTree.map((item) => {
                  const isActive = pathname === item.url || pathname.startsWith(`${item.url}/`);
                  const hasChildren = item.children.length > 0;
                  const visClass = getVisibilityClass(item);
                  const showChevron = hasChildren && item.show_dropdown_indicator !== false;
                  return (
                    <li
                      key={item.id}
                      className={`nav-item ${hasChildren ? "dropdown" : ""} ${isActive ? "active" : ""} ${visClass}`.trim()}
                    >
                      <MenuAnchor
                        node={item}
                        className={`nav-link ${showChevron ? "dropdown-toggle" : ""}`.trim()}
                      />
                      {hasChildren && (
                        item.mega_menu ? (
                          <div
                            className="dropdown-menu contentflow-mega-menu"
                            style={{ gridTemplateColumns: `repeat(${Math.min(4, Math.max(2, item.mega_columns || 3))}, minmax(160px, 1fr))` }}
                          >
                            {item.children.map((col) => {
                              const colVis = getVisibilityClass(col);
                              return (
                                <div key={col.id} className={`contentflow-mega-col ${colVis}`.trim()}>
                                  <MenuAnchor node={col} className="dropdown-item contentflow-mega-heading" />
                                  {col.description && (
                                    <p className="contentflow-mega-desc">{col.description}</p>
                                  )}
                                  {col.children.length > 0 && (
                                    <ul className="list-unstyled mb-0">
                                      {col.children.map((grand) => (
                                        <li key={grand.id} className={getVisibilityClass(grand) || undefined}>
                                          <MenuAnchor node={grand} className="dropdown-item" />
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <ul className="dropdown-menu">
                            {item.children.map((sub) => {
                              const subHasChildren = sub.children.length > 0;
                              const subVis = getVisibilityClass(sub);
                              return (
                                <li
                                  key={sub.id}
                                  className={`${subHasChildren ? "dropdown-submenu" : ""} ${subVis}`.trim() || undefined}
                                >
                                  <MenuAnchor
                                    node={sub}
                                    className={`dropdown-item ${subHasChildren && sub.show_dropdown_indicator !== false ? "dropdown-toggle" : ""}`.trim()}
                                  />
                                  {subHasChildren && (
                                    <ul className="dropdown-menu">
                                      {sub.children.map((grand) => (
                                        <li key={grand.id} className={getVisibilityClass(grand) || undefined}>
                                          <MenuAnchor node={grand} className="dropdown-item" />
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="header-right">
              {header.show_social && enabledSocials.length > 0 && (
                <SocialProfiles socials={enabledSocials} label="Header social profiles" />
              )}
              <div className="header-buttons">
                {header.cta_enabled && header.cta_label && (
                  header.cta_external ? (
                    <a
                      href={safeSiteHref(header.cta_url) ?? "/contact"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-default btn-sm me-2 d-none d-md-inline-block"
                    >
                      {header.cta_label}
                    </a>
                  ) : (
                    <PublicDocumentLink href={safeSiteHref(header.cta_url) ?? "/contact"} className="btn btn-default btn-sm me-2 d-none d-md-inline-block">
                      {header.cta_label}
                    </PublicDocumentLink>
                  )
                )}
                <button
                  type="button"
                  className="icon-button"
                  aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
                  title={darkMode ? "Light mode" : "Dark mode"}
                  onClick={toggleTheme}
                >
                  {darkMode ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="5" />
                      <line x1="12" y1="1" x2="12" y2="3" />
                      <line x1="12" y1="21" x2="12" y2="23" />
                      <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                      <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                      <line x1="1" y1="12" x2="3" y2="12" />
                      <line x1="21" y1="12" x2="23" y2="12" />
                      <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                      <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                    </svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                    </svg>
                  )}
                </button>
                {header.show_search && (
                  <button
                    type="button"
                    className="search icon-button"
                    aria-label="Search"
                    aria-controls="cf-public-search"
                    aria-expanded={searchOpen}
                    ref={searchTriggerRef}
                    onClick={() => { setCanvasOpen(false); setSearchOpen(true); }}
                  >
                    <i className="icon-magnifier" />
                  </button>
                )}
                {!header.show_menu_button && <GooglePrivacyChoices />}
                {header.show_menu_button && (
                  <button
                    type="button"
                    className="burger-menu icon-button"
                    aria-label="Open menu"
                    aria-controls="cf-public-menu"
                    aria-expanded={canvasOpen}
                    ref={canvasTriggerRef}
                    onClick={() => { setSearchOpen(false); setCanvasOpen(true); }}
                  >
                    <span className="burger-icon" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </nav>
      </header>

      <main id="main-content" tabIndex={-1}>{children}</main>

      {/* Manual Instagram gallery */}
      {footer.visible && footer.show_instagram && (
        <>
        <HomepageAdPlacement position="home_before_instagram" className="container-xl cf-home-ad-after" />
        {(instagramItems.length > 0 || instagramHref) && <div className="instagram">
          <div className="container-xl">
            {instagramHref && <div className={`instagram-profile-action${instagramItems.length > 0 ? " instagram-profile-overlay" : ""}`}><a href={instagramHref} target="_blank" rel="noopener noreferrer" className="btn btn-default">
              {footer.instagram_label || "@ContentFlow on Instagram"}
            </a></div>}
            {instagramItems.length > 0 && <div className="instagram-feed">
              {instagramItems.map((item, index) => (
                <div key={index} className="insta-item">
                  <a href={profileHref(item.href) ?? instagramHref} target="_blank" rel="noopener noreferrer"
                    aria-label={item.alt?.trim() || `Instagram post ${index + 1}`}>
                    <img
                      src={item.imageUrl}
                      alt={item.alt}
                      width={200}
                      height={200}
                      loading="lazy"
                      decoding="async"
                    />
                  </a>
                </div>
              ))}
            </div>}
          </div>
        </div>}
        </>
      )}

      {facebookHref && <FacebookTimeline pageUrl={facebookHref} />}

      {footer.visible && (
        <footer>
          <div className="container-xl">
            <HomepageAdPlacement position="home_footer" className="cf-home-ad-before" />
            <GoogleAdPlacement position="footer" />

            {(hasFooterMenu || footer.columns.length > 0 || footer.cta_enabled || footer.description) && (
              <div className="row gy-4 py-4">
                <div className="col-md-4">
                  {footerLogo && <img
                    src={footerLogo}
                    data-theme-brand={themeBrand}
                    alt={footer.logo_alt || "ContentFlow"}
                    height={26}
                    loading="lazy"
                    decoding="async"
                    style={{ height: 26, width: "auto" }}
                    className="mb-2"
                  />}
                  {footer.description && <p className="small mb-2">{footer.description}</p>}
                  {footer.cta_enabled && (
                    <div className="mt-2">
                      <p className="small fw-semibold mb-1">{footer.cta_title}</p>
                      <PublicDocumentLink href={safeSiteHref(footer.cta_button_url) ?? "/contact"} className="btn btn-default btn-sm">
                        {footer.cta_button_label}
                      </PublicDocumentLink>
                    </div>
                  )}
                </div>
                {hasFooterMenu
                  ? footerMenuGroups.map((col) => (
                      <div key={col.id} className="col-md-2 col-6">
                        <h6 className="mb-2">{col.title}</h6>
                        <ul className="list-unstyled small mb-0">
                          {col.links.map((lnk) => (
                            <li key={lnk.id} className={`mb-1 ${getVisibilityClass(lnk)}`.trim()}>
                              <MenuAnchor node={lnk} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))
                  : footer.columns.map((col) => (
                      <div key={col.id} className="col-md-2 col-6">
                        <h6 className="mb-2">{col.title}</h6>
                        <ul className="list-unstyled small mb-0">
                          {col.links.map((lnk) => {
                            const href = safeSiteHref(lnk.href);
                            if (!href) return null;
                            return <li key={lnk.id} className="mb-1">
                              {lnk.external ? (
                                <a href={href} target="_blank" rel="noopener noreferrer">{lnk.label}</a>
                              ) : (
                                <PublicDocumentLink href={href}>{lnk.label}</PublicDocumentLink>
                              )}
                            </li>;
                          })}
                        </ul>
                      </div>
                    ))}
              </div>
            )}

            <div className="footer-inner">
              <div className="row d-flex align-items-center gy-4">
                <div className="col-md-4">
                  <span className="copyright">{footer.copyright_text || "© 2026 ContentFlow. Editorial Blog & CMS."}</span>
                </div>
                <div className="col-md-4 text-center">
                  {footer.show_social && enabledSocials.length > 0 && (
                    <SocialProfiles socials={enabledSocials} label="Footer social profiles" />
                  )}
                </div>
                <div className="col-md-4">
                  <a
                    href="#top"
                    id="return-to-top"
                    className="float-md-end"
                    onClick={(e) => {
                      e.preventDefault();
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  >
                    <i className="icon-arrow-up" />Back to Top
                  </a>
                </div>
              </div>
            </div>
          </div>
        </footer>
      )}

      {/* Search Popup */}
      <div id="cf-public-search" ref={searchPanelRef} className={`search-popup ${searchOpen ? "visible" : ""}`}
        role="dialog" aria-label="Search website" aria-modal={searchOpen || undefined} aria-hidden={!searchOpen} inert={!searchOpen}>
        <button
          type="button"
          className="btn-close"
          aria-label="Close search"
          onClick={closeSearch}
        />
        <div className="search-content">
          <div className="text-center">
            <h3 className="mb-4 mt-0">Press ESC to close</h3>
          </div>
          <form className="d-flex search-form" onSubmit={handleSearchSubmit}>
            <input
              className="form-control me-2"
              type="search"
              ref={searchInputRef}
              placeholder="Search and press enter ..."
              aria-label="Search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <button className="btn btn-default btn-lg" type="submit" aria-label="Submit search">
              <i className="icon-magnifier" aria-hidden="true" />
            </button>
          </form>
        </div>
      </div>

      {/* Canvas Menu */}
      <div id="cf-public-menu" ref={canvasPanelRef} className={`canvas-menu d-flex align-items-end flex-column ${canvasOpen ? "open" : ""}`}
        role="dialog" aria-label="Navigation menu" aria-modal={canvasOpen || undefined} aria-hidden={!canvasOpen} inert={!canvasOpen}>
        <button
          type="button"
          className="btn-close"
          aria-label="Close menu"
          ref={canvasCloseRef}
          onClick={closeCanvas}
        />
        {headerLogo && <div className="logo">
          <img
            src={headerLogo}
            data-theme-brand={themeBrand}
            alt={header.logo_alt || "ContentFlow"}
            width={198}
            height={30}
            style={{ height: 28, width: "auto" }}
          />
        </div>}
        <nav aria-label="Menu navigation">
          <ul className="vertical-menu">
            {mobileTree.map((item) => {
              const hasChildren = item.children.length > 0;
              const isOpen = openMobileMenuId === String(item.id);
              const visClass = getVisibilityClass(item);
              return (
                <li key={item.id} className={`${isOpen ? "openmenu active" : ""} ${visClass}`.trim() || undefined}>
                  <MenuAnchor node={item} />
                  {hasChildren && (
                    <>
                      <button
                        type="button"
                        className="icon-arrow-down switch"
                        aria-label={`${isOpen ? "Collapse" : "Expand"} ${item.label} submenu`}
                        aria-expanded={isOpen}
                        aria-controls={`cf-mobile-submenu-${item.id}`}
                        onClick={() => setOpenMobileMenuId(isOpen ? "" : String(item.id))}
                      />
                      <ul id={`cf-mobile-submenu-${item.id}`} className="submenu" style={{ display: isOpen ? "block" : "none" }}>
                        {item.children.map((sub) => (
                          <li key={sub.id} className={getVisibilityClass(sub) || undefined}>
                            <MenuAnchor node={sub} />
                            {sub.children.length > 0 && (
                              <ul className="submenu" style={{ display: "block", paddingLeft: 14 }}>
                                {sub.children.map((grand) => (
                                  <li key={grand.id} className={getVisibilityClass(grand) || undefined}>
                                    <MenuAnchor node={grand} />
                                  </li>
                                ))}
                              </ul>
                            )}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>
        {canvasOpen && <GooglePrivacyChoices onOpen={() => setCanvasOpen(false)} />}
        {canvasOpen && header.show_social && enabledSocials.length > 0 && (
          <SocialProfiles socials={enabledSocials} label="Menu social profiles" />
        )}
      </div>
    </div>
    </PublicThemeContext.Provider>
  );
}
