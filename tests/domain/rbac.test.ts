import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISO_CODIGOS,
  buildDefaultMatrix,
  getPermissionLockState,
  mergeMatrixWithOverrides,
  RBAC_PERMISOS,
  RBAC_ROLES_ORDER,
} from '@/domain/rbac';

describe('RBAC catalog & guardrails', () => {
  it('defines 43 unique permissions across all 6 categories', () => {
    expect(RBAC_PERMISOS).toHaveLength(43);
    expect(new Set(ALL_PERMISO_CODIGOS).size).toBe(43);
  });

  it('builds a clean default matrix for all 5 roles', () => {
    const m = buildDefaultMatrix();
    expect(Object.keys(m).sort()).toEqual([...RBAC_ROLES_ORDER].sort());
    expect(m.ADMIN['rbac:gestionar']).toBe(true);
    expect(m.ADMIN['sistema:seed_y_backup']).toBe(true);
    expect(m.ESTUDIANTE['cursadas:inscribir']).toBe(true);
    expect(m.ESTUDIANTE['calificaciones:cargar']).toBe(false);
    expect(m.DOCENTE['calificaciones:cargar']).toBe(true);
    expect(m.DOCENTE['docente_privacidad:editar']).toBe(true);
    expect(m.DOCENTE['catedra_docs:gestionar']).toBe(true);
    expect(m.DOCENTE['actas_final:cargar']).toBe(true);
    expect(m.DOCENTE['programas:gestionar']).toBe(false);
    expect(m.SECRETARIA['inscripciones:excepcion']).toBe(true);
    expect(m.SECRETARIA['bedelia:inscribir_carrera']).toBe(true);
    expect(m.DOCENTE['bedelia:inscribir_carrera']).toBe(false);
    expect(m.SECRETARIA['programas:gestionar']).toBe(true);
    expect(m.SECRETARIA['doc_institucional:gestionar']).toBe(true);
    expect(m.SECRETARIA['doc_academica:gestionar']).toBe(true);
    expect(m.SECRETARIA['calendario_academico:gestionar']).toBe(true);
    expect(m.SECRETARIA['mesas:configurar_plazos']).toBe(true);
    expect(m.SECRETARIA['organigrama:editar']).toBe(true);
    expect(m.SECRETARIA['rbac:gestionar']).toBe(false);
    expect(m.AUDITORIA['auditoria:ver']).toBe(true);
    expect(m.AUDITORIA['calificaciones:cargar']).toBe(false);
    expect(m.AUDITORIA['programas:gestionar']).toBe(false);
    expect(m.AUDITORIA['calendario_academico:gestionar']).toBe(false);
    expect(m.AUDITORIA['actas_final:cargar']).toBe(false);
    expect(m.ESTUDIANTE['asistente:usar']).toBe(true);
    expect(m.ESTUDIANTE['asistente:subir_imagenes']).toBe(false);
    expect(m.ESTUDIANTE['asistente:exportar_archivos']).toBe(false);
    expect(m.DOCENTE['asistente:subir_imagenes']).toBe(true);
    expect(m.DOCENTE['asistente:exportar_archivos']).toBe(true);
    expect(m.AUDITORIA['asistente:usar']).toBe(true);
    expect(m.AUDITORIA['asistente:subir_imagenes']).toBe(false);
    expect(m.AUDITORIA['asistente:exportar_archivos']).toBe(true);
  });

  it('enforces anti-lockout on ADMIN and read-only on AUDITORIA', () => {
    expect(getPermissionLockState('ADMIN', 'rbac:gestionar').locked).toBe(true);
    expect(getPermissionLockState('ADMIN', 'rbac:gestionar').forcedValue).toBe(true);
    expect(getPermissionLockState('ADMIN', 'usuarios:gestionar').locked).toBe(true);
    expect(getPermissionLockState('AUDITORIA', 'calificaciones:cargar').locked).toBe(true);
    expect(getPermissionLockState('AUDITORIA', 'calificaciones:cargar').forcedValue).toBe(false);
    expect(getPermissionLockState('AUDITORIA', 'auditoria:ver').locked).toBe(false);

    const merged = mergeMatrixWithOverrides([
      { rol: 'ADMIN', permiso: 'rbac:gestionar', habilitado: 0 },
      { rol: 'AUDITORIA', permiso: 'calificaciones:cargar', habilitado: 1 },
      { rol: 'SECRETARIA', permiso: 'estadisticas:ver', habilitado: 0 },
      { rol: 'DOCENTE', permiso: 'estadisticas:ver', habilitado: 1 },
    ]);

    expect(merged.ADMIN['rbac:gestionar']).toBe(true);
    expect(merged.AUDITORIA['calificaciones:cargar']).toBe(false);
    expect(merged.SECRETARIA['estadisticas:ver']).toBe(false);
    expect(merged.DOCENTE['estadisticas:ver']).toBe(true);
  });
});
