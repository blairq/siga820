export type RolUsuario = 'ESTUDIANTE' | 'DOCENTE' | 'SECRETARIA' | 'ADMIN' | 'AUDITORIA';

export interface AuthUser {
  id: number;
  userId?: number;
  email: string;
  nombre: string;
  rol: RolUsuario;
  roles?: RolUsuario[];
  readOnly?: boolean;
  permisos?: string[];
  planesCoordinados?: Array<{ planId: number; planCodigo: string; planNombre: string }>;
}

export function hasPermission(user: AuthUser | null | undefined, permiso: string): boolean {
  if (!user) return false;
  if (Array.isArray(user.permisos)) {
    return user.permisos.includes(permiso);
  }
  return user.rol === 'ADMIN';
}

export interface DemoUser {
  id?: number;
  email: string;
  nombre: string;
  rol: RolUsuario;
}

export interface PlanResumen {
  id: number;
  codigo: string;
  nombre: string;
  nombreCorto: string;
  normativa: string;
  anioInicio: number;
  vigente: boolean;
  estado: 'VIGENTE' | 'HISTORICO';
  totalUC: number;
  totalHC: number | null;
  totalHR: number | null;
  tieneParejaPedagogica: boolean;
  tieneTripleEje: boolean;
  imagenPortada: string | null;
  notaInstitucional: string | null;
}

export interface CorrelatividadDetalle {
  id?: number;
  tipo: string;
  requiereMateriaId?: number | null;
  requiereMateriaNumero?: number | null;
  requiereAnio?: number | null;
}

export interface PlanDetalle extends PlanResumen {
  materias: Array<{
    id: number;
    numero: number;
    anio: number;
    regimen: string;
    campo: string;
    nombre: string;
    hcSemanales: number;
    hcTotales: number;
    cantidadDocentes: number;
    parejaPedagogica: boolean;
    notaAuditoria: string | null;
    correlatividades: CorrelatividadDetalle[];
  }>;
}

export interface DocenteFiltrado {
  id: number;
  nombre: string;
  apellido: string;
  nombreCompleto: string;
  tituloHabilitante: string | null;
  rolEnCatedra: string;
  email: string | null;
  telefono: string | null;
  classroomCode: string | null;
  horarioConsulta: string | null;
  privacidad?: {
    mostrarEmail: boolean;
    mostrarTelefono: boolean;
    mostrarClassroom: boolean;
    mostrarHorario: boolean;
  };
}

export interface CalificacionHistorial {
  id: number;
  instancia: string;
  condicion: string;
  nota: number | null;
  ausente: boolean;
  fecha: string | null;
  libroFolio?: string | null;
  resolucionEquivalencia?: string | null;
  observaciones?: string | null;
  origen?: string;
  createdAt?: string;
}

export interface FaltanteCorrelatividad {
  tipo: string;
  motivo: string;
  materiaNumero?: number;
  materiaNombre?: string;
  anio?: number;
}

export interface MateriaEvaluada {
  numero: number;
  nombre: string;
  anio: number;
  regimen: string;
  horasCatedra?: number;
  hcTotales?: number | null;
  campo?: string | null;
  materiaId: number | null;
  parejaPedagogica: boolean;
  estado: 'APROBADA' | 'REGULAR' | 'DESAPROBADA' | 'PENDIENTE';
  notaFinal: number | null;
  condicionActual?: string | null;
  fechaUltima?: string | null;
  cursar: {
    habilitada: boolean;
    faltantes: FaltanteCorrelatividad[];
  };
  final: {
    habilitada: boolean;
    faltantes: FaltanteCorrelatividad[];
  };
  catedra: {
    id: number;
    cicloLectivo: number;
    cuatrimestre: string;
    comision: string;
    horario: string | null;
    aula: string | null;
    inscripto: boolean;
    inscripcionCursadaId?: number | null;
    parejaPedagogica: boolean;
    docentes: DocenteFiltrado[];
  } | null;
  docentes: DocenteFiltrado[];
  historial: CalificacionHistorial[];
}

