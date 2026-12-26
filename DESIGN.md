# DESIGN.md — Sistema Visual de SIGA 820 (ISET N° 820, Trelew)

**Modo de superficie:** `Operate` (gestión académica diaria en escritorio y móvil Android). La ambición visual se expresa en **precisión, jerarquía limpia, legibilidad WCAG AA y sobriedad institucional**.

## 1. Paleta Institucional (Patagonia · ISET N° 820)

| Token | Claro (`:root`) | Oscuro (`.dark`) | Uso y contraste mínimo |
| :--- | :--- | :--- | :--- |
| `--bg` | `#f6f8fa` | `#08121e` | Lienzo base de página |
| `--bg-subtle` | `#edf1f5` | `#0c1a2b` | Fondos secundarios, cabeceras de tabla |
| `--surface` | `#ffffff` | `#0f2035` | Tarjetas `.siga-card` y modales |
| `--text` | `#0f1c2e` | `#f0f6fc` | Texto principal (≥ 14:1) |
| `--text-muted` | `#4a5b70` | `#9bb0c9` | Metadatos y texto secundario (≥ 6.2:1) |
| `--brand` | `#0f2744` | `#e2ecf7` | Azul marino institucional, CTA primario |
| `--accent` | `#0a6e66` | `#2dd4bf` | Verde petróleo institucional (≥ 5.5:1 en claro) |
| `--amber` | `#9a4a03` | `#f59e0b` | Alertas y estados pendientes (≥ 5.0:1) |

## 2. Tipografía y Escala

- **Display / Títulos:** `Fraunces` (`font-display`), `text-wrap: balance`, tracking mínimo `-0.03em`.
- **UI / Cuerpo:** `Plus Jakarta Sans` (`font-sans`), `text-wrap: pretty` en párrafos.
- **Datos / DNI / Fechas / Códigos:** `JetBrains Mono` (`font-mono`) con `font-variant-numeric: tabular-nums`.
- **Piso mínimo de legibilidad:** todo texto funcional/interactivo (badges, etiquetas, celdas, navegación, metadata) debe ser **≥ 11px** (`text-[11px]` o `text-xs`); cuerpo de lectura **≥ 12–14px**.

## 3. Reglas de Oficio (Impeccable Craft Floor)

1. **Sin texto en gradiente** (`bg-clip-text text-transparent`): usar color sólido con peso y contraste real.
2. **Sin kickers ni eyebrow pills** arriba de encabezados (`h1`/`h2`/`h3`): el título lleva su propio peso; el contexto va integrado en el subtítulo o breadcrumb.
3. **Sin halos de color / glow** (`shadow-[#...]` sobre fondos oscuros): usar elevación neutra con desplazamiento y desenfoque suave.
4. **Sin gradientes cian-sobre-oscuro genéricos** en banners operativos: usar azul marino institucional sólido (`#0F2744`) con borde sutil (`border-white/15`) y acentos limpios.
5. **Sin barras laterales de acento** (`border-l-4`) en tarjetas redondeadas: usar borde completo, tinte sutil o badge/ícono inicial.
6. **Superficies del navegador tematizadas:** `::selection`, `caret-color`, `:focus-visible`, scrollbars y numerales tabulares alineados con la paleta.
