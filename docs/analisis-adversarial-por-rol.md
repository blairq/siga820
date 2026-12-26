# Análisis Adversarial por Rol — SIGA 820 (ISET N° 820, Trelew)

**Fecha:** 2026-12-26  
**Documento base:** [analisis-modelo-datos.md](./analisis-modelo-datos.md) (30 tablas relacionales, 29 permisos RBAC, 6 perfiles operativos).  
**Metodología:** 6 agentes adversariales independientes ejecutados en paralelo, cada uno actuando estrictamente en primera persona desde un rol real del ISET N° 820, contrastando el modelo de datos documentado contra la implementación real del backend (`src/worker/*`) y del frontend (`src/client/*`).  
**Privacidad:** Cero PII real de estudiantes.

---

## 1. Hallazgos Críticos Transversales (P0 — Seguridad, Integridad y Bugs Reales)

Antes de entrar rol por rol, los 6 análisis adversariales coincidieron en **10 hallazgos críticos verificados directamente en código** que afectan seguridad, integridad de datos o bloquean la operación real:

| # | Severidad | Hallazgo verificado en código | Roles afectados | Archivos involucrados |
| :-: | :-: | :--- | :--- | :--- |
| 1 | **P0 Seg.** | `GET /api/actas-final/:actaId/archivo` solo valida `requireAuth()`: **cualquier estudiante autenticado** puede descargar actas firmadas de terceros iterando IDs. | Coordinador, Auditoría, Secretaría | `src/worker/mesas-actas-routes.ts` |
| 2 | **P0 Integridad** | **Ruptura del historial *append-only***: `DELETE /api/secretaria/estudiantes/:id` y `DELETE /api/secretaria/mesas/:id` hacen hard-delete con `ON DELETE CASCADE`, borrando `calificaciones`, `actas_final` y `documentos_estudiante` (y dejando binarios huérfanos en R2). | Secretaría, Admin, Auditoría | `src/worker/abm-routes.ts`, `0001_initial.sql` |
| 3 | **P0 Bug UI** | **Planilla docente desincronizada + crash en buscador**: `GET /api/docente/catedras/:id/alumnos` devuelve `estadoCarrera`/`estadoCursada`/`ultimaCalificacion`, pero `DocenteView.tsx` lee `a.estado` y `a.notaFinal` (`undefined`), mostrando notas en `—` y crasheando `a.estado.toLowerCase()` al filtrar. Además mezcla hasta 500 alumnos de todo el plan sin filtrar `inscriptoCatedra`. | Docente | `src/client/views/DocenteView.tsx`, `src/worker/app.ts` |
| 4 | **P0 Seg.** | **Alcance excesivo en Mesas y Comentarios**: cualquier `DOCENTE` puede cargar notas o borrar actas en mesas ajenas (incluso `CERRADA`) y editar comentarios de cátedras donde no dicta clase. | Docente, Coordinador, Auditoría | `src/worker/mesas-actas-routes.ts`, `src/worker/calendar-advanced-routes.ts` |
| 5 | **P0 Backup** | `GET /api/admin/backup?includeFiles=false` solo omite `archivo_base64` en 2 tablas (`documentos_estudiante`, `actas_final`), pero sigue volcando Base64 de `programas_materia`, `catedra_documentos` y `documentos_portal`; además no existe `POST /api/admin/restore`. | Admin | `src/worker/app.ts`, `src/client/views/AdminView.tsx` |
| 6 | **P0 Seg.** | **Lockout / Rate Limit / Rotación**: `PATCH /api/admin/usuarios/:id/rol` permite auto-degradar o eliminar al último `ADMIN`; `failedAdminLogins` vive en `Map` de memoria (inefectivo en Workers); rotar `SESSION_SECRET` rompe AES-256-GCM de todos los `refresh_token` de Drive/GCal; `MCP_BOOTSTRAP_TOKEN` no se revoca realmente en Workers. | Admin, Auditoría | `src/worker/auth.ts`, `src/worker/token-crypto.ts`, `src/worker/mcp-routes.ts` |
| 7 | **P0 Trámite** | **Inscripciones sin salida y sin comisiones**: el estudiante **no puede darse de baja** de cursadas ni finales (`BAJA` existe en SQL pero no hay endpoint), no puede elegir comisión si hay más de una (el backend descarta las demás), ni anotarse en condición `LIBRE`. | Estudiante, Secretaría | `src/worker/app.ts`, `src/client/views/EstudianteView.tsx` |
| 8 | **P0 Trámite** | **Constancias incompletas y QR no verificable**: solo existe constancia de materias aprobadas (faltan **Alumno Regular** para TEG/ANSES, **Constancia de Examen** laboral y **Analítico/Libro Matriz**); el QR es texto plano sin firma HMAC ni endpoint `/api/verificar/:codigo`. | Estudiante, Secretaría, Auditoría | `src/client/components/ConstanciaPreview.tsx`, `src/worker/app.ts` |
| 9 | **P0 Operación** | **Cero detección de superposiciones en Mesas de Final y falta Vocal 2 / Edición en UI**: se puede asignar el mismo docente en dos mesas a la misma hora o en dos roles de la misma mesa; falta `vocal2Id` y modal de edición/suspensión en `MesasFinalView.tsx`; `step="0.5"` en nota choca con enteros RAM. | Coordinador, Docente, Secretaría | `src/worker/mesas-actas-routes.ts`, `src/client/components/MesasFinalView.tsx` |
| 10 | **P0 Auditoría** | **UI de Auditoría ciega y sin integridad real**: `AUDITORIA` no tiene en su menú Padrón, Trayectorias, Legajos, Estadísticas ni Planes DCI (pese a tener permisos RBAC); `GET /api/auditoria` tiene tope duro de 500 filas sin paginación ni exportación; el badge *"Integridad verificada"* es estático sin hash-chain; no se auditan backups ni descargas de PII. | Auditoría, Admin | `src/client/App.tsx`, `src/client/views/AuditoriaView.tsx`, `src/worker/app.ts` |

