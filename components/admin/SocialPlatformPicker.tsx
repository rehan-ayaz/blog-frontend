"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { AdminOutlineIcon } from "./AdminIcons";
import { SocialIconSvg } from "@/components/public/SocialIconSvg";
import { getSocialPlatform, LEGACY_GITHUB, SOCIAL_PLATFORMS, SOCIAL_SEARCH_ALIASES, type SocialPlatformId } from "@/backend/src/social-platforms";
import styles from "./SocialPlatformPicker.module.css";

export function SocialPlatformPicker({ id, value, onChange, disabled = false, label = "Platform" }: {
  id: string; value: SocialPlatformId | ""; onChange: (value: SocialPlatformId) => void; disabled?: boolean; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const optionRef = useRef<HTMLLIElement>(null);
  const selected = getSocialPlatform(value);
  const listId = id + "-options";
  const normalized = query.trim().toLocaleLowerCase();
  const available = value === "github" ? [...SOCIAL_PLATFORMS, LEGACY_GITHUB] : SOCIAL_PLATFORMS;
  const options = available.filter((platform) => `${platform.name} ${SOCIAL_SEARCH_ALIASES[platform.id] ?? ""}`.toLocaleLowerCase().includes(normalized));
  const activeId = options[active] ? listId + "-" + options[active].id : undefined;

  useEffect(() => {
    if (!open) return;
    search.current?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  function show() {
    setQuery("");
    const index = available.findIndex((platform) => platform.id === value);
    setActive(Math.max(0, index));
    setOpen(true);
  }

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function choose(id: SocialPlatformId) {
    onChange(id);
    close();
  }

  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = active + (event.key === "ArrowDown" ? 1 : -1);
      if (options.length) setActive((next + options.length) % options.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (options[active]) choose(options[active].id);
    }
  }

  useEffect(() => {
    if (open && optionRef.current) {
      const item = optionRef.current;
      const list = item.parentElement;
      if (list) {
        const top = item.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (top + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + item.offsetHeight - list.clientHeight;
      }
    }
  }, [active, open, query]);

  return <div className={styles.picker} ref={root} onBlur={(event) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button type="button" className={`cf-input ${styles.trigger}`} ref={trigger} id={id} disabled={disabled}
      aria-label={label + (selected ? ": " + selected.name : "")} aria-haspopup="listbox" aria-controls={open ? listId : undefined} aria-expanded={open}
      onClick={() => open ? close() : show()}
      onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); show(); } }}>
      {selected && <SocialIconSvg icon={selected.id} />}
      <span className={styles.title}>{selected?.name ?? "Select a platform"}</span>
      <AdminOutlineIcon name="chevron-down" size={16} className={styles.chevron} />
    </button>
    {open && <div className={styles.popover}>
      <div className={styles.search}>
        <AdminOutlineIcon name="seo" size={15} />
        <input ref={search} type="search" role="combobox" aria-label="Search platforms" aria-expanded="true"
          aria-controls={listId} aria-activedescendant={activeId} aria-autocomplete="list" autoComplete="off"
          placeholder="Search platforms…" value={query}
          onChange={(event) => { setQuery(event.currentTarget.value); setActive(0); }} onKeyDown={onSearchKey} />
      </div>
      <ul id={listId} className={styles.options} role="listbox" aria-label={label}>
        {options.map((platform, index) => <li id={listId + "-" + platform.id} key={platform.id} role="option"
          aria-selected={value === platform.id} data-active={index === active} ref={index === active ? optionRef : undefined}
          onMouseDown={(event) => event.preventDefault()} onClick={() => choose(platform.id)}>
          <SocialIconSvg icon={platform.id} />
          <span>{platform.name}</span>
          {value === platform.id && <AdminOutlineIcon name="check" className={styles.check} size={15} />}
        </li>)}
      </ul>
      {options.length === 0 && <p className={styles.empty} role="status">No matching platforms.</p>}
    </div>}
  </div>;
}
