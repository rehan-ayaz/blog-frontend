"use client";

import { useEffect, useRef, useState } from "react";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatMonthValue(val: string): string {
  if (!/^\d{4}-\d{2}$/.test(val)) return "";
  const [y, m] = val.split("-").map(Number);
  if (!m || m < 1 || m > 12) return val;
  return `${MONTHS[m - 1]} ${y}`;
}

function toMonthStr(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
}

export function MonthPicker({
  id,
  value,
  onChange,
  placeholder = "All months",
  disabled = false,
}: {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  const parsedYear = /^\d{4}-\d{2}$/.test(value) ? Number(value.slice(0, 4)) : currentYear;
  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(parsedYear);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (/^\d{4}-\d{2}$/.test(value)) {
      setViewYear(Number(value.slice(0, 4)));
    }
  }, [value]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const displayLabel = formatMonthValue(value);

  function selectThisMonth() {
    onChange(toMonthStr(currentYear, currentMonth));
    setOpen(false);
  }

  function selectLastMonth() {
    const d = new Date(currentYear, currentMonth - 1, 1);
    onChange(toMonthStr(d.getFullYear(), d.getMonth()));
    setOpen(false);
  }

  return (
    <div ref={rootRef} className="cf-month-picker">
      <div className="cf-month-trigger-wrap">
        <button
          id={id}
          type="button"
          className={`cf-input cf-month-trigger ${!displayLabel ? "cf-month-placeholder" : ""}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen((prev) => !prev)}
        >
          <AdminOutlineIcon name="calendar" size={16} />
          <span className="cf-month-trigger-text">{displayLabel || placeholder}</span>
        </button>
        {value && !disabled && (
          <button
            type="button"
            className="cf-search-clear"
            aria-label="Clear month"
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
            }}
          >
            ×
          </button>
        )}
      </div>

      {open && (
        <div className="cf-calendar-popover" role="dialog" aria-label="Select month and year">
          <div className="cf-calendar-header">
            <button
              type="button"
              className="cf-button cf-button-small cf-calendar-nav-btn"
              aria-label="Previous year"
              onClick={() => setViewYear((y) => y - 1)}
            >
              <AdminOutlineIcon name="chevron-left" size={15} />
            </button>
            <strong className="cf-calendar-year">{viewYear}</strong>
            <button
              type="button"
              className="cf-button cf-button-small cf-calendar-nav-btn"
              aria-label="Next year"
              onClick={() => setViewYear((y) => y + 1)}
            >
              <AdminOutlineIcon name="chevron-right" size={15} />
            </button>
          </div>

          <div className="cf-calendar-grid">
            {MONTHS.map((mName, mIdx) => {
              const cellValue = toMonthStr(viewYear, mIdx);
              const isSelected = value === cellValue;
              const isCurrent = viewYear === currentYear && mIdx === currentMonth;
              return (
                <button
                  key={mName}
                  type="button"
                  className="cf-calendar-cell"
                  data-selected={isSelected}
                  data-current={isCurrent}
                  onClick={() => {
                    onChange(cellValue);
                    setOpen(false);
                  }}
                >
                  {mName}
                </button>
              );
            })}
          </div>

          <div className="cf-calendar-footer">
            <div className="cf-calendar-presets">
              <button type="button" className="cf-button cf-button-small" onClick={selectThisMonth}>
                This Month
              </button>
              <button type="button" className="cf-button cf-button-small" onClick={selectLastMonth}>
                Last Month
              </button>
            </div>
            {value && (
              <button
                type="button"
                className="cf-button cf-button-small"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