---

## 2. Brechas Comunes en el Modelo de Datos (Evolución Sugerida — Migración `0006+`)

Varias necesidades aparecieron simultáneamente en 2 o más roles y requieren nuevas entidades o columnas:

| Entidad / Cambio propuesto | Roles que la demandan | Problema que resuelve |
| :--- | :--- | :--- |
| `catedra_clases` + `catedra_asistencias` | Docente, Estudiante, Coordinador | Toma de asistencia por clase y cálculo automático de % de presentismo RAM (Res. MECH 640/14). |
| `catedra_evaluaciones` + `catedra_evaluacion_notas` | Docente, Estudiante | Registro de 1°/2° parcial, recuperatorios y TPs durante el cuatrimestre antes del cierre oficial. |
| `calificaciones.rectifica_a_id`, `motivo_rectificacion` | Docente, Secretaría, Auditoría | Rectificación trazable de errores materiales sin romper el modelo *append-only*. |
| `turnos_examen` + `mesas_final.turno_id`, `hora_fin`, `motivo_suspension` | Coordinador, Secretaría, Docente | Armado de llamados en lote, control real de choques horarios de tribunales/aulas y reporte de actas faltantes. |
| `constancias_emitidas` | Secretaría, Estudiante, Auditoría | Emisión foliada de Alumno Regular, Constancia de Examen y Analítico con QR firmado HMAC verificable públicamente. |
| `notificaciones` | Estudiante, Docente, Coordinador | Avisos in-app ante notas cargadas, PDFs rechazados, mesas suspendidas o cambios de aula/horario. |
| `solicitudes_estudiante` | Estudiante, Secretaría | Trámites digitales (analítico oficial, excepción, equivalencia, certificado) sin colas presenciales. |
| `plan_equivalencias_matriz` + `pases_plan` | Secretaría, Coordinador, Auditoría | Pases asistidos y auditados de planes históricos (`vigente = 0`) a planes vigentes. |
| `ciclos_lectivos` + `system_events` + `auth_rate_limits` | Admin, Auditoría | Clonado anual de ciclos lectivos, logs operativos persistentes en Cloudflare Workers y rate limiting real en D1. |
| `auditoria.prev_hash`, `row_hash` + `TRIGGER` inmutabilidad + `sha256` en `actas_final`/`documentos_estudiante` | Auditoría, Admin | Evidencia forense verificable criptográficamente para supervisión ministerial. |
| `usuarios.session_version`, `last_login_at` + baja lógica (`estudiantes.activo`) | Admin, Secretaría, Auditoría | Cierre forzado de sesiones individuales y eliminación de borrados físicos destructivos. |
| `documentos_estudiante.fecha_vencimiento`, `es_vigente` + `programas_materia.estado_revision` | Secretaría, Estudiante, Coordinador | Control de vencimientos Art. 12 RAM (*título en trámite*) y flujo de revisión/aprobación de programas por Coordinación. |

---

## 3. Análisis Detallado por Rol

---

### 3.1. Rol: ESTUDIANTE

**Perfil evaluado:** Estudiante de 1 o 2 tecnicaturas (ej. Logística y/o Multimedios), uso principal desde celular Android.

