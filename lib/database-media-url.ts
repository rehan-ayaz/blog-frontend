import { canOptimizeMedia } from "./image-origins";

// Database-backed media already has its own delivery route and cache validators.
// Serve these URLs directly rather than sending the API rewrite through image optimization.
export function isDatabaseMediaUrl(source: string): boolean {
  try {
    const url = new URL(source, "https://local.invalid");
    return /^https?:$/.test(url.protocol) && /^\/api\/media\/files\/[0-9a-f-]+\/?$/i.test(url.pathname);
  } catch {
    return false;
  }
}

export function shouldServeMediaDirectly(source: string): boolean {
  return isDatabaseMediaUrl(source) || !canOptimizeMedia(source);
}
