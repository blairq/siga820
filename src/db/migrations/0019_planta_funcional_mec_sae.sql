-- ============================================================================
-- SIGA 820 — Migración 0019: Campos completos de Planta Funcional Docente (MEC / SAE)
-- Códigos ministeriales de carrera y materia, Secuencia MEC, Puesto SAE,
-- Estado de Cobertura, Situación MEC/SAE, Sede/Extensión y Carga Horaria.
-- ============================================================================

ALTER TABLE planes_estudio ADD COLUMN codigo_ministerial TEXT;
ALTER TABLE materias ADD COLUMN codigo_materia TEXT;

ALTER TABLE catedras ADD COLUMN sede TEXT DEFAULT 'Trelew';
ALTER TABLE catedras ADD COLUMN puesto_sae TEXT;
ALTER TABLE catedras ADD COLUMN estado_cobertura TEXT;
ALTER TABLE catedras ADD COLUMN situacion_mec TEXT;
ALTER TABLE catedras ADD COLUMN situacion_sae TEXT;

ALTER TABLE catedra_docentes ADD COLUMN secuencia_mec TEXT;

ALTER TABLE docentes_perfil ADD COLUMN estado_carga_horaria TEXT;