#### Qué NO puede hacer hoy
1. **Darse de baja de una cursada o mesa de final**: existe `estado = 'BAJA'` en SQL, pero no hay endpoint ni botón en `EstudianteView.tsx`.
2. **Elegir o cambiar comisión**: `GET /api/estudiante/resumen` (`src/worker/app.ts:1084`) descarta silenciosamente todas las cátedras adicionales de una misma materia salvo la primera.
3. **Inscribirse a final en condición `LIBRE`**: el botón en `EstudianteView.tsx:151` hardcodea `condicionMesa: 'REGULAR'`.
4. **Descargar Constancia de Alumno Regular (TEG/Becas/ANSES) ni Constancia de Examen (trabajo)**: solo existe la constancia provisoria de materias aprobadas.
5. **Ver historial de intentos, fechas, libro/folio ni devoluciones (`observaciones`)**: el backend ya devuelve `historial[]`, pero la UI nunca lo renderiza.
6. **Ver asistencias/faltas, notas de parciales ni vencimiento de regularidad**.
7. **Adjuntar un PDF existente desde el celular/PC** (ej. partida/título digital de MiArgentina) ni subir los 4 tipos adicionales del Art. 12 (`CONSTANCIA_ADEUDO`, `ARTICULO_7`, `PASE`, `OTRO`), ni eliminar un PDF rechazado que consume su cuota de 20 archivos.
8. **Ver comprobante descargable de inscripción ni integrantes del tribunal** de las mesas de final.
9. **Actualizar teléfono o email de contacto** (`PATCH /api/estudiante/perfil` no existe).
10. **Recibir avisos reales en el navegador**: *"Activar aviso en navegador"* en `CalendarioUnificadoTab.tsx` solo dispara una notificación de prueba inmediata; tampoco se expone el link de suscripción viva `.ics` (`/api/calendario/feed/:token.ics`) y el `.ics` exportado omite `m.hora` en los finales.

#### Fricciones diarias detectadas
- **Inicio muestra cátedras equivocadas** (`EstudianteView.tsx:318` toma materias del plan con docentes en vez de filtrar por `m.catedra?.inscripto`).
- **Sin detección de choques horarios** (crítico para estudiantes multi-carrera).
- **Calendario mensual `grid-cols-7` ilegible en 360px** (falta vista **Agenda / Hoy** para celular).
- **Sin filtro por carrera** en Documentación ni Calendario cuando cursa 2 tecnicaturas.
- Falta el **aula y docente** visibles directamente en la lista de inscripción a cursadas.

#### Mejoras priorizadas (Estudiante)
- **P0:** Endpoints de baja de inscripción (`cursada`/`final`); soporte de múltiples comisiones (`catedras[]`) y opción `REGULAR`/`LIBRE`; **Constancia de Alumno Regular** y **Constancia de Examen**; adjuntar PDF existente + 9 tipos Art. 12 + `DELETE /api/documentos/:id` para rechazados.
- **P1:** Renderizar `m.historial` en `CorrelationMap`/`EstudianteView`; centro de notificaciones in-app; tablas de asistencias y parciales; corregir tarjeta de Inicio + bloque **"Hoy / Próxima clase"** + alerta de choques horarios; tribunal y comprobante descargable en mesas.
- **P2:** Vista **Agenda** mobile-first en calendario + botón copiar feed `.ics` vivo + incluir hora en finales; perfil editable (`PATCH /api/estudiante/perfil`); filtro por carrera y alerta de vencimiento de regularidad; buzón de solicitudes a Secretaría.

---

### 3.2. Rol: DOCENTE

**Perfil evaluado:** Profesor de 2–4 materias (incluyendo pareja pedagógica), cierre de cursadas RAM y tribunales de examen final.

#### Qué NO puede hacer hoy
1. **Ver el estado real ni las notas de su comisión sin bugs**: `DocenteView.tsx` lee `a.estado` y `a.notaFinal` (inexistentes en la respuesta del backend) y crashea el buscador con `TypeError`. Además la lista mezcla hasta 500 alumnos de toda la carrera sin filtrar `inscriptoCatedra`.
2. **Cargar notas en lote**: tanto en cursadas como en mesas debe abrir un modal alumno por alumno.
3. **Tomar asistencia ni llevar parciales/TPs/recuperatorios**: no existen tablas ni pantallas; sigue dependiendo de Excel externo.
4. **Rectificar trazablemente un error de carga** en `calificaciones` (*append-only*) ni cargar `observaciones`/`libroFolio` desde `DocenteView.tsx`; al cerrar cursada tampoco se actualiza `inscripciones_cursada.estado`.
5. **Publicar avisos de cátedra (`catedra_notas`) desde la UI**, aunque el endpoint existe.
6. **Exportar planillas de cursada (CSV/Excel/PDF firmable) ni imprimir Acta Volante** para llevar a la mesa de final.
7. **Ver correos institucionales de sus alumnos** ni copiarlos para avisar cambios de aula/clase.
8. **Acceder a su propio Calendario ni a Documentación institucional** (`NAV_BY_ROLE.DOCENTE` no los incluye).
9. **Filtrar "Solo mis mesas"** en `MesasFinalView.tsx` ni cargar `vocal2_id` (y `step="0.5"` deja tipear decimales que el backend rechaza por RAM).

