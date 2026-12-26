-- ============================================================================
-- SIGA 820 — Migración 0012: Coordenadas espaciales Voxel 3D para Aulas
-- Permite ubicar cada aula en una grilla 3D (X, Piso/Y, Z) y tamaño en voxels
-- para visualización y edición espacial en Three.js.
-- ============================================================================

ALTER TABLE aulas ADD COLUMN grid_x INTEGER NOT NULL DEFAULT 0;
ALTER TABLE aulas ADD COLUMN grid_y INTEGER NOT NULL DEFAULT 0;
ALTER TABLE aulas ADD COLUMN grid_z INTEGER NOT NULL DEFAULT 0;
ALTER TABLE aulas ADD COLUMN span_x INTEGER NOT NULL DEFAULT 1;
ALTER TABLE aulas ADD COLUMN span_z INTEGER NOT NULL DEFAULT 1;
