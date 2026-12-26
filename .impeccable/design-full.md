# DESIGN.md — Sistema Visual de SIGA 820 (ISET N° 820, Trelew)

**Modo de superficie:** `Operate` (gestión académica diaria en escritorio y móvil Android).

## Colors

| Token | Light (`:root`) | Dark (`.dark`) | Role |
| :--- | :--- | :--- | :--- |
| `--bg` | `#f6f8fa` | `#08121e` | Page canvas |
| `--bg-subtle` | `#edf1f5` | `#0c1a2b` | Secondary surfaces & table headers |
| `--surface` | `#ffffff` | `#0f2035` | Card & modal surface (`.siga-card`) |
| `--text` | `#0f1c2e` | `#f0f6fc` | Primary foreground (≥ 14:1) |
| `--text-muted` | `#4a5b70` | `#9bb0c9` | Secondary metadata (≥ 6.2:1) |
| `--brand` | `#0f2744` | `#e2ecf7` | Institutional Patagonian navy, primary CTA |
| `--accent` | `#0a6e66` | `#2dd4bf` | Institutional teal accent (≥ 5.5:1 light) |
| `--amber` | `#9a4a03` | `#f59e0b` | Pending states & alerts (≥ 5.0:1) |

## Typography

- **Display:** `Fraunces` (`font-display`), `text-wrap: balance`, min tracking `-0.03em`.
- **Body / UI:** `Plus Jakarta Sans` (`font-sans`), `text-wrap: pretty` on paragraphs.
- **Data / Mono:** `JetBrains Mono` (`font-mono`), `font-variant-numeric: tabular-nums` on tables, DNIs, dates and codes.
- **Legibility floor:** functional/interactive UI text ≥ `11px` (`text-[11px]` or `text-xs`); body copy ≥ `12–14px`.

## Components

- **`.siga-card`:** rounded `1rem` surface with `1px solid var(--border)` and neutral elevation shadow (no one-sided `border-l-4` bars, no nested cards).
- **`SearchableSelect` (`src/client/components/SearchableSelect.tsx`):** accent-insensitive searchable combobox with keyboard navigation and optional remote debounce + footer action.
- **`UploadProgressPanel` (`src/client/components/UploadProgressPanel.tsx`):** resumable chunked upload status bar with pause/resume/retry and SHA-256 verification badge.
- **Banners & Headers:** solid Patagonian navy `#0F2744` with `border-white/10` (no gradient text, no eyebrow chips or kickers above headings, no colored glow shadows).
- **Navigation:** desktop sticky sidebar (`lg:w-64`), mobile bottom bar capped at 5 items with `Más` bottom sheet.