export interface PromedioResultado {
  promedio: number | null;
  promedioTexto: string | null;
  promedioEnLetras: string | null;
  materiasAprobadas: number;
  materiasComputables: number;
  equivalencias: number;
  incluirEquivalencias: boolean;
}

export interface ConstanciaApiResponse {
  tipo: 'OFICIAL' | 'PROVISORIA';
  fechaEmision: string;
  firmantes?: {
    director: { cargo: string; nombre: string | null };
    secretarioAdministrativo: { cargo: string; nombre: string | null };
  };
  estudiante: {
    id: number;
    dni: string;
    apellido: string;
    nombre: string;
    nombreCompleto: string;
  };
  plan: {
    codigo: string;
    nombre: string;
    normativa: string;
    totalUC: number;
    cohorte: number;
    estado: string;
  };
  materiasAprobadas: Array<{
    numero: number;
    nombre: string;
    condicion: string;
    nota: number | null;
    fecha: string | null;
    resolucionEquivalencia?: string | null;
  }>;
  promedio: PromedioResultado;
  textoLegal: {
    titulo: string;
    encabezadoInstitucional: string;
    cuerpoLegal: string;
    pieDePagina: string;
    promedio: PromedioResultado;
    fechaEmisionTexto: string;
  };
}

export interface DocumentoRow {
  id: number;
  estudiante_id: number;
  estudiante_dni?: string;
  estudiante_apellido?: string;
  estudiante_nombre?: string;
  tipo: string;
  nombre_archivo: string;
  mime_type: string;
  tamano_bytes: number;
  storage_mode: string;
  estado_validacion: 'PENDIENTE' | 'APROBADO' | 'RECHAZADO' | 'OBSERVADO';
  observacion_secretaria: string | null;
  revisado_por: number | null;
  revisado_at: string | null;
  created_at: string;
}

