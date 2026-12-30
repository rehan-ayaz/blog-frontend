// Only these known media hosts may be fetched by the server-side image optimizer.
export const optimizedMediaHosts = ["addiztech.com", "res.cloudinary.com"];

export function canOptimizeMedia(source: string): boolean {
  if (source.startsWith("/") && !source.startsWith("//")) return true;
  try {
    const url = new URL(source);
    return url.protocol === "https:" && !url.port && !url.username && !url.password &&
      optimizedMediaHosts.includes(url.hostname);
  } catch {
    return false;
  }
}