#### Brechas de seguridad / modelo detectadas
- Cualquier docente puede cargar notas o subir/borrar actas en mesas de otras materias/carreras o mesas `CERRADA`, y editar comentarios de cátedras ajenas.
- `docentes_perfil.classroom_code` es único por docente, pero un profesor dicta varias materias con códigos distintos (`catedras.classroom_code` existe en BD pero no es editable desde su vista).
- `CatedraDocsManager.tsx` no expone edición (`PUT` ya existe), borrador oculto (`visible`) ni ordenamiento (`orden`).

#### Mejoras priorizadas (Docente)
- **P0:** Alinear contrato `GET /api/docente/catedras/:id/alumnos` ↔ `DocenteView.tsx` y filtrar `inscriptoCatedra === true` por defecto; carga masiva inline (`POST /api/calificaciones/lote` y `POST /api/mesas-final/:id/resultados/lote`); restringir mutaciones de mesas/actas/comentarios a docentes asignados y mesas `ABIERTA` + corregir `step={1}`; agregar `rectifica_a_id` + `motivo_rectificacion`.
- **P1:** Módulo liviano de **Asistencia** y **Parciales/TPs** con sugerencia RAM; exportación de planillas firmables (CSV/PDF) y **Acta Volante imprimible**; filtro **"Solo mis mesas"** + `vocal2_id` + badge `es_excepcion`; editor de `catedra_notas` y `catedras.classroom_code`; agregar pestañas **Calendario** y **Documentación** al menú docente.
- **P2:** Edición/visibilidad/agrupación por unidad en `CatedraDocsManager.tsx` + enlace al programa vigente; mostrar nombres de pareja pedagógica y `cargadaPorNombre` en historial; botón *"Copiar emails de la comisión"*.

---

### 3.3. Rol: COORDINADOR DE CARRERA

**Perfil evaluado:** Docente designado en `coordinadores_carrera` como responsable académico de una o más tecnicaturas.

#### Qué NO puede hacer hoy
1. **Es invisible fuera de `mesas-actas-routes.ts`**: `GET /api/auth/me` no devuelve `misPlanesCoordinados` y ningún otro router reconoce su alcance por carrera. Si Admin desactiva `actas_final:cargar` a `DOCENTE`, desaparece la pestaña de Mesas para los coordinadores.
2. **Armar turnos de finales sin choques**: `POST/PUT /api/mesas-final` no valida superposición de docentes en tribunal, ni aulas duplicadas, ni materias del mismo año a la misma hora.
3. **Conformar tribunal completo ni editar/suspender/eliminar mesas en UI**: falta `vocal2Id` y no hay modal de edición ni botón de suspensión/baja en `MesasFinalView.tsx` (pese a existir `PUT` y `DELETE`).
4. **Crear un llamado en lote** para todas las materias de su carrera (hoy debe cargar 20–30 formularios uno por uno con `llamado` en texto libre).
5. **Controlar actas escaneadas faltantes y notas incompletas**: faltan filtros *"Sin acta escaneada"* y *"Notas pendientes"*, y prefiltrado automático por sus carreras.
6. **Abrir/cerrar ventanas de inscripción de finales** de su carrera (`ventanas_inscripcion` exige `ventanas:gestionar`).
7. **Ver estadísticas, padrón, avance y riesgo de deserción** de su carrera.
8. **Coordinar horarios de cursada (`catedra_horarios`) ni revisar/aprobar programas (`programas_materia`)** de su plan.

#### Mejoras priorizadas (Coordinador)
- **P0:** Exponer `planesCoordinados` en `/api/auth/me` y `App.tsx`; validador de superposiciones de tribunal/aula/año en `POST/PUT /api/mesas-final`; completar CRUD de mesas en `MesasFinalView.tsx` (Vocal 2, Editar, Suspender, Eliminar); cerrar acceso de estudiantes en `GET /api/actas-final/:actaId/archivo`.
- **P1:** Tablero **"Mi Carrera"** (`GET /api/coordinador/resumen` y alumnos en riesgo acotados a `coordPlans`); entidad `turnos_examen` + alta en lote `POST /api/mesas-final/lote`; KPIs/filtros de actas faltantes y notas pendientes; edición de `catedra_horarios` con grilla semanal sin choques por año; flujo de revisión de `programas_materia`; gestión de `ventanas_inscripcion` tipo `FINAL` acotadas a su plan.
- **P2:** Exportación de grilla de mesas del turno (PDF/CSV); publicación de `documentos_portal` (`ACADEMICA`) y `calendario_academico` acotada a su plan; recordatorio rápido a tribunales y descarga ZIP de actas del llamado; vigencia y resolución en `coordinadores_carrera`.

---

### 3.4. Rol: SECRETARÍA / PRECEPTORÍA ACADÉMICA

**Perfil evaluado:** Operación administrativa diaria sobre 580+ estudiantes reales, legajos, constancias, mesas, equivalencias y pases de plan.

