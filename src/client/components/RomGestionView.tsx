import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookMarked,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileText,
  Gavel,
  Plus,
  RefreshCw,
  Scale,
  Trash2,
  Users,
} from 'lucide-react';
import { apiFetch, AuthUser, formatDateAR, hasPermission } from '../lib/api';

type RomTab = 'planta' | 'padrones' | 'consejo' | 'evaluaciones' | 'concursos' | 'convenios' | 'libro';

const ALL_ROM_TABS: ReadonlyArray<{
  id: RomTab;
  label: string;
  permiso: string;
  icon: typeof ClipboardCheck;
}> = [
  { id: 'planta', label: 'Planta Funcional (MEC/SAE)', permiso: 'rom:planta_ver', icon: ClipboardCheck },
  { id: 'padrones', label: 'Padrones Electorales', permiso: 'rom:padrones_ver', icon: Users },
  { id: 'consejo', label: 'Consejo Institucional', permiso: 'rom:consejo_ver', icon: Scale },
  { id: 'evaluaciones', label: 'Evaluación Docente (Art. 75)', permiso: 'rom:evaluaciones_ver', icon: Award },
  { id: 'concursos', label: 'Concursos y Órdenes de Mérito', permiso: 'rom:concursos_ver', icon: Gavel },
  { id: 'convenios', label: 'Convenios PP (Arts. 89–92)', permiso: 'rom:convenios_ver', icon: Building2 },
  { id: 'libro', label: 'Libro Entradas/Salidas', permiso: 'rom:libro_ver', icon: BookMarked },
];

