-- ============================================================================
-- SIGA 820 — Migración 0009: Snapshot inmutable de Condición RAM por Nota
-- Congela en cada calificación y resultado de mesa el veredicto y la normativa
-- RAM vigente al momento del examen/cursada, para que futuros cambios de
-- escala (ej. subir mínimo de aprobación de 4 a 6 o 7) jamás alteren
-- retroactivamente aprobaciones, promedios ni analíticos históricos.
-- ============================================================================

ALTER TABLE calificaciones ADD COLUMN ram_normativa TEXT NOT NULL DEFAULT 'RAM Res. MECH 640/14';
ALTER TABLE calificaciones ADD COLUMN ram_nota_min_aprobacion INTEGER;
ALTER TABLE calificaciones ADD COLUMN ram_acredita_aprobacion INTEGER CHECK (ram_acredita_aprobacion IN (0, 1));

ALTER TABLE mesa_final_resultados ADD COLUMN ram_normativa TEXT NOT NULL DEFAULT 'RAM Res. MECH 640/14';
ALTER TABLE mesa_final_resultados ADD COLUMN ram_nota_min_aprobacion INTEGER;
ALTER TABLE mesa_final_resultados ADD COLUMN ram_acredita_aprobacion INTEGER CHECK (ram_acredita_aprobacion IN (0, 1));
