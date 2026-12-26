# DESIGN.md — SIGA 820 (ISET N° 820, Trelew)

Modo `Operate` (gestión académica desktop + móvil Android). Detalle ampliado en `.impeccable/design-full.md`.

## Colors

- `--bg`: `#f6f8fa` (dark `#08121e`) · `--bg-subtle`: `#edf1f5` (dark `#0c1a2b`) · `--surface`: `#ffffff` (dark `#0f2035`)
- `--text`: `#0f1c2e` (dark `#f0f6fc`) · `--text-muted`: `#4a5b70` (dark `#9bb0c9`, ≥ 6.2:1)
- `--brand`: `#0f2744` (navy institucional) · `--accent`: `#0a6e66` (dark `#2dd4bf`, ≥ 5.5:1) · `--amber`: `#9a4a03` (dark `#f59e0b`)

## Typography

- Display: `Fraunces` (`font-display`, `text-wrap: balance`) · Body/UI: `Plus Jakarta Sans` (`font-sans`, `text-wrap: pretty`) · Data: `JetBrains Mono` (`tabular-nums`)
- Legibility floor: functional UI text ≥ `11px`; body copy ≥ `12–14px`.

## Components

- `.siga-card`: `1rem` radius, `1px solid var(--border)`, neutral elevation shadow (sin `border-l-4` ni cards anidadas).
- `SearchableSelect` (`src/client/components/SearchableSelect.tsx`): combobox buscable multi-token + soporte remoto.
- `UploadProgressPanel` (`src/client/components/UploadProgressPanel.tsx`): progreso reanudable por bloques con SHA-256.
- Banners y navegación: navy sólido `#0F2744` (sin `gradient-text`, sin eyebrows/kickers, bottom nav móvil máx. 5 ítems con sheet `Más`).
