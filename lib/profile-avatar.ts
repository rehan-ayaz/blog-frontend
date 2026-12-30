const stockAvatarPaths = new Set([
  "/images/other/avatar-lg.png",
  "/images/other/avatar-about.png",
  "/images/other/author-sm.png",
  "/images/other/comment-1.png"
]);

export function customProfileImage(value?: string | null) {
  const src = value?.trim();
  if (!src || src.includes("\\") || src.startsWith("//")) return "";
  try {
    const url = new URL(src, "https://contentflow.invalid");
    if ((!src.startsWith("/") && !/^https?:\/\//i.test(src)) ||
        url.username || url.password || stockAvatarPaths.has(url.pathname)) return "";
    return src;
  } catch {
    return "";
  }
}

export function authorProfileImage(id?: number | null) {
  return id ? `/api/avatars/author/${id}` : undefined;
}
