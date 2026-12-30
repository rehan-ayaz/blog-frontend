import Link from "next/link";
import { taxonomyPageHref, taxonomyPageLinks } from "@/lib/taxonomy-pagination";

export function TaxonomyPagination({ kind, slug, page, totalPages }: {
  kind: "category" | "tag";
  slug: string;
  page: number;
  totalPages: number;
}) {
  if (totalPages <= 1) return null;
  const href = (target: number) => taxonomyPageHref(kind, slug, target);
  return (
    <nav className="mt-5" aria-label={`${kind === "category" ? "Category" : "Tag"} pagination`}>
      <ul className="pagination justify-content-center flex-wrap">
        {page > 1 ? <li className="page-item"><Link className="page-link" href={href(page - 1)} rel="prev">Previous</Link></li> : null}
        {taxonomyPageLinks(page, totalPages).map((item, index) =>
          item === "gap" ? (
            <li className="page-item disabled" key={`gap-${index}`} aria-hidden="true"><span className="page-link">…</span></li>
          ) : (
            <li key={item} className={`page-item ${item === page ? "active" : ""}`}>
              {item === page ? <span className="page-link" aria-current="page">{item}</span> : <Link className="page-link" href={href(item)} aria-label={`Page ${item}`}>{item}</Link>}
            </li>
          )
        )}
        {page < totalPages ? <li className="page-item"><Link className="page-link" href={href(page + 1)} rel="next">Next</Link></li> : null}
      </ul>
    </nav>
  );
}
