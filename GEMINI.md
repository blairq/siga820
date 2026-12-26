# GEMINI.md — Manual Operativo y Guardrails de SIGA 820

Este documento permite que cualquier administrador local del **ISET N° 820 (Trelew, Chubut)** opere, actualice y mantenga **SIGA 820** usando **Antigravity / Gemini** aunque no tenga perfil de programación.

---

## Reglas de Seguridad Obligatorias (Guardrails)

1. **NUNCA commitear datos reales de estudiantes** al repositorio público:
   - Jamás quitar de `.gitignore`: `data/`, `seed-data*.json`, `*.zip`, `*.xlsx`, `*.xls`, `*.csv`, `.env`, `.dev.vars`, `backups/`, `.data/`.
   - Ejecutar `make check-pii` **antes** de cada `git commit` o `make deploy`.
2. **NUNCA ejecutar comandos destructivos contra producción** (`DROP TABLE`, `DELETE` masivos sin `WHERE`, `wrangler d1 execute --remote` sin backup previo).
3. **NUNCA desplegar sin correr tests**: usar siempre `make deploy`, que ejecuta `check-pii` → `typecheck` → `test` → `build` → `wrangler deploy`.
4. **Entorno aislado**: usar siempre `make` (que ejecuta Python, Node 22, Vite, Vitest y Wrangler dentro de `.venv/`). No instalar paquetes `npm` globales en el equipo.

---

## Puesta en Marcha Rápida (Paso a Paso)

1. **Instalar el entorno aislado:**
   ```bash
   make setup
   ```
2. **Probar localmente con datos ficticios de demostración:**
   ```bash
   make dev
   # o compilar y probar la versión exacta de producción:
   make preview
   ```
   Abrí `http://localhost:8787` e ingresá con cualquiera de los **5 roles demo**.

---

## Cómo Cargar los Datos Reales (Seed Data) en Producción

Para proteger la privacidad de los estudiantes, los datos reales **no están en GitHub**. Se cargan en 2 pasos:

1. Colocá el archivo `.zip` o `.xlsx` oficial dentro de `docs/` (ignorado por git).
2. Generá el archivo limpio local:
   ```bash
   make seed-from-zip
   ```
   Esto crea dos archivos ignorados por git:
   - `data/seed-data-real.json` → listo para subir a la web.
   - `data/reporte-errores.csv` → fechas imposibles, notas corruptas y duplicados para revisar con Secretaría.
3. Ingresá a SIGA 820 con tu cuenta de **Administrador** → pestaña **Carga de Seed Data**.
4. Subí `data/seed-data-real.json`, presioná **"1. Validar y Previsualizar (Dry-Run)"**, revisá el resumen por carrera y luego presioná **"2. Importar a Base de Datos"**. La importación es **idempotente** (si la corrés dos veces no duplica registros) y se envía por lotes seguros para Cloudflare D1.

---

## Cómo Activar Google Workspace SSO (`@isettrelew.edu.ar` + `isfd820@chubut.edu.ar`)

1. En Google Cloud Console, creá credenciales **OAuth 2.0 Client ID (Aplicación Web)**.
2. URI de redirección autorizada:
   ```text
   https://<tu-dominio-o-workers.dev>/api/auth/google/callback
   ```
3. Configurá los secrets en Cloudflare (sin guardarlos en el repo):
   ```bash
   .venv/bin/npx wrangler secret put SESSION_SECRET
   .venv/bin/npx wrangler secret put GOOGLE_CLIENT_ID
   .venv/bin/npx wrangler secret put GOOGLE_CLIENT_SECRET
   .venv/bin/npx wrangler secret put GOOGLE_REDIRECT_URI
   ```
4. En `wrangler.toml`, cambiá `AUTH_MODE = "demo"` por `AUTH_MODE = "google"` y ejecutá `make deploy`.

> **Por qué funciona sin errores en celulares Android:** El backend redirige siempre con `prompt=select_account`, valida el correo verificado contra `ALLOWED_DOMAINS=isettrelew.edu.ar` y `ALLOWED_EMAILS=isfd820@chubut.edu.ar`, y emite una cookie propia `HttpOnly`. Nunca vuelve a confundirse con el `@gmail.com` personal del teléfono.

---

## Backups Rápidos (Local + Google Drive / FUSE)

- Snapshot atómico local comprimido (`.sql.gz` + `.sha256`):
  ```bash
  make backup
  ```
- Exportar remoto desde Cloudflare D1 hacia carpeta sincronizada/montada FUSE (Google Drive Desktop o `rclone mount`):
  ```bash
  make backup-remote BACKUP_DIR="/ruta/a/GoogleDrive/SIGA820-Backups"
  ```
- Ver estado de montaje FUSE / Google Drive en tu sistema:
  ```bash
  make mount-drive
  ```
- Restaurar (crea automáticamente un backup preventivo antes):
  ```bash
  make restore FILE=backups/siga820-YYYYMMDD-HHMMSS.sql.gz
  ```
- También podés descargar un **snapshot JSON completo en 1 clic** desde la pestaña **Admin → Respaldos**.

---

## Cómo Agregar un Nuevo Plan de Estudio en el Futuro

1. Pedile a Antigravity / Gemini: *"Leé este PDF de Diseño Curricular y generá un nuevo archivo JSON en `src/planes/` siguiendo la estructura de `src/planes/multimedios-2022.json`."*
2. Registralo en `src/planes/index.ts`.
3. Agregá sus tests de correlatividades en `tests/domain/correlatividades.test.ts`.
4. Ejecutá `make test && make db-seed` (local) o `make deploy` (producción).
