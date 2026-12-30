"use client";

import { normalizeStyleContent, serializeStyleContent } from "@/lib/safe-markup";

import { useIntegrationConsent } from "./GoogleWebsite";
import React, { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  extractDeclarativeHeadTags,
  matchesCodeTarget,
  type ActiveCodeManagerPayload,
  type ActiveCodeSnippet
} from "@/lib/code-manager";

function executeInlineOrExternalScript(
  container: HTMLElement,
  key: string,
  code: string,
  strategy: "normal" | "async" | "defer",
  nonce?: string
) {
  if (document.querySelector(`script[data-cm-script="${key}"]`)) return;
  const trimmed = code.trim();
  if (!trimmed) return;

  // Support snippet accidentally wrapped in <script>...</script> or raw JS
  if (/^<script\b/i.test(trimmed)) {
    const tmp = document.createElement("div");
    tmp.innerHTML = trimmed;
    const scripts = Array.from(tmp.querySelectorAll("script"));
    scripts.forEach((srcScript, idx) => {
      const el = document.createElement("script");
      el.setAttribute("data-cm-script", `${key}:${idx}`);
      if (nonce) el.nonce = nonce;
      if (srcScript.src) {
        el.src = srcScript.src;
        if (strategy === "async" || srcScript.async) el.async = true;
        else if (strategy === "defer" || srcScript.defer) el.defer = true;
      } else {
        el.text = srcScript.textContent || "";
      }
      container.appendChild(el);
    });
    return;
  }

  const el = document.createElement("script");
  el.setAttribute("data-cm-script", key);
  if (nonce) el.nonce = nonce;
  if (strategy === "async") el.async = true;
  else if (strategy === "defer") el.defer = true;
  el.text = trimmed;
  container.appendChild(el);
}

function renderHtmlWithScripts(container: HTMLElement, key: string, html: string, nonce?: string) {
  if (container.querySelector(`[data-cm-html="${key}"]`)) return;
  const wrapper = document.createElement("div");
  wrapper.setAttribute("data-cm-html", key);
  wrapper.style.display = "contents";
  wrapper.innerHTML = html;

  const scripts = Array.from(wrapper.querySelectorAll("script"));
  scripts.forEach((oldScript) => oldScript.remove());
  container.appendChild(wrapper);

  scripts.forEach((oldScript, idx) => {
    const el = document.createElement("script");
    el.setAttribute("data-cm-script", `${key}:html:${idx}`);
    if (nonce) el.nonce = nonce;
    if (oldScript.src) {
      el.src = oldScript.src;
      el.async = oldScript.async;
      el.defer = oldScript.defer;
    } else {
      el.text = oldScript.textContent || "";
    }
    container.appendChild(el);
  });
}