interface Props {
  user: AuthUser;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function RomGestionView({ user, notify }: Props) {
  const allowedTabs = useMemo(
    () => ALL_ROM_TABS.filter((t) => hasPermission(user, t.permiso)),
    [user],
  );
  const [tab, setTab] = useState<RomTab>(() => allowedTabs[0]?.id ?? 'consejo');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (allowedTabs.length > 0 && !allowedTabs.some((t) => t.id === tab)) {
      setTab(allowedTabs[0]!.id);
    }
  }, [allowedTabs, tab]);

  // Planta Funcional (MEC / SAE)
  const [plantaData, setPlantaData] = useState<{
    resumen: {
      totalCatedras: number;
      cubiertas: number;
      vacantes: number;
      conPuestoSae: number;
      totalDocentes: number;
    };
    planta: Array<{
      catedraId: number;
      sede: string;
      carrera: string;
      codigoMinisterial: string | null;
      anio: number;
      materiaNumero: number;
      codigoMateria: string | null;
      materiaNombre: string;
      regimen: string;
      hcSemanales: number;
      titularNombre: string | null;
      titularSecuenciaMec: string | null;
      suplenteNombre: string | null;
      suplenteSecuenciaMec: string | null;
      puestoSae: string | null;
      estadoCobertura: string | null;
      situacionMec: string | null;
      situacionSae: string | null;
    }>;
    docentesCarga: Array<{
      id: number;
      dni: string | null;
      nombreCompleto: string;
      situacionRevista: string;
      estadoCargaHoraria: string | null;
      matTitular: number;
      matSuplente: number;
      hcTitular: number;
      hcSuplente: number;
      totalHc: number;
    }>;
  } | null>(null);
  const [plantaFilter, setPlantaFilter] = useState('');
  const [plantaSub, setPlantaSub] = useState<'catedras' | 'docentes'>('catedras');

  // Padrones
  const [padrones, setPadrones] = useState<{
    ponderaciones: Record<string, number>;
    resumen: {
      docentesTotal: number;
      docentesHabilitados: number;
      estudiantesTotal: number;
      estudiantesHabilitados: number;
      graduadosTotal: number;
      adminOperativoTotal: number;
    };
    docentes: Array<{
      id: number;
      nombreCompleto: string;
      email: string | null;
      situacionRevista: string;
      antiguedadAnios: number;
      habilitadoVotar: boolean;
      habilitadoJurado: boolean;
      habilitadoDirectivo: boolean;
    }>;
    estudiantes: Array<{
      id: number;
      dni: string;
      nombreCompleto: string;
      carreras: string;
      cohorte: number;
      aprobadas: number;
      cursadasActivas: number;
      habilitadoVotar: boolean;
      habilitadoConsejo: boolean;
    }>;
    graduados: Array<{ id: number; dni: string; nombreCompleto: string; carreras: string }>;
    adminOperativo: Array<{ id: number; nombreCompleto: string; email: string; rol: string }>;
    dobleEstamentoNotas: Array<{ nombre: string; estamentoAsignado: string; motivo: string }>;
  } | null>(null);
  const [padronSub, setPadronSub] = useState<'DOCENTE' | 'ESTUDIANTE' | 'GRADUADO' | 'ADMIN'>('DOCENTE');

  // Consejo Institucional
  const [consejo, setConsejo] = useState<{
    canManage: boolean;
    validacionArt28: {
      totalTitulares: number;
      excedeMaximo15: boolean;
      esImpar: boolean;
      mayoriaDocente: boolean;
      sesionesEsteAnio: number;
      cumpleMinimo4Sesiones: boolean;
    };
    miembros: Array<{
      id: number;
      estamento: string;
      caracter: string;
      nombreCompleto: string;
      email: string | null;
      fechaInicio: string;
      fechaFin: string;
      faltasInjustificadasAnio: number;
      maxFaltasConsecutivas: number;
      alertaRemocionArt34: boolean;
    }>;
    sesiones: Array<{
      id: number;
      fecha: string;
      tipo: string;
      numeroActa: string | null;
      publica: boolean;
      quorumAlcanzado: boolean;
      ordenDia: string;
      resoluciones: string | null;
    }>;
  } | null>(null);
  const [nuevoMiembro, setNuevoMiembro] = useState({
    estamento: 'DOCENTE',
    caracter: 'TITULAR',
    nombreCompleto: '',
    email: '',
    fechaInicio: new Date().toISOString().slice(0, 10),
    fechaFin: `${new Date().getFullYear() + 2}-${new Date().toISOString().slice(5, 10)}`,
  });
  const [nuevaSesion, setNuevaSesion] = useState({
    fecha: new Date().toISOString().slice(0, 10),
    tipo: 'ORDINARIA',
    numeroActa: '',
    ordenDia: '',
    resoluciones: '',
  });

  // Evaluaciones Docentes (Art. 75)
  const [evaluaciones, setEvaluaciones] = useState<{
    canManage: boolean;
    evaluaciones: Array<{
      id: number;
      docenteNombre: string;
      periodoBienio: string;
      dimPedagogica: number;
      dimInstitucional: number;
      dimAdministrativa: number;
      dimActualizacion: number;
      puntajeTotal: number;
      resultado: string;
      fechaEvaluacion: string;
      observaciones: string | null;
    }>;
    docentes: Array<{ id: number; nombreCompleto: string; situacionRevista: string }>;
  } | null>(null);
  const [nuevaEval, setNuevaEval] = useState({
    docentePerfilId: '',
    periodoBienio: `${new Date().getFullYear() - 1}-${new Date().getFullYear()}`,
    dimPedagogica: '85',
    dimInstitucional: '80',
    dimAdministrativa: '90',
    dimActualizacion: '80',
    fechaEvaluacion: new Date().toISOString().slice(0, 10),
    observaciones: '',
  });

  // Concursos
  const [concursos, setConcursos] = useState<{
    canManage: boolean;
    concursos: Array<{
      id: number;
      tipo: string;
      titulo: string;
      fechaConvocatoria: string;
      fechaCierreInscripcion: string;
      plazoHoras: number;
      estado: string;
      fechaTomaPosesion: string | null;
      vencimientoOrdenMerito: string | null;
      observaciones: string | null;
    }>;
  } | null>(null);
  const [nuevoConcurso, setNuevoConcurso] = useState({
    tipo: 'HORAS_CATEDRA',
    titulo: '',
    fechaConvocatoria: new Date().toISOString().slice(0, 10),
    fechaCierreInscripcion: new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10),
    plazoHoras: '72',
    estado: 'CONVOCADO',
    fechaTomaPosesion: '',
    observaciones: '',
  });

  // Convenios
  const [convenios, setConvenios] = useState<{
    canManage: boolean;
    convenios: Array<{
      id: number;
      contraparte: string;
      tipoContraparte: string;
      objeto: string;
      fechaFirma: string;
      fechaVencimiento: string | null;
      estado: string;
      aprobadoDges: boolean;
    }>;
  } | null>(null);
  const [nuevoConvenio, setNuevoConvenio] = useState({
    contraparte: '',
    tipoContraparte: 'EMPRESA_PRODUCTIVA',
    objeto: '',
    fechaFirma: new Date().toISOString().slice(0, 10),
    fechaVencimiento: '',
    aprobadoDges: false,
  });

  // Libro Entradas y Salidas
  const [libro, setLibro] = useState<{
    canManage: boolean;
    registros: Array<{
      id: number;
      tipo: string;
      numeroRegistro: string;
      fecha: string;
      remitenteDestinatario: string;
      asunto: string;
      areaResponsable: string | null;
      estado: string;
    }>;
  } | null>(null);
  const [nuevoRegistro, setNuevoRegistro] = useState({
    tipo: 'ENTRADA',
    numeroRegistro: `E-${new Date().getFullYear()}-001`,
    fecha: new Date().toISOString().slice(0, 10),
    remitenteDestinatario: '',
    asunto: '',
    areaResponsable: 'Secretaría Administrativa',
  });

  const loadTab = useCallback(
    async (t: RomTab) => {
      setLoading(true);
      try {
        if (t === 'planta') {
          setPlantaData(await apiFetch('/api/rom/planta-funcional'));
        } else if (t === 'padrones') {
          setPadrones(await apiFetch('/api/rom/padrones'));
        } else if (t === 'consejo') {
          setConsejo(await apiFetch('/api/rom/consejo'));
        } else if (t === 'evaluaciones') {
          setEvaluaciones(await apiFetch('/api/rom/evaluaciones'));
        } else if (t === 'concursos') {
          setConcursos(await apiFetch('/api/rom/concursos'));
        } else if (t === 'convenios') {
          setConvenios(await apiFetch('/api/rom/convenios'));
        } else if (t === 'libro') {
          setLibro(await apiFetch('/api/rom/libro-entradas'));
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Error cargando módulo ROM', 'error');
      } finally {
        setLoading(false);
      }
    },
    [notify],
  );

  useEffect(() => {
    if (allowedTabs.some((t) => t.id === tab)) {
      void loadTab(tab);
    }
  }, [tab, loadTab, allowedTabs]);

  const exportPadronCsv = () => {
    if (!padrones) return;
    const rows: string[][] = [['Estamento', 'Nombre', 'DNI/Email', 'Detalle', 'Habilitado Votar']];
    if (padronSub === 'DOCENTE') {
      padrones.docentes.forEach((d) =>
        rows.push([
          'DOCENTE (53%)',
          d.nombreCompleto,
          d.email ?? '',
          `${d.situacionRevista} · ${d.antiguedadAnios} años`,
          d.habilitadoVotar ? 'SI' : 'NO',
        ]),
      );
    } else if (padronSub === 'ESTUDIANTE') {
      padrones.estudiantes.forEach((e) =>
        rows.push([
          'ESTUDIANTE (40%)',
          e.nombreCompleto,
          e.dni,
          `${e.carreras} · Aprob: ${e.aprobadas}`,
          e.habilitadoVotar ? 'SI' : 'NO',
        ]),
      );
    } else if (padronSub === 'GRADUADO') {
      padrones.graduados.forEach((g) =>
        rows.push(['GRADUADO (5%)', g.nombreCompleto, g.dni, g.carreras, 'SI']),
      );
    } else {
      padrones.adminOperativo.forEach((a) =>
        rows.push(['ADMIN/OPERATIVO (2%)', a.nombreCompleto, a.email, a.rol, 'SI']),
      );
    }
    const csv = '\uFEFF' + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `padron-${padronSub.toLowerCase()}-rom-iset820.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Encabezado */}
      <div className="siga-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
              Reglamento Orgánico Marco (ROM) · Educación Superior Chubut
            </p>
            <h2 className="font-display text-2xl font-bold text-[var(--text)]">
              Gestión Institucional ROM
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Padrones electorales ponderados (Art. 9), Consejo Institucional (Arts. 27–34), Evaluación Docente Bianual (Art. 75), Concursos, Convenios PP y Libro de Entradas/Salidas.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadTab(tab)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Actualizar
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {allowedTabs.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  tab === item.id
                    ? 'bg-[#0F2744] text-white shadow-sm dark:bg-[#0D9488]'
                    : 'border border-[var(--border)] bg-[var(--bg-subtle)]/60 text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" /> {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 0: PLANTA FUNCIONAL DOCENTE (MEC / SAE) */}
      {tab === 'planta' && plantaData && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="siga-card p-3.5">
              <p className="text-[11px] font-bold uppercase text-[var(--text-muted)]">Cátedras Activas</p>
              <p className="mt-1 font-display text-2xl font-extrabold">{plantaData.resumen.totalCatedras}</p>
            </div>
            <div className="siga-card p-3.5">
              <p className="text-[11px] font-bold uppercase text-emerald-600">Cubiertas</p>
              <p className="mt-1 font-display text-2xl font-extrabold text-emerald-600">{plantaData.resumen.cubiertas}</p>
            </div>
            <div className="siga-card p-3.5">
              <p className="text-[11px] font-bold uppercase text-amber-600">Vacantes</p>
              <p className="mt-1 font-display text-2xl font-extrabold text-amber-600">{plantaData.resumen.vacantes}</p>
            </div>
            <div className="siga-card p-3.5">
              <p className="text-[11px] font-bold uppercase text-[var(--accent)]">Con Puesto SAE</p>
              <p className="mt-1 font-display text-2xl font-extrabold">{plantaData.resumen.conPuestoSae}</p>
            </div>
            <div className="siga-card p-3.5">
              <p className="text-[11px] font-bold uppercase text-[var(--text-muted)]">Docentes en Planta</p>
              <p className="mt-1 font-display text-2xl font-extrabold">{plantaData.resumen.totalDocentes}</p>
            </div>
          </div>

          <div className="siga-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPlantaSub('catedras')}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                    plantaSub === 'catedras'
                      ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                      : 'border border-[var(--border)] text-[var(--text-muted)]'
                  }`}
                >
                  Planta por Cátedra ({plantaData.planta.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPlantaSub('docentes')}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                    plantaSub === 'docentes'
                      ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                      : 'border border-[var(--border)] text-[var(--text-muted)]'
                  }`}
                >
                  Carga Horaria por Docente ({plantaData.docentesCarga.length})
                </button>
              </div>
              <input
                type="text"
                value={plantaFilter}
                onChange={(e) => setPlantaFilter(e.target.value)}
                placeholder="Filtrar por carrera, materia, docente, sede, SAE o MEC..."
                className="w-72 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs outline-none focus:border-[#0D9488]"
              />
            </div>

            {plantaSub === 'catedras' ? (
              <div className="max-h-[480px] overflow-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 bg-[var(--bg-subtle)] uppercase text-[var(--text-muted)]">
                    <tr>
                      <th className="px-2.5 py-2">Carrera / Sede</th>
                      <th className="px-2.5 py-2">Cód. / Materia</th>
                      <th className="px-2 py-2 text-center">HC</th>
                      <th className="px-2.5 py-2">Titular (Sec. MEC)</th>
                      <th className="px-2.5 py-2">Suplente (Sec. MEC)</th>
                      <th className="px-2 py-2">Puesto SAE</th>
                      <th className="px-2 py-2">Estado / MEC / SAE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plantaData.planta
                      .filter((p) => {
                        const q = plantaFilter.trim().toLowerCase();
                        if (!q) return true;
                        return [
                          p.carrera,
                          p.sede,
                          p.codigoMinisterial ?? '',
                          p.codigoMateria ?? '',
                          p.materiaNombre,
                          p.titularNombre ?? '',
                          p.suplenteNombre ?? '',
                          p.puestoSae ?? '',
                          p.estadoCobertura ?? '',
                          p.situacionMec ?? '',
                          p.situacionSae ?? '',
                        ]
                          .join(' ')
                          .toLowerCase()
                          .includes(q);
                      })
                      .map((p) => (
                        <tr key={p.catedraId} className="border-b border-[var(--border)]/60">
                          <td className="px-2.5 py-2">
                            <div className="font-bold">{p.carrera}</div>
                            <div className="font-mono text-[10px] text-[var(--text-muted)]">
                              {p.codigoMinisterial ? `Cód.${p.codigoMinisterial} · ` : ''}{p.sede} · {p.anio}°
                            </div>
                          </td>
                          <td className="px-2.5 py-2">
                            <div className="font-semibold">{p.materiaNombre}</div>
                            <div className="font-mono text-[10px] text-[var(--text-muted)]">
                              {p.codigoMateria ?? `UC ${p.materiaNumero}`} · {p.regimen}
                            </div>
                          </td>
                          <td className="px-2 py-2 text-center font-mono font-bold">{p.hcSemanales}</td>
                          <td className="px-2.5 py-2">
                            <div>{p.titularNombre ?? <span className="text-[var(--text-muted)]">Vacante</span>}</div>
                            {p.titularSecuenciaMec && (
                              <div className="font-mono text-[10px] text-[var(--accent)]">
                                Sec. MEC: {p.titularSecuenciaMec}
                              </div>
                            )}
                          </td>
                          <td className="px-2.5 py-2">
                            <div>{p.suplenteNombre ?? '—'}</div>
                            {p.suplenteSecuenciaMec && (
                              <div className="font-mono text-[10px] text-[var(--accent)]">
                                Sec. MEC: {p.suplenteSecuenciaMec}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-2 font-mono">{p.puestoSae ?? '—'}</td>
                          <td className="px-2 py-2">
                            <div className="font-semibold">{p.estadoCobertura ?? '—'}</div>
                            {(p.situacionMec || p.situacionSae) && (
                              <div className="text-[10px] text-[var(--text-muted)]">
                                MEC: {p.situacionMec ?? '—'} · SAE: {p.situacionSae ?? '—'}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="max-h-[480px] overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                    <tr>
                      <th className="px-3 py-2">Docente</th>
                      <th className="px-3 py-2">DNI</th>
                      <th className="px-3 py-2">Situación Revista</th>
                      <th className="px-2 py-2 text-center">Mat. Tit / Sup</th>
                      <th className="px-2 py-2 text-center">HC Tit / Sup</th>
                      <th className="px-2 py-2 text-center">Total HC</th>
                      <th className="px-3 py-2">Estado Carga Horaria</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plantaData.docentesCarga
                      .filter((d) => {
                        const q = plantaFilter.trim().toLowerCase();
                        if (!q) return true;
                        return `${d.nombreCompleto} ${d.dni ?? ''} ${d.situacionRevista} ${d.estadoCargaHoraria ?? ''}`
                          .toLowerCase()
                          .includes(q);
                      })
                      .map((d) => (
                        <tr key={d.id} className="border-b border-[var(--border)]/60">
                          <td className="px-3 py-2 font-semibold">{d.nombreCompleto}</td>
                          <td className="px-3 py-2 font-mono text-[11px]">{d.dni ?? '—'}</td>
                          <td className="px-3 py-2 text-[11px]">{d.situacionRevista}</td>
                          <td className="px-2 py-2 text-center font-mono">
                            {d.matTitular} / {d.matSuplente}
                          </td>
                          <td className="px-2 py-2 text-center font-mono">
                            {d.hcTitular} / {d.hcSuplente}
                          </td>
                          <td className="px-2 py-2 text-center font-mono font-bold text-[var(--accent)]">
                            {d.totalHc}
                          </td>
                          <td className="px-3 py-2 text-[11px]">{d.estadoCargaHoraria ?? '—'}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 1: PADRONES ELECTORALES */}
      {tab === 'padrones' && padrones && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { key: 'DOCENTE' as const, label: 'Docentes (53%)', val: padrones.resumen.docentesHabilitados, total: padrones.resumen.docentesTotal },
              { key: 'ESTUDIANTE' as const, label: 'Estudiantes (40%)', val: padrones.resumen.estudiantesHabilitados, total: padrones.resumen.estudiantesTotal },
              { key: 'GRADUADO' as const, label: 'Graduados (5%)', val: padrones.resumen.graduadosTotal, total: padrones.resumen.graduadosTotal },
              { key: 'ADMIN' as const, label: 'Admin y Operativo (2%)', val: padrones.resumen.adminOperativoTotal, total: padrones.resumen.adminOperativoTotal },
            ].map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setPadronSub(c.key)}
                className={`siga-card p-4 text-left transition ${
                  padronSub === c.key ? 'ring-2 ring-[#0D9488]' : ''
                }`}
              >
                <p className="font-mono text-[11px] font-bold uppercase text-[var(--accent)]">{c.label}</p>
                <p className="mt-1 font-display text-2xl font-extrabold text-[var(--text)]">
                  {c.val} <span className="text-xs font-normal text-[var(--text-muted)]">/ {c.total}</span>
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">Habilitados ROM Art. 9</p>
              </button>
            ))}
          </div>

          {padrones.dobleEstamentoNotas.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
              <strong>Regla de doble estamento aplicada ({padrones.dobleEstamentoNotas.length}):</strong>{' '}
              {padrones.dobleEstamentoNotas.map((n) => `${n.nombre} → ${n.estamentoAsignado}`).join(' · ')}
            </div>
          )}

          <div className="siga-card p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold">
                Padrón Oficial: {padronSub}
              </h3>
              <button
                type="button"
                onClick={exportPadronCsv}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D9488] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#0F766E]"
              >
                <Download className="h-3.5 w-3.5" /> Exportar CSV
              </button>
            </div>
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                  <tr>
                    <th className="px-3 py-2">Apellido y Nombre</th>
                    <th className="px-3 py-2">{padronSub === 'DOCENTE' || padronSub === 'ADMIN' ? 'Email' : 'DNI'}</th>
                    <th className="px-3 py-2">Detalle ROM</th>
                    <th className="px-3 py-2 text-center">Voto</th>
                  </tr>
                </thead>
                <tbody>
                  {padronSub === 'DOCENTE' &&
                    padrones.docentes.map((d) => (
                      <tr key={d.id} className="border-b border-[var(--border)]/60">
                        <td className="px-3 py-2 font-semibold">{d.nombreCompleto}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">{d.email ?? '—'}</td>
                        <td className="px-3 py-2 text-[11px]">
                          {d.situacionRevista} · {d.antiguedadAnios} años
                          {d.habilitadoJurado ? ' · Jurado ✓' : ''}
                          {d.habilitadoDirectivo ? ' · Directivo ✓' : ''}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {d.habilitadoVotar ? '✓' : 'Pendiente'}
                        </td>
                      </tr>
                    ))}
                  {padronSub === 'ESTUDIANTE' &&
                    padrones.estudiantes.slice(0, 200).map((e) => (
                      <tr key={e.id} className="border-b border-[var(--border)]/60">
                        <td className="px-3 py-2 font-semibold">{e.nombreCompleto}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">{e.dni}</td>
                        <td className="px-3 py-2 text-[11px]">
                          {e.carreras} (Cohorte {e.cohorte}) · Aprob: {e.aprobadas} · Curs: {e.cursadasActivas}
                          {e.habilitadoConsejo ? ' · Consejero ✓' : ''}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {e.habilitadoVotar ? '✓' : '—'}
                        </td>
                      </tr>
                    ))}
                  {padronSub === 'GRADUADO' &&
                    padrones.graduados.map((g) => (
                      <tr key={g.id} className="border-b border-[var(--border)]/60">
                        <td className="px-3 py-2 font-semibold">{g.nombreCompleto}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">{g.dni}</td>
                        <td className="px-3 py-2 text-[11px]">{g.carreras}</td>
                        <td className="px-3 py-2 text-center">Optativo ✓</td>
                      </tr>
                    ))}
                  {padronSub === 'ADMIN' &&
                    padrones.adminOperativo.map((a) => (
                      <tr key={a.id} className="border-b border-[var(--border)]/60">
                        <td className="px-3 py-2 font-semibold">{a.nombreCompleto}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">{a.email}</td>
                        <td className="px-3 py-2 text-[11px]">{a.rol}</td>
                        <td className="px-3 py-2 text-center">✓</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CONSEJO INSTITUCIONAL */}
      {tab === 'consejo' && consejo && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="siga-card p-4">
              <p className="text-[11px] font-bold uppercase text-[var(--text-muted)]">Composición (Art. 28)</p>
              <p className="mt-1 font-display text-xl font-bold">
                {consejo.validacionArt28.totalTitulares} titulares (máx. 15, impar)
              </p>
              <p className="mt-1 text-[11px]">
                {consejo.validacionArt28.esImpar && !consejo.validacionArt28.excedeMaximo15 && consejo.validacionArt28.mayoriaDocente ? (
                  <span className="inline-flex items-center gap-1 text-emerald-600"><CheckCircle2 className="h-3.5 w-3.5" /> Cumple Art. 28</span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-600"><AlertTriangle className="h-3.5 w-3.5" /> Revisar paridad o mayoría docente</span>
                )}
              </p>
            </div>
            <div className="siga-card p-4">
              <p className="text-[11px] font-bold uppercase text-[var(--text-muted)]">Sesiones este año (Art. 34)</p>
              <p className="mt-1 font-display text-xl font-bold">
                {consejo.validacionArt28.sesionesEsteAnio} / 4 mínimas
              </p>
            </div>
            <div className="siga-card p-4">
              <p className="text-[11px] font-bold uppercase text-[var(--text-muted)]">Alertas inasistencias</p>
              <p className="mt-1 font-display text-xl font-bold">
                {consejo.miembros.filter((m) => m.alertaRemocionArt34).length} consejeros
              </p>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="siga-card p-5 space-y-3">
              <h3 className="font-display text-base font-bold">Consejeros Activos (Mandato 2 años)</h3>
              {consejo.canManage && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await apiFetch('/api/rom/consejo/miembros', {
                      method: 'POST',
                      body: JSON.stringify(nuevoMiembro),
                    });
                    setNuevoMiembro({ ...nuevoMiembro, nombreCompleto: '', email: '' });
                    notify('Consejero registrado.', 'success');
                    await loadTab('consejo');
                  }}
                  className="grid gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 p-3 sm:grid-cols-2"
                >
                  <input
                    required
                    placeholder="Apellido, Nombre"
                    value={nuevoMiembro.nombreCompleto}
                    onChange={(e) => setNuevoMiembro({ ...nuevoMiembro, nombreCompleto: e.target.value })}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                  />
                  <select
                    value={nuevoMiembro.estamento}
                    onChange={(e) => setNuevoMiembro({ ...nuevoMiembro, estamento: e.target.value })}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                  >
                    <option value="EQUIPO_DIRECTIVO">Equipo Directivo</option>
                    <option value="DOCENTE">Docente</option>
                    <option value="ESTUDIANTE">Estudiante</option>
                    <option value="GRADUADO">Graduado</option>
                    <option value="ADMIN_OPERATIVO">Admin / Operativo</option>
                  </select>
                  <select
                    value={nuevoMiembro.caracter}
                    onChange={(e) => setNuevoMiembro({ ...nuevoMiembro, caracter: e.target.value })}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                  >
                    <option value="TITULAR">Titular</option>
                    <option value="SUPLENTE">Suplente</option>
                  </select>
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-bold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" /> Agregar Consejero
                  </button>
                </form>
              )}
              <div className="space-y-2">
                {consejo.miembros.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">Sin consejeros cargados aún.</p>
                ) : (
                  consejo.miembros.map((m) => (
                    <div key={m.id} className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3 py-2 text-xs">
                      <div>
                        <p className="font-bold">{m.nombreCompleto}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {m.estamento} · {m.caracter} · Mandato {formatDateAR(m.fechaInicio)} al {formatDateAR(m.fechaFin)}
                        </p>
                      </div>
                      {consejo.canManage && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/rom/consejo/miembros/${m.id}`, { method: 'DELETE' });
                            await loadTab('consejo');
                          }}
                          className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="siga-card p-5 space-y-3">
              <h3 className="font-display text-base font-bold">Sesiones y Resoluciones (Actas Públicas)</h3>
              {consejo.canManage && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await apiFetch('/api/rom/consejo/sesiones', {
                      method: 'POST',
                      body: JSON.stringify(nuevaSesion),
                    });
                    setNuevaSesion({ ...nuevaSesion, numeroActa: '', ordenDia: '', resoluciones: '' });
                    notify('Sesión del Consejo registrada.', 'success');
                    await loadTab('consejo');
                  }}
                  className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 p-3"
                >
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="date"
                      value={nuevaSesion.fecha}
                      onChange={(e) => setNuevaSesion({ ...nuevaSesion, fecha: e.target.value })}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
                    />
                    <select
                      value={nuevaSesion.tipo}
                      onChange={(e) => setNuevaSesion({ ...nuevaSesion, tipo: e.target.value })}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
                    >
                      <option value="ORDINARIA">Ordinaria</option>
                      <option value="EXTRAORDINARIA">Extraordinaria</option>
                    </select>
                    <input
                      placeholder="Acta N°"
                      value={nuevaSesion.numeroActa}
                      onChange={(e) => setNuevaSesion({ ...nuevaSesion, numeroActa: e.target.value })}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
                    />
                  </div>
                  <input
                    required
                    placeholder="Orden del día..."
                    value={nuevaSesion.ordenDia}
                    onChange={(e) => setNuevaSesion({ ...nuevaSesion, ordenDia: e.target.value })}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                  />
                  <textarea
                    rows={2}
                    placeholder="Resoluciones y dictámenes..."
                    value={nuevaSesion.resoluciones}
                    onChange={(e) => setNuevaSesion({ ...nuevaSesion, resoluciones: e.target.value })}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white dark:bg-[#0D9488]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Registrar Sesión
                  </button>
                </form>
              )}
              <div className="space-y-2">
                {consejo.sesiones.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">Sin sesiones registradas.</p>
                ) : (
                  consejo.sesiones.map((s) => (
                    <div key={s.id} className="rounded-xl border border-[var(--border)] p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold">
                          {formatDateAR(s.fecha)} · {s.tipo} {s.numeroActa ? `(Acta ${s.numeroActa})` : ''}
                        </span>
                        {consejo.canManage && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/rom/consejo/sesiones/${s.id}`, { method: 'DELETE' });
                              await loadTab('consejo');
                            }}
                            className="text-rose-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="mt-1 text-[var(--text)]">{s.ordenDia}</p>
                      {s.resoluciones && (
                        <p className="mt-1 text-[11px] text-[var(--text-muted)]">{s.resoluciones}</p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: EVALUACIÓN DOCENTE BIANUAL (ART. 75) */}
      {tab === 'evaluaciones' && evaluaciones && (
        <div className="siga-card p-5 space-y-4">
          <div>
            <h3 className="font-display text-base font-bold">
              Evaluación y Calificación Docente Bianual (ROM Art. 75)
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              Ponderación oficial: <strong>40% Pedagógica</strong> · <strong>25% Institucional</strong> · <strong>15% Administrativa</strong> · <strong>20% Actualización Profesional</strong>.
            </p>
          </div>

          {evaluaciones.canManage && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/rom/evaluaciones', {
                  method: 'POST',
                  body: JSON.stringify({
                    ...nuevaEval,
                    docentePerfilId: Number(nuevaEval.docentePerfilId),
                    dimPedagogica: Number(nuevaEval.dimPedagogica),
                    dimInstitucional: Number(nuevaEval.dimInstitucional),
                    dimAdministrativa: Number(nuevaEval.dimAdministrativa),
                    dimActualizacion: Number(nuevaEval.dimActualizacion),
                  }),
                });
                notify('Evaluación docente Art. 75 registrada.', 'success');
                await loadTab('evaluaciones');
              }}
              className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 p-4 sm:grid-cols-3 lg:grid-cols-6"
            >
              <select
                required
                value={nuevaEval.docentePerfilId}
                onChange={(e) => setNuevaEval({ ...nuevaEval, docentePerfilId: e.target.value })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs sm:col-span-2"
              >
                <option value="">Seleccionar docente...</option>
                {evaluaciones.docentes.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nombreCompleto} ({d.situacionRevista})
                  </option>
                ))}
              </select>
              <input
                value={nuevaEval.periodoBienio}
                onChange={(e) => setNuevaEval({ ...nuevaEval, periodoBienio: e.target.value })}
                placeholder="Bienio (ej. 2025-2026)"
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              />
              <input
                type="number"
                min={0}
                max={100}
                value={nuevaEval.dimPedagogica}
                onChange={(e) => setNuevaEval({ ...nuevaEval, dimPedagogica: e.target.value })}
                placeholder="Pedagógica 40%"
                title="Dimensión Pedagógica (40%)"
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              />
              <input
                type="number"
                min={0}
                max={100}
                value={nuevaEval.dimInstitucional}
                onChange={(e) => setNuevaEval({ ...nuevaEval, dimInstitucional: e.target.value })}
                placeholder="Institucional 25%"
                title="Dimensión Institucional (25%)"
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              />
              <input
                type="number"
                min={0}
                max={100}
                value={nuevaEval.dimAdministrativa}
                onChange={(e) => setNuevaEval({ ...nuevaEval, dimAdministrativa: e.target.value })}
                placeholder="Admin 15%"
                title="Dimensión Administrativa (15%)"
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              />
              <input
                type="number"
                min={0}
                max={100}
                value={nuevaEval.dimActualizacion}
                onChange={(e) => setNuevaEval({ ...nuevaEval, dimActualizacion: e.target.value })}
                placeholder="Actualiz. 20%"
                title="Actualización Profesional (20%)"
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              />
              <input
                value={nuevaEval.observaciones}
                onChange={(e) => setNuevaEval({ ...nuevaEval, observaciones: e.target.value })}
                placeholder="Observaciones / Consulta estudiantil..."
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs sm:col-span-3"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-bold text-white sm:col-span-2"
              >
                <Award className="h-3.5 w-3.5" /> Guardar Evaluación Bianual
              </button>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="px-3 py-2">Docente</th>
                  <th className="px-3 py-2">Bienio</th>
                  <th className="px-3 py-2 text-center">Ped. 40%</th>
                  <th className="px-3 py-2 text-center">Inst. 25%</th>
                  <th className="px-3 py-2 text-center">Adm. 15%</th>
                  <th className="px-3 py-2 text-center">Act. 20%</th>
                  <th className="px-3 py-2 text-center">Total</th>
                  <th className="px-3 py-2">Resultado</th>
                </tr>
              </thead>
              <tbody>
                {evaluaciones.evaluaciones.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-[var(--text-muted)]">
                      No hay evaluaciones docentes registradas aún.
                    </td>
                  </tr>
                ) : (
                  evaluaciones.evaluaciones.map((ev) => (
                    <tr key={ev.id} className="border-b border-[var(--border)]/60">
                      <td className="px-3 py-2 font-semibold">{ev.docenteNombre}</td>
                      <td className="px-3 py-2 font-mono">{ev.periodoBienio}</td>
                      <td className="px-3 py-2 text-center font-mono">{ev.dimPedagogica}</td>
                      <td className="px-3 py-2 text-center font-mono">{ev.dimInstitucional}</td>
                      <td className="px-3 py-2 text-center font-mono">{ev.dimAdministrativa}</td>
                      <td className="px-3 py-2 text-center font-mono">{ev.dimActualizacion}</td>
                      <td className="px-3 py-2 text-center font-mono font-bold text-[var(--accent)]">
                        {ev.puntajeTotal}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            ev.resultado === 'SATISFACTORIO'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {ev.resultado}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: CONCURSOS DOCENTES */}
      {tab === 'concursos' && concursos && (
        <div className="siga-card p-5 space-y-4">
          <h3 className="font-display text-base font-bold">
            Concursos Docentes y Órdenes de Mérito (ROM Anexo Concursos · Validez 2 años)
          </h3>
          {concursos.canManage && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/rom/concursos', {
                  method: 'POST',
                  body: JSON.stringify({
                    ...nuevoConcurso,
                    plazoHoras: Number(nuevoConcurso.plazoHoras),
                    fechaTomaPosesion: nuevoConcurso.fechaTomaPosesion || null,
                  }),
                });
                setNuevoConcurso({ ...nuevoConcurso, titulo: '', observaciones: '' });
                notify('Concurso registrado.', 'success');
                await loadTab('concursos');
              }}
              className="grid gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 p-3 sm:grid-cols-4"
            >
              <select
                value={nuevoConcurso.tipo}
                onChange={(e) => setNuevoConcurso({ ...nuevoConcurso, tipo: e.target.value })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              >
                <option value="HORAS_CATEDRA">Horas Cátedra Titulares</option>
                <option value="CARGO_GESTION">Cargo Gestión / Coordinación</option>
                <option value="INTERINATO_SUPLENCIA">Interinato / Suplencia (5 días)</option>
                <option value="INCREMENTO_HORAS">Incremento de Horas (DGES)</option>
              </select>
              <input
                required
                placeholder="Título / Materia o Cargo a concursar"
                value={nuevoConcurso.titulo}
                onChange={(e) => setNuevoConcurso({ ...nuevoConcurso, titulo: e.target.value })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs sm:col-span-2"
              />
              <input
                type="number"
                min={72}
                value={nuevoConcurso.plazoHoras}
                onChange={(e) => setNuevoConcurso({ ...nuevoConcurso, plazoHoras: e.target.value })}
                placeholder="Plazo hs (mín 72)"
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              />
              <input
                type="date"
                value={nuevoConcurso.fechaConvocatoria}
                onChange={(e) => setNuevoConcurso({ ...nuevoConcurso, fechaConvocatoria: e.target.value })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              />
              <input
                type="date"
                value={nuevoConcurso.fechaCierreInscripcion}
                onChange={(e) => setNuevoConcurso({ ...nuevoConcurso, fechaCierreInscripcion: e.target.value })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              />
              <input
                type="date"
                value={nuevoConcurso.fechaTomaPosesion}
                onChange={(e) => setNuevoConcurso({ ...nuevoConcurso, fechaTomaPosesion: e.target.value })}
                title="Fecha toma de posesión (calcula vencimiento +2 años)"
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Publicar Concurso
              </button>
            </form>
          )}
          <div className="space-y-2">
            {concursos.concursos.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Sin concursos registrados.</p>
            ) : (
              concursos.concursos.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] p-3 text-xs">
                  <div>
                    <p className="font-bold">{c.titulo}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {c.tipo} · Convocatoria {formatDateAR(c.fechaConvocatoria)} · Cierre {formatDateAR(c.fechaCierreInscripcion)} ({c.plazoHoras}h)
                      {c.vencimientoOrdenMerito ? ` · Orden de mérito vigente hasta ${formatDateAR(c.vencimientoOrdenMerito)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[var(--accent)]">
                      {c.estado}
                    </span>
                    {concursos.canManage && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/rom/concursos/${c.id}`, { method: 'DELETE' });
                          await loadTab('concursos');
                        }}
                        className="text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 5: CONVENIOS PP */}
      {tab === 'convenios' && convenios && (
        <div className="siga-card p-5 space-y-4">
          <h3 className="font-display text-base font-bold">
            Acuerdos y Convenios de Prácticas Profesionalizantes (ROM Arts. 89–92)
          </h3>
          {convenios.canManage && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/rom/convenios', {
                  method: 'POST',
                  body: JSON.stringify({
                    ...nuevoConvenio,
                    fechaVencimiento: nuevoConvenio.fechaVencimiento || null,
                  }),
                });
                setNuevoConvenio({ ...nuevoConvenio, contraparte: '', objeto: '' });
                notify('Convenio registrado.', 'success');
                await loadTab('convenios');
              }}
              className="grid gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 p-3 sm:grid-cols-4"
            >
              <input
                required
                placeholder="Empresa / Institución contraparte"
                value={nuevoConvenio.contraparte}
                onChange={(e) => setNuevoConvenio({ ...nuevoConvenio, contraparte: e.target.value })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
              />
              <input
                required
                placeholder="Objeto (ej. Prácticas Profesionalizantes Logística)"
                value={nuevoConvenio.objeto}
                onChange={(e) => setNuevoConvenio({ ...nuevoConvenio, objeto: e.target.value })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs sm:col-span-2"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Registrar Convenio
              </button>
            </form>
          )}
          <div className="space-y-2">
            {convenios.convenios.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Sin convenios cargados.</p>
            ) : (
              convenios.convenios.map((cv) => (
                <div key={cv.id} className="flex items-center justify-between rounded-xl border border-[var(--border)] p-3 text-xs">
                  <div>
                    <p className="font-bold">{cv.contraparte}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {cv.objeto} · Firma: {formatDateAR(cv.fechaFirma)} · {cv.estado}
                    </p>
                  </div>
                  {convenios.canManage && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/rom/convenios/${cv.id}`, { method: 'DELETE' });
                        await loadTab('convenios');
                      }}
                      className="text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 6: LIBRO DE ENTRADAS Y SALIDAS */}
      {tab === 'libro' && libro && (
        <div className="siga-card p-5 space-y-4">
          <h3 className="font-display text-base font-bold">
            Libro de Entradas y Salidas — Secretaría Administrativa (ROM Art. 38)
          </h3>
          {libro.canManage && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/rom/libro-entradas', {
                  method: 'POST',
                  body: JSON.stringify(nuevoRegistro),
                });
                setNuevoRegistro({ ...nuevoRegistro, remitenteDestinatario: '', asunto: '' });
                notify('Movimiento registrado en el Libro de Entradas y Salidas.', 'success');
                await loadTab('libro');
              }}
              className="grid gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 p-3 sm:grid-cols-5"
            >
              <select
                value={nuevoRegistro.tipo}
                onChange={(e) => setNuevoRegistro({ ...nuevoRegistro, tipo: e.target.value })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              >
                <option value="ENTRADA">ENTRADA</option>
                <option value="SALIDA">SALIDA</option>
              </select>
              <input
                required
                placeholder="N° Registro"
                value={nuevoRegistro.numeroRegistro}
                onChange={(e) => setNuevoRegistro({ ...nuevoRegistro, numeroRegistro: e.target.value })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 font-mono text-xs"
              />
              <input
                required
                placeholder="Remitente / Destinatario"
                value={nuevoRegistro.remitenteDestinatario}
                onChange={(e) => setNuevoRegistro({ ...nuevoRegistro, remitenteDestinatario: e.target.value })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              />
              <input
                required
                placeholder="Asunto / Nota / Expediente"
                value={nuevoRegistro.asunto}
                onChange={(e) => setNuevoRegistro({ ...nuevoRegistro, asunto: e.target.value })}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-bold text-white"
              >
                <FileText className="h-3.5 w-3.5" /> Registrar
              </button>
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="px-3 py-2">Tipo</th>
                  <th className="px-3 py-2">N°</th>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Remitente / Destinatario</th>
                  <th className="px-3 py-2">Asunto</th>
                </tr>
              </thead>
              <tbody>
                {libro.registros.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-[var(--text-muted)]">
                      Sin movimientos registrados aún.
                    </td>
                  </tr>
                ) : (
                  libro.registros.map((r) => (
                    <tr key={r.id} className="border-b border-[var(--border)]/60">
                      <td className="px-3 py-2 font-mono font-bold">{r.tipo}</td>
                      <td className="px-3 py-2 font-mono">{r.numeroRegistro}</td>
                      <td className="px-3 py-2 font-mono">{formatDateAR(r.fecha)}</td>
                      <td className="px-3 py-2">{r.remitenteDestinatario}</td>
                      <td className="px-3 py-2">{r.asunto}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