#### Qué NO puede hacer hoy
1. **Emitir Constancia de Alumno Regular, Constancia de Examen, Analítico Completo ni Libro Matriz**: solo existe constancia de materias aprobadas y el QR en `ConstanciaPreview.tsx` no tiene firma HMAC ni verificación pública.
2. **Imprimir planillas de firmantes / actas volantes** para mesas de final ni exportar listados a CSV/XLSX.
3. **Ver la ficha integral y trayectoria de un estudiante** desde `SecretariaView.tsx` (pese a tener `trayectoria:ver_todos`).
4. **Cargar/editar todos los campos del estudiante** (`telefono`, `fecha_nacimiento`, lugar de nacimiento, `condicion_ingreso`, `trayecto_introductorio`), **inscribirlo en una segunda carrera o cambiar su estado** (`EGRESADO`, `PASE`, `INACTIVO`, `legajo_interno`, `fecha_egreso`), ni **subir PDFs al legajo desde ventanilla**.
5. **Cargar equivalencias ni gestionar pases de planes históricos a vigentes**: `SecretariaView.tsx` solo carga `planes.vigentes` (oculta los 4 históricos) y no tiene UI para cargar equivalencias ni asistente de pase de plan.
6. **Usar el modal de Excepciones en producción**: exige tipear a mano `ID Estudiante` e `ID Cátedra` (sin buscador, y Secretaría ni siquiera tiene pestaña de Cátedras), no soporta excepciones a finales y carece de campo estructurado `N° de Disposición`.
7. **Crear/editar/eliminar ventanas de inscripción** desde la UI (`SecretariaView.tsx` solo muestra `.slice(0, 5)` con switch) ni dar de **baja inscripciones** (`cursada`/`final`) o hacer **inscripciones masivas** por cohorte.
8. **Controlar vencimientos de "Título en trámite" / Art. 12 RAM** ni detectar estudiantes próximos a egresar o a perder regularidad. Además falta el botón `OBSERVADO` en la cola de PDFs (que tampoco está paginada ni filtrada).

#### Mejoras priorizadas (Secretaría)
- **P0:** **Ficha Integral del Estudiante** (datos filiatorios completos, gestión de `inscripciones_carrera`, trayectoria, legajo con subida directa y carga de calificaciones/equivalencias) + reemplazar `DELETE` físico por baja lógica; **Constancias completas + `constancias_emitidas` + QR HMAC verificable**; **Planilla de firmantes imprimible** + edición completa de mesas; rehacer modal de **Excepciones** (con buscadores + finales + `numero_disposicion`) + endpoints de baja de inscripción; **ABM completo de Ventanas de Inscripción**.
- **P1:** Paginación/filtros + estado `OBSERVADO` en cola de PDFs + `fecha_vencimiento` (alertas de título en trámite); **Asistente de Equivalencias y Pase de Plan** (incluyendo planes históricos); operaciones batch (inscripción masiva por cohorte + exportación CSV/XLSX con filtros por cohorte/estado/condición); tablero de alertas de **Regularidad y Próximos Egresos**.
- **P2:** Pestaña solo lectura de **Cátedras y Directorio Docente**; botones de edición (`PUT`) y filtros en `PortalGestionView.tsx`; atajo global `Ctrl+K` por DNI.

---

### 3.5. Rol: ADMINISTRADOR DEL SISTEMA (ADMIN)

**Perfil evaluado:** Referente técnico/institucional a cargo de instalación, seguridad, RBAC, migraciones, backups, Cloudflare Workers/D1/R2, Google Drive/FUSE y MCP.

#### Qué NO puede hacer hoy
1. **Restaurar un backup JSON desde la UI**: no existe `POST /api/admin/restore`, y `GET /api/admin/backup?includeFiles=false` aún incluye Base64 de 3 tablas documentales (y no respalda objetos R2).
2. **Cambiar la contraseña del Admin Local desde la UI** (obliga a editar `.dev.vars` o `wrangler secret` manualmente).
3. **Ver sesiones activas ni forzar logout** de un usuario específico (cookies stateless de 7 días sin `session_version`).
4. **Ver logs del sistema ni errores de API en Cloudflare Workers** (`SYSTEM_OPS` es `undefined` en Workers) ni ver la **bitácora de Auditoría** en su menú (pese a tener `auditoria:ver`).
5. **Monitorear cuotas de D1/R2/Drive, validar la salud real de Drive/GCal ni purgar archivos huérfanos** en R2 tras borrados en cascada.
6. **Clonar un ciclo lectivo completo (ej. 2026 → 2027)** ni importar masivamente usuarios/docentes/cátedras/horarios en `seed-import`.
7. **Evitar auto-lockout del último ADMIN** en `PATCH /api/admin/usuarios/:id/rol` ni proteger el login local contra fuerza bruta en Workers (`Map` en memoria).
8. **Rotar `SESSION_SECRET` sin romper Google Drive y Calendar** (AES-256-GCM está acoplado al mismo secreto).
9. **Delegar `catedras:administrar` vía RBAC consistentemente**: `POST /api/admin/catedras` y asignación de docentes siguen hardcodeados a `requireRoles(['ADMIN'])`.
10. **Usar el scope MCP `write:catedras`** (declarado en UI pero sin tools implementadas) o revocar realmente `MCP_BOOTSTRAP_TOKEN` en Workers.

