import { getPublicSettings } from "@/lib/api";
import { siteBrand } from "@/backend/src/seo-title";
import { AdminBrandProvider } from "./brand";

// A fresh server render is required for each document nonce; static auth HTML
// would otherwise be unable to hydrate with the request-specific policy.
export const dynamic = "force-dynamic";

export default async function AdminAuthLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  const settings = await getPublicSettings();
  return (
    <>
      <link rel="stylesheet" href="/admin-assets/css/fonts.css" />
      <link rel="stylesheet" href="/admin-assets/css/bootstrap.min.css" />
      <link rel="stylesheet" href="/admin-assets/css/auth.css" />
      <link rel="stylesheet" href="/admin-assets/css/style.css" />
      <link rel="stylesheet" href="/admin-assets/css/design-system.css" />
      <AdminBrandProvider brand={siteBrand(settings.site_title)}>
        <div className="cf-auth">{children}</div>
      </AdminBrandProvider>
    </>
  );
}

