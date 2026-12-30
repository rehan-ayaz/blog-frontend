import { forwardedApiOrigin } from "@/lib/server-api-origin";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin/AdminShell";
import { getPublicSettings } from "@/lib/api";
import { siteBrand } from "@/backend/src/seo-title";
import { resolveThemedSiteLogo } from "@/backend/src/site-config";
import "./admin.css";

export default async function AdminDashboardLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const sessionCookies = ["cf_access_token", "cf_admin_session"].flatMap(name => {
    const value = cookieStore.get(name)?.value;
    return value ? [`${name}=${encodeURIComponent(value)}`] : [];
  });
  let validSession = false;
  if (sessionCookies.length) {
    try {
      const api = forwardedApiOrigin;
      const response = await fetch(new URL("/api/auth/dashboard-session", api), {
        headers: { Cookie: sessionCookies.join("; ") }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000)
      });
      validSession = response.status === 204;
    } catch { /* Backend verification is required before rendering the dashboard. */ }
  }
  if (!validSession) redirect("/cf-panel");
  const settings = await getPublicSettings();
  const logo = resolveThemedSiteLogo(settings.header_config?.logo_url, settings.logo_url, settings.dark_logo_url, false);
  const darkLogo = resolveThemedSiteLogo(settings.header_config?.logo_url, settings.logo_url, settings.dark_logo_url, true);

  return <AdminShell brand={siteBrand(settings.site_title)} logo={logo} darkLogo={darkLogo}>{children}</AdminShell>;
}
