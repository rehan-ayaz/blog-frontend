export const taxonomyPageSize = 20;
const maxPage = 1_000_000; // Match the public posts API's accepted page range.

export function parseTaxonomyPage(value: string | string[] | undefined): number | null {
  if (value === undefined) return 1;
  if (typeof value !== "string" || !/^[1-9]\d{0,6}$/.test(value)) return null;
  const page = Number(value);
  return page <= maxPage ? page : null;
}

export function taxonomyPageCount(total: number): number {
  return Math.min(maxPage, Math.max(1, Math.ceil(total / taxonomyPageSize)));
}

export function taxonomyPageHref(kind: "category" | "tag", slug: string, page: number): string {
  const path = `/${kind}/${encodeURIComponent(slug)}`;
  return page > 1 ? `${path}?page=${page}` : path;
}

export function taxonomyPageLinks(page: number, totalPages: number): (number | "gap")[] {
  const pages = [...new Set([1, page - 1, page, page + 1, totalPages])]
    .filter(value => value >= 1 && value <= totalPages)
    .sort((left, right) => left - right);
  return pages.flatMap((value, index) => {
    const previous = pages[index - 1];
    return previous !== undefined && value - previous > 1 ? ["gap" as const, value] : [value];
  });
}
