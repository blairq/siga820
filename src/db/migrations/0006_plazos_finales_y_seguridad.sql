-- ============================================================================
-- SIGA 820 — Migración 0006: Plazos separados de finales (inscripción / baja),
-- baja lógica de estudiantes y rectificación trazable en calificaciones
-- ============================================================================

-- 1. Plazos configurables por defecto en cada Plan de Estudio (días previos a la fecha del final)
ALTER TABLE planes_estudio ADD COLUMN dias_limite_inscripcion_final INTEGER NOT NULL DEFAULT 2;
ALTER TABLE planes_estudio ADD COLUMN dias_limite_baja_final INTEGER NOT NULL DEFAULT 1;

-- 2. Plazos separados por Mesa de Examen Final (pueden sobreescribir el valor del plan)
ALTER TABLE mesas_final ADD COLUMN dias_limite_inscripcion INTEGER NOT NULL DEFAULT 2;
ALTER TABLE mesas_final ADD COLUMN dias_limite_baja INTEGER NOT NULL DEFAULT 1;

-- 3. Baja lógica en estudiantes (evita destrucción en cascada del historial append-only)
ALTER TABLE estudiantes ADD COLUMN activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1));

-- 4. Trazabilidad de rectificaciones en calificaciones (sin romper append-only)
ALTER TABLE calificaciones ADD COLUMN rectifica_a_id INTEGER REFERENCES calificaciones(id) ON DELETE SET NULL;
ALTER TABLE calificaciones ADD COLUMN motivo_rectificacion TEXT;
