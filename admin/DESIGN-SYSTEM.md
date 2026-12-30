# SplashDash Global Design System

This document defines the unified design system audited from the original SplashDash Light and Dark templates (`SplashDash-Complete-Template/light` & `SplashDash-Complete-Template/dark`) and standardized into semantic CSS custom properties in `assets/css/design-system.css`.

---

## 1. Color System

### Brand & Semantic Accents
| Token | Light Mode | Dark Mode | Usage |
| --- | --- | --- | --- |
| `--sd-primary` | `#11a1fd` | `#00a3ff` | Primary actions, active nav, links, primary charts |
| `--sd-primary-hover` | `#0d8fe3` | `#0079bd` | Hover state for primary buttons and links |
| `--sd-primary-soft` | `rgba(17, 161, 253, 0.12)` | `rgba(0, 163, 255, 0.16)` | Soft badges, icon containers, active pills |
| `--sd-secondary` | `#272e48` | `#1f2344` | Secondary buttons, dark accents |
| `--sd-secondary-light` | `#315f72` | `#315f72` | Secondary accent |
| `--sd-success` | `#6ca329` | `#6ca329` | Completed orders, positive deltas |
| `--sd-success-light` | `#79b530` | `#79b530` | Success hover / soft highlight |
| `--sd-info` | `#07a8ff` | `#07a8ff` | Informational badges, alerts |
| `--sd-warning` | `#ffa000` | `#ffa000` | Pending states, warnings |
| `--sd-danger` | `#e81a46` | `#e81a46` | Errors, destructive actions, negative deltas |
| `--sd-on-accent` | `#ffffff` | `#ffffff` | Text/icons on primary, success, danger, warning buttons & badges |

### Surfaces, Backgrounds & Chrome
| Token | Light Mode | Dark Mode | Usage |
| --- | --- | --- | --- |
| `--sd-bg` | `#f8f8f8` | `#25284b` | Page canvas background (`body`) |
| `--sd-surface` | `#ffffff` | `#2f345b` | Cards, panels, modals, dropdowns, tables |
| `--sd-surface-alt` | `#f4f7fc` | `#282c50` | Subtle nested surfaces, table stripes, hover rows |
| `--sd-header-bg` | `#ffffff` | `#1f2344` | Fixed top header bar |
| `--sd-sidebar-bg` | `#272e48` | `#1f2344` | Fixed left navigation sidebar |
| `--sd-sidebar-hover` | `rgba(255, 255, 255, 0.08)` | `rgba(255, 255, 255, 0.08)` | Sidebar item hover/active |
| `--sd-input-bg` | `#ffffff` | `#3b4067` | Form inputs, selects, textareas |

### Text & Borders
| Token | Light Mode | Dark Mode | Usage |
| --- | --- | --- | --- |
| `--sd-text` | `#181818` | `#eaecf5` | Primary body text |
| `--sd-title` | `#272e48` | `#eaecf5` | Headings, card titles, table headers |
| `--sd-text-muted` | `#6c757d` | `#9aa1c2` | Secondary labels, timestamps, captions |
| `--sd-border` | `#efefef` | `#41466f` | Card borders, dividers, table cell borders |
| `--sd-border-strong` | `#dce1e8` | `#4f5585` | Input borders, focus rings |

---

## 2. Typography

- **Font Family:** `'Poppins', sans-serif` (self-hosted `.woff2` via `assets/css/fonts.css`)
- **Base Size & Line Height:** `14px` / `1.65` (`--sd-font-size-base: 0.875rem`)
- **Scale:**
  - `--sd-fs-xs`: `11px` (`0.6875rem`) — micro badges, table meta
  - `--sd-fs-sm`: `12px` (`0.75rem`) — captions, breadcrumbs, helper text
  - `--sd-fs-md`: `13px` (`0.8125rem`) — compact table cells, dropdown items
  - `--sd-fs-base`: `14px` (`0.875rem`) — body text, inputs, buttons
  - `--sd-fs-lg`: `16px` (`1rem`) — card titles, section headers
  - `--sd-fs-xl`: `20px` (`1.25rem`) — page titles
  - `--sd-fs-2xl`: `24px` (`1.5rem`) — KPI metric values
- **Weights:** `300` (light), `400` (regular), `500` (medium), `600` (semibold), `700` (bold)
- **Line Heights:** `1.2` (headings), `1.5` (controls), `1.65` (body prose)

