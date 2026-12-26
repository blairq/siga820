<div align="center">

<img src="docs/images/readme-banner.jpg" alt="SIGA 820 — ISET N° 820 Trelew, Chubut" width="100%" />

# SIGA 820 — Sistema Integral de Gestión Académica

**Plataforma web ultra-liviana para el Instituto Superior de Educación Tecnológica N° 820 (Trelew, Chubut, Argentina).**

Costo **$0** real en Cloudflare Workers + D1 · **0% Node.js en producción** · SSO Android sin errores · Escáner móvil documental directo a **PDF 1.4 nativo (0 KB de dependencias)** · Motor de correlatividades verificado contra los **5 Diseños Curriculares Jurisdiccionales** oficiales.

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Hono](https://img.shields.io/badge/Backend-Hono%20%28Pure%20Web%20Standards%29-E36002?style=for-the-badge&logo=hono&logoColor=white)](https://hono.dev/)
[![React + Vite](https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite%206-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
[![Zero-Dep PDF](https://img.shields.io/badge/PDF%20Scanner-0%20KB%20Native%20PDF%201.4-0D9488?style=for-the-badge)](src/client/lib/doc-scanner/pdfBuilder.ts)
[![CI](https://img.shields.io/badge/CI-Vitest%20%2B%20Unittest-16A34A?style=for-the-badge&logo=githubactions&logoColor=white)](.github/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-0F2744?style=for-the-badge)](LICENSE)

[**Desplegar en Cloudflare**](#-despliegue-en-cloudflare-costo-0) · [**Escáner Móvil PDF**](#-escáner-móvil-de-documentos-100-client-side-0-kb) · [**Carreras Verificadas**](#-carreras-y-diseños-curriculares-verificados) · [**Makefile**](#-comandos-centralizados-makefile--venv) · [**Privacidad y Seed**](#-privacidad-de-datos-y-carga-manual-de-seed-data)

</div>

---

## ✨ Por qué SIGA 820

1. **Ultra-liviano y costo $0 real:**
   - En producción **no corre Node.js** ni `nodejs_compat`, ni ORMs pesados (`drizzle`), ni `pdf-lib`: el backend es **Hono + SQL preparado directo sobre Cloudflare D1** (V8 Isolate puro con cold start de 0 ms).
   - El frontend **React 19 + TypeScript + Tailwind v4** se compila con Vite a estáticos antes de deployar.
   - Todo el entorno de desarrollo, build, tests, ETL y backups corre **100% aislado dentro de `.venv/`** (`uv` + `nodeenv`) sin usar `npm` global.
2. **SSO Android a prueba de fallas:**
   - En celulares Android, Google Apps Script suele fallar intentando autenticar con el `@gmail.com` personal. SIGA 820 implementa **Google OAuth 2.0** con `prompt=select_account`, valida contra `ALLOWED_DOMAINS=isettrelew.edu.ar` y `ALLOWED_EMAILS=isfd820@chubut.edu.ar`, y emite una cookie propia `HttpOnly` firmada con HMAC-SHA256 (Web Crypto API).
3. **Historial inmutable (append-only) y reglas RAM:**
   - Nunca se sobrescribe una nota anterior. Se validan automáticamente las reglas del **RAM (Res. MECH N° 640/14)**: `Promocionada` (7–10), `Final`/`Libre` (4–10), `Desaprobada` (1–3 o vacía), `Ausente` (sin nota).
4. **Privacidad docente filtrada en el servidor:**
   - Cada docente controla independientemente si comparte su email, teléfono, código de Classroom y horario de consulta. Cuando un flag está desactivado, **el dato ni siquiera viaja en el JSON** al estudiante.
5. **Sistema RBAC dinámico con Matriz de Permisos (`Admin → Seguridad RBAC`):**
   - **23 permisos granulares** en 6 módulos (`Académico`, `Inscripciones`, `Docencia & Notas`, `Legajo & PDFs`, `Institucional`, `Administración & Seguridad`) persistidos en Cloudflare D1 (`rbac_rol_permisos`) y validados en tiempo real en cada endpoint.
   - Incluye guardrails inviolables (*anti-lockout* en `ADMIN` y *solo lectura* en `AUDITORIA`), registro en `auditoria` y restauración a valores por defecto en 1 clic.
6. **Privacidad total en el repositorio público:**
   - Ningún `.zip`, `.xlsx`, `data/seed-data*.json` ni dato real de estudiantes se sube a GitHub. El administrador los genera localmente con `make seed-from-zip` y los sube manualmente desde la pestaña **Admin → Carga de Seed Data**.

---

## 🏛 Arquitectura

<div align="center">
  <img src="docs/images/readme-architecture.jpg" alt="Arquitectura SIGA 820" width="96%" />
</div>

| Capa | Tecnología | Peso / Detalle |
|---|---|---|
| **Edge Runtime** | Cloudflare Workers (V8 Isolate) | Puro Web Standards (**sin `nodejs_compat`**) |
| **API** | Hono + Zod | SQL preparado directo sobre D1 (sin ORM) |
| **Base de Datos** | Cloudflare D1 (SQLite relacional) | 17 tablas (incl. `rbac_rol_permisos`), `calificaciones` append-only, R2 opcional |
| **Frontend** | React 19 + Vite 6 + Tailwind v4 | Compilado estático en `dist/client/`, Light + Dark mode |
| **Escáner Documental** | Canvas + Homografía 3×3 + PDF 1.4 | **0 KB de dependencias externas** (escritor nativo) |
| **Aislamiento & Ops** | `.venv/` (`uv` + `nodeenv`) + Python stdlib | ETL Excel, guardrail anti-PII y backups FUSE/Drive |

---

## 📸 Escáner Móvil de Documentos (100% Client-Side, 0 KB)

<div align="center">
  <img src="docs/images/readme-scanner-showcase.jpg" alt="Flujo del Escáner Móvil PDF" width="96%" />
</div>

Para subir la documentación obligatoria del **Art. 12 del RAM** (DNI, título secundario, partida de nacimiento, certificado médico), los estudiantes pueden escanear directamente desde la cámara de su celular **sin apps externas y sin enviar fotos crudas a ningún servidor**:

- **Detección automática de bordes** en tiempo real (escala de grises → blur 3×3 → Sobel → umbral Otsu → envolvente convexa con 4 esquinas ordenadas TL/TR/BR/BL).
- **Recorte táctil de precisión** con 4 nodos arrastrables (`pointer events`) y **lupa flotante aumentada** al mover cada esquina.
- **Enderezado de perspectiva matemático**: resolución exacta de la **homografía 3×3** (eliminación gaussiana con pivoteo parcial) + interpolación bilineal, rotación 90°/180°/270° y ajuste fino (`-15°` a `+15°`).
- **4 filtros de mejora de imagen**: `Original`, `Doc Color` (balance de blancos + nitidez para sellos/firmas), **`Mágico B&N`** (umbralización adaptativa Bradley-Roth con Imagen Integral para eliminar sombras de lámparas) y `Gris Nítido`, más sliders de brillo y contraste.
- **Escritor nativo PDF 1.4 multipágina A4** (`src/client/lib/doc-scanner/pdfBuilder.ts`): empaqueta las páginas JPEG con `/Filter /DCTDecode`, orientación automática vertical/horizontal, tabla `xref` exacta por byte offset y 0 KB de librerías externas.

---

## 📚 Carreras y Diseños Curriculares Verificados

Las matrices de correlatividades fueron re-auditadas directamente contra los **5 PDFs oficiales del Ministerio de Educación del Chubut** (ver [docs/auditoria-dci-verificada.md](docs/auditoria-dci-verificada.md)):

| Carrera | Código | Normativa Verificada | UC | Carga Horaria | Particularidades |
|---|---|---|---:|---|---|
| **Confección de Indumentaria y Productos Textiles** | `Confección2020` | DCI 2019 (DGES Chubut) | 28 | 2.544 HC / 1.696 HR | UC 28 exige 2° regular + 1° aprobado |
| **Gestión Administrativa orientada a la Producción** | `GestiónAdministrativa2019` | **Res. ME N° 409/18** | 22 | 2.272 HC / 1.515 HR | UC 8 sin correlativas; UC 21–22 exigen 1° y 2° aprobados |
| **Logística** | `Logística2023` | DCI 2022 (DGES Chubut) | 24 | 2.792 HC / 1.861 HR | **Triple eje** + pareja pedagógica en UC 24 |
| **Producción de Multimedios** | `Multimedios2022` | DCI 2022 (DGES Chubut) | 20 | 2.984 HC / 1.989 HR | Corrige omisión de UC 15 del Excel histórico |
| **Gestión Integrada de la Calidad** | `Calidad2017` | **Res. ME N° 103/17** | 29 | 3.328 HC / 2.219 HR | Pareja pedagógica en UC 1, 3 y 24 |

Además preserva **4 planes históricos en modo archivo**: `Multimedios2015` (22 UC), `Logística2017` (30 UC), `EconomíaSocial2019` (24 UC) y `GestiónAdministrativa2014` (24 UC).

---

## 🛠 Comandos Centralizados (`Makefile` + `.venv`)

Todo se ejecuta dentro de `.venv/` (Python 3.14 + Node 22 via `nodeenv`). No requiere `npm` global.

```bash
make help            # Lista todos los comandos con descripción
make setup           # Crea .venv (uv + nodeenv) e instala dependencias aisladas
make dev             # Levanta API local (8787) + Vite dev server (5173)
make preview         # Compila React/TS/Vite y sirve la app completa en http://localhost:8787
make typecheck       # Verifica tipos TypeScript estrictos
make test            # Ejecuta TODA la suite (Dominio + Escáner PDF + API + Python)
make build           # Compila frontend estático y valida bundle Worker (dry-run)
make seed-from-zip   # Genera data/seed-data-real.json (gitignored) desde docs/*.zip
make etl-dry-run     # Audita el Excel oficial y genera data/reporte-errores.csv
make backup          # Snapshot atómico (.sql.gz + .sha256) hacia BACKUP_DIR (Drive/FUSE)
make backup-remote   # Exporta remoto desde Cloudflare D1 hacia BACKUP_DIR
make mount-drive     # Diagnostica montaje FUSE (Google Drive Desktop / rclone mount)
make check-pii       # Guardrail anti-PII (bloquea ZIP, Excel, seed real y DNIs reales)
make deploy          # Ejecuta check-pii + typecheck + test + build + wrangler deploy
```

---

## 🔐 Privacidad de Datos y Carga Manual de Seed Data

Este repositorio es público y **NO incluye datos reales de estudiantes**. El flujo para producción es:

1. Colocá el `.zip` o `.xlsx` oficial dentro de `docs/` (ignorado por `.gitignore`).
2. Ejecutá `make seed-from-zip` → genera `data/seed-data-real.json` y `data/reporte-errores.csv` (ambos ignorados por git).
3. Ingresá a SIGA 820 como **Administrador** → pestaña **Carga Seed Data**.
4. Arrastrá `data/seed-data-real.json`, presioná **"1. Validar y Previsualizar (Dry-Run)"** para revisar conteos y advertencias, y luego **"2. Importar a Base de Datos"** (envía lotes idempotentes de 50 estudiantes con barra de progreso y registro en `auditoria`).

---

## 💾 Backups Rápidos (Google Drive / FUSE)

```bash
# Ejemplo con rclone mount (opcional) o carpeta local de Google Drive Desktop
make mount-drive
make backup BACKUP_DIR="/ruta/GoogleDrive/SIGA820-Backups"
make restore FILE=backups/siga820-YYYYMMDD-HHMMSS.sql.gz
```

Desde la pestaña **Admin → Respaldos** también podés descargar un snapshot JSON completo en 1 clic.

---

## 🚀 Despliegue en Cloudflare (Costo $0)

```bash
# 1. Autenticate en Cloudflare
.venv/bin/npx wrangler login

# 2. Creá la base D1 y pegá el database_id en wrangler.toml
.venv/bin/npx wrangler d1 create siga820-db

# 3. Aplicá migraciones y desplegá
.venv/bin/npm run db:migrate:prod
make deploy
```

Revisá [GEMINI.md](GEMINI.md) para la guía paso a paso de traspaso y mantenimiento autónomo con **Antigravity / Gemini**, incluyendo la activación de Google Workspace SSO (`@isettrelew.edu.ar` + `isfd820@chubut.edu.ar`).

---

## 📸 Capturas de la Aplicación

| Acceso Institucional & SSO Android | Portal Estudiante (Progreso y Privacidad) |
| :---: | :---: |
| ![Login SIGA 820](docs/images/screenshot-login.png) | ![Dashboard Estudiante](docs/images/screenshot-estudiante.png) |

| Mapa Interactivo de Correlatividades | Constancia Oficial A4 con QR |
| :---: | :---: |
| ![Mapa de Correlatividades](docs/images/screenshot-mapa.png) | ![Constancia Oficial](docs/images/screenshot-constancia.png) |

| Matriz RBAC (Seguridad por Roles) | Carga Manual de Seed Data (Gitignored) |
| :---: | :---: |
| ![Matriz RBAC](docs/images/screenshot-rbac.png) | ![Carga Seed Data](docs/images/screenshot-admin-seed.png) |

| 5 Planes DCI Verificados (Dark Mode) | Vista Móvil Android (390×844) |
| :---: | :---: |
| ![Planes DCI](docs/images/screenshot-admin-planes.png) | ![Vista Móvil](docs/images/screenshot-mobile.png) |

---

## 📄 Licencia

Distribuido bajo licencia [MIT](LICENSE) — Instituto Superior de Educación Tecnológica N° 820, Trelew, Chubut, Argentina.
