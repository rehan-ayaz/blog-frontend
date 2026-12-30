"use client";

import { useId, useState, type ReactNode } from "react";
import { AdminSearchInput } from "@/components/admin/AdminSearchInput";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";

interface AdminColumn<T> {
  title: string;
  layout?: "wide" | "actions" | "selection";
  cell: (item: T) => ReactNode;
}

export function AdminTable<T extends { id: number }>({ label, rows, columns, searchFields, filter, toolbar, onFiltersChanged }: { label: string; rows: T[]; columns: AdminColumn<T>[]; searchFields?: readonly (keyof T)[]; filter?: { label: string; value: (row: T) => string }; toolbar?: (visibleRows: readonly T[]) => ReactNode; onFiltersChanged?: () => void }) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [choice, setChoice] = useState("");
  const [applied, setApplied] = useState({ query: "", filter: "" });
  const options = filter ? [...new Set(rows.map(filter.value).filter(Boolean))].sort((a, b) => a.localeCompare(b)) : [];
  const activeFilter = options.includes(applied.filter) ? applied.filter : "";
  const visible = rows.filter((row) =>
    (!activeFilter || filter?.value(row) === activeFilter) &&
    (!applied.query || searchFields?.some((key) => String(row[key] ?? "").toLowerCase().includes(applied.query)))
  );
  return (
    <>
      {searchFields?.length ? (
        <form className="cf-filter-fields cf-list-filters" data-filters={filter ? "one" : "none"} aria-label={label + " filters"} onSubmit={(event) => {
          event.preventDefault();
          setApplied({ query: search.trim().toLowerCase(), filter: options.includes(choice) ? choice : "" });
          onFiltersChanged?.();
        }}>
          <div className="cf-field cf-post-search">
            <label htmlFor={id + "-search"}>Search</label>
            <AdminSearchInput id={id + "-search"} ariaLabel={"Search " + label} value={search} onChange={(value) => {
              setSearch(value);
              if (!value) { setApplied((current) => ({ ...current, query: "" })); onFiltersChanged?.(); }
            }} />
          </div>
          {filter && <label className="cf-field">
            <span>{filter.label}</span>
            <select className="cf-input" value={options.includes(choice) ? choice : ""} onChange={(event) => setChoice(event.target.value)}>
              <option value="">All</option>
              {options.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>}
          <button type="submit" className="cf-button"><AdminOutlineIcon name="filter" size={16} /> Filter</button>
        </form>
      ) : null}
      {toolbar?.(visible)}
      {visible.length ? (
        <div className="cf-table-frame">
          <table className="cf-data-table cf-admin-list" role="table" aria-label={label}>
            <thead role="rowgroup">
              <tr role="row">
                {columns.map(({ title, layout }) => <th key={title} scope="col" role="columnheader" data-layout={layout}>{title}</th>)}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {visible.map((row) => (
                <tr key={row.id} role="row">
                  {columns.map(({ title, layout, cell }) => (
                    <td key={title} role="cell" data-label={title} data-layout={layout}><div>{cell(row)}</div></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="cf-panel-body cf-muted" role="status">No results match these filters.</p>}
    </>
  );
}
