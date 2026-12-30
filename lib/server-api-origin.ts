// Server-side API requests may use a private origin. Keep this module out of client bundles.
export const internalApiOrigin = (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:4000").replace(/\/$/, "");
export const forwardedApiOrigin = (process.env.API_INTERNAL_URL || process.env.CONTENTFLOW_API_FORWARD_URL || process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:4000").replace(/\/$/, "");
