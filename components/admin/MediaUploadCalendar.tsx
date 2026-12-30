"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { AdminOutlineIcon } from "./AdminIcons";
import styles from "./MediaUploadCalendar.module.css";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const utc = "UTC";
const monthName = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: utc });
const shortDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: utc });
const fullDay = new Intl.DateTimeFormat("en", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: utc });
const format = (date: Date) => date.toISOString().slice(0, 10);
const parse = (value: string) => new Date(value + "T00:00:00Z");
const shiftDay = (date: Date, days: number) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days));

function shiftMonth(date: Date, months: number) {
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(date.getUTCDate(), last));
  return first;
}

export function MediaUploadCalendar({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const id = useId();
  const titleId = id + "-month";
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const focusDay = useRef(false);
  const [active, setActive] = useState("");
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number }>();

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (!trigger.current || !popover.current) return;
      const anchor = trigger.current.getBoundingClientRect();
      const { width, height } = popover.current.getBoundingClientRect();
      const padding = 8, gap = 8;
      const below = window.innerHeight - anchor.bottom - gap - padding;
      const above = anchor.top - gap - padding;
      const top = below < height && above > below ? anchor.top - height - gap : anchor.bottom + gap;
      setPosition({
        left: Math.round(Math.max(padding, Math.min(anchor.left, window.innerWidth - width - padding))),
        top: Math.round(Math.max(padding, Math.min(top, window.innerHeight - height - padding)))
      });
    };
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    place();
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !position || !focusDay.current) return;
    const button = popover.current?.querySelector<HTMLButtonElement>('[data-day="' + active + '"]');
    if (button) {
      focusDay.current = false;
      button.focus({ preventScroll: true });
    }
  }, [open, active, position]);

  function close(restoreFocus: boolean) {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }

  function select(next: string) {
    onChange(next);
    close(true);
  }

  function toggle() {
    if (open) { close(false); return; }
    focusDay.current = true;
    setPosition(undefined);
    setActive(value || format(new Date()));
    setOpen(true);
  }

  function handleDayKey(event: KeyboardEvent<HTMLButtonElement>) {
    const date = parse(active);
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let next: Date | undefined;
    if (event.key in steps) next = shiftDay(date, steps[event.key]!);
    if (event.key === "Home") next = shiftDay(date, -date.getUTCDay());
    if (event.key === "End") next = shiftDay(date, 6 - date.getUTCDay());
    if (event.key === "PageUp") next = shiftMonth(date, event.shiftKey ? -12 : -1);
    if (event.key === "PageDown") next = shiftMonth(date, event.shiftKey ? 12 : 1);
    if (!next) return;
    event.preventDefault();
    focusDay.current = true;
    const key = format(next);
    if (active === key) focusDay.current = false;
    else setActive(key);
  }

  const date = active ? parse(active) : null;
  const monthStart = date ? new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)) : null;
  const start = monthStart ? shiftDay(monthStart, -monthStart.getUTCDay()) : null;
  const today = open ? format(new Date()) : "";
  const days = start ? Array.from({ length: 42 }, (_, index) => shiftDay(start, index)) : [];

  return <div ref={root} className={styles.root}>
    <button ref={trigger} type="button" className={"cf-button cf-button-small " + styles.trigger}
      aria-label={value ? "Upload date (UTC): " + shortDay.format(parse(value)) : "Upload date (UTC)"}
      aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined}
      data-selected={Boolean(value)} onClick={toggle}>
      <AdminOutlineIcon name="calendar" size={16} />
      <span>{value ? shortDay.format(parse(value)) : "Upload date"}</span>
      <AdminOutlineIcon name="chevron-down" size={14} />
    </button>
    {open && date && <div ref={popover} id={id} className={styles.popover} role="dialog" aria-label="Upload date calendar (UTC)"
      style={position ? { left: position.left, top: position.top } : { left: 8, top: 8, visibility: "hidden" }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); } }}>
      <header className={styles.header}>
        <button type="button" className={styles.icon} aria-label="Previous month" onClick={() => setActive(format(shiftMonth(date, -1)))}>
          <AdminOutlineIcon name="chevron-left" size={17} />
        </button>
        <strong id={titleId} aria-live="polite">{monthName.format(date)}</strong>
        <button type="button" className={styles.icon} aria-label="Next month" onClick={() => setActive(format(shiftMonth(date, 1)))}>
          <AdminOutlineIcon name="chevron-right" size={17} />
        </button>
      </header>
      <table className={styles.days} aria-labelledby={titleId}>
        <thead><tr>{weekdays.map(day => <th scope="col" key={day}>{day}</th>)}</tr></thead>
        <tbody>{Array.from({ length: 6 }, (_, week) => (
          <tr key={week}>{days.slice(week * 7, week * 7 + 7).map((day) => {
            const key = format(day);
            return <td key={key}><button type="button" className={styles.day} data-day={key}
              data-outside={day.getUTCMonth() !== date.getUTCMonth()} aria-label={fullDay.format(day)}
              aria-current={key === today ? "date" : undefined} aria-pressed={value === key}
              tabIndex={key === active ? 0 : -1} onClick={() => select(key)} onKeyDown={handleDayKey}>{day.getUTCDate()}</button></td>;
          })}</tr>
        ))}</tbody>
      </table>
      <footer className={styles.footer}>
        <button type="button" className={styles.footerAction} disabled={!value} onClick={() => select("")}>Clear date</button>
        <span>UTC</span>
        <button type="button" className={styles.footerAction} onClick={() => select(today)}>Today</button>
      </footer>
    </div>}
  </div>;
}