export function CodeManagerClientInjector({
  payload,
  existingGaId,
  existingGtmId,
  existingGscToken,
  nonce
}: {
  payload: ActiveCodeManagerPayload;
  existingGaId?: string;
  existingGtmId?: string;
  existingGscToken?: string | null;
  nonce?: string;
}) {
  const consent = useIntegrationConsent();
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const hasSearch = Boolean(searchParams?.get("search"));
  const executedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!payload.enabled || typeof document === "undefined") return;
    if (pathname.startsWith("/admin")) return;

    const headEl = document.head;
    const bodyStartEl = document.getElementById("cf-cm-body-start") || document.body;
    const bodyEndEl = document.getElementById("cf-cm-body-end") || document.body;

    const cleanupNodes: HTMLElement[] = [];

    // 1. Snippets matching current route
    for (const s of payload.snippets) {
      const matches = matchesCodeTarget(pathname, hasSearch, s.target_scope, s.target_rules || {});
      if (!matches) continue;

      const versionKey = `s:${s.id}:${s.updated_at}:${s.placement}`;
      const targetEl =
        s.placement === "head" ? headEl : s.placement === "body_start" ? bodyStartEl : bodyEndEl;

      try {
        if (s.code_type === "css") {
          // Global head CSS is already rendered on SSR; client injects selected_pages or body CSS
          const existingSsr = document.querySelector(`style[data-cm-ssr-css="${s.id}"]`);
          if (!existingSsr) {
            const styleEl = document.createElement("style");
            styleEl.setAttribute("data-cm-client-css", String(s.id));
            if (nonce) styleEl.nonce = nonce;
            styleEl.textContent = normalizeStyleContent(s.code_content);
            headEl.appendChild(styleEl);
            cleanupNodes.push(styleEl);
          }
        } else if (s.code_type === "html") {
          if (s.placement === "head") {
            if (s.target_scope === "selected_pages") {
              const { metas, links } = extractDeclarativeHeadTags(s.code_content);
              for (const m of metas) {
                const el = document.createElement("meta");
                if (m.name) el.name = m.name;
                if (m.property) el.setAttribute("property", m.property);
                el.content = m.content;
                headEl.appendChild(el);
                cleanupNodes.push(el);
              }
              for (const l of links) {
                const el = document.createElement("link");
                el.rel = l.rel;
                el.href = l.href;
                if (l.type) el.type = l.type;
                headEl.appendChild(el);
                cleanupNodes.push(el);
              }
            }
            // If head HTML snippet contains <script>, execute once per snippet version
            if (/<script\b/i.test(s.code_content) && !executedRef.current.has(versionKey)) {
              executedRef.current.add(versionKey);
              executeInlineOrExternalScript(headEl, versionKey, s.code_content, s.loading_strategy, nonce);
            }
          } else {
            // body_start / body_end HTML
            if (/<script\b/i.test(s.code_content)) {
              if (!executedRef.current.has(versionKey)) {
                executedRef.current.add(versionKey);
                renderHtmlWithScripts(targetEl, versionKey, s.code_content, nonce);
              }
            } else {
              const box = document.createElement("div");
              box.setAttribute("data-cm-client-html", String(s.id));
              box.style.display = "contents";
              box.innerHTML = s.code_content;
              targetEl.appendChild(box);
              cleanupNodes.push(box);
            }
          }
        } else if (s.code_type === "js") {
          if (!executedRef.current.has(versionKey)) {
            executedRef.current.add(versionKey);
            executeInlineOrExternalScript(targetEl, versionKey, s.code_content, s.loading_strategy, nonce);
          }
        }
      } catch (err) {
        console.warn(`[CodeManager] Failed to inject snippet #${s.id} (${s.name}):`, err);
      }
    }

    // 2. Enabled Integrations matching current route (with duplicate prevention)
    for (const integ of payload.integrations) {
      if ((integ.provider === "google_analytics" || integ.provider === "google_tag_manager") && !consent.analytics) continue;
      if (integ.provider === "meta_pixel" && !consent.advertising) continue;
      if (integ.provider === "google_analytics" && payload.integrations.some(item => item.provider === "google_tag_manager")) continue;
      if ((integ.provider === "google_analytics" || integ.provider === "google_tag_manager") && (existingGaId || existingGtmId)) continue;
      const cfg = integ.configuration || {};
      const matches = matchesCodeTarget(pathname, hasSearch, cfg.targetScope || "public_only", cfg.targetRules || {});
      if (!matches) continue;

      const intKey = `i:${integ.provider}:${integ.updated_at}`;
      try {
        if (integ.provider === "google_analytics" && cfg.measurementId) {
          if (existingGaId === cfg.measurementId) {
            continue; // Already loaded via GoogleWebsite integration
          }
          if (!executedRef.current.has(intKey)) {
            executedRef.current.add(intKey);
            const loader = document.createElement("script");
            loader.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(cfg.measurementId)}`;
            loader.setAttribute("data-cm-script", `${intKey}:loader`);
            if (cfg.loadingStrategy === "defer") loader.defer = true;
            else loader.async = true;
            if (nonce) loader.nonce = nonce;
            headEl.appendChild(loader);

            const inline = document.createElement("script");
            inline.setAttribute("data-cm-script", `${intKey}:cfg`);
            if (nonce) inline.nonce = nonce;
            inline.text = `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(cfg.measurementId)});`;
            headEl.appendChild(inline);
          }
        } else if (integ.provider === "google_tag_manager" && cfg.containerId) {
          if (existingGtmId === cfg.containerId) continue;
          if (!executedRef.current.has(intKey)) {
            executedRef.current.add(intKey);
            const gtmScript = document.createElement("script");
            gtmScript.setAttribute("data-cm-script", intKey);
            if (nonce) gtmScript.nonce = nonce;
            gtmScript.text = `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer',${JSON.stringify(cfg.containerId)});`;
            (cfg.placement === "body_start" ? bodyStartEl : headEl).appendChild(gtmScript);
          }
        } else if (integ.provider === "meta_pixel" && cfg.pixelId) {
          if (!executedRef.current.has(intKey)) {
            executedRef.current.add(intKey);
            const px = document.createElement("script");
            px.setAttribute("data-cm-script", intKey);
            if (nonce) px.nonce = nonce;
            px.text = `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init',${JSON.stringify(cfg.pixelId)});fbq('track','PageView');`;
            headEl.appendChild(px);
          }
        } else if (integ.provider === "google_search_console" && cfg.verificationToken && cfg.verificationMethod !== "dns_txt") {
          if (payload.duplicateIntegrationCheck && existingGscToken === cfg.verificationToken) {
            continue;
          }
          if (!Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="google-site-verification"]')).some(meta => meta.content === cfg.verificationToken)) {
            const meta = document.createElement("meta");
            meta.name = "google-site-verification";
            meta.content = cfg.verificationToken;
            headEl.appendChild(meta);
            cleanupNodes.push(meta);
          }
        } else if (integ.provider === "chat_widget" && cfg.widgetCode) {
          if (!executedRef.current.has(intKey)) {
            executedRef.current.add(intKey);
            renderHtmlWithScripts(cfg.placement === "body_start" ? bodyStartEl : bodyEndEl, intKey, cfg.widgetCode, nonce);
          }
        } else if (integ.provider === "custom" && cfg.customCode) {
          const target = cfg.placement === "head" ? headEl : cfg.placement === "body_start" ? bodyStartEl : bodyEndEl;
          if (!executedRef.current.has(intKey)) {
            executedRef.current.add(intKey);
            if (cfg.codeType === "js") {
              executeInlineOrExternalScript(target, intKey, cfg.customCode, cfg.loadingStrategy || "defer", nonce);
            } else if (cfg.codeType === "css") {
              const st = document.createElement("style");
              if (nonce) st.nonce = nonce;
              st.textContent = normalizeStyleContent(cfg.customCode);
              headEl.appendChild(st);
            } else {
              renderHtmlWithScripts(target, intKey, cfg.customCode, nonce);
            }
          }
        }
      } catch (err) {
        console.warn(`[CodeManager] Integration ${integ.provider} injection warning:`, err);
      }
    }

    return () => {
      for (const node of cleanupNodes) {
        node.remove();
      }
    };
  }, [payload, pathname, hasSearch, existingGaId, existingGtmId, existingGscToken, nonce, consent.analytics, consent.advertising]);

  return null;
}

