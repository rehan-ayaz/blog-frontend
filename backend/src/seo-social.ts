/** Reject inputs that Next cannot resolve into an HTTP(S) social image URL. */
export function optionalSocialImage(raw?: string | null): string | undefined {
  const value = raw?.trim();
  if (!value || /[\u0000-\u001f\u007f\\]/.test(value)) return;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) return url.href;
  } catch {}
}
/** Independent X settings prefer the saved X image, then the existing cover,
 * and finally Open Graph. Shared mode always uses the actual Open Graph image. */
export function twitterShareImage(input: { useFacebook: boolean; twitterImage?: string | null; featuredImage?: string | null; ogImage?: string | null }): string | undefined {
  const og = optionalSocialImage(input.ogImage);
  return input.useFacebook ? og : optionalSocialImage(input.twitterImage) || optionalSocialImage(input.featuredImage) || og;
}