#### Mejoras priorizadas (Admin)
- **P0:** Corregir `backup?includeFiles=false` (las 5 tablas) + `POST /api/admin/restore` con Dry-Run; cambio de contraseña local en UI + guardrail de último ADMIN + `auth_rate_limits` en D1 + desacoplar `TOKEN_ENCRYPTION_KEY`; tabla `system_events` para logs en Workers + habilitar pestaña `Auditoría` en menú Admin; limpieza de `r2_key` antes de `DELETE` en cascada + revocación persistente de `MCP_BOOTSTRAP_TOKEN` en `sistema_config`.
- **P1:** Asistente de **Clonado de Ciclo Lectivo** (`ciclos_lectivos` + `POST /api/admin/ciclos/clonar`); `session_version` + botón **"Cerrar sesiones"**; unificar `requirePermission('catedras:administrar')` + extender `seed-import` a usuarios/docentes/cátedras + auto-crear `docentes_perfil` al promover a `DOCENTE`; panel de **Diagnóstico, Cuotas y Salud Google Drive/GCal**.
- **P2:** Buscador/filtros/paginación en `Usuarios` + bloque de Coordinadores integrado; implementar tools MCP de `write:catedras`, mostrar `lastUsedAt` y revocación lógica en `mcp_tokens`; exportación CSV/JSON de auditoría y logs.

---

### 3.6. Rol: AUDITORÍA / SUPERVISIÓN MINISTERIAL (`isfd820@chubut.edu.ar`)

**Perfil evaluado:** Auditor externo/ministerial en modo solo lectura estricto, responsable de verificar transparencia académica, cumplimiento RAM/DCI y evidencia legal.

#### Qué NO puede hacer hoy
1. **Acceder desde la UI a las vistas que ya autoriza su RBAC**: en `App.tsx` no tiene Padrón de Estudiantes, Trayectorias, Legajos PDF, Estadísticas ni Planes DCI/Correlatividades. Además recibe `403` en lectura de `usuarios`, `rbac` y `mcp-tokens` (no puede auditar el gobierno de accesos).
2. **Exportar evidencia ni consultar más allá de 500 eventos**: `GET /api/auditoria` no pagina (`offset`/cursor), no exporta CSV/JSON/PDF, solo filtra por `accion`/`entidad` exactos, la UI hardcodea 6 acciones obsoletas, trunca `detalle_json` sin modal y oculta `ipOOrigen` (impidiendo ver acciones `mcp:*`).
3. **Verificar integridad criptográfica real**: el badge *"Integridad verificada"* de `AuditoriaView.tsx` es estático; `auditoria` no tiene `prev_hash`/`row_hash` ni `TRIGGER` SQLite anti-`UPDATE`/`DELETE`, y `actas_final`/`documentos_estudiante` no guardan `sha256`.
4. **Detectar automáticamente anomalías RAM/DCI**: no hay tablero que cruce finales sin acta, mesas cerradas sin resultados, bypass de `POST /api/calificaciones` fuera de mesa, excepciones o rectificaciones repetidas.
5. **Auditar accesos a PII y eventos clave**: no se registran en `auditoria` las descargas de `GET /api/admin/backup`, `GET /api/documentos/:id/archivo`, `GET /api/secretaria/constancia/...`, logins/rechazos OAuth ni cambios en `setup-routes.ts`. Además múltiples endpoints en `abm-routes.ts` guardan `detalle_json = NULL` sin diff `before/after`, y `DELETE` físico de `usuarios` borra la autoría retroactiva (`ON DELETE SET NULL`).

#### Mejoras priorizadas (Auditoría)
- **P0:** Cerrar destrucción de evidencia (unificar `DELETE /api/secretaria/mesas/:id`, baja lógica en `estudiantes`/`usuarios`/`actas_final`/`mcp_tokens`, `ON DELETE RESTRICT` en `calificaciones`); hash-chain (`prev_hash`/`row_hash`) + triggers inmutables en `auditoria` + `GET /api/auditoria/verificar-integridad` + `sha256` en archivos; habilitar en UI de `AUDITORIA` las vistas solo lectura de Estudiantes/Trayectorias/Legajos/Estadísticas/Planes + lectura de Usuarios/RBAC/MCP; auditar descargas de backup/PII/constancias/OAuth y diffs `before/after`.
- **P1:** Buscador forense paginado en `GET /api/auditoria` (rango fechas, usuario, DNI, origen `mcp`, acciones dinámicas, modal `Antes/Después`, exportación firmada); **Tablero automático de Anomalías RAM/DCI** (`GET /api/auditoria/anomalias`); cerrar bypass de finales fuera de mesa en `POST /api/calificaciones`.
- **P2:** Cotejo **Split-Screen** en `MesasFinalView.tsx` (acta escaneada a la izquierda vs notas a la derecha); **"Expediente del Estudiante"** descargable en 1 clic; versionado de correlatividades y registro verificable de `constancias_emitidas`.

