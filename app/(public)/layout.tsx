import { serializeStyleContent } from "@/lib/safe-markup";
import { customHeadTags } from "@/lib/custom-head";
import type { Metadata } from "next";
import { siteOriginAllowsIndex } from "@/lib/site-origin";
import { privateRobots } from "@/lib/indexing-policy";
import sanitizeHtml from "sanitize-html";
import { Suspense } from "react";
import { headers } from "next/headers";
import { CodeManagerClientInjector, CodeManagerSsrHead } from "@/components/public/CodeManagerInjector";
import { ContentSyncClient } from "@/components/public/ContentSyncClient";
import { GoogleWebsite } from "@/components/public/GoogleWebsite";
import { PublicShell } from "@/components/public/PublicShell";
import { WebVitalsReporter } from "@/components/public/WebVitalsReporter";
import { getActiveCodeManagerPayload, getGoogleSiteConfig, getPublicMenus, getPublicSettings } from "@/lib/api";
import { buildOrganizationJsonLd, buildWebsiteJsonLd } from "@/lib/seo";
import { readCustomSchema, readSchemaSettings } from "@/backend/src/seo-schema";
import { siteBrand, defaultSiteTitle } from "@/backend/src/seo-title";
import "./google-website.css";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  const title = settings.site_title?.trim() || defaultSiteTitle;
  const privateDocument = (await headers()).get("x-contentflow-private-index") === "1";
  const description = settings.site_description?.trim();
  return {
    title: { absolute: title, template: "%s | " + siteBrand(title) },
    ...(description ? { description } : {}),
    ...(privateDocument ? { robots: privateRobots } : settings.seo_robots_index === false || !siteOriginAllowsIndex() ? { robots: { index: false, follow: true } } : {})
  };
}

export default async function PublicLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [settings, google, menus, codeManagerPayload, requestHeaders] = await Promise.all([
    getPublicSettings(),
    getGoogleSiteConfig(),
    getPublicMenus(),
    getActiveCodeManagerPayload(),
    headers(),
  ]);
  const nonce = requestHeaders.get("x-nonce") ?? undefined;
  const privateDocument = requestHeaders.get("x-contentflow-private-index") === "1";
  const schemaSettings = readSchemaSettings(settings.schema_config);
  const websiteSchema = buildWebsiteJsonLd(schemaSettings);
  const orgSchema = buildOrganizationJsonLd(schemaSettings);
  const globalSchema = readCustomSchema(schemaSettings.custom_global_jsonld);

  const safeHeadCode = !privateDocument && settings.custom_head_code
    ? sanitizeHtml(String(settings.custom_head_code), {
        allowedTags: ["meta", "link"],
        allowedAttributes: {
          meta: ["name", "content", "property"],
          link: ["rel", "href", "type", "sizes"]
        },
        exclusiveFilter: ({ tag, attribs }) => tag === "meta" && Boolean(google.searchConsoleVerification) &&
          attribs.name?.toLowerCase() === "google-site-verification" && attribs.content === google.searchConsoleVerification,
        allowVulnerableTags: false
      })
    : "";

  return (
    <>
      <link rel="stylesheet" href="/css/bootstrap.min.css" />
      <link rel="stylesheet" href="/css/all.min.css" />
      <link rel="stylesheet" href="/css/simple-line-icons.css" />
      <link rel="stylesheet" href="/css/style.css" />

      {/* Browser nonce hiding produces an expected DOM-attribute mismatch; suppress only this server style. */}
      {settings.custom_css ? (
        <style
          suppressHydrationWarning
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: serializeStyleContent(settings.custom_css)
          }}
        />
      ) : null}
      {!privateDocument && google.searchConsoleVerification && <meta name="google-site-verification" content={google.searchConsoleVerification} />}
      {!privateDocument && google.adsenseVerification && <meta name="google-adsense-account" content={google.adsenseVerification} />}
      {!privateDocument && <CodeManagerSsrHead payload={codeManagerPayload} existingGscToken={google.searchConsoleVerification} nonce={nonce} />}
      {customHeadTags(safeHeadCode).map(({ tag, attributes }, index) => tag === "meta"
        ? <meta key={`custom-meta-${index}`} {...attributes} />
        : <link key={`custom-link-${index}`} {...attributes} />)}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteSchema).replace(/</g, "\\u003c") }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(orgSchema).replace(/</g, "\\u003c") }}
      />
      {globalSchema ? <script nonce={nonce} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(globalSchema).replace(/</g, "\\u003c") }} /> : null}
      <ContentSyncClient />
      <WebVitalsReporter />
      <div id="cf-cm-body-start" />
      <GoogleWebsite config={google} nonce={nonce} legacyProviders={codeManagerPayload.integrations.map(item => item.provider)}>
        <Suspense fallback={null}>
          {!privateDocument && <CodeManagerClientInjector
            payload={codeManagerPayload}
            existingGaId={google.analytics?.measurementId}
            existingGtmId={google.analytics?.gtmId}
            existingGscToken={google.searchConsoleVerification}
            nonce={nonce}
          />}
        </Suspense>
        <PublicShell
          header={settings.header_config}
          siteLogo={settings.logo_url}
          siteDarkLogo={settings.dark_logo_url}
          siteFavicon={settings.favicon_url}
          siteDarkFavicon={settings.dark_favicon_url}
          footer={settings.footer_config}
          socialLinks={settings.social_links}
          menus={menus}
        >
          {children}
        </PublicShell>
      </GoogleWebsite>
      <div id="cf-cm-body-end" />
    </>
  );
}