---

## 3. Spacing, Layout & Elevation

- **Layout Dimensions:**
  - `--sd-sidebar-width`: `260px` (collapsed mini-sidebar: `75px`)
  - `--sd-header-height`: `70px`
  - `--sd-content-padding`: `24px` (desktop), `16px` (mobile)
- **Spacing Scale:** `4px`, `8px`, `12px`, `16px`, `20px`, `24px`, `30px`, `40px`
- **Border Radius:**
  - `--sd-radius-sm`: `4px` (inputs, small badges)
  - `--sd-radius-md`: `6px` (buttons, dropdown items)
  - `--sd-radius-lg`: `10px` (cards, modals, dropdown menus)
  - `--sd-radius-pill`: `9999px` (pill badges, avatars, theme switcher)
- **Shadows (Disabled Globally — Flat Border-First System):**
  - `--sd-shadow-sm`: `none`
  - `--sd-shadow-md`: `none`
  - `--sd-shadow-lg`: `none`
  - All `box-shadow` and `text-shadow` are globally disabled in `design-system.css`; depth and separation are achieved strictly via `1px solid var(--sd-border)` / `var(--sd-border-strong)`, subtle surface contrast (`--sd-surface` vs. `--sd-surface-alt`), and consistent spacing.

---

## 4. Component Standards

- **Hover Stability Rule (Light & Dark):**
  - No element may lift, float, scale, shift position (`transform: none`), show an outline, or change border color/thickness on `:hover`.
  - Hover feedback is strictly subtle `background-color` and/or `color` transitions only.

- **Buttons (`.btn`):** Height `40px` (`32px` for `.btn-sm`), horizontal padding `18px`, radius `6px`, font-weight `500`, `transition: background-color 0.2s ease, color 0.2s ease`. Variants: `.btn-primary`, `.btn-secondary`, `.btn-success`, `.btn-warning`, `.btn-danger`, `.btn-outline-*`, `.squre-btn`. Hover subtly changes background/text color only; `:focus-visible` shows `2px solid var(--sd-primary)` outline; `:disabled` uses `opacity: 0.55; pointer-events: none`.
- **Form Controls (`.form-control`, `.form-select`):** Height `40px`, padding `0 14px`, background `var(--sd-input-bg)`, border `1px solid var(--sd-border-strong)`, text `var(--sd-text)`, placeholder `var(--sd-text-muted)`. Focus ring: `border-color: var(--sd-primary); box-shadow: 0 0 0 3px var(--sd-primary-soft)`.
- **Cards (`.card`, `.chart-card`):** Background `var(--sd-surface)`, border `1px solid var(--sd-border)`, radius `var(--sd-radius-lg)`, shadow `var(--sd-shadow-sm)`, internal padding `20px–24px`, bottom margin `24px`.
- **Tables (`.table`):** Full-width, `13px–14px` text, header background `var(--sd-surface-alt)`, header text `var(--sd-title)` (`font-weight: 600`), row border `1px solid var(--sd-border)`, hover row `var(--sd-surface-alt)`.
- **Dropdowns & Modals:** Surface `var(--sd-surface)`, border `1px solid var(--sd-border)`, shadow `var(--sd-shadow-md)`, radius `var(--sd-radius-lg)`. Modal backdrop `rgba(15, 18, 35, 0.65)`.
- **Sidebar & Header:** Fixed header (`70px`) with search, theme switcher (`Light` / `Dark` / `System`), notifications dropdown, and user profile menu. Fixed left sidebar (`260px`) with SplashDash branding, grouped navigation, active state highlight, and collapsible mini-mode.
- **Icons:** FontAwesome 4 + Icofont + inline SVG icons (`14px` inline, `16px–18px` nav/header, `22px–28px` KPI icon badges).

---

## 5. Responsive Breakpoints

| Breakpoint | Width | Layout Behavior |
| --- | --- | --- |
| `xxl` | `>= 1400px` | Full 260px sidebar + multi-column KPI & chart grids |
| `xl` | `<= 1199px` | Sidebar collapses / overlays on toggle |
| `lg` | `<= 991px` | Header user info collapses into toggleable tray; 2-col grids stack |
| `md` | `<= 767px` | Single-column dashboard cards, scrollable tables |
| `sm` | `<= 575px` | Compact `16px` page padding, condensed header controls |