---

## 4. Requerimiento Confirmado de Negocio — Plazos Separados para Finales (RBAC + Coordinación)

> **Anotado por solicitud del usuario (2026-12-26):**
> En las mesas de examen final deben existir **dos límites temporales independientes**, configurables por los **Jefes / Coordinadores de Carrera** (y controlados por permiso específico en la matriz **RBAC**, ej. `mesas:configurar_plazos` o `mesas:gestionar`):
> 1. **Límite de inscripción previa (`dias_limite_inscripcion_final`):** cantidad de días antes de la fecha de la mesa hasta la cual el estudiante puede **inscribirse** (ej. hasta 48 h / 2 días antes).
> 2. **Límite de baja previa (`dias_limite_baja_final`):** cantidad de días antes de la fecha de la mesa hasta la cual el estudiante puede **darse de baja** sin quedar ausente en acta (ej. hasta 24 h / 1 día antes, o configurable de forma independiente al límite de inscripción).
> - Pueden definirse a nivel global/plan como valor por defecto (`planes_estudio` o `sistema_config`) y sobreescribirse por mesa individual en `mesas_final` (`dias_limite_inscripcion`, `dias_limite_baja`), mostrándose claramente ambas fechas límite al estudiante antes de inscribirse o darse de baja.

---

## 5. Evaluación Visual Real con Playwright (`fullPage: true` — 27 Capturas)

Se capturaron 27 pantallas completas contra el servidor local cargado con los **583 estudiantes reales** (incluyendo vista móvil Android `390×844` para Estudiante) y se entregaron a los 6 workers vivos.

### 5.1. Consenso Visual General
- **Lo que gustó en todos los roles:** La identidad visual (azul marino `#0F2744` + verde petróleo `#0D9488`, tipografía serif/sans/mono, tarjetas limpias), la **Matriz RBAC** (`admin-03`), las **portadas de Planes DCI** (`admin-04`), la pantalla de **Privacidad Docente** (`doc-03`), el **Hero de avance del Estudiante** (`est-01`/`est-02`), el **nuevo banner de Cátedra Activa del Docente** (`doc-02`) y la **estabilidad del tablero de Secretaría** con 583 estudiantes (`sec-01`).

### 5.2. Bugs Visuales Críticos Descubiertos por las Capturas

| # | Pantalla / Captura | Bug visual / UX verificado en imagen | Roles que lo reportaron |
| :-: | :--- | :--- | :--- |
| 1 | `aud-03-catedras.png` | **Cátedras totalmente rotas en `CatedrasAbmView`:** las 13 tarjetas muestran `· UC`, `Ciclo · ANUAL · Com. A` (sin nombre de materia, ni carrera, ni año), docentes como `()` / `() ()`, y título *"ABM de Cátedras"* en cuenta solo lectura. | Auditoría |
| 2 | `doc-02-catedra-activa.png` | **Planilla Docente con 97 píldoras grises vacías en `ESTADO` y `—` en `NOTA`** incluso en alumnos con `INTENTOS = 1`, mezclando todo el plan sin filtrar inscriptos. | Docente |
| 3 | `est-02-inicio-mobile.png` / `est-08` | **Bottom nav móvil cortada:** intenta meter 7 ítems en `390px`; el 6° queda cortado (`Esc`) y el 7° (`Analítico`) desaparece fuera de pantalla. | Estudiante |
| 4 | `doc-01`, `est-04`, `aud-03` | **Prefijo duplicado en aulas:** `"Aula Aula 1"`, `"Aula Aula 2"`, `"Aula Aula 5"`, `"Aula Laboratorio 2"`. | Docente, Estudiante, Coordinador, Auditoría |
| 5 | `admin-03-rbac.png` | **Buscador de RBAC aplastado:** el input quedó comprimido a `"Buscar p"` entre las 7 píldoras de categoría y el dropdown de riesgo. | Admin |
| 6 | `admin-05-setup.png` | **Contradicción en Setup/Drive:** banner verde *"SIGA 820 instalado y listo"* con alerta roja de contraseña default adentro y Drive sin conectar, más checkbox peligroso `"☑ Cargar datos de demostración iniciales"` pre-tildado. | Admin |
| 7 | `aud-01-auditoria.png` | **Bitácora inundada e ilegible:** 22 filas consecutivas de `IMPORTACION_SEED_DATA` tapan eventos de seguridad (`CAMBIO_ROL_USUARIO`, `RBAC_RESET_DEFAULTS`) y `DETALLE` se corta a mitad de palabra sin expansor. | Auditoría |
| 8 | `est-08-calendario-mobile.png` | **Calendario móvil con 5 cajas vacías gigantes ("Sin clases")** apiladas antes de mostrar la única cursada y los finales; además `1 materias`, falta hora/aula en finales y caja blanca vacía en *Eventos del Calendario Académico (0)*. | Estudiante |
| 9 | `sec-02-estudiantes.png` / `admin-02` | **Botones destructivos expuestos en fila:** tacho rojo de borrado físico al lado de *Editar* en cada estudiante y en la propia fila del Admin logueado. | Secretaría, Admin |
| 10 | `coord-01` / `sec-04` / `aud-02` | **Mesas de Final sin Tribunal ni Año de materia y en orden invertido** (`25/02` arriba de `18/02`), sin filtros por *"Mis mesas"* / *"Sin acta"* ni visibilidad de los **dos plazos límite (inscripción y baja)**. | Coordinador, Docente, Secretaría, Auditoría |
| 11 | `00-login.png` | Texto bajo el botón de Google partido en 3 bloques desalineados + jerga técnica (*"Costo $0"*, *"Append-Only"*, *"Cloudflare Workers + D1"*) en portada pública. | Estudiante |
| 12 | `est-07-legajo.png` | Observación de documento **`APROBADO`** pintada en **ámbar de alerta** (confunde al estudiante) y ausencia de botón *"Adjuntar PDF"* junto a *"Escanear"*. | Estudiante |