export function CodeManagerSsrHead({
  payload,
  existingGscToken,
  nonce
}: {
  payload: ActiveCodeManagerPayload;
  existingGscToken?: string | null;
  nonce?: string;
}) {
  if (!payload.enabled) return null;

  const globalHeadSnippets: ActiveCodeSnippet[] = payload.snippets.filter(
    (s) => s.placement === "head" && (s.target_scope === "entire_site" || s.target_scope === "public_only")
  );

  const gscInteg = payload.integrations.find((i) => i.provider === "google_search_console");
  const gscToken =
    gscInteg?.configuration?.verificationMethod !== "dns_txt" ? gscInteg?.configuration?.verificationToken : undefined;
  const shouldRenderGscMeta = Boolean(gscToken && (!payload.duplicateIntegrationCheck || gscToken !== existingGscToken));

  return (
    <>
      {shouldRenderGscMeta ? <meta name="google-site-verification" content={gscToken} /> : null}
      {globalHeadSnippets.map((s) => {
        if (s.code_type === "css") {
          return (
            <style
              key={`cm-css-${s.id}`}
              nonce={nonce}
              data-cm-ssr-css={s.id}
              dangerouslySetInnerHTML={{ __html: serializeStyleContent(s.code_content) }}
            />
          );
        }
        if (s.code_type === "html") {
          const { metas, links } = extractDeclarativeHeadTags(s.code_content);
          return (
            <React.Fragment key={`cm-head-${s.id}`}>
              {metas.map((m, idx) =>
                m.name ? (
                  <meta key={`cm-${s.id}-m-${idx}`} name={m.name} content={m.content} />
                ) : (
                  <meta key={`cm-${s.id}-m-${idx}`} property={m.property} content={m.content} />
                )
              )}
              {links.map((l, idx) => (
                <link key={`cm-${s.id}-l-${idx}`} rel={l.rel} href={l.href} type={l.type} />
              ))}
            </React.Fragment>
          );
        }
        return null;
      })}
    </>
  );
}
