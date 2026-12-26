# Análisis Integral del Modelo de Datos y Arquitectura de Sistemas — SIGA 820

**Institución:** Instituto Superior de Educación Tecnológica N° 820 (ISET N° 820 — Trelew, Chubut)  
**Marco Normativo:** Régimen Académico Marco (RAM — Res. MECH N° 640/14) y Diseños Curriculares Institucionales (DCI)  
**Motor de Base de Datos:** Cloudflare D1 / SQLite (SQL puro, sin ORM, `PRAGMA foreign_keys = ON`)  
**Total de Tablas Relevadas:** **30 tablas relacionales** (29 en migraciones `0001`–`0005` + 1 tabla creada dinámicamente en `src/worker/setup-routes.ts`)

---

## 1. Resumen Ejecutivo y Arquitectura de Persistencia

**SIGA 820** implementa una arquitectura *serverless-first* y portable, 100% basada en Web Standards (sin dependencias `node:*` en el *worker*), capaz de ejecutarse tanto en **Cloudflare Workers + D1 + R2** (producción cloud) como en un entorno **Workspace/Node local + SQLite + Google Drive FUSE** (operación local o híbrida).

### 1.1. Pilares de Persistencia

| Componente | Producción (Cloudflare) | Entorno Local / Workspace | Rol en el Sistema |
| :--- | :--- | :--- | :--- |
| **Base de datos relacional** | Cloudflare D1 (SQLite distribuido) | SQLite local (`.data/`) | Almacena las **30 tablas** del modelo académico, documental, calendario, RBAC y configuración. |
| **Almacenamiento de binarios** | Cloudflare R2 (`DOCS_BUCKET`) o fallback `D1` (Base64) | Carpeta montada vía Google Drive FUSE (`DOCS_DRIVE_DIR`) o Google Drive API v3 (`SIGA 820 - Home`) | Almacenamiento híbrido (`storage_mode`: `D1`, `R2` o `URL`) para PDFs e imágenes. |
| **Logs operativos** | Consola / observabilidad de Worker | Archivos JSONL rotados por fecha (`logs/siga820-YYYY-MM-DD.log` vía `SYSTEM_OPS`) | Trazabilidad técnica de eventos de infraestructura (no residen en tabla SQL; la trazabilidad funcional/normativa reside en `auditoria`). |
| **Respaldos (Backups)** | Exportación JSON bajo demanda (`/api/admin/backup`) + `wrangler d1 export` | Snapshot `.sql.gz` + `.sha256` (`make backup`) hacia carpeta local o Drive FUSE | Recuperación ante desastres sin exponer secretos OAuth ni tokens. |

### 1.2. Garantías Arquitectónicas y de Seguridad