### 5.3. Resumen de Mejoras Visuales Propuestas por Cada Rol
- **Estudiante:** Bottom nav móvil de máx. 5 ítems (`Inicio`, `Calendario`, `Inscribirme`, `Docs`, `Más` con bottom sheet); tarjeta **"Hoy / Próxima clase"** en el tope de Inicio; vista **Agenda** mobile-first en calendario; ocultar ventana `INGRESO` a regulares; color semántico verde/gris en observaciones aprobadas.
- **Docente:** Arreglar `ESTADO`/`NOTA` y filtrar inscriptos por defecto; agregar chips `N inscriptos · X sin nota · Y materiales` y nombres de pareja pedagógica en tarjetas; eliminar título duplicado en tabla; sumar **Calendario** y **Documentación** al sidebar; Classroom por materia en vez de único campo.
- **Coordinador:** Badge persistente de carrera(s) coordinada(s); 4 KPIs de carrera; bloque de **plazos configurables por turno/mesa** (*días límite de inscripción* y *días límite de baja* con fecha calculada visible en cada fila); orden ascendente para próximas mesas; mostrar Tribunal completo y `1°/2°/3° Año` en cada fila.
- **Secretaría:** Búsqueda rápida global por DNI arriba de `Resumen`; KPIs clickeables + badge de pendientes en `Validar PDFs`; clic en fila del padrón abre **Drawer/Ficha integral**; sacar tacho rojo de la fila; auto-seleccionar primer PDF pendiente + pestañas por estado; nombres legibles de carrera en vez de códigos pegados; pestaña propia de **Estadísticas y Reportes**.
- **Admin:** Agrupar sidebar en 3 bloques (**Sistema**, **Académico**, **Portal**) + sumar `Auditoría` + ícono distinto para `Cátedras`; crear un verdadero Dashboard en `Inicio`; buscador de RBAC en 2 filas + leyenda arriba + sticky header; banner ámbar en Setup si falta clave/Drive; desmarcar *"Cargar datos demo"* cuando ya está instalado; mejorar contraste en scopes MCP bloqueados.
- **Auditoría:** Arreglar mapeo de `CatedrasAbmView` y títulos solo-lectura; agrupar lotes masivos de `IMPORTACION_SEED_DATA`; semáforo de severidad + modal `Antes vs. Después` + columna `IP/Origen`; vista **split-screen** en Mesas (acta PDF a la izquierda, notas a la derecha).

---

## 6. Workers de Rol Activos (Reservados para Futuras Iteraciones Visuales)

Los 6 workers adversariales se mantienen **activos** en esta sesión para recibir capturas de pantalla de la interfaz en la siguiente etapa y auditar usabilidad, jerarquía visual y comodidad real:

| Rol | ID de Worker (activo) |
| :--- | :--- |
| **Estudiante** | `5ac0c5dd-1c0b-4f8f-8997-78a7c5429511` |
| **Docente** | `79d4811d-ef1b-4174-8588-0cf1dea16f86` |
| **Coordinador de Carrera** | `8a35d19b-eed5-4f32-a538-516cd59ce797` |
| **Secretaría** | `bdde8e7e-e5d7-4c17-bd77-56f9058cd8ed` |
| **Admin** | `e56e8d44-e374-4e92-aee7-53d300691106` |
| **Auditoría** | `dbc96b13-eb38-4cc6-b1c4-300df1ba87e0` |