export interface ApiError extends Error {
  status: number;
  data?: unknown;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, {
    credentials: 'include',
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const err = new Error(
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Error HTTP ${res.status}`,
    ) as ApiError;
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data as T;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDni(dni: string): string {
  const digits = String(dni || '').replace(/\D/g, '');
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function formatDateAR(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return iso;
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo PDF.'));
    reader.readAsDataURL(file);
  });
}

export const ROL_LABELS: Record<RolUsuario, string> = {
  ESTUDIANTE: 'Estudiante',
  DOCENTE: 'Docente',
  SECRETARIA: 'Secretaría',
  ADMIN: 'Administrador',
  AUDITORIA: 'Auditoría Ministerial',
};

export const DOC_TYPE_LABELS: Record<string, string> = {
  DNI_FRENTE: 'DNI (Frente)',
  DNI_DORSO: 'DNI (Dorso)',
  TITULO_SECUNDARIO: 'Título Secundario / Analítico',
  CONSTANCIA_ADEUDO: 'Constancia (Adeuda Materias)',
  PARTIDA_NACIMIENTO: 'Partida de Nacimiento',
  CERTIFICADO_MEDICO: 'Certificado Aptitud Psicofísica',
  ARTICULO_7: 'Acreditación Art. 7° (> 25 años)',
  PASE: 'Solicitud de Pase / Equivalencia',
  OTRO: 'Otro Documento',
};

export async function apiUploadFormData<T>(
  url: string,
  formData: FormData,
  method: 'POST' | 'PUT' = 'POST',
): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'include',
    body: formData,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || `Error HTTP ${res.status}` };
  }
  if (!res.ok) {
    const err = new Error(
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Error HTTP ${res.status}`,
    ) as ApiError;
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data as T;
}

export type TipoRecursoDoc = 'PDF' | 'VIDEO' | 'YOUTUBE' | 'ENLACE' | 'ARCHIVO';

export interface ProgramaMateriaRow {
  id: number;
  planId: number;
  planCodigo: string;
  planNombre: string;
  materiaId: number;
  materiaNumero: number;
  materiaNombre: string;
  materiaAnio: number;
  cicloLectivo: number;
  titulo: string;
  descripcion: string | null;
  vigente?: boolean;
  tipoRecurso: 'ARCHIVO' | 'URL';
  nombreArchivo: string | null;
  mimeType: string | null;
  tamanoBytes: number;
  storageMode: 'D1' | 'R2' | 'URL';
  urlExterna: string | null;
  archivoUrl: string;
  subidoPorNombre?: string | null;
  createdAt: string;
}

export interface CatedraDocumentoRow {
  id: number;
  catedraId?: number;
  titulo: string;
  descripcion: string | null;
  unidadTema: string | null;
  tipoRecurso: TipoRecursoDoc;
  nombreArchivo: string | null;
  mimeType: string | null;
  tamanoBytes: number;
  storageMode: 'D1' | 'R2' | 'URL';
  urlExterna: string | null;
  youtubeId: string | null;
  archivoUrl: string;
  orden?: number;
  visible?: boolean;
  subidoPorNombre?: string | null;
  createdAt: string;
}

export interface DocumentoPortalRow {
  id: number;
  ambito?: 'INSTITUCIONAL' | 'ACADEMICA';
  categoria: string;
  titulo: string;
  descripcion: string | null;
  planId: number | null;
  planCodigo: string | null;
  planNombre: string | null;
  tipoRecurso: TipoRecursoDoc;
  nombreArchivo: string | null;
  mimeType: string | null;
  tamanoBytes: number;
  storageMode: 'D1' | 'R2' | 'URL';
  urlExterna: string | null;
  youtubeId: string | null;
  archivoUrl: string;
  destacado: boolean;
  visible?: boolean;
  subidoPorNombre?: string | null;
  createdAt: string;
}

export type TipoEventoCalendario =
  | 'FERIADO'
  | 'INICIO_FIN'
  | 'EXAMEN'
  | 'INSCRIPCION'
  | 'INSTITUCIONAL'
  | 'ACADEMICO'
  | 'RECESO';

export interface CalendarioEventoRow {
  id: number;
  titulo: string;
  descripcion: string | null;
  tipo: TipoEventoCalendario;
  fechaInicio: string;
  fechaFin: string;
  horaInicio: string | null;
  horaFin: string | null;
  todoElDia: boolean;
  planId?: number | null;
  planCodigo?: string | null;
  planNombre: string | null;
  visible?: boolean;
  createdAt?: string;
}

export interface HorarioSemanalItem {
  catedraId: number;
  materiaNumero: number;
  materiaNombre: string;
  materiaAnio: number;
  planCodigo: string;
  planNombre: string;
  comision: string;
  cicloLectivo: number;
  diaSemana: number;
  diaNombre: string;
  horaInicio: string;
  horaFin: string;
  aula: string | null;
  observacion: string | null;
  docentes: string | null;
}

export const EVENTO_TIPO_LABELS: Record<TipoEventoCalendario, string> = {
  FERIADO: 'Feriado',
  INICIO_FIN: 'Inicio / Fin de cursada',
  EXAMEN: 'Mesas de examen',
  INSCRIPCION: 'Inscripción',
  INSTITUCIONAL: 'Institucional',
  ACADEMICO: 'Académico',
  RECESO: 'Receso',
};

/**
 * Formatea un nombre de aula sin duplicar el prefijo "Aula " (evita "Aula Aula 2" o "Aula Laboratorio 2").
 */
export function formatAula(aula: string | null | undefined, fallback = 'Aula a confirmar'): string {
  const clean = (aula ?? '').trim();
  if (!clean) return fallback;
  if (/^(aula|laboratorio|lab\.|taller|sal[oó]n|auditorio|sum)\b/i.test(clean)) {
    return clean;
  }
  return `Aula ${clean}`;
}
