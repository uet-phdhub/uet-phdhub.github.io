---
name: uet-academic-ui
description: Design system and anti-AI-slop UI/UX standard for UET PhDHub (Hệ thống Quản lý Nghiên cứu sinh — Trường ĐH Công nghệ, ĐHQGHN). Preserves authentic UET blue top-header identity from fit-uet with responsive 1440px shell + mobile drawer, WCAG AA typography, uniform 32/36/40px controls, MetricStrip, SegmentedControl, compact/comfortable DataTable, Radix primitives, Sonner toasts, and cmdk quick search.
---

# UET PhDHub — Institutional Academic UI Standard (v2.3)

## 1. Core Aesthetic Philosophy (Anti-AI-Slop & Institutional Consistency)
- **Authentic UET Top Chrome (from `fit-uet`)**: Compact official UET blue gradient top bar (`linear-gradient(110deg, #064889 0%, #075fc7 62%, #1473e6 100%)`, `h-14`) with the crisp circular UET emblem (`logo_uet.webp`, `w-9 h-9 rounded-full bg-white`) paired with 2 lines of real crisp HTML text (`ĐẠI HỌC QUỐC GIA HÀ NỘI` / `TRƯỜNG ĐẠI HỌC CÔNG NGHỆ`) — never blurry rasterized wordmarks, English subtitle lines, or extra app subtitle text in the header.
- **Responsive Shell (360px → 1920px+)**:
  - Desktop/Tablet (`md+`): crisp 40px horizontal underline nav bar (`max-w-[1440px] mx-auto px-4 sm:px-6 xl:px-8`) with first tab flush-left (`first:pl-0`) aligned pixel-for-pixel with the Logo and `PageTop` heading.
  - Mobile (`< md`): dedicated Radix Mobile Navigation Drawer (never hide nav tabs inside an invisible horizontal scroll strip).
- **Zero "AI-Generated Dashboard" Patterns**:
  - **NO badge inflation**: never stack 10–20 tinted pill badges down a table column. Use crisp semantic tabular text (`text-rose-700 font-semibold`, `text-amber-700 font-semibold`, `text-[#034ea1]`) or 1 `StatusDot`. Reserve `Tag` for at most 1 concise taxonomy column.
  - **NO scattered SaaS KPI boxes**: use the continuous `MetricStrip` (`divide-x`) with Vietnamese thousand separators (`4.180g`) and unambiguous labels.
  - **NO decorative progress bars** inside tables or faculty lists: use crisp right-aligned tabular tables sorted by value.
  - **Only 2 switcher patterns across the entire app**: `UnderlineTabs` strictly at page level (under `PageTop`), and `SegmentedControl` strictly inside panels.
- **Strict Control Scale & WCAG AA Contrast**:
  - Uniform control heights: `sm = 32px` (`h-8` / `.input-sm`), `md = 36px` (`h-9` — Input, Select, Button `md`, FilterPopover, Density toggle, Cột button), `lg = 40px` (`h-10`).
  - Typography: single sans font `Inter` (better Vietnamese diacritics than `Inter Tight`) + `JetBrains Mono` for codes/dates/money; 5 clean sizes (`12px / 13px / 14px / 16px / 20px`). Never use `text-slate-400` (`2.54:1`) for meaningful data — use minimum `text-slate-500` (`4.6:1`) or `text-slate-600`.
  - Neutral canvas `#f6f8fa`, crisp `#ffffff` surfaces, `1px solid #e2e8f0` hairlines, subtle `Skeleton` loading states.

## 2. Production Interaction Stack
- **Tables**: `@tanstack/react-table` v8 (`DataTable`) with sorting, responsive `meta.hideOn` breakpoints (`sm | md | lg | xl`), persisted `Gọn / Thoáng` density toggle, column visibility menu (`Cột`), quiet pagination, and click-row slide-over Quick Drawer.
- **Filters**: `FilterPopover` (desktop dropdown; mobile bottom sheet `< sm` so it never clips off narrow viewports).
- **Overlays**: `@radix-ui/react-dialog` (`Modal`, `Drawer`, `ConfirmDialog`, Mobile Nav Drawer) and `@radix-ui/react-dropdown-menu`. Never use `window.confirm()` or `window.alert()`.
- **Global Search**: `cmdk` (`Ctrl+K`) jumping directly to PhD dossiers, scientists, or routes.
- **Feedback**: `sonner` bottom-right toasts (`duration={2200}`), `DD/MM/YYYY` tabular dates, 1-click copy for codes and payment details (CCCD / MST / STK).

## 3. Confidentiality UX Invariants
- Independent Review (**PBĐL**) tabs, columns, and export actions carry a `Lock` icon and subtle amber indicator, and are strictly stripped at the API layer for `phd_student` and `supervisor`.
- Scientist financial fields (CCCD, MST, Bank Account) are hidden by default in the table (`Cột` toggleable) and accessible with reveal/1-click copy inside the Slide-over Drawer or self-service profile.