1. **Almacenamiento Híbrido y Seguridad de Archivos (`src/worker/file-security.ts`):**
   - Las tablas documentales soportan `storage_mode` en `'D1'` (contenido en `archivo_base64`), `'R2'` (puntero `r2_key` hacia R2 o Drive FUSE) y `'URL'` (enlaces externos, ej. YouTube).
   - **Bloqueo total de videos binarios:** solo se admiten enlaces de YouTube (`allowBinaryVideos: false`).
   - **Verificación estricta por *magic bytes*** (se ignora el `Content-Type` declarado): únicamente PDF (`%PDF-`, máx. **5 MB**) e imágenes JPG/PNG/WebP (máx. **2 MB**). Se bloquean SVG, HTML, scripts y ejecutables.
   - **Cuotas por entidad:** máx. 20 docs/estudiante, 50 docs/cátedra, 10 programas/materia, 200 docs de portal.
   - **Headers defensivos en descarga:** `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `X-Frame-Options: SAMEORIGIN`.
2. **Inmutabilidad *Append-Only* de Calificaciones (`calificaciones`):**
   - Cada intento evaluativo (cursada, final, libre, equivalencia, desaprobada o ausente) se inserta como un nuevo registro inmutable validado contra las reglas del **RAM (Res. MECH 640/14)**. Nunca se sobrescriben ni eliminan notas históricas; el motor de dominio calcula el estado vigente recorriendo la línea de tiempo ordenada por `(fecha, id)`.
3. **Cifrado de Secretos en Reposo (`src/worker/token-crypto.ts`):**
   - Los `refresh_token` de Google OAuth (tanto en `google_calendar_sync.refresh_token` como dentro de `sistema_config.valor_json` para Google Drive) se cifran con **AES-256-GCM** (IV aleatorio de 12 bytes, clave derivada mediante SHA-256 de `siga820-aes:<SESSION_SECRET>`, formato `enc:v1:<iv_b64>:<cipher_b64>`).
   - Los tokens MCP (`mcp_tokens`) **nunca** se guardan en texto plano: se almacena únicamente su `SHA-256` (`token_hash`) y un prefijo visible (`token_prefix`), con vencimiento por defecto de **12 horas** (máximo 24 h).
4. **Higiene de Respaldos JSON (`/api/admin/backup`):**
   - El exportador JSON cubre las 28 tablas operativas del dominio, excluyendo expresamente `mcp_tokens` y `sistema_config`, y omitiendo columnas sensibles como `google_calendar_sync.refresh_token` y `calendario_feeds.token`. Con `?includeFiles=false` también omite los payloads `archivo_base64` de `documentos_estudiante` y `actas_final`.
5. **Privacidad Docente *Opt-In* Filtrada en Backend (`docentes_perfil`):**
   - Los flags `mostrar_email`, `mostrar_telefono`, `mostrar_classroom` y `mostrar_horario` se aplican en el servidor antes de serializar la respuesta JSON. Solo roles con permiso `docentes_contacto:ver_completo` (Secretaría, Admin, Auditoría) omiten el filtro.
6. **Auditoría Inmutable (`auditoria`):**
   - Toda mutación sensible (excepciones a correlatividades, carga de notas, validación de PDFs, cambios RBAC, gestión de mesas/actas, alta/baja de tokens MCP y llamadas MCP) escribe un registro inmutable con `usuario_id`, `accion`, `entidad`, `entidad_id`, `detalle_json` e `ip_o_origen` (incluyendo prefijo `mcp:<nombre_token>` cuando proviene de un agente MCP).

---

## 2. Diagramas Entidad-Relación (Mermaid `erDiagram`)

### 2.1. Diagrama ER Maestro Completo (30 Tablas)

```mermaid
erDiagram
    usuarios {
        INTEGER id PK
        TEXT email UK
        TEXT nombre
        TEXT rol
        TEXT avatar_url
        INTEGER activo
        TEXT created_at
        TEXT updated_at
    }
    auditoria {
        INTEGER id PK
        INTEGER usuario_id FK
        TEXT accion
        TEXT entidad
        TEXT entidad_id
        TEXT detalle_json
        TEXT ip_o_origen
        TEXT created_at
    }
    rbac_rol_permisos {
        TEXT rol PK
        TEXT permiso PK
        INTEGER habilitado
        INTEGER updated_by FK
        TEXT updated_at
    }
    mcp_tokens {
        INTEGER id PK
        TEXT nombre
        TEXT token_prefix
        TEXT token_hash UK
        TEXT rol
        TEXT scopes_json
        TEXT expires_at
        TEXT revoked_at
        TEXT last_used_at
        INTEGER creado_por FK
        TEXT created_at
    }
    sistema_config {
        TEXT clave PK
        TEXT valor_json
        TEXT updated_at
    }
    planes_estudio {
        INTEGER id PK
        TEXT codigo UK
        TEXT nombre
        TEXT nombre_corto
        TEXT normativa
        INTEGER anio_inicio
        INTEGER vigente
        TEXT estado
        INTEGER total_uc
        INTEGER total_hc
        INTEGER total_hr
        INTEGER tiene_pareja_pedagogica
        INTEGER tiene_triple_eje
        TEXT imagen_portada
        TEXT nota_institucional
        TEXT created_at
    }
    materias {
        INTEGER id PK
        INTEGER plan_id FK
        INTEGER numero
        INTEGER anio
        TEXT regimen
        TEXT campo
        TEXT nombre
        INTEGER hc_semanales
        INTEGER hc_totales
        INTEGER cantidad_docentes
        TEXT nota_auditoria
    }
    correlatividades {
        INTEGER id PK
        INTEGER plan_id FK
        INTEGER materia_id FK
        TEXT tipo
        INTEGER requiere_materia_id FK
        INTEGER requiere_anio
    }
    estudiantes {
        INTEGER id PK
        INTEGER usuario_id FK
        TEXT dni UK
        TEXT apellido
        TEXT nombre
        TEXT email_contacto
        TEXT telefono
        TEXT fecha_nacimiento
        TEXT ciudad_nacimiento
        TEXT provincia_nacimiento
        TEXT pais_nacimiento
        TEXT condicion_ingreso
        INTEGER trayecto_introductorio
        INTEGER es_demo
        TEXT created_at
        TEXT updated_at
    }
    inscripciones_carrera {
        INTEGER id PK
        INTEGER estudiante_id FK
        INTEGER plan_id FK
        INTEGER cohorte
        TEXT estado
        TEXT fecha_inscripcion
        TEXT fecha_egreso
        TEXT legajo_interno
    }
    docentes_perfil {
        INTEGER id PK
        INTEGER usuario_id FK
        TEXT dni UK
        TEXT apellido
        TEXT nombre
        TEXT titulo_habilitante
        TEXT email_contacto
        TEXT telefono
        TEXT classroom_code
        TEXT horario_consulta
        INTEGER mostrar_email
        INTEGER mostrar_telefono
        INTEGER mostrar_classroom
        INTEGER mostrar_horario
        INTEGER es_demo
        TEXT updated_at
    }
    coordinadores_carrera {
        INTEGER id PK
        INTEGER usuario_id FK
        INTEGER plan_id FK
        INTEGER activo
        TEXT created_at
    }
    catedras {
        INTEGER id PK
        INTEGER plan_id FK
        INTEGER materia_id FK
        INTEGER ciclo_lectivo
        TEXT cuatrimestre
        TEXT comision
        TEXT horario
        TEXT aula
        TEXT classroom_code
        INTEGER activa
    }
    catedra_docentes {
        INTEGER id PK
        INTEGER catedra_id FK
        INTEGER docente_perfil_id FK
        TEXT rol_en_catedra
    }
    ventanas_inscripcion {
        INTEGER id PK
        TEXT nombre
        TEXT tipo
        INTEGER plan_id FK
        TEXT fecha_inicio
        TEXT fecha_fin
        INTEGER activa
        TEXT descripcion
        INTEGER creada_por FK
        TEXT created_at
    }
    inscripciones_cursada {
        INTEGER id PK
        INTEGER estudiante_id FK
        INTEGER inscripcion_carrera_id FK
        INTEGER catedra_id FK
        INTEGER materia_id FK
        INTEGER ciclo_lectivo
        TEXT estado
        INTEGER es_excepcion
        TEXT motivo_excepcion
        INTEGER autorizada_por FK
        TEXT created_at
    }
    mesas_final {
        INTEGER id PK
        INTEGER plan_id FK
        INTEGER materia_id FK
        INTEGER ciclo_lectivo
        TEXT llamado
        TEXT fecha
        TEXT hora
        TEXT aula
        INTEGER presidente_id FK
        INTEGER vocal1_id FK
        INTEGER vocal2_id FK
        TEXT libro
        TEXT folio
        TEXT estado
        TEXT created_at
    }
    inscripciones_final {
        INTEGER id PK
        INTEGER estudiante_id FK
        INTEGER inscripcion_carrera_id FK
        INTEGER mesa_final_id FK
        INTEGER materia_id FK
        TEXT condicion_mesa
        TEXT estado
        INTEGER es_excepcion
        TEXT motivo_excepcion
        INTEGER autorizada_por FK
        TEXT created_at
    }
    calificaciones {
        INTEGER id PK
        INTEGER estudiante_id FK
        INTEGER inscripcion_carrera_id FK
        INTEGER plan_id FK
        INTEGER materia_id FK
        TEXT instancia
        TEXT condicion
        REAL nota
        INTEGER ausente
        TEXT fecha
        TEXT libro_folio
        TEXT resolucion_equivalencia
        TEXT observaciones
        TEXT origen
        INTEGER cargada_por FK
        TEXT created_at
    }
    actas_final {
        INTEGER id PK
        INTEGER mesa_final_id FK
        TEXT numero_acta
        TEXT libro
        TEXT folio
        TEXT nombre_archivo
        TEXT mime_type
        INTEGER tamano_bytes
        TEXT storage_mode
        TEXT archivo_base64
        TEXT r2_key
        TEXT observaciones
        INTEGER subido_por FK
        TEXT created_at
    }
    mesa_final_resultados {
        INTEGER id PK
        INTEGER mesa_final_id FK
        INTEGER estudiante_id FK
        INTEGER inscripcion_final_id FK
        INTEGER calificacion_id FK
        TEXT asistencia
        REAL nota
        TEXT condicion
        TEXT observaciones
        INTEGER cargado_por FK
        TEXT created_at
        TEXT updated_at
    }
    documentos_estudiante {
        INTEGER id PK
        INTEGER estudiante_id FK
        TEXT tipo
        TEXT nombre_archivo
        TEXT mime_type
        INTEGER tamano_bytes
        TEXT storage_mode
        TEXT archivo_base64
        TEXT r2_key
        TEXT estado_validacion
        TEXT observacion_secretaria
        INTEGER subido_por FK
        INTEGER revisado_por FK
        TEXT revisado_at
        TEXT created_at
    }
    programas_materia {
        INTEGER id PK
        INTEGER plan_id FK
        INTEGER materia_id FK
        INTEGER ciclo_lectivo
        TEXT titulo
        TEXT descripcion
        INTEGER vigente
        TEXT tipo_recurso
        TEXT nombre_archivo
        TEXT mime_type
        INTEGER tamano_bytes
        TEXT storage_mode
        TEXT archivo_base64
        TEXT r2_key
        TEXT url_externa
        INTEGER subido_por FK
        TEXT created_at
        TEXT updated_at
    }
    catedra_documentos {
        INTEGER id PK
        INTEGER catedra_id FK
        TEXT titulo
        TEXT descripcion
        TEXT unidad_tema
        TEXT tipo_recurso
        TEXT nombre_archivo
        TEXT mime_type
        INTEGER tamano_bytes
        TEXT storage_mode
        TEXT archivo_base64
        TEXT r2_key
        TEXT url_externa
        INTEGER orden
        INTEGER visible
        INTEGER subido_por FK
        TEXT created_at
        TEXT updated_at
    }
    documentos_portal {
        INTEGER id PK
        TEXT ambito
        TEXT categoria
        TEXT titulo
        TEXT descripcion
        INTEGER plan_id FK
        TEXT tipo_recurso
        TEXT nombre_archivo
        TEXT mime_type
        INTEGER tamano_bytes
        TEXT storage_mode
        TEXT archivo_base64
        TEXT r2_key
        TEXT url_externa
        INTEGER destacado
        INTEGER visible
        INTEGER subido_por FK
        TEXT created_at
        TEXT updated_at
    }
    calendario_academico {
        INTEGER id PK
        TEXT titulo
        TEXT descripcion
        TEXT tipo
        TEXT fecha_inicio
        TEXT fecha_fin
        TEXT hora_inicio
        TEXT hora_fin
        INTEGER todo_el_dia
        INTEGER plan_id FK
        INTEGER visible
        INTEGER creado_por FK
        TEXT created_at
        TEXT updated_at
    }
    catedra_horarios {
        INTEGER id PK
        INTEGER catedra_id FK
        INTEGER dia_semana
        TEXT hora_inicio
        TEXT hora_fin
        TEXT aula
        TEXT observacion
    }
    catedra_notas {
        INTEGER catedra_id PK
        TEXT comentarios
        TEXT updated_at
    }
    calendario_feeds {
        INTEGER id PK
        TEXT token UK
        INTEGER usuario_id FK
        TEXT tipo
        INTEGER plan_id FK
        INTEGER alarma_minutos
        TEXT created_at
        TEXT updated_at
    }
    google_calendar_sync {
        INTEGER usuario_id PK
        TEXT google_email
        TEXT refresh_token
        TEXT calendar_id
        TEXT calendar_name
        INTEGER alarma_minutos
        TEXT mode
        TEXT last_synced_at
        INTEGER last_sync_count
        TEXT last_error
        TEXT updated_at
    }

    usuarios ||--o{ auditoria : "genera"
    usuarios ||--o{ rbac_rol_permisos : "actualiza"
    usuarios ||--o{ mcp_tokens : "crea"
    usuarios ||--o| estudiantes : "perfil_estudiante"
    usuarios ||--o| docentes_perfil : "perfil_docente"
    usuarios ||--o{ coordinadores_carrera : "coordina"
    usuarios ||--o{ ventanas_inscripcion : "crea"
    usuarios ||--o{ inscripciones_cursada : "autoriza_excepcion"
    usuarios ||--o{ inscripciones_final : "autoriza_excepcion"
    usuarios ||--o{ calificaciones : "carga"
    usuarios ||--o{ actas_final : "sube"
    usuarios ||--o{ mesa_final_resultados : "carga"
    usuarios ||--o{ documentos_estudiante : "sube_o_revisa"
    usuarios ||--o{ programas_materia : "sube"
    usuarios ||--o{ catedra_documentos : "sube"
    usuarios ||--o{ documentos_portal : "sube"
    usuarios ||--o{ calendario_academico : "crea"
    usuarios ||--o{ calendario_feeds : "suscribe"
    usuarios ||--o| google_calendar_sync : "sincroniza"

    planes_estudio ||--o{ materias : "contiene"
    planes_estudio ||--o{ correlatividades : "define"
    planes_estudio ||--o{ inscripciones_carrera : "matricula"
    planes_estudio ||--o{ coordinadores_carrera : "asignado_a"
    planes_estudio ||--o{ catedras : "dicta"
    planes_estudio ||--o{ ventanas_inscripcion : "aplica_a"
    planes_estudio ||--o{ mesas_final : "evalua"
    planes_estudio ||--o{ calificaciones : "registra"
    planes_estudio ||--o{ programas_materia : "publica"
    planes_estudio ||--o{ documentos_portal : "asocia"
    planes_estudio ||--o{ calendario_academico : "eventos_plan"
    planes_estudio ||--o{ calendario_feeds : "filtra"

    materias ||--o{ correlatividades : "tiene_regla"
    materias ||--o{ correlatividades : "es_requerida_por"
    materias ||--o{ catedras : "comisiones"
    materias ||--o{ inscripciones_cursada : "cursada_de"
    materias ||--o{ mesas_final : "mesa_de"
    materias ||--o{ inscripciones_final : "final_de"
    materias ||--o{ calificaciones : "evaluada_en"
    materias ||--o{ programas_materia : "programa_de"

    estudiantes ||--o{ inscripciones_carrera : "cursa_carreras"
    estudiantes ||--o{ inscripciones_cursada : "se_inscribe"
    estudiantes ||--o{ inscripciones_final : "se_anota"
    estudiantes ||--o{ calificaciones : "obtiene"
    estudiantes ||--o{ mesa_final_resultados : "rinde"
    estudiantes ||--o{ documentos_estudiante : "legajo_pdf"

    inscripciones_carrera ||--o{ inscripciones_cursada : "enmarca"
    inscripciones_carrera ||--o{ inscripciones_final : "enmarca"
    inscripciones_carrera ||--o{ calificaciones : "acumula"

    docentes_perfil ||--o{ catedra_docentes : "dicta_en"
    docentes_perfil ||--o{ mesas_final : "tribunal_pres_voc"

    catedras ||--o{ catedra_docentes : "equipo_docente"
    catedras ||--o{ inscripciones_cursada : "nomina"
    catedras ||--o{ catedra_documentos : "materiales"
    catedras ||--o{ catedra_horarios : "horarios"
    catedras ||--o| catedra_notas : "comentarios"

    mesas_final ||--o{ inscripciones_final : "inscriptos"
    mesas_final ||--o{ actas_final : "actas_escaneadas"
    mesas_final ||--o{ mesa_final_resultados : "resultados"

    inscripciones_final ||--o| mesa_final_resultados : "vincula"
    calificaciones ||--o| mesa_final_resultados : "consolida"
```

---

### 2.2. Mini-Diagramas por Dominio Funcional

#### Dominio A: Académico, Personas, Cátedras y Coordinadores

```mermaid
erDiagram
    planes_estudio ||--o{ materias : "contiene"
    planes_estudio ||--o{ correlatividades : "define"
    materias ||--o{ correlatividades : "materia_objetivo"
    materias ||--o{ correlatividades : "materia_requisito"
    planes_estudio ||--o{ inscripciones_carrera : "matricula"
    estudiantes ||--o{ inscripciones_carrera : "multi_carrera"
    planes_estudio ||--o{ coordinadores_carrera : "coordinado_por"
    usuarios ||--o{ coordinadores_carrera : "es_coordinador"
    usuarios ||--o| estudiantes : "cuenta_est"
    usuarios ||--o| docentes_perfil : "cuenta_doc"
    planes_estudio ||--o{ catedras : "comisiones_plan"
    materias ||--o{ catedras : "comisiones_mat"
    catedras ||--o{ catedra_docentes : "pareja_pedagogica"
    docentes_perfil ||--o{ catedra_docentes : "asignado"
```

#### Dominio B: Cursadas, Finales, Actas y Calificaciones (Append-Only)

```mermaid
erDiagram
    planes_estudio ||--o{ ventanas_inscripcion : "ventana_opcional"
    estudiantes ||--o{ inscripciones_cursada : "cursa"
    inscripciones_carrera ||--o{ inscripciones_cursada : "carrera"
    catedras ||--o{ inscripciones_cursada : "comision"
    materias ||--o{ inscripciones_cursada : "materia"

    planes_estudio ||--o{ mesas_final : "plan"
    materias ||--o{ mesas_final : "materia"
    docentes_perfil ||--o{ mesas_final : "presidente_vocal1_vocal2"

    mesas_final ||--o{ inscripciones_final : "anotados"
    estudiantes ||--o{ inscripciones_final : "rinde"
    inscripciones_carrera ||--o{ inscripciones_final : "carrera"

    mesas_final ||--o{ actas_final : "actas_pdf_img"
    mesas_final ||--o{ mesa_final_resultados : "resultados_mesa"
    estudiantes ||--o{ mesa_final_resultados : "alumno"
    inscripciones_final ||--o| mesa_final_resultados : "inscripcion"
    calificaciones ||--o| mesa_final_resultados : "nota_ram"

    estudiantes ||--o{ calificaciones : "historial_append_only"
    inscripciones_carrera ||--o{ calificaciones : "carrera"
    materias ||--o{ calificaciones : "materia"
```

#### Dominio C: Documentación, Legajos y Calendario Unificado

```mermaid
erDiagram
    estudiantes ||--o{ documentos_estudiante : "legajo_art12"
    planes_estudio ||--o{ programas_materia : "programas_plan"
    materias ||--o{ programas_materia : "programa_uc"
    catedras ||--o{ catedra_documentos : "apuntes_youtube"
    planes_estudio ||--o{ documentos_portal : "doc_academica_inst"
    planes_estudio ||--o{ calendario_academico : "eventos_plan"
    catedras ||--o{ catedra_horarios : "bloques_semanales"
    catedras ||--o| catedra_notas : "comentarios_separados"
    usuarios ||--o{ calendario_feeds : "feed_ics"
    planes_estudio ||--o{ calendario_feeds : "filtro_plan"
    usuarios ||--o| google_calendar_sync : "sync_gcal_v3"
```

#### Dominio D: Seguridad, RBAC, MCP, Auditoría y Configuración

```mermaid
erDiagram
    usuarios ||--o{ auditoria : "bitacora_inmutable"
    usuarios ||--o{ rbac_rol_permisos : "actualiza_override"
    usuarios ||--o{ mcp_tokens : "emite_token_12h"
    sistema_config {
        TEXT clave PK
        TEXT valor_json
        TEXT updated_at
    }
```

---

## 3. Diccionario de Datos Completo (30 Tablas)

### Dominio 1: Identidad, Seguridad, RBAC, MCP y Sistema (5 tablas)

#### 1. `usuarios`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Registro maestro de cuentas autenticables del sistema (Google Workspace `@isettrelew.edu.ar`, cuenta ministerial `isfd820@chubut.edu.ar`, login local admin o usuarios demo).
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `email` | `TEXT` | NO | — | `UNIQUE COLLATE NOCASE` |
| `nombre` | `TEXT` | NO | — | — |
| `rol` | `TEXT` | NO | — | `CHECK (rol IN ('ESTUDIANTE','DOCENTE','SECRETARIA','ADMIN','AUDITORIA'))` |
| `avatar_url` | `TEXT` | SÍ | `NULL` | — |
| `activo` | `INTEGER` | NO | `1` | `CHECK (activo IN (0, 1))` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `UNIQUE(email COLLATE NOCASE)`.
- **Reglas de negocio:** En modo `google`, el backend valida dominio contra `ALLOWED_DOMAINS` y lista blanca `ALLOWED_EMAILS`, fuerza `prompt=select_account` (evita conflictos en Android) y emite cookie `HttpOnly` firmada con HMAC-SHA256. Las cuentas con `activo = 0` no pueden iniciar sesión.

#### 2. `auditoria`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Bitácora **inmutable** de todos los eventos sensibles y mutaciones administrativas/académicas.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `usuario_id` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `accion` | `TEXT` | NO | — | Ej: `CARGA_CALIFICACION`, `EXCEPCION_CURSADA`, `ALTA_MCP_TOKEN` |
| `entidad` | `TEXT` | NO | — | Nombre de la tabla o módulo afectado |
| `entidad_id` | `TEXT` | SÍ | `NULL` | ID textual del recurso afectado |
| `detalle_json` | `TEXT` | SÍ | `NULL` | Payload estructurado (motivo, delta, rol, etc.) |
| `ip_o_origen` | `TEXT` | SÍ | `NULL` | IP cliente o `mcp:<nombre_token>` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `idx_auditoria_entidad(entidad, entidad_id)`, `idx_auditoria_fecha(created_at DESC)`.
- **Reglas de negocio:** Solo admite `INSERT` y `SELECT`. Nunca se expone `UPDATE` ni `DELETE` desde la API.

#### 3. `rbac_rol_permisos`
- **Origen:** `src/db/migrations/0001_initial.sql` (y verificación dinámica en `src/worker/auth.ts`)
- **Propósito:** Almacena los *overrides* dinámicos sobre la matriz base de **29 permisos × 5 roles** definida en `src/domain/rbac.ts`.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `rol` | `TEXT` | NO | — | `PK`, `CHECK (rol IN ('ESTUDIANTE','DOCENTE','SECRETARIA','ADMIN','AUDITORIA'))` |
| `permiso` | `TEXT` | NO | — | `PK` (código de `PermisoCodigo`) |
| `habilitado` | `INTEGER` | NO | — | `CHECK (habilitado IN (0, 1))` |
| `updated_by` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `PRIMARY KEY (rol, permiso)`.
- **Reglas de negocio (Guardrails invariables):**
  - **Anti-lockout de ADMIN:** `rbac:gestionar` y `usuarios:gestionar` están bloqueados en `true` para `ADMIN`.
  - **Solo lectura de AUDITORIA:** los 20 permisos con `esMutacion = true` están bloqueados en `false` para `AUDITORIA` incluso si existiera un registro alterado en DB.

#### 4. `mcp_tokens`
- **Origen:** `src/db/migrations/0004_mcp_tokens.sql` (y `ensureMcpTokensTable` en `src/worker/mcp-routes.ts`)
- **Propósito:** Gestiona credenciales efímeras para el servidor **MCP Streamable HTTP (`/api/mcp`)** que permite conectar agentes como Antigravity de forma controlada y auditada.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `nombre` | `TEXT` | NO | — | Etiqueta descriptiva del token |
| `token_prefix` | `TEXT` | NO | — | Primeros 18 caracteres + `…` |
| `token_hash` | `TEXT` | NO | — | `UNIQUE` (SHA-256 hex del secreto `siga820_mcp_...`) |
| `rol` | `TEXT` | NO | — | `CHECK (rol IN ('SECRETARIA','ADMIN','AUDITORIA'))` |
| `scopes_json` | `TEXT` | NO | — | JSON array de `MCP_AVAILABLE_SCOPES` |
| `expires_at` | `TEXT` | NO | — | ISO-8601 UTC (default +12h, máx. +24h) |
| `revoked_at` | `TEXT` | SÍ | `NULL` | Marca de revocación explícita |
| `last_used_at` | `TEXT` | SÍ | `NULL` | Último uso autenticado |
| `creado_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `idx_mcp_tokens_hash(token_hash)`, `idx_mcp_tokens_exp(expires_at)`.
- **Reglas de negocio:** El secreto en claro se retorna **una única vez** al crearse. Un token `AUDITORIA` jamás recibe *scopes* de escritura (`write:*` / `admin:setup`). Soporta auto-revocación inmediata vía herramienta MCP `siga_revoke_self_token`. Excluida de `/api/admin/backup`.

#### 5. `sistema_config`
- **Origen:** Creación dinámica (`ensureConfigTable`) en `src/worker/setup-routes.ts`
- **Propósito:** Almacén clave-valor de configuración operativa de instancia (principalmente clave `google_drive_connection` con estado de conexión a Google Drive, carpeta raíz `SIGA 820 - Home`, `webViewLink` y `refreshToken` cifrado).
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `clave` | `TEXT` | NO | — | `PRIMARY KEY` |
| `valor_json` | `TEXT` | NO | — | JSON serializado |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `PRIMARY KEY (clave)`.
- **Reglas de negocio:** El `refreshToken` embebido en `valor_json` se cifra con **AES-256-GCM** (`enc:v1:...`). Excluida de `/api/admin/backup`.

---

### Dominio 2: Estructura Curricular, Personas, Cátedras y Coordinadores (9 tablas)

#### 6. `planes_estudio`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Catálogo de Diseños Curriculares Institucionales (DCI), tanto vigentes (5) como históricos en archivo (4), y nuevos planes cargados por ABM o MCP.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `codigo` | `TEXT` | NO | — | `UNIQUE` (ej. `Logística2023`, `Multimedios2022`) |
| `nombre` | `TEXT` | NO | — | Nombre oficial completo |
| `nombre_corto` | `TEXT` | NO | — | Etiqueta abreviada para UI |
| `normativa` | `TEXT` | NO | — | Resolución ministerial (MECH) |
| `anio_inicio` | `INTEGER` | NO | — | Año de vigencia inicial |
| `vigente` | `INTEGER` | NO | `1` | `CHECK (vigente IN (0, 1))` |
| `estado` | `TEXT` | NO | `'VIGENTE'` | `CHECK (estado IN ('VIGENTE','HISTORICO'))` |
| `total_uc` | `INTEGER` | NO | — | Cantidad total de unidades curriculares |
| `total_hc` | `INTEGER` | SÍ | `NULL` | Horas cátedra totales |
| `total_hr` | `INTEGER` | SÍ | `NULL` | Horas reloj totales |
| `tiene_pareja_pedagogica` | `INTEGER` | NO | `0` | `CHECK (tiene_pareja_pedagogica IN (0, 1))` |
| `tiene_triple_eje` | `INTEGER` | NO | `0` | `CHECK (tiene_triple_eje IN (0, 1))` |
| `imagen_portada` | `TEXT` | SÍ | `NULL` | Ruta/URL de portada |
| `nota_institucional` | `TEXT` | SÍ | `NULL` | Aclaraciones normativas |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `UNIQUE(codigo)`.
- **Reglas de negocio:** Soporta planes con **pareja pedagógica** (múltiples docentes por cátedra) y **triple eje** (evaluación final integrada en carreras específicas).

#### 7. `materias`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Unidades Curriculares (UC) que integran cada Plan de Estudio.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `plan_id` | `INTEGER` | NO | — | `FK -> planes_estudio(id) ON DELETE CASCADE` |
| `numero` | `INTEGER` | NO | — | Orden único dentro del plan (`UNIQUE(plan_id, numero)`) |
| `anio` | `INTEGER` | NO | — | `CHECK (anio IN (1, 2, 3))` |
| `regimen` | `TEXT` | NO | — | `CHECK (regimen IN ('ANUAL','1C','2C','3C','4C','5C','6C'))` |
| `campo` | `TEXT` | NO | — | `CHECK (campo IN ('FG','FF','FE','PP'))` (Formación General, Fundamento, Específica, Práctica Prof.) |
| `nombre` | `TEXT` | NO | — | — |
| `hc_semanales` | `INTEGER` | NO | — | Horas cátedra semanales |
| `hc_totales` | `INTEGER` | NO | — | Horas cátedra totales |
| `cantidad_docentes` | `INTEGER` | NO | `1` | `CHECK (cantidad_docentes >= 1)` |
| `nota_auditoria` | `TEXT` | SÍ | `NULL` | Notas de revisión curricular |

- **Índices:** `UNIQUE(plan_id, numero)`, `idx_materias_plan_anio(plan_id, anio, numero)`.

#### 8. `correlatividades`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Grafo dirigido de requisitos normativos entre materias o años completos de un plan.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `plan_id` | `INTEGER` | NO | — | `FK -> planes_estudio(id) ON DELETE CASCADE` |
| `materia_id` | `INTEGER` | NO | — | `FK -> materias(id) ON DELETE CASCADE` |
| `tipo` | `TEXT` | NO | — | `CHECK (tipo IN ('REQUIERE_REGULAR','REQUIERE_APROBADA_CURSAR','REQUIERE_APROBADA_FINAL','ANIO_COMPLETO_REGULAR','ANIO_COMPLETO_APROBADO','ANIO_COMPLETO_APROBADO_FINAL'))` |
| `requiere_materia_id` | `INTEGER` | SÍ | `NULL` | `FK -> materias(id) ON DELETE CASCADE` |
| `requiere_anio` | `INTEGER` | SÍ | `NULL` | `CHECK (requiere_anio IS NULL OR requiere_anio IN (1, 2, 3))` |

- **Restricción XOR:** Exactamente uno de `requiere_materia_id` o `requiere_anio` debe ser no nulo.
- **Índices:** `idx_correlatividades_materia(materia_id)`, `idx_correlatividades_plan(plan_id)`.
- **Reglas de negocio:** Evaluada en tiempo real por `src/domain/correlatividades.ts` para habilitar/bloquear cursadas y finales según los 6 tipos normativos de Chubut.

#### 9. `estudiantes`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Padrón maestro de estudiantes del instituto (independiente de la carrera, permitiendo múltiples carreras por persona).
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `usuario_id` | `INTEGER` | SÍ | `NULL` | `UNIQUE`, `FK -> usuarios(id) ON DELETE SET NULL` |
| `dni` | `TEXT` | NO | — | `UNIQUE` |
| `apellido` | `TEXT` | NO | — | — |
| `nombre` | `TEXT` | NO | — | — |
| `email_contacto` | `TEXT` | SÍ | `NULL` | — |
| `telefono` | `TEXT` | SÍ | `NULL` | — |
| `fecha_nacimiento` | `TEXT` | SÍ | `NULL` | `YYYY-MM-DD` |
| `ciudad_nacimiento` | `TEXT` | SÍ | `NULL` | — |
| `provincia_nacimiento` | `TEXT` | SÍ | `NULL` | — |
| `pais_nacimiento` | `TEXT` | SÍ | `'Argentina'` | — |
| `condicion_ingreso` | `TEXT` | NO | `'SECUNDARIO_COMPLETO'` | `CHECK (condicion_ingreso IN ('SECUNDARIO_COMPLETO','ADEUDA_MATERIAS','ARTICULO_7','PASE','EXTRANJERO'))` |
| `trayecto_introductorio` | `INTEGER` | NO | `1` | `CHECK (trayecto_introductorio IN (0, 1))` |
| `es_demo` | `INTEGER` | NO | `0` | `CHECK (es_demo IN (0, 1))` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `UNIQUE(dni)`, `UNIQUE(usuario_id)`, `idx_estudiantes_apellido(apellido, nombre)`.

#### 10. `inscripciones_carrera`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Relación N:M entre `estudiantes` y `planes_estudio`, soportando estudiantes **multi-carrera** con cohorte y legajo propios por plan.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `estudiante_id` | `INTEGER` | NO | — | `FK -> estudiantes(id) ON DELETE CASCADE` |
| `plan_id` | `INTEGER` | NO | — | `FK -> planes_estudio(id) ON DELETE RESTRICT` |
| `cohorte` | `INTEGER` | NO | — | Año de ingreso a la carrera |
| `estado` | `TEXT` | NO | `'REGULAR'` | `CHECK (estado IN ('REGULAR','EGRESADO','INACTIVO','PASE','ABANDONO'))` |
| `fecha_inscripcion` | `TEXT` | SÍ | `NULL` | — |
| `fecha_egreso` | `TEXT` | SÍ | `NULL` | — |
| `legajo_interno` | `TEXT` | SÍ | `NULL` | — |

- **Índices:** `UNIQUE(estudiante_id, plan_id)`, `idx_inscripciones_carrera_plan(plan_id, cohorte)`.

#### 11. `docentes_perfil`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Perfil extendido de docentes con preferencias **opt-in** de privacidad de datos de contacto.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `usuario_id` | `INTEGER` | NO | — | `UNIQUE`, `FK -> usuarios(id) ON DELETE CASCADE` |
| `dni` | `TEXT` | SÍ | `NULL` | `UNIQUE` |
| `apellido` | `TEXT` | NO | — | — |
| `nombre` | `TEXT` | NO | — | — |
| `titulo_habilitante` | `TEXT` | SÍ | `NULL` | — |
| `email_contacto` | `TEXT` | SÍ | `NULL` | Filtrado si `mostrar_email = 0` |
| `telefono` | `TEXT` | SÍ | `NULL` | Filtrado si `mostrar_telefono = 0` |
| `classroom_code` | `TEXT` | SÍ | `NULL` | Filtrado si `mostrar_classroom = 0` |
| `horario_consulta` | `TEXT` | SÍ | `NULL` | Filtrado si `mostrar_horario = 0` |
| `mostrar_email` | `INTEGER` | NO | `0` | `CHECK (mostrar_email IN (0, 1))` |
| `mostrar_telefono` | `INTEGER` | NO | `0` | `CHECK (mostrar_telefono IN (0, 1))` |
| `mostrar_classroom` | `INTEGER` | NO | `1` | `CHECK (mostrar_classroom IN (0, 1))` |
| `mostrar_horario` | `INTEGER` | NO | `1` | `CHECK (mostrar_horario IN (0, 1))` |
| `es_demo` | `INTEGER` | NO | `0` | `CHECK (es_demo IN (0, 1))` |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `UNIQUE(usuario_id)`, `UNIQUE(dni)`.
- **Reglas de negocio:** Por defecto email y teléfono permanecen **ocultos** (`0`) para estudiantes; el filtrado se ejecuta estrictamente en backend.

#### 12. `coordinadores_carrera`
- **Origen:** `src/db/migrations/0005_mesas_actas_y_coordinadores.sql` (y `ensureMesasActasTables`)
- **Propósito:** Designa usuarios (típicamente docentes o personal de secretaría) como **Coordinadores de Carrera** para uno o más planes de estudio específicos.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `usuario_id` | `INTEGER` | NO | — | `FK -> usuarios(id) ON DELETE CASCADE` |
| `plan_id` | `INTEGER` | NO | — | `FK -> planes_estudio(id) ON DELETE CASCADE` |
| `activo` | `INTEGER` | NO | `1` | `CHECK (activo IN (0, 1))` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `UNIQUE(usuario_id, plan_id)`, `idx_coordinadores_usuario(usuario_id, activo)`, `idx_coordinadores_plan(plan_id, activo)`.
- **Reglas de negocio:** En `canManageMesaForPlan()` (`src/worker/mesas-actas-routes.ts`), un usuario con registro activo en `coordinadores_carrera` para un `plan_id` adquiere capacidad de crear, editar, abrir/cerrar y suspender mesas de final **exclusivamente** de ese plan, incluso sin tener el permiso global `mesas:gestionar`. Nunca habilita mutaciones si el usuario tiene rol `AUDITORIA`.

#### 13. `catedras`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Comisiones concretas de cursada de una materia en un ciclo lectivo determinado.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `plan_id` | `INTEGER` | NO | — | `FK -> planes_estudio(id) ON DELETE CASCADE` |
| `materia_id` | `INTEGER` | NO | — | `FK -> materias(id) ON DELETE CASCADE` |
| `ciclo_lectivo` | `INTEGER` | NO | — | Ej. `2026` |
| `cuatrimestre` | `TEXT` | NO | `'ANUAL'` | Ej. `'ANUAL'`, `'1C'`, `'2C'` |
| `comision` | `TEXT` | NO | `'A'` | Identificador de comisión |
| `horario` | `TEXT` | SÍ | `NULL` | Resumen textual (complementado por `catedra_horarios`) |
| `aula` | `TEXT` | SÍ | `NULL` | — |
| `classroom_code` | `TEXT` | SÍ | `NULL` | Código de Google Classroom |
| `activa` | `INTEGER` | NO | `1` | `CHECK (activa IN (0, 1))` |

- **Índices:** `UNIQUE(materia_id, ciclo_lectivo, comision)`, `idx_catedras_plan_ciclo(plan_id, ciclo_lectivo)`.

#### 14. `catedra_docentes`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Relación N:M entre `catedras` y `docentes_perfil` que habilita **parejas pedagógicas**, suplentes y ayudantes.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `catedra_id` | `INTEGER` | NO | — | `FK -> catedras(id) ON DELETE CASCADE` |
| `docente_perfil_id` | `INTEGER` | NO | — | `FK -> docentes_perfil(id) ON DELETE CASCADE` |
| `rol_en_catedra` | `TEXT` | NO | `'TITULAR'` | `CHECK (rol_en_catedra IN ('TITULAR','PAREJA_PEDAGOGICA','SUPLENTE','AYUDANTE'))` |

- **Índices:** `UNIQUE(catedra_id, docente_perfil_id)`.

---

### Dominio 3: Inscripciones, Mesas de Final, Actas y Calificaciones (7 tablas)

#### 15. `ventanas_inscripcion`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Períodos habilitados para inscripciones a cursadas, finales o ingreso (ej. nov–feb / jun–ago).
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `nombre` | `TEXT` | NO | — | — |
| `tipo` | `TEXT` | NO | — | `CHECK (tipo IN ('CURSADA','FINAL','INGRESO'))` |
| `plan_id` | `INTEGER` | SÍ | `NULL` | `FK -> planes_estudio(id) ON DELETE SET NULL` (`NULL` = institucional global) |
| `fecha_inicio` | `TEXT` | NO | — | `YYYY-MM-DD` |
| `fecha_fin` | `TEXT` | NO | — | `YYYY-MM-DD` |
| `activa` | `INTEGER` | NO | `1` | `CHECK (activa IN (0, 1))` |
| `descripcion` | `TEXT` | SÍ | `NULL` | — |
| `creada_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |

#### 16. `inscripciones_cursada`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Registra la inscripción de un estudiante a una cátedra específica, incluyendo soporte de excepciones auditadas.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `estudiante_id` | `INTEGER` | NO | — | `FK -> estudiantes(id) ON DELETE CASCADE` |
| `inscripcion_carrera_id` | `INTEGER` | NO | — | `FK -> inscripciones_carrera(id) ON DELETE CASCADE` |
| `catedra_id` | `INTEGER` | NO | — | `FK -> catedras(id) ON DELETE CASCADE` |
| `materia_id` | `INTEGER` | NO | — | `FK -> materias(id) ON DELETE CASCADE` |
| `ciclo_lectivo` | `INTEGER` | NO | — | — |
| `estado` | `TEXT` | NO | `'INSCRIPTO'` | `CHECK (estado IN ('INSCRIPTO','BAJA','REGULAR','PROMOCIONADO','DESAPROBADO'))` |
| `es_excepcion` | `INTEGER` | NO | `0` | `CHECK (es_excepcion IN (0, 1))` |
| `motivo_excepcion` | `TEXT` | SÍ | `NULL` | Obligatorio cuando `es_excepcion = 1` |
| `autorizada_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `UNIQUE(estudiante_id, catedra_id)`, `idx_inscripciones_cursada_est(estudiante_id, ciclo_lectivo)`.
- **Reglas de negocio:** Valida correlatividades y ventana activa. Solo roles con `inscripciones:excepcion` pueden forzar `es_excepcion = 1` con motivo obligatorio registrado en `auditoria`.

#### 17. `mesas_final`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Convocatorias/fechas de examen final con tribunal evaluador (presidente + 2 vocales) y datos de libro/folio.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `plan_id` | `INTEGER` | NO | — | `FK -> planes_estudio(id) ON DELETE CASCADE` |
| `materia_id` | `INTEGER` | NO | — | `FK -> materias(id) ON DELETE CASCADE` |
| `ciclo_lectivo` | `INTEGER` | NO | — | — |
| `llamado` | `TEXT` | NO | — | Ej. `"Febrero-Marzo 1° Llamado"` |
| `fecha` | `TEXT` | NO | — | `YYYY-MM-DD` |
| `hora` | `TEXT` | SÍ | `NULL` | Ej. `"18:30"` |
| `aula` | `TEXT` | SÍ | `NULL` | — |
| `presidente_id` | `INTEGER` | SÍ | `NULL` | `FK -> docentes_perfil(id) ON DELETE SET NULL` |
| `vocal1_id` | `INTEGER` | SÍ | `NULL` | `FK -> docentes_perfil(id) ON DELETE SET NULL` |
| `vocal2_id` | `INTEGER` | SÍ | `NULL` | `FK -> docentes_perfil(id) ON DELETE SET NULL` |
| `libro` | `TEXT` | SÍ | `NULL` | Número de libro de actas |
| `folio` | `TEXT` | SÍ | `NULL` | Número de folio |
| `estado` | `TEXT` | NO | `'ABIERTA'` | `CHECK (estado IN ('ABIERTA','CERRADA','SUSPENDIDA'))` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `idx_mesas_final_plan_fecha(plan_id, fecha)`.
- **Reglas de negocio:** Cualquier creación o edición dispara `triggerAutoSyncForAllConnected()` para reflejar la fecha en Google Calendar.

#### 18. `inscripciones_final`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Anotación de estudiantes a una mesa de examen final (`REGULAR` o `LIBRE`).
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `estudiante_id` | `INTEGER` | NO | — | `FK -> estudiantes(id) ON DELETE CASCADE` |
| `inscripcion_carrera_id` | `INTEGER` | NO | — | `FK -> inscripciones_carrera(id) ON DELETE CASCADE` |
| `mesa_final_id` | `INTEGER` | NO | — | `FK -> mesas_final(id) ON DELETE CASCADE` |
| `materia_id` | `INTEGER` | NO | — | `FK -> materias(id) ON DELETE CASCADE` |
| `condicion_mesa` | `TEXT` | NO | `'REGULAR'` | `CHECK (condicion_mesa IN ('REGULAR','LIBRE'))` |
| `estado` | `TEXT` | NO | `'INSCRIPTO'` | `CHECK (estado IN ('INSCRIPTO','BAJA','PRESENTE','AUSENTE'))` |
| `es_excepcion` | `INTEGER` | NO | `0` | `CHECK (es_excepcion IN (0, 1))` |
| `motivo_excepcion` | `TEXT` | SÍ | `NULL` | — |
| `autorizada_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `UNIQUE(estudiante_id, mesa_final_id)`, `idx_inscripciones_final_mesa(mesa_final_id)`.

#### 19. `calificaciones`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Libro histórico **append-only** (inmutable) de todos los intentos evaluativos del estudiante.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `estudiante_id` | `INTEGER` | NO | — | `FK -> estudiantes(id) ON DELETE CASCADE` |
| `inscripcion_carrera_id` | `INTEGER` | NO | — | `FK -> inscripciones_carrera(id) ON DELETE CASCADE` |
| `plan_id` | `INTEGER` | NO | — | `FK -> planes_estudio(id) ON DELETE RESTRICT` |
| `materia_id` | `INTEGER` | NO | — | `FK -> materias(id) ON DELETE RESTRICT` |
| `instancia` | `TEXT` | NO | — | `CHECK (instancia IN ('CURSADA','FINAL','LIBRE','EQUIVALENCIA'))` |
| `condicion` | `TEXT` | NO | — | `CHECK (condicion IN ('Promocionada','Cursada','Final','Libre','Equivalencia','Desaprobada','Ausente'))` |
| `nota` | `REAL` | SÍ | `NULL` | `CHECK (nota IS NULL OR (nota >= 1 AND nota <= 10))` |
| `ausente` | `INTEGER` | NO | `0` | `CHECK (ausente IN (0, 1))` |
| `fecha` | `TEXT` | SÍ | `NULL` | `YYYY-MM-DD` |
| `libro_folio` | `TEXT` | SÍ | `NULL` | Ej. `"L12 F45"` |
| `resolucion_equivalencia` | `TEXT` | SÍ | `NULL` | Disposición/Resolución si es equivalencia |
| `observaciones` | `TEXT` | SÍ | `NULL` | — |
| `origen` | `TEXT` | NO | `'SISTEMA'` | `CHECK (origen IN ('SISTEMA','IMPORTACION_EXCEL','DEMO'))` |
| `cargada_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `idx_calificaciones_est_mat(estudiante_id, materia_id, fecha, id)`, `idx_calificaciones_plan(plan_id, estudiante_id)`.
- **Reglas de negocio críticas (RAM Res. MECH 640/14 — `src/domain/calificaciones.ts`):**
  - Las notas deben ser **enteros** (sin decimales).
  - `Promocionada`: entero `7..10`, `ausente = 0`.
  - `Final` / `Libre`: entero `4..10`, `ausente = 0`.
  - `Equivalencia` / `Cursada`: entero `4..10` o `NULL`, `ausente = 0`.
  - `Desaprobada`: entero `1..3` o `NULL`, `ausente = 0`.
  - `Ausente`: `nota = NULL`, `ausente = 1`.
  - **Append-only:** nunca se hace `UPDATE`/`DELETE` sobre calificaciones existentes; una rectificación o nuevo llamado inserta una nueva fila.

#### 20. `actas_final`
- **Origen:** `src/db/migrations/0005_mesas_actas_y_coordinadores.sql` (y `ensureMesasActasTables`)
- **Propósito:** Respaldo documental digitalizado (escaneado con cámara o PDF/imagen subido) de las actas volantes o de libro de una mesa de examen final.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `mesa_final_id` | `INTEGER` | NO | — | `FK -> mesas_final(id) ON DELETE CASCADE` |
| `numero_acta` | `TEXT` | SÍ | `NULL` | — |
| `libro` | `TEXT` | SÍ | `NULL` | — |
| `folio` | `TEXT` | SÍ | `NULL` | — |
| `nombre_archivo` | `TEXT` | NO | — | Nombre sanitizado |
| `mime_type` | `TEXT` | NO | — | Validado por *magic bytes* |
| `tamano_bytes` | `INTEGER` | NO | `0` | `CHECK (tamano_bytes >= 0)` |
| `storage_mode` | `TEXT` | NO | `'D1'` | `CHECK (storage_mode IN ('D1','R2'))` |
| `archivo_base64` | `TEXT` | SÍ | `NULL` | Obligatorio si `storage_mode = 'D1'` |
| `r2_key` | `TEXT` | SÍ | `NULL` | Obligatorio si `storage_mode = 'R2'` |
| `observaciones` | `TEXT` | SÍ | `NULL` | — |
| `subido_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `idx_actas_final_mesa(mesa_final_id, created_at DESC)`.

#### 21. `mesa_final_resultados`
- **Origen:** `src/db/migrations/0005_mesas_actas_y_coordinadores.sql` (y `ensureMesasActasTables`)
- **Propósito:** Vincula directamente cada **fecha de examen final** con el **alumno** y la **calificación** generada en `calificaciones`.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `mesa_final_id` | `INTEGER` | NO | — | `FK -> mesas_final(id) ON DELETE CASCADE` |
| `estudiante_id` | `INTEGER` | NO | — | `FK -> estudiantes(id) ON DELETE CASCADE` |
| `inscripcion_final_id` | `INTEGER` | SÍ | `NULL` | `FK -> inscripciones_final(id) ON DELETE SET NULL` |
| `calificacion_id` | `INTEGER` | SÍ | `NULL` | `FK -> calificaciones(id) ON DELETE SET NULL` |
| `asistencia` | `TEXT` | NO | `'PRESENTE'` | `CHECK (asistencia IN ('PRESENTE','AUSENTE'))` |
| `nota` | `REAL` | SÍ | `NULL` | `CHECK (nota IS NULL OR (nota >= 1 AND nota <= 10))` |
| `condicion` | `TEXT` | NO | — | `CHECK (condicion IN ('Final','Libre','Desaprobada','Ausente'))` |
| `observaciones` | `TEXT` | SÍ | `NULL` | — |
| `cargado_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `UNIQUE(mesa_final_id, estudiante_id)`, `idx_mesa_final_resultados_mesa(mesa_final_id)`, `idx_mesa_final_resultados_est(estudiante_id)`.
- **Reglas de negocio:** Al cargar o rectificar el resultado de una mesa, se inserta un nuevo registro *append-only* en `calificaciones`, se actualiza el puntero `calificacion_id`, se actualiza `inscripciones_final.estado` (`PRESENTE`/`AUSENTE`) y se audita el evento.

---

### Dominio 4: Documentación, Legajos y Calendario Unificado (9 tablas)

#### 22. `documentos_estudiante`
- **Origen:** `src/db/migrations/0001_initial.sql`
- **Propósito:** Legajo digitalizado del estudiante (Art. 12 RAM: DNI, título secundario, partida, apto médico, Art. 7, pase, etc.) con flujo de validación de Secretaría.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `estudiante_id` | `INTEGER` | NO | — | `FK -> estudiantes(id) ON DELETE CASCADE` |
| `tipo` | `TEXT` | NO | — | `CHECK (tipo IN ('DNI_FRENTE','DNI_DORSO','TITULO_SECUNDARIO','CONSTANCIA_ADEUDO','PARTIDA_NACIMIENTO','CERTIFICADO_MEDICO','ARTICULO_7','PASE','OTRO'))` |
| `nombre_archivo` | `TEXT` | NO | — | — |
| `mime_type` | `TEXT` | NO | — | — |
| `tamano_bytes` | `INTEGER` | NO | — | `CHECK (tamano_bytes >= 0)` |
| `storage_mode` | `TEXT` | NO | `'D1'` | `CHECK (storage_mode IN ('D1','R2'))` |
| `archivo_base64` | `TEXT` | SÍ | `NULL` | Requerido si `storage_mode = 'D1'` |
| `r2_key` | `TEXT` | SÍ | `NULL` | Requerido si `storage_mode = 'R2'` |
| `estado_validacion` | `TEXT` | NO | `'PENDIENTE'` | `CHECK (estado_validacion IN ('PENDIENTE','APROBADO','RECHAZADO','OBSERVADO'))` |
| `observacion_secretaria` | `TEXT` | SÍ | `NULL` | Dictamen de Secretaría |
| `subido_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `revisado_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `revisado_at` | `TEXT` | SÍ | `NULL` | — |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `idx_documentos_estudiante_est(estudiante_id, estado_validacion)`.
- **Reglas de negocio:** Cuota máxima de **20 archivos por estudiante**. Validación por *magic bytes* (PDF ≤ 5 MB, imagen ≤ 2 MB).

#### 23. `programas_materia`
- **Origen:** `src/db/migrations/0002_documentacion_y_calendario.sql`
- **Propósito:** Repositorio oficial de programas de unidades curriculares por plan, materia y ciclo lectivo.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `plan_id` | `INTEGER` | NO | — | `FK -> planes_estudio(id) ON DELETE CASCADE` |
| `materia_id` | `INTEGER` | NO | — | `FK -> materias(id) ON DELETE CASCADE` |
| `ciclo_lectivo` | `INTEGER` | NO | — | — |
| `titulo` | `TEXT` | NO | — | — |
| `descripcion` | `TEXT` | SÍ | `NULL` | — |
| `vigente` | `INTEGER` | NO | `1` | `CHECK (vigente IN (0, 1))` |
| `tipo_recurso` | `TEXT` | NO | `'ARCHIVO'` | `CHECK (tipo_recurso IN ('ARCHIVO','URL'))` |
| `nombre_archivo` | `TEXT` | SÍ | `NULL` | — |
| `mime_type` | `TEXT` | SÍ | `NULL` | — |
| `tamano_bytes` | `INTEGER` | NO | `0` | `CHECK (tamano_bytes >= 0)` |
| `storage_mode` | `TEXT` | NO | `'D1'` | `CHECK (storage_mode IN ('D1','R2','URL'))` |
| `archivo_base64` | `TEXT` | SÍ | `NULL` | Requerido si `storage_mode = 'D1'` |
| `r2_key` | `TEXT` | SÍ | `NULL` | Requerido si `storage_mode = 'R2'` |
| `url_externa` | `TEXT` | SÍ | `NULL` | Requerido si `storage_mode = 'URL'` |
| `subido_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `idx_programas_plan_materia(plan_id, materia_id, ciclo_lectivo DESC)`.
- **Reglas de negocio:** Cuota máxima de **10 programas por materia**.

#### 24. `catedra_documentos`
- **Origen:** `src/db/migrations/0002_documentacion_y_calendario.sql`
- **Propósito:** Materiales didácticos publicados por docentes dentro de sus cátedras (apuntes PDF, imágenes, guías, enlaces externos y videos de YouTube).
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `catedra_id` | `INTEGER` | NO | — | `FK -> catedras(id) ON DELETE CASCADE` |
| `titulo` | `TEXT` | NO | — | — |
| `descripcion` | `TEXT` | SÍ | `NULL` | — |
| `unidad_tema` | `TEXT` | SÍ | `NULL` | Unidad o tema temático |
| `tipo_recurso` | `TEXT` | NO | — | `CHECK (tipo_recurso IN ('PDF','VIDEO','YOUTUBE','ENLACE','ARCHIVO'))` |
| `nombre_archivo` | `TEXT` | SÍ | `NULL` | — |
| `mime_type` | `TEXT` | SÍ | `NULL` | — |
| `tamano_bytes` | `INTEGER` | NO | `0` | `CHECK (tamano_bytes >= 0)` |
| `storage_mode` | `TEXT` | NO | `'D1'` | `CHECK (storage_mode IN ('D1','R2','URL'))` |
| `archivo_base64` | `TEXT` | SÍ | `NULL` | Requerido si `storage_mode = 'D1'` |
| `r2_key` | `TEXT` | SÍ | `NULL` | Requerido si `storage_mode = 'R2'` |
| `url_externa` | `TEXT` | SÍ | `NULL` | Requerido si `storage_mode = 'URL'` |
| `orden` | `INTEGER` | NO | `0` | Orden de presentación |
| `visible` | `INTEGER` | NO | `1` | `CHECK (visible IN (0, 1))` |
| `subido_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `idx_catedra_documentos_cat(catedra_id, orden, created_at DESC)`.
- **Reglas de negocio:** Cuota máxima de **50 archivos por cátedra**. Los videos binarios están prohibidos; el tipo `YOUTUBE` requiere `storage_mode = 'URL'`.

#### 25. `documentos_portal`
- **Origen:** `src/db/migrations/0002_documentacion_y_calendario.sql`
- **Propósito:** Repositorio general de **Documentación Institucional** (RAM, reglamentos, resoluciones, formularios) y **Documentación Académica** (diseños curriculares, guías de carrera).
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `ambito` | `TEXT` | NO | — | `CHECK (ambito IN ('INSTITUCIONAL','ACADEMICA'))` |
| `categoria` | `TEXT` | NO | `'General'` | — |
| `titulo` | `TEXT` | NO | — | — |
| `descripcion` | `TEXT` | SÍ | `NULL` | — |
| `plan_id` | `INTEGER` | SÍ | `NULL` | `FK -> planes_estudio(id) ON DELETE SET NULL` |
| `tipo_recurso` | `TEXT` | NO | `'PDF'` | `CHECK (tipo_recurso IN ('PDF','VIDEO','YOUTUBE','ENLACE','ARCHIVO'))` |
| `nombre_archivo` | `TEXT` | SÍ | `NULL` | — |
| `mime_type` | `TEXT` | SÍ | `NULL` | — |
| `tamano_bytes` | `INTEGER` | NO | `0` | `CHECK (tamano_bytes >= 0)` |
| `storage_mode` | `TEXT` | NO | `'D1'` | `CHECK (storage_mode IN ('D1','R2','URL'))` |
| `archivo_base64` | `TEXT` | SÍ | `NULL` | Requerido si `storage_mode = 'D1'` |
| `r2_key` | `TEXT` | SÍ | `NULL` | Requerido si `storage_mode = 'R2'` |
| `url_externa` | `TEXT` | SÍ | `NULL` | Requerido si `storage_mode = 'URL'` |
| `destacado` | `INTEGER` | NO | `0` | `CHECK (destacado IN (0, 1))` |
| `visible` | `INTEGER` | NO | `1` | `CHECK (visible IN (0, 1))` |
| `subido_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `idx_documentos_portal_ambito(ambito, visible, destacado DESC, created_at DESC)`.
- **Reglas de negocio:** Cuota global de **200 documentos de portal**.

#### 26. `calendario_academico`
- **Origen:** `src/db/migrations/0002_documentacion_y_calendario.sql`
- **Propósito:** Eventos institucionales y académicos (feriados, inicios/fines de cuatrimestre, recesos, turnos de examen, actos).
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `titulo` | `TEXT` | NO | — | — |
| `descripcion` | `TEXT` | SÍ | `NULL` | — |
| `tipo` | `TEXT` | NO | `'ACADEMICO'` | `CHECK (tipo IN ('FERIADO','INICIO_FIN','EXAMEN','INSCRIPCION','INSTITUCIONAL','ACADEMICO','RECESO'))` |
| `fecha_inicio` | `TEXT` | NO | — | `YYYY-MM-DD` |
| `fecha_fin` | `TEXT` | NO | — | `YYYY-MM-DD` |
| `hora_inicio` | `TEXT` | SÍ | `NULL` | `HH:MM` |
| `hora_fin` | `TEXT` | SÍ | `NULL` | `HH:MM` |
| `todo_el_dia` | `INTEGER` | NO | `1` | `CHECK (todo_el_dia IN (0, 1))` |
| `plan_id` | `INTEGER` | SÍ | `NULL` | `FK -> planes_estudio(id) ON DELETE SET NULL` (`NULL` = todo el ISET) |
| `visible` | `INTEGER` | NO | `1` | `CHECK (visible IN (0, 1))` |
| `creado_por` | `INTEGER` | SÍ | `NULL` | `FK -> usuarios(id) ON DELETE SET NULL` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `idx_calendario_academico_fechas(fecha_inicio, fecha_fin)`.
- **Reglas de negocio:** Toda creación/modificación dispara sincronización automática hacia los calendarios Google conectados.

#### 27. `catedra_horarios`
- **Origen:** `src/db/migrations/0002_documentacion_y_calendario.sql`
- **Propósito:** Bloques horarios estructurados por día de semana para alimentar el calendario unificado, los feeds `.ics` y Google Calendar.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `catedra_id` | `INTEGER` | NO | — | `FK -> catedras(id) ON DELETE CASCADE` |
| `dia_semana` | `INTEGER` | NO | — | `CHECK (dia_semana BETWEEN 1 AND 7)` (`1=Lunes` .. `7=Domingo`) |
| `hora_inicio` | `TEXT` | NO | — | `HH:MM` |
| `hora_fin` | `TEXT` | NO | — | `HH:MM` |
| `aula` | `TEXT` | SÍ | `NULL` | Sobrescribe aula general de la cátedra si aplica |
| `observacion` | `TEXT` | SÍ | `NULL` | — |

- **Índices:** `idx_catedra_horarios_cat(catedra_id, dia_semana, hora_inicio)`.

#### 28. `catedra_notas`
- **Origen:** `src/db/migrations/0003_calendario_avanzado.sql` (y `calendar-advanced-routes.ts`)
- **Propósito:** Comentarios/avisos separados del bloque horario estructurado de una cátedra (relación 1:1 con `catedras`).
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `catedra_id` | `INTEGER` | NO | — | `PRIMARY KEY`, `FK -> catedras(id) ON DELETE CASCADE` |
| `comentarios` | `TEXT` | SÍ | `NULL` | Avisos de cursada, links de reunión, aclaraciones |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

#### 29. `calendario_feeds`
- **Origen:** `src/db/migrations/0003_calendario_avanzado.sql` (y `calendar-advanced-routes.ts`)
- **Propósito:** Tokens privados de suscripción viva **RFC 5545 (`.ics`)** para que los usuarios integren su agenda en Apple Calendar, Outlook o Google Calendar por URL.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `INTEGER` | NO | `AUTOINCREMENT` | `PRIMARY KEY` |
| `token` | `TEXT` | NO | — | `UNIQUE` (secreto de suscripción, excluido de backups) |
| `usuario_id` | `INTEGER` | NO | — | `FK -> usuarios(id) ON DELETE CASCADE` |
| `tipo` | `TEXT` | NO | — | `CHECK (tipo IN ('ESTUDIANTE','MAESTRO'))` |
| `plan_id` | `INTEGER` | SÍ | `NULL` | `FK -> planes_estudio(id) ON DELETE SET NULL` |
| `alarma_minutos` | `INTEGER` | NO | `30` | `CHECK (alarma_minutos >= 0 AND alarma_minutos <= 10080)` |
| `created_at` | `TEXT` | NO | ISO-8601 UTC | — |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

- **Índices:** `UNIQUE(token)`, `UNIQUE(usuario_id, tipo)`, `idx_calendario_feeds_token(token)`.

#### 30. `google_calendar_sync`
- **Origen:** `src/db/migrations/0003_calendario_avanzado.sql` (y `ensureGoogleCalendarSyncTable` en `src/worker/gcal-sync.ts`)
- **Propósito:** Integración directa bidireccional/push con **Google Calendar API v3** por usuario, creando un calendario secundario dedicado (`SIGA 820 — ISET N° 820`) con alarmas nativas.
- **Columnas:**

| Columna | Tipo | Nulable | Default | Restricciones |
| :--- | :--- | :---: | :--- | :--- |
| `usuario_id` | `INTEGER` | NO | — | `PRIMARY KEY`, `FK -> usuarios(id) ON DELETE CASCADE` |
| `google_email` | `TEXT` | SÍ | `NULL` | Cuenta Google conectada |
| `refresh_token` | `TEXT` | SÍ | `NULL` | Cifrado **AES-256-GCM** (`enc:v1:...`), excluido de backups |
| `calendar_id` | `TEXT` | SÍ | `NULL` | ID del calendario secundario en Google |
| `calendar_name` | `TEXT` | NO | `'SIGA 820 — ISET N° 820'` | Nombre visible en Google Calendar |
| `alarma_minutos` | `INTEGER` | NO | `30` | `CHECK (alarma_minutos >= 0 AND alarma_minutos <= 10080)` |
| `mode` | `TEXT` | NO | `'google'` | `CHECK (mode IN ('google','demo'))` |
| `last_synced_at` | `TEXT` | SÍ | `NULL` | Última sincronización exitosa |
| `last_sync_count` | `INTEGER` | NO | `0` | Cantidad de eventos sincronizados |
| `last_error` | `TEXT` | SÍ | `NULL` | Último error operativo (si hubo) |
| `updated_at` | `TEXT` | NO | ISO-8601 UTC | — |

---

## 4. Matriz RBAC de Referencia (29 Permisos × 5 Roles)

Fuente: `src/domain/rbac.ts`. Los permisos efectivos de un usuario se calculan combinando `DEFAULT_ROLE_PERMISSIONS` + *overrides* en `rbac_rol_permisos` + **guardrails invariables** (`🔒` = bloqueado por seguridad).

| Categoría | Código de Permiso | Mutación | ESTUDIANTE | DOCENTE | SECRETARIA | ADMIN | AUDITORIA |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Académico (6)** | `trayectoria:ver_propia` | No | ✅ | — | — | ✅ | — |
| | `trayectoria:ver_todos` | No | — | — | ✅ | ✅ | ✅ |
| | `planes:ver` | No | ✅ | ✅ | ✅ | ✅ | ✅ |
| | `constancia:emitir` | No | ✅ | — | ✅ | ✅ | ✅ |
| | `programas:gestionar` | Sí | — | — | ✅ | ✅ | 🔒❌ |
| | `doc_academica:gestionar` | Sí | — | — | ✅ | ✅ | 🔒❌ |
| **Inscripciones (4)** | `cursadas:inscribir` | Sí | ✅ | — | ✅ | ✅ | 🔒❌ |
| | `finales:inscribir` | Sí | ✅ | — | ✅ | ✅ | 🔒❌ |
| | `inscripciones:excepcion` | Sí | — | — | ✅ | ✅ | 🔒❌ |
| | `ventanas:gestionar` | Sí | — | — | ✅ | ✅ | 🔒❌ |
| **Docencia (6)** | `catedras:ver` | No | — | ✅ | ✅ | ✅ | ✅ |
| | `docente_privacidad:editar` | Sí | — | ✅ | — | ✅ | 🔒❌ |
| | `calificaciones:cargar` | Sí | — | ✅ | ✅ | ✅ | 🔒❌ |
| | `docentes_contacto:ver_completo` | No | — | — | ✅ | ✅ | ✅ |
| | `catedra_docs:gestionar` | Sí | — | ✅ | ✅ | ✅ | 🔒❌ |
| | `actas_final:cargar` | Sí | — | ✅ | ✅ | ✅ | 🔒❌ |
| **Documentos (3)** | `documentos:subir` | Sí | ✅ | — | ✅ | ✅ | 🔒❌ |
| | `documentos:ver_todos` | No | — | — | ✅ | ✅ | ✅ |
| | `documentos:validar` | Sí | — | — | ✅ | ✅ | 🔒❌ |
| **Institucional (6)** | `estudiantes:gestionar` | Sí | — | — | ✅ | ✅ | 🔒❌ |
| | `mesas:gestionar` | Sí | — | — | ✅ | ✅ | 🔒❌ |
| | `estadisticas:ver` | No | — | — | ✅ | ✅ | ✅ |
| | `auditoria:ver` | No | — | — | ✅ | ✅ | ✅ |
| | `doc_institucional:gestionar` | Sí | — | — | ✅ | ✅ | 🔒❌ |
| | `calendario_academico:gestionar` | Sí | — | — | ✅ | ✅ | 🔒❌ |
| **Admin (4)** | `usuarios:gestionar` | Sí | — | — | — | 🔒✅ | 🔒❌ |
| | `catedras:administrar` | Sí | — | — | — | ✅ | 🔒❌ |
| | `sistema:seed_y_backup` | Sí | — | — | — | ✅ | 🔒❌ |
| | `rbac:gestionar` | Sí | — | — | — | 🔒✅ | 🔒❌ |

> **Nota sobre Coordinadores de Carrera:** No constituye un 6.º valor en el `ENUM` de `usuarios.rol`, sino una **capacidad contextual por plan** almacenada en `coordinadores_carrera(usuario_id, plan_id, activo)`. Otorga gestión de mesas de examen final únicamente sobre los planes asignados.

---

## 5. Relato Funcional por Rol (Cómo Opera el Sistema)

### 5.1. Perfil 1: ESTUDIANTE
**Secciones visibles:** `Inicio` · `Mapa` · `Inscribirme` · `Documentación` · `Calendario` · `Escáner PDF` · `Analítico`

1. **Ingreso seguro por SSO:** El estudiante accede con su cuenta institucional `@isettrelew.edu.ar` (Google OAuth con `prompt=select_account` para evitar conflictos con cuentas personales en Android). El backend valida su registro en `usuarios`, vincula su legajo en `estudiantes` y carga sus carreras activas desde `inscripciones_carrera` (soportando multi-carrera).
2. **Seguimiento de avance y mapa de correlatividades (`Inicio` y `Mapa`):** El sistema cruza `materias`, `correlatividades` y todo el historial *append-only* de `calificaciones` para mostrar porcentaje de avance, promedio con y sin aplazos, materias aprobadas/regulares/disponibles/bloqueadas y el motivo exacto de cualquier bloqueo (los 6 tipos normativos de Chubut).
3. **Inscripción a cursadas y finales (`Inscribirme`):**
   - El sistema verifica ventanas abiertas en `ventanas_inscripcion` y el cumplimiento estricto de `correlatividades`.
   - Para cursadas, lista las comisiones activas de `catedras` (exponiendo datos de contacto docente ya filtrados según los flags *opt-in* de `docentes_perfil`) e inserta en `inscripciones_cursada`.
   - Para exámenes finales, lista las fechas en `mesas_final` (`estado = 'ABIERTA'`) verificando correlatividades de final y reglas de triple eje, e inserta en `inscripciones_final`.
4. **Descarga de programas y documentación (`Documentación`):** Accede a los programas vigentes en `programas_materia`, a los apuntes, PDFs y enlaces YouTube de las cátedras que cursa en `catedra_documentos`, y a reglamentos/guías públicas en `documentos_portal` (`INSTITUCIONAL` y `ACADEMICA`).
5. **Calendario unificado y sincronización (`Calendario`):** Visualiza en una única grilla sus bloques semanales de `catedra_horarios` + comentarios de `catedra_notas`, sus fechas de examen de `mesas_final` y los eventos institucionales de `calendario_academico`. Puede copiar su enlace privado `.ics` (`calendario_feeds`) o conectar su cuenta en 1 clic con **Google Calendar API v3** (`google_calendar_sync`), recibiendo un calendario dedicado con alarmas nativas que se actualiza automáticamente ante cualquier cambio de horario o mesa.
6. **Digitalización de legajo (`Escáner PDF`):** Desde el celular o escritorio escanea o adjunta su DNI, título secundario, partida o certificado médico (Art. 12 RAM). El archivo pasa por validación de *magic bytes* (PDF ≤ 5 MB / imagen ≤ 2 MB), se guarda en `documentos_estudiante` con `estado_validacion = 'PENDIENTE'` y permite ver devoluciones de Secretaría si queda `OBSERVADO` o `RECHAZADO`.
7. **Emisión de analítico provisorio (`Analítico`):** Genera su Constancia de Materias Aprobadas con resumen normativo y verificación.

---

### 5.2. Perfil 2: DOCENTE
**Secciones visibles:** `Mis Cátedras` · `Mi Privacidad` · `Mesas y Actas`

1. **Gestión de cátedras y pareja pedagógica (`Mis Cátedras`):** Al ingresar, consulta todas las comisiones en `catedras` donde figura asignado vía `catedra_docentes` (sea como `TITULAR`, `PAREJA_PEDAGOGICA`, `SUPLENTE` o `AYUDANTE`). Todos los integrantes de una pareja pedagógica comparten visibilidad y operación sobre la misma comisión.
2. **Nómina estudiantil y carga de notas *append-only* RAM:** Visualiza la nómina de inscriptos (`inscripciones_cursada` + `estudiantes`) con su historial académico relevante. Al cargar una calificación, el motor `validarCalificacionRAM` exige consistencia normativa (ej. `Promocionada` 7–10, `Final` 4–10, `Desaprobada` 1–3, `Ausente` sin nota). Cada carga inserta una fila inmutable en `calificaciones` (`origen = 'SISTEMA'`, `cargada_por = usuario.id`) y registra el evento en `auditoria`.
3. **Control de privacidad personal (`Mi Privacidad`):** Edita su ficha en `docentes_perfil` activando o desactivando individualmente `mostrar_email`, `mostrar_telefono`, `mostrar_classroom` y `mostrar_horario`. El backend aplica estos flags antes de entregar datos a estudiantes.
4. **Materiales, horarios y avisos de cátedra:** Dentro de cada cátedra, sube PDFs, imágenes o enlaces de YouTube (`catedra_documentos`, hasta 50 ítems por cátedra, con bloqueo estricto de videos binarios), gestiona los bloques horarios semanales (`catedra_horarios`) y publica avisos separados (`catedra_notas`), disparando actualización automática de Google Calendar para sus estudiantes.
5. **Actas escaneadas y resultados de finales (`Mesas y Actas`):** Con el permiso `actas_final:cargar`, selecciona una fecha de `mesas_final`, digitaliza con la cámara del celular o sube el acta firmada (`actas_final`, indicando número de acta, libro y folio) y carga asistencia, nota y condición por estudiante en `mesa_final_resultados`, lo cual consolida automáticamente el intento *append-only* en `calificaciones` y actualiza `inscripciones_final.estado`.

---

### 5.3. Perfil 3: COORDINADOR DE CARRERA
**Asignación:** Usuario (usualmente `DOCENTE` o `SECRETARIA`) vinculado a uno o más planes en `coordinadores_carrera (activo = 1)`.  
**Secciones visibles:** Las de su rol base + capacidades ampliadas en `Mesas y Actas`.

1. **Alcance acotado por carrera:** Al ingresar a `Mesas y Actas`, el backend evalúa `getUserCoordinatedPlanIds()` y habilita los controles de gestión de fechas de examen **exclusivamente** para los `plan_id` que coordina (protegiendo el resto de las carreras del instituto).
2. **Habilitación y administración de fechas de final:** Puede crear nuevas convocatorias en `mesas_final` (definiendo materia, llamado, fecha, hora, aula, libro/folio y tribunal `presidente_id` / `vocal1_id` / `vocal2_id`), reprogramar horarios o cambiar el estado de la mesa (`ABIERTA`, `CERRADA`, `SUSPENDIDA`). Cada cambio queda auditado en `auditoria` y dispara sincronización de Google Calendar.
3. **Seguimiento integral de mesas, actas y resultados:** Supervisa los inscriptos (`inscripciones_final`), verifica que las actas digitalizadas estén cargadas en `actas_final` y controla o consolida la carga de notas en `mesa_final_resultados` → `calificaciones` para todas las materias de su carrera.

---

### 5.4. Perfil 4: SECRETARÍA
**Secciones visibles:** `Resumen` · `Estudiantes` · `Validar PDFs` · `Mesas y Actas` · `Programas` · `Doc. Institucional` · `Doc. Académica` · `Calendario Acad.`

1. **Tablero y estadísticas (`Resumen`):** Consulta indicadores de matrícula por carrera, cohorte y condición de ingreso (`estadisticas:ver`), además de abrir/cerrar períodos en `ventanas_inscripcion` (`ventanas:gestionar`).
2. **Padrón estudiantil, inscripciones y excepciones auditadas (`Estudiantes`):**
   - Busca en todo el padrón (`estudiantes` + `inscripciones_carrera`), da de alta nuevos estudiantes (`estudiantes:gestionar`) e inspecciona cualquier trayectoria (`trayectoria:ver_todos`).
   - Puede inscribir estudiantes a cursadas o finales y, cuando existe una disposición que lo amerita, activar una **inscripción por excepción** (`inscripciones:excepcion`), que exige un `motivo_excepcion` obligatorio, registra `autorizada_por` en `inscripciones_cursada`/`inscripciones_final` y deja constancia inmutable en `auditoria`.
   - Emite **constancias oficiales** de materias aprobadas (`constancia:emitir`) y consulta contacto completo de docentes (`docentes_contacto:ver_completo`).
3. **Revisión documental de legajos (`Validar PDFs`):** Revisa la cola de `documentos_estudiante` (`documentos:ver_todos`), visualiza cada PDF/imagen bajo headers CSP seguros y dictamina `APROBADO`, `OBSERVADO` o `RECHAZADO` con `observacion_secretaria` (`documentos:validar`), dejando traza de `revisado_por` y `revisado_at`.
4. **Gestión de mesas, programas, portal documental y calendario:** Administra mesas de final de todas las carreras (`mesas:gestionar`), sube y versiona programas oficiales (`programas_materia`), publica reglamentos y diseños en `documentos_portal` (`INSTITUCIONAL` y `ACADEMICA`), y mantiene el `calendario_academico` institucional (sincronizando automáticamente las agendas conectadas).

---

### 5.5. Perfil 5: ADMIN
**Secciones visibles:** `Usuarios` · `Google Drive / Setup` · `MCP / Antigravity` · `Seguridad RBAC` · `Carga Seed Data` · `Planes DCI` · `Respaldos` · `Cátedras` · `Mesas y Actas` · `Programas` · `Doc. Institucional` · `Doc. Académica` · `Calendario Acad.`

1. **Setup inicial e infraestructura (`Google Drive / Setup`):** Si el sistema detecta `installed = false` al iniciar sesión, redirige automáticamente al asistente de configuración. Desde allí el Admin configura credenciales Google OAuth o detecta montajes locales **FUSE/Drive**, autoconfigura la carpeta raíz `SIGA 820 - Home` y sus subcarpetas (`imagenes`, `pdfs/*`, `tmp`, `logs`, `backups`) persistiendo el estado en `sistema_config` (con `refreshToken` cifrado AES-256-GCM), inicializa migraciones/planes, limpia temporales (`tmp/`) e inspecciona los logs del sistema (`logs/siga820-YYYY-MM-DD.log`).
2. **Gestión de usuarios, roles y coordinadores (`Usuarios`):** Administra altas, bajas lógicas (`activo`) y cambios de rol en `usuarios` (`usuarios:gestionar`), y designa o revoca coordinadores de carrera por plan en `coordinadores_carrera`.
3. **Matriz RBAC dinámica (`Seguridad RBAC`):** Activa o desactiva en tiempo real cualquiera de los **29 permisos** por rol (`rbac_rol_permisos`), asistido por los candados de seguridad (*anti-lockout* en `ADMIN` y bloqueo total de mutaciones en `AUDITORIA`).
4. **ABM Curricular y Cátedras (`Planes DCI` y `Cátedras`):** Gestiona planes de estudio (`planes_estudio`), unidades curriculares (`materias`), grafo de `correlatividades`, comisiones (`catedras`), equipos docentes/parejas pedagógicas (`catedra_docentes`) y horarios (`catedra_horarios`).
5. **Importación idempotente de datos reales (`Carga Seed Data`):** Sube el archivo local `seed-data-real.json` (generado fuera de git), ejecuta primero **Dry-Run** para previsualizar conteos por carrera y luego aplica la importación por lotes idempotentes sobre `estudiantes`, `inscripciones_carrera` y `calificaciones` (`origen = 'IMPORTACION_EXCEL'`).
6. **Respaldos seguros (`Respaldos`):** Descarga snapshots JSON completos (`/api/admin/backup`, con o sin archivos Base64) con exclusión automática de `mcp_tokens`, `sistema_config`, `refresh_token` y tokens `.ics`.
7. **Tokens MCP efímeros (`MCP / Antigravity`):** Emite tokens `siga820_mcp_...` con vencimiento por defecto de **12 horas** (máximo 24 h), rol y *scopes* granulares (`mcp_tokens`), listos para conectar Antigravity al endpoint `/api/mcp` con auditoría completa y revocación inmediata.

---

### 5.6. Perfil 6: AUDITORÍA
**Cuenta típica:** Supervisión ministerial (`isfd820@chubut.edu.ar`)  
**Secciones visibles:** `Auditoría` · `Cátedras` · `Mesas y Actas` · `Programas` · `Doc. Institucional` · `Doc. Académica` · `Calendario Acad.` (todas en modo estrictamente solo lectura)

1. **Modo solo lectura estricto e inviolable:** El motor RBAC bloquea en código todos los permisos con `esMutacion = true` para el rol `AUDITORIA`. Incluso si se intentara invocar directamente cualquier endpoint `POST`/`PUT`/`PATCH`/`DELETE` o una herramienta de escritura vía MCP, el servidor rechaza la operación con `403 Forbidden` / `-32003`.
2. **Inspección integral del sistema (`Auditoría` y vistas transversales):**
   - Consulta el padrón completo de estudiantes, sus trayectorias académicas (`trayectoria:ver_todos`), legajos digitalizados (`documentos:ver_todos`) y estadísticas institucionales (`estadisticas:ver`).
   - Emite copias de verificación de constancias analíticas (`constancia:emitir`).
   - Audita la nómina de cátedras, parejas pedagógicas y datos completos de docentes (`catedras:ver`, `docentes_contacto:ver_completo`), así como las mesas de final, actas escaneadas (`actas_final`) y resultados consolidados (`mesa_final_resultados` ↔ `calificaciones`).
3. **Bitácora inmutable de trazabilidad (`auditoria:ver`):** Inspecciona cronológicamente la tabla `auditoria` para verificar excepciones normativas autorizadas, cargas de notas, dictámenes sobre legajos, cambios de permisos RBAC y acciones realizadas por agentes MCP (`ip_o_origen = 'mcp:...'`), garantizando transparencia ministerial total sobre la operatoria del ISET N° 820.
