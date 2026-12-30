import { optimizedMediaHosts } from "./lib/image-origins";
import type { NextConfig } from "next";
import { privateIndexPrefixes, privateRobotsHeader } from "./lib/indexing-policy";
const nextConfig: NextConfig = {
  ...(process.env.CONTENTFLOW_LOCAL_DEV === "1" ? { distDir: ".next-local" } : {}),
  outputFileTracingRoot: process.cwd(),
  experimental: { cpus: 2 },
  webpack(config) {
    // Fastify uses Node ESM specifiers for shared TypeScript modules.
    config.resolve.extensionAlias = { ...config.resolve.extensionAlias, ".js": [".js", ".ts", ".tsx"] };
    return config;
  },
  async rewrites() {
    const apiOrigin = process.env.CONTENTFLOW_API_FORWARD_URL || process.env.NEXT_PUBLIC_API_URL || (process.env.NODE_ENV === "development" ? "http://localhost:4000" : undefined);
    const legacyFonts = [{ source: "/admin-assets/fonts/momo-trust-sans/:file", destination: "/fonts/momo-trust-sans/:file" }];
    if (!apiOrigin) return legacyFonts;
    const api = new URL(apiOrigin);
    if (!["https:", "http:"].includes(api.protocol) || api.username || api.password || api.pathname !== "/" || api.search || api.hash) {
      throw new Error("CONTENTFLOW_API_FORWARD_URL must be an API origin without a path or credentials.");
    }
    // These two local-development-only handlers must not mask the hosted API.
    const beforeFiles = process.env.NODE_ENV === "production" ? [
      { source: "/api/admin/search", destination: api.origin + "/api/admin/search" },
      { source: "/api/admin/posts/wordpress-import", destination: api.origin + "/api/admin/posts/wordpress-import" }
    ] : [];
    return { beforeFiles, afterFiles: legacyFonts, fallback: [{ source: "/api/:path*", destination: `${api.origin}/api/:path*` }] };
  },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: optimizedMediaHosts.map(hostname => ({ protocol: "https", hostname, port: "" }))
  },
  async headers() {
    // The middleware is the sole CSP writer for public and admin documents.
    // A static duplicate policy would conflict with their unique nonces.
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }
        ]
      },
      ...privateIndexPrefixes.map(prefix => ({ source: prefix + "/:path*", headers: [{ key: "X-Robots-Tag", value: privateRobotsHeader }] }))
    ];
  }
};

export default nextConfig;
