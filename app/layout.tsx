import type { Metadata } from "next";
import { headers } from "next/headers";
import { privateRobots } from "@/lib/indexing-policy";
import { siteOriginAllowsIndex } from "@/lib/site-origin";
import localFont from "next/font/local";
import { getPublicSettings } from "@/lib/api";
import { designVariables, readDesignSystem } from "@/lib/design-system";
import { getSiteUrl } from "@/lib/seo";
import { resolveSiteFavicon } from "@/backend/src/site-config";
import { siteBrand } from "@/backend/src/seo-title";
import "./design-system.css";

const momoTrustSans = localFont({
  src: [
    { path: "../public/fonts/momo-trust-sans/MomoTrustSans-Regular.ttf", weight: "400", style: "normal" },
    { path: "../public/fonts/momo-trust-sans/MomoTrustSans-Medium.ttf", weight: "500", style: "normal" },
    { path: "../public/fonts/momo-trust-sans/MomoTrustSans-SemiBold.ttf", weight: "600", style: "normal" },
    { path: "../public/fonts/momo-trust-sans/MomoTrustSans-Bold.ttf", weight: "700", style: "normal" }
  ],
  display: "swap",
  variable: "--font-momo"
});

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  const favicon = resolveSiteFavicon(settings.favicon_url);
  const privateDocument = (await headers()).get("x-contentflow-private-index") === "1";
  return {
  metadataBase: new URL(getSiteUrl()),
  ...(privateDocument ? { robots: privateRobots } : !siteOriginAllowsIndex() ? { robots: { index: false, follow: true } } : {}),
  title: {
    default: settings.site_title?.trim() || "ContentFlow — Minimal Blog & Magazine",
    template: "%s | " + siteBrand(settings.site_title)
  },
  description: settings.site_description?.trim() || "ContentFlow editorial publishing platform.",
  icons: {
    icon: favicon ?? "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%221%22%20height%3D%221%22%2F%3E",
    shortcut: favicon ? favicon : []
  }
  };
}

export default async function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  const settings = await getPublicSettings();
  const variables = designVariables(readDesignSystem(settings.design_system));
  return (
    <html lang="en" className={momoTrustSans.variable} suppressHydrationWarning>
      <body style={variables}>{children}</body>
    </html>
  );
}
