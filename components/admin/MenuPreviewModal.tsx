"use client";

import { useState } from "react";
import { AdminOutlineIcon } from "./AdminIcons";

export interface EditorMenuItem {
  client_id: string;
  parent_client_id: string | null;
  sort_order: number;
  content_type: "page" | "post" | "category" | "tag" | "custom";
  content_ref_id: number | null;
  label: string;
  original_title: string;
  url: string;
  title_attr: string;
  description: string;
  target: "_self" | "_blank";
  rel: string;
  external_indicator: boolean;
  css_class: string;
  icon: string;
  icon_position: "left" | "right";
  show_dropdown_indicator: boolean;
  badge_text: string;
  badge_style: "primary" | "new" | "popular" | "featured";
  enabled: boolean;
  vis_desktop: boolean;
  vis_tablet: boolean;
  vis_mobile: boolean;
  custom_attrs: Record<string, string>;
  mega_menu: boolean;
  mega_columns: number;
}

export function MenuPreviewModal({
  menuName,
  items,
  onClose
}: {
  menuName: string;
  items: EditorMenuItem[];
  onClose: () => void;
}) {
  const [viewport, setViewport] = useState<"desktop" | "tablet" | "mobile">("desktop");

  const visibleItems = items.filter((item) => {
    if (!item.enabled) return false;
    if (viewport === "desktop") return item.vis_desktop;
    if (viewport === "tablet") return item.vis_tablet;
    return item.vis_mobile;
  });

  const topLevel = visibleItems.filter((item) => !item.parent_client_id);
  const childrenOf = (parentId: string) => visibleItems.filter((item) => item.parent_client_id === parentId);

  const frameWidth = viewport === "desktop" ? "100%" : viewport === "tablet" ? "720px" : "360px";

  return (
    <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label="Menu Live Preview">
      <div className="cf-menu-modal">
        <header className="cf-menu-modal-header">
          <div>
            <h2>Live Preview: {menuName}</h2>
            <p>
              Preview reflects unsaved editor changes for <strong>{viewport}</strong> without modifying live database settings.
            </p>
          </div>
          <div className="cf-row-actions">
            {(["desktop", "tablet", "mobile"] as const).map((vp) => (
              <button
                key={vp}
                type="button"
                className={`cf-button cf-button-small ${viewport === vp ? "cf-button-primary" : ""}`}
                onClick={() => setViewport(vp)}
              >
                {vp.charAt(0).toUpperCase() + vp.slice(1)}
              </button>
            ))}
            <button type="button" className="cf-button cf-button-small" onClick={onClose}>
              Close
            </button>
          </div>
        </header>

        <div className="cf-menu-modal-body">
          <div className="cf-menu-preview-frame" style={{ width: frameWidth }}>
            {topLevel.length === 0 ? (
              <p className="cf-muted" style={{ margin: 0, fontSize: "0.85rem" }}>
                No enabled menu items visible for {viewport}.
              </p>
            ) : viewport === "mobile" ? (
              <ul className="cf-menu-preview-mobile">
                {topLevel.map((item) => {
                  const kids = childrenOf(item.client_id);
                  return (
                    <li key={item.client_id}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          {item.icon && item.icon_position === "left" ? <AdminOutlineIcon name={item.icon} size={14} /> : null}
                          <span>{item.label}</span>
                          {item.icon && item.icon_position === "right" ? <AdminOutlineIcon name={item.icon} size={14} /> : null}
                          {item.target === "_blank" ? <AdminOutlineIcon name="external" size={13} /> : null}
                        </span>
                      </div>
                      {kids.length > 0 && (
                        <ul className="cf-menu-preview-mobile-sub">
                          {kids.map((k) => (
                            <li key={k.client_id}>{k.label}</li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <ul className="cf-menu-preview-nav">
                {topLevel.map((item) => {
                  const kids = childrenOf(item.client_id);
                  return (
                    <li key={item.client_id} className="cf-menu-preview-item">
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        {item.icon && item.icon_position === "left" ? <AdminOutlineIcon name={item.icon} size={14} /> : null}
                        <span>{item.label}</span>
                        {item.icon && item.icon_position === "right" ? <AdminOutlineIcon name={item.icon} size={14} /> : null}
                        {item.target === "_blank" ? <AdminOutlineIcon name="external" size={13} /> : null}
                        {kids.length > 0 && item.show_dropdown_indicator ? <AdminOutlineIcon name="chevron-down" size={14} /> : null}
                      </div>
                      {kids.length > 0 && (
                        <div className="cf-menu-preview-sub">
                          {kids.map((k) => (
                            <div key={k.client_id}>{k.label}</div>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
