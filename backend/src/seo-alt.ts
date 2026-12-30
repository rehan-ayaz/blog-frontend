/** A conservative editorial heuristic, not an image-understanding claim. */
export function descriptiveAlt(value?: string | null): boolean {
  const alt = value?.trim();
  if (!alt) return false;
  return !/^(?:(?:image|photo|picture|graphic|illustration|screenshot|img)(?:[ _-]*\d+)?|[^\s]+\.(?:jpe?g|png|webp|gif|svg|avif|bmp))$/i.test(alt);
}
