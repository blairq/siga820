import type {
  CondicionCalificacion,
  CondicionIngreso,
  EstadoInscripcionCarrera,
  EstadoMesaFinal,
  EstadoValidacionDocumento,
  InstanciaCalificacion,
  RolCatedra,
  RolUsuario,
  TipoDocumentoEstudiante,
  TipoVentana,
} from './types';

export interface DemoUsuario {
  email: string;
  nombre: string;
  rol: RolUsuario;
}

export interface DemoDocente {
  email: string;
  usuarioNombre: string;
  dni: string;
  apellido: string;
  nombre: string;
  tituloHabilitante: string;
  emailContacto: string;
  telefono: string;
  classroomCode: string;
  horarioConsulta: string;
  mostrarEmail: boolean;
  mostrarTelefono: boolean;
  mostrarClassroom: boolean;
  mostrarHorario: boolean;
}

export interface DemoEstudiante {
  emailUsuario: string | null;
  dni: string;
  apellido: string;
  nombre: string;
  emailContacto: string;
  telefono: string;
  fechaNacimiento: string;
  ciudadNacimiento: string;
  provinciaNacimiento: string;
  paisNacimiento: string;
  condicionIngreso: CondicionIngreso;
  trayectoIntroductorio: boolean;
}

export interface DemoInscripcionCarrera {
  dni: string;
  planCodigo: string;
  cohorte: number;
  estado: EstadoInscripcionCarrera;
  fechaInscripcion: string;
  fechaEgreso: string | null;
  legajoInterno: string;
}

export interface DemoCatedra {
  planCodigo: string;
  materiaNumero: number;
  cicloLectivo: number;
  cuatrimestre: string;
  comision: string;
  horario: string;
  aula: string;
  classroomCode: string;
  docentes: { email: string; rol: RolCatedra }[];
}

export interface DemoVentana {
  nombre: string;
  tipo: TipoVentana;
  planCodigo: string | null;
  fechaInicio: string;
  fechaFin: string;
  activa: boolean;
  descripcion: string;
}

export interface DemoMesaFinal {
  planCodigo: string;
  materiaNumero: number;
  cicloLectivo: number;
  llamado: string;
  fecha: string;
  hora: string;
  aula: string;
  presidenteEmail: string;
  vocal1Email: string | null;
  vocal2Email: string | null;
  libro: string;
  folio: string;
  estado: EstadoMesaFinal;
}

export interface DemoCalificacion {
  dni: string;
  planCodigo: string;
  materiaNumero: number;
  instancia: InstanciaCalificacion;
  condicion: CondicionCalificacion;
  nota: number | null;
  ausente: boolean;
  fecha: string;
  libroFolio: string | null;
  resolucionEquivalencia: string | null;
  observaciones: string | null;
}

export interface DemoDocumento {
  dni: string;
  tipo: TipoDocumentoEstudiante;
  nombreArchivo: string;
  mimeType: string;
  archivoText: string;
  estadoValidacion: EstadoValidacionDocumento;
  observacionSecretaria: string | null;
}

/**
 * Construye un PDF 1.4 mínimo y estructuralmente válido en puro Web Standards.
 */
function buildMinimalPdfBase64(title: string, bodyLine: string): {
  base64: string;
  byteLength: number;
} {
  const safe = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[()\\]/g, ' ');
  const streamText = `BT /F1 14 Tf 50 740 Td (${safe(title)}) Tj 0 -28 Td /F1 11 Tf (${safe(bodyLine)}) Tj 0 -20 Td (Documento de demostracion - Datos ficticios SIGA 820) Tj ET`;
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${streamText.length} >> stream\n${streamText}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(pdf.length);
    pdf += obj + '\n';
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  const bytes = new TextEncoder().encode(pdf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return { base64: btoa(binary), byteLength: bytes.length };
}

export function encodeDemoPdf(title: string, bodyLine: string) {
  return buildMinimalPdfBase64(title, bodyLine);
}

/* ================================================================== */
/* 5 usuarios demo (uno por cada rol institucional)                   */
/* ================================================================== */
export const DEMO_USUARIOS: DemoUsuario[] = [
  {
    email: 'estudiante.demo@isettrelew.edu.ar',
    nombre: 'Martín Patagonia (Demo Estudiante)',
    rol: 'ESTUDIANTE',
  },
  {
    email: 'docente.demo@isettrelew.edu.ar',
    nombre: 'Prof. Laura Ferreyra (Demo Docente)',
    rol: 'DOCENTE',
  },
  {
    email: 'secretaria.demo@isettrelew.edu.ar',
    nombre: 'Claudia Méndez (Demo Secretaría)',
    rol: 'SECRETARIA',
  },
  {
    email: 'admin.demo@isettrelew.edu.ar',
    nombre: 'Administrador SIGA 820 (Demo Admin)',
    rol: 'ADMIN',
  },
  {
    email: 'isfd820@chubut.edu.ar',
    nombre: 'Supervisión Ministerial DGES (Auditoría)',
    rol: 'AUDITORIA',
  },
];

/* ================================================================== */
/* 6 docentes ficticios con flags de privacidad variados              */
/* ================================================================== */
export const DEMO_DOCENTES: DemoDocente[] = [
  {
    email: 'docente.demo@isettrelew.edu.ar',
    usuarioNombre: 'Prof. Laura Ferreyra (Demo Docente)',
    dni: '98100001',
    apellido: 'Ferreyra',
    nombre: 'Laura Soledad',
    tituloHabilitante: 'Lic. en Logística y Gestión Portuaria',
    emailContacto: 'docente.demo@isettrelew.edu.ar',
    telefono: '280-400-0101',
    classroomCode: 'siga-log-2026',
    horarioConsulta: 'Martes y Jueves 18:30 a 20:00 hs (Sala Docente)',
    mostrarEmail: true,
    mostrarTelefono: false,
    mostrarClassroom: true,
    mostrarHorario: true,
  },
  {
    email: 'h.alvarez.demo@isettrelew.edu.ar',
    usuarioNombre: 'Ing. Héctor Álvarez',
    dni: '98100002',
    apellido: 'Álvarez',
    nombre: 'Héctor Ramón',
    tituloHabilitante: 'Ingeniero Industrial',
    emailContacto: 'h.alvarez.demo@isettrelew.edu.ar',
    telefono: '280-400-0102',
    classroomCode: 'siga-cal-2026',
    horarioConsulta: 'Lunes 19:00 a 20:30 hs (Laboratorio 2)',
    mostrarEmail: true,
    mostrarTelefono: true,
    mostrarClassroom: true,
    mostrarHorario: true,
  },
  {
    email: 'v.campos.demo@isettrelew.edu.ar',
    usuarioNombre: 'Prof. Valeria Campos',
    dni: '98100003',
    apellido: 'Campos',
    nombre: 'Valeria Inés',
    tituloHabilitante: 'Profesora en Matemática Aplicada',
    emailContacto: 'v.campos.demo@isettrelew.edu.ar',
    telefono: '280-400-0103',
    classroomCode: 'siga-mat-2026',
    horarioConsulta: 'Miércoles 18:00 a 19:30 hs',
    mostrarEmail: false,
    mostrarTelefono: false,
    mostrarClassroom: true,
    mostrarHorario: true,
  },
  {
    email: 'd.morales.demo@isettrelew.edu.ar',
    usuarioNombre: 'Lic. Diego Morales',
    dni: '98100004',
    apellido: 'Morales',
    nombre: 'Diego Alejandro',
    tituloHabilitante: 'Lic. en Comunicación Audiovisual',
    emailContacto: 'd.morales.demo@isettrelew.edu.ar',
    telefono: '280-400-0104',
    classroomCode: 'siga-mul-2026',
    horarioConsulta: 'Viernes 19:00 a 21:00 hs (Estudio A)',
    mostrarEmail: true,
    mostrarTelefono: false,
    mostrarClassroom: false,
    mostrarHorario: true,
  },
  {
    email: 's.paredes.demo@isettrelew.edu.ar',
    usuarioNombre: 'Dis. Sofía Paredes',
    dni: '98100005',
    apellido: 'Paredes',
    nombre: 'Sofía Belén',
    tituloHabilitante: 'Diseñadora de Indumentaria y Textil',
    emailContacto: 's.paredes.demo@isettrelew.edu.ar',
    telefono: '280-400-0105',
    classroomCode: 'siga-tex-2026',
    horarioConsulta: 'Martes 17:30 a 19:00 hs (Taller Textil)',
    mostrarEmail: false,
    mostrarTelefono: false,
    mostrarClassroom: false,
    mostrarHorario: true,
  },
  {
    email: 'r.quintana.demo@isettrelew.edu.ar',
    usuarioNombre: 'Cr. Roberto Quintana',
    dni: '98100006',
    apellido: 'Quintana',
    nombre: 'Roberto Carlos',
    tituloHabilitante: 'Contador Público Nacional',
    emailContacto: 'r.quintana.demo@isettrelew.edu.ar',
    telefono: '280-400-0106',
    classroomCode: 'siga-ges-2026',
    horarioConsulta: 'Jueves 20:00 a 21:30 hs (Aula 5)',
    mostrarEmail: true,
    mostrarTelefono: true,
    mostrarClassroom: true,
    mostrarHorario: false,
  },
];

/* ================================================================== */
/* 12 estudiantes 100% ficticios (DNIs rango 99000101–99000112)       */
/* ================================================================== */
export const DEMO_ESTUDIANTES: DemoEstudiante[] = [
  {
    emailUsuario: 'estudiante.demo@isettrelew.edu.ar',
    dni: '99000101',
    apellido: 'Patagonia',
    nombre: 'Martín Ezequiel',
    emailContacto: 'estudiante.demo@isettrelew.edu.ar',
    telefono: '280-500-0101',
    fechaNacimiento: '2001-05-14',
    ciudadNacimiento: 'Trelew',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'SECUNDARIO_COMPLETO',
    trayectoIntroductorio: true,
  },
  {
    emailUsuario: null,
    dni: '99000102',
    apellido: 'Vallejos',
    nombre: 'Camila Agostina',
    emailContacto: 'c.vallejos.demo@isettrelew.edu.ar',
    telefono: '280-500-0102',
    fechaNacimiento: '1999-11-03',
    ciudadNacimiento: 'Rawson',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'SECUNDARIO_COMPLETO',
    trayectoIntroductorio: true,
  },
  {
    emailUsuario: null,
    dni: '99000103',
    apellido: 'Galarza',
    nombre: 'Lucía Fernanda',
    emailContacto: 'l.galarza.demo@isettrelew.edu.ar',
    telefono: '280-500-0103',
    fechaNacimiento: '2002-02-22',
    ciudadNacimiento: 'Gaiman',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'SECUNDARIO_COMPLETO',
    trayectoIntroductorio: true,
  },
  {
    emailUsuario: null,
    dni: '99000104',
    apellido: 'Bautista',
    nombre: 'Federico Tomás',
    emailContacto: 'f.bautista.demo@isettrelew.edu.ar',
    telefono: '280-500-0104',
    fechaNacimiento: '1998-07-09',
    ciudadNacimiento: 'Puerto Madryn',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'ARTICULO_7',
    trayectoIntroductorio: true,
  },
  {
    emailUsuario: null,
    dni: '99000105',
    apellido: 'Ocampo',
    nombre: 'Julieta Milagros',
    emailContacto: 'j.ocampo.demo@isettrelew.edu.ar',
    telefono: '280-500-0105',
    fechaNacimiento: '2003-09-18',
    ciudadNacimiento: 'Trelew',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'SECUNDARIO_COMPLETO',
    trayectoIntroductorio: true,
  },
  {
    emailUsuario: null,
    dni: '99000106',
    apellido: 'Salinas',
    nombre: 'Matías Sebastián',
    emailContacto: 'm.salinas.demo@isettrelew.edu.ar',
    telefono: '280-500-0106',
    fechaNacimiento: '2000-03-30',
    ciudadNacimiento: 'Esquel',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'SECUNDARIO_COMPLETO',
    trayectoIntroductorio: true,
  },
  {
    emailUsuario: null,
    dni: '99000107',
    apellido: 'Riquelme',
    nombre: 'Aldana Micaela',
    emailContacto: 'a.riquelme.demo@isettrelew.edu.ar',
    telefono: '280-500-0107',
    fechaNacimiento: '2004-01-12',
    ciudadNacimiento: 'Trelew',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'ADEUDA_MATERIAS',
    trayectoIntroductorio: false,
  },
  {
    emailUsuario: null,
    dni: '99000108',
    apellido: 'Ibarra',
    nombre: 'Nicolás Agustín',
    emailContacto: 'n.ibarra.demo@isettrelew.edu.ar',
    telefono: '280-500-0108',
    fechaNacimiento: '1997-12-05',
    ciudadNacimiento: 'Comodoro Rivadavia',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'PASE',
    trayectoIntroductorio: true,
  },
  {
    emailUsuario: null,
    dni: '99000109',
    apellido: 'Zavala',
    nombre: 'Valentina Sol',
    emailContacto: 'v.zavala.demo@isettrelew.edu.ar',
    telefono: '280-500-0109',
    fechaNacimiento: '2001-08-27',
    ciudadNacimiento: 'Dolavon',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'SECUNDARIO_COMPLETO',
    trayectoIntroductorio: true,
  },
  {
    emailUsuario: null,
    dni: '99000110',
    apellido: 'Ledesma',
    nombre: 'Joaquín Eduardo',
    emailContacto: 'j.ledesma.demo@isettrelew.edu.ar',
    telefono: '280-500-0110',
    fechaNacimiento: '2002-10-11',
    ciudadNacimiento: 'Trelew',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'SECUNDARIO_COMPLETO',
    trayectoIntroductorio: true,
  },
  {
    emailUsuario: null,
    dni: '99000111',
    apellido: 'Castaño',
    nombre: 'Antonella Paz',
    emailContacto: 'a.castano.demo@isettrelew.edu.ar',
    telefono: '280-500-0111',
    fechaNacimiento: '2003-04-19',
    ciudadNacimiento: 'Rawson',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'SECUNDARIO_COMPLETO',
    trayectoIntroductorio: true,
  },
  {
    emailUsuario: null,
    dni: '99000112',
    apellido: 'Villalba',
    nombre: 'Ezequiel Darío',
    emailContacto: 'e.villalba.demo@isettrelew.edu.ar',
    telefono: '280-500-0112',
    fechaNacimiento: '1999-06-25',
    ciudadNacimiento: 'Trelew',
    provinciaNacimiento: 'Chubut',
    paisNacimiento: 'Argentina',
    condicionIngreso: 'EXTRANJERO',
    trayectoIntroductorio: true,
  },
];

/* ================================================================== */
/* Inscripciones a carrera (13 inscripciones: estudiante 99000102 es  */
/* multi-carrera: GestiónAdministrativa2019 + Calidad2017)            */
/* ================================================================== */
export const DEMO_INSCRIPCIONES_CARRERA: DemoInscripcionCarrera[] = [
  // Logística2023 (3 estudiantes, incluye demo estudiante)
  {
    dni: '99000101',
    planCodigo: 'Logística2023',
    cohorte: 2024,
    estado: 'REGULAR',
    fechaInscripcion: '2024-02-20',
    fechaEgreso: null,
    legajoInterno: 'LOG-2024-001',
  },
  {
    dni: '99000106',
    planCodigo: 'Logística2023',
    cohorte: 2025,
    estado: 'REGULAR',
    fechaInscripcion: '2025-02-18',
    fechaEgreso: null,
    legajoInterno: 'LOG-2025-006',
  },
  {
    dni: '99000110',
    planCodigo: 'Logística2023',
    cohorte: 2026,
    estado: 'REGULAR',
    fechaInscripcion: '2026-02-22',
    fechaEgreso: null,
    legajoInterno: 'LOG-2026-010',
  },
  // GestiónAdministrativa2019 (3 estudiantes, incluye multi-carrera 99000102)
  {
    dni: '99000102',
    planCodigo: 'GestiónAdministrativa2019',
    cohorte: 2024,
    estado: 'REGULAR',
    fechaInscripcion: '2024-02-21',
    fechaEgreso: null,
    legajoInterno: 'GA-2024-002',
  },
  {
    dni: '99000104',
    planCodigo: 'GestiónAdministrativa2019',
    cohorte: 2023,
    estado: 'EGRESADO',
    fechaInscripcion: '2023-02-17',
    fechaEgreso: '2025-12-10',
    legajoInterno: 'GA-2023-004',
  },
  {
    dni: '99000107',
    planCodigo: 'GestiónAdministrativa2019',
    cohorte: 2026,
    estado: 'REGULAR',
    fechaInscripcion: '2026-02-24',
    fechaEgreso: null,
    legajoInterno: 'GA-2026-007',
  },
  // Calidad2017 (3 estudiantes, incluye multi-carrera 99000102)
  {
    dni: '99000102',
    planCodigo: 'Calidad2017',
    cohorte: 2025,
    estado: 'REGULAR',
    fechaInscripcion: '2025-02-20',
    fechaEgreso: null,
    legajoInterno: 'CAL-2025-002',
  },
  {
    dni: '99000108',
    planCodigo: 'Calidad2017',
    cohorte: 2024,
    estado: 'REGULAR',
    fechaInscripcion: '2024-02-19',
    fechaEgreso: null,
    legajoInterno: 'CAL-2024-008',
  },
  {
    dni: '99000112',
    planCodigo: 'Calidad2017',
    cohorte: 2025,
    estado: 'REGULAR',
    fechaInscripcion: '2025-02-22',
    fechaEgreso: null,
    legajoInterno: 'CAL-2025-012',
  },
  // Confección2020 (2 estudiantes)
  {
    dni: '99000103',
    planCodigo: 'Confección2020',
    cohorte: 2024,
    estado: 'REGULAR',
    fechaInscripcion: '2024-02-20',
    fechaEgreso: null,
    legajoInterno: 'CON-2024-003',
  },
  {
    dni: '99000109',
    planCodigo: 'Confección2020',
    cohorte: 2025,
    estado: 'REGULAR',
    fechaInscripcion: '2025-02-25',
    fechaEgreso: null,
    legajoInterno: 'CON-2025-009',
  },
  // Multimedios2022 (2 estudiantes)
  {
    dni: '99000105',
    planCodigo: 'Multimedios2022',
    cohorte: 2024,
    estado: 'REGULAR',
    fechaInscripcion: '2024-02-18',
    fechaEgreso: null,
    legajoInterno: 'MUL-2024-005',
  },
  {
    dni: '99000111',
    planCodigo: 'Multimedios2022',
    cohorte: 2025,
    estado: 'REGULAR',
    fechaInscripcion: '2025-02-21',
    fechaEgreso: null,
    legajoInterno: 'MUL-2025-011',
  },
];

/* ================================================================== */
/* Cátedras 2026–2027 (incluye parejas pedagógicas oficiales)         */
/* ================================================================== */
export const DEMO_CATEDRAS: DemoCatedra[] = [
  // Logística2023 (UC 24 con PAREJA PEDAGÓGICA)
  {
    planCodigo: 'Logística2023',
    materiaNumero: 7,
    cicloLectivo: 2026,
    cuatrimestre: 'ANUAL',
    comision: 'A',
    horario: 'Lunes 18:30–21:30',
    aula: 'Aula 1',
    classroomCode: 'log-1-2026',
    docentes: [{ email: 'docente.demo@isettrelew.edu.ar', rol: 'TITULAR' }],
  },
  {
    planCodigo: 'Logística2023',
    materiaNumero: 11,
    cicloLectivo: 2026,
    cuatrimestre: 'ANUAL',
    comision: 'A',
    horario: 'Miércoles 18:30–21:30',
    aula: 'Aula 2',
    classroomCode: 'log-2-2026',
    docentes: [{ email: 'docente.demo@isettrelew.edu.ar', rol: 'TITULAR' }],
  },
  {
    planCodigo: 'Logística2023',
    materiaNumero: 18,
    cicloLectivo: 2026,
    cuatrimestre: 'ANUAL',
    comision: 'A',
    horario: 'Viernes 18:30–20:30',
    aula: 'Aula 2',
    classroomCode: 'log-aol-2026',
    docentes: [{ email: 'docente.demo@isettrelew.edu.ar', rol: 'TITULAR' }],
  },
  {
    planCodigo: 'Logística2023',
    materiaNumero: 24,
    cicloLectivo: 2026,
    cuatrimestre: 'ANUAL',
    comision: 'A',
    horario: 'Jueves 18:30–20:30 + Práctica de Campo',
    aula: 'Laboratorio Logístico',
    classroomCode: 'log-ppi-2026',
    docentes: [
      { email: 'docente.demo@isettrelew.edu.ar', rol: 'TITULAR' },
      { email: 'h.alvarez.demo@isettrelew.edu.ar', rol: 'PAREJA_PEDAGOGICA' },
    ],
  },
  // Calidad2017 (UC 1, 3 y 24 con PAREJA PEDAGÓGICA)
  {
    planCodigo: 'Calidad2017',
    materiaNumero: 1,
    cicloLectivo: 2026,
    cuatrimestre: 'ANUAL',
    comision: 'A',
    horario: 'Lunes 19:00–21:00',
    aula: 'Aula 4',
    classroomCode: 'cal-mat-2026',
    docentes: [
      { email: 'v.campos.demo@isettrelew.edu.ar', rol: 'TITULAR' },
      { email: 'h.alvarez.demo@isettrelew.edu.ar', rol: 'PAREJA_PEDAGOGICA' },
    ],
  },
  {
    planCodigo: 'Calidad2017',
    materiaNumero: 3,
    cicloLectivo: 2026,
    cuatrimestre: 'ANUAL',
    comision: 'A',
    horario: 'Martes 19:00–21:00',
    aula: 'Laboratorio 1',
    classroomCode: 'cal-fq-2026',
    docentes: [
      { email: 'h.alvarez.demo@isettrelew.edu.ar', rol: 'TITULAR' },
      { email: 'v.campos.demo@isettrelew.edu.ar', rol: 'PAREJA_PEDAGOGICA' },
    ],
  },
  {
    planCodigo: 'Calidad2017',
    materiaNumero: 24,
    cicloLectivo: 2026,
    cuatrimestre: 'ANUAL',
    comision: 'A',
    horario: 'Miércoles 18:30–22:00',
    aula: 'Laboratorio 2',
    classroomCode: 'cal-sgi-2026',
    docentes: [
      { email: 'h.alvarez.demo@isettrelew.edu.ar', rol: 'TITULAR' },
      { email: 'docente.demo@isettrelew.edu.ar', rol: 'PAREJA_PEDAGOGICA' },
    ],
  },
  // Confección2020
  {
    planCodigo: 'Confección2020',
    materiaNumero: 10,
    cicloLectivo: 2026,
    cuatrimestre: '2C',
    comision: 'A',
    horario: 'Martes y Jueves 17:30–19:30',
    aula: 'Taller Textil',
    classroomCode: 'tex-mol1-2026',
    docentes: [{ email: 's.paredes.demo@isettrelew.edu.ar', rol: 'TITULAR' }],
  },
  {
    planCodigo: 'Confección2020',
    materiaNumero: 16,
    cicloLectivo: 2026,
    cuatrimestre: '1C',
    comision: 'A',
    horario: 'Lunes y Miércoles 17:30–19:30',
    aula: 'Taller Textil',
    classroomCode: 'tex-mol2-2026',
    docentes: [{ email: 's.paredes.demo@isettrelew.edu.ar', rol: 'TITULAR' }],
  },
  // GestiónAdministrativa2019
  {
    planCodigo: 'GestiónAdministrativa2019',
    materiaNumero: 5,
    cicloLectivo: 2026,
    cuatrimestre: 'ANUAL',
    comision: 'A',
    horario: 'Jueves 18:30–21:30',
    aula: 'Aula 5',
    classroomCode: 'ga-cont-2026',
    docentes: [{ email: 'r.quintana.demo@isettrelew.edu.ar', rol: 'TITULAR' }],
  },
  {
    planCodigo: 'GestiónAdministrativa2019',
    materiaNumero: 13,
    cicloLectivo: 2026,
    cuatrimestre: 'ANUAL',
    comision: 'A',
    horario: 'Viernes 18:30–21:00',
    aula: 'Aula 5',
    classroomCode: 'ga-gcont-2026',
    docentes: [{ email: 'r.quintana.demo@isettrelew.edu.ar', rol: 'TITULAR' }],
  },
  // Multimedios2022
  {
    planCodigo: 'Multimedios2022',
    materiaNumero: 7,
    cicloLectivo: 2026,
    cuatrimestre: 'ANUAL',
    comision: 'A',
    horario: 'Lunes y Viernes 18:30–20:30',
    aula: 'Estudio A',
    classroomCode: 'mul-ra-2026',
    docentes: [{ email: 'd.morales.demo@isettrelew.edu.ar', rol: 'TITULAR' }],
  },
  {
    planCodigo: 'Multimedios2022',
    materiaNumero: 12,
    cicloLectivo: 2026,
    cuatrimestre: 'ANUAL',
    comision: 'A',
    horario: 'Miércoles 18:30–22:00',
    aula: 'Isla de Edición',
    classroomCode: 'mul-ema-2026',
    docentes: [{ email: 'd.morales.demo@isettrelew.edu.ar', rol: 'TITULAR' }],
  },
];

/* ================================================================== */
/* Ventanas de inscripción (ROM/RAM: nov-feb y jun-ago)               */
/* ================================================================== */
export const DEMO_VENTANAS: DemoVentana[] = [
  {
    nombre: 'Inscripción a Cursadas — Ciclo 2027 (Verano)',
    tipo: 'CURSADA',
    planCodigo: null,
    fechaInicio: '2026-11-01',
    fechaFin: '2027-03-15',
    activa: true,
    descripcion: 'Ventana institucional abierta para inscripción a unidades curriculares anuales y 1° cuatrimestre 2027.',
  },
  {
    nombre: 'Mesas de Examen Final — Turno Febrero/Marzo 2027',
    tipo: 'FINAL',
    planCodigo: null,
    fechaInicio: '2026-11-15',
    fechaFin: '2027-03-10',
    activa: true,
    descripcion: 'Inscripción a llamados ordinarios de examen final (condición Regular y Libre).',
  },
  {
    nombre: 'Preinscripción Ingresantes 2027',
    tipo: 'INGRESO',
    planCodigo: null,
    fechaInicio: '2026-11-01',
    fechaFin: '2027-02-28',
    activa: true,
    descripcion: 'Registro inicial y carga de documentación respaldatoria según RAM Res. MECH N° 640/14.',
  },
  {
    nombre: 'Inscripción a Cursadas — 2° Cuatrimestre 2026 (Cerrada)',
    tipo: 'CURSADA',
    planCodigo: null,
    fechaInicio: '2026-06-15',
    fechaFin: '2026-08-15',
    activa: false,
    descripcion: 'Ventana histórica correspondiente al segundo cuatrimestre 2026.',
  },
];

/* ================================================================== */
/* Mesas de examen final                                              */
/* ================================================================== */
export const DEMO_MESAS_FINAL: DemoMesaFinal[] = [
  {
    planCodigo: 'Logística2023',
    materiaNumero: 11,
    cicloLectivo: 2027,
    llamado: 'Febrero 2027 — 1° Llamado',
    fecha: '2027-02-18',
    hora: '18:30',
    aula: 'Aula 2',
    presidenteEmail: 'docente.demo@isettrelew.edu.ar',
    vocal1Email: 'h.alvarez.demo@isettrelew.edu.ar',
    vocal2Email: 'r.quintana.demo@isettrelew.edu.ar',
    libro: 'L-LOG-01',
    folio: '042',
    estado: 'ABIERTA',
  },
  {
    planCodigo: 'Logística2023',
    materiaNumero: 15,
    cicloLectivo: 2027,
    llamado: 'Febrero 2027 — 1° Llamado',
    fecha: '2027-02-23',
    hora: '19:00',
    aula: 'Aula 3',
    presidenteEmail: 'docente.demo@isettrelew.edu.ar',
    vocal1Email: 'r.quintana.demo@isettrelew.edu.ar',
    vocal2Email: null,
    libro: 'L-LOG-01',
    folio: '043',
    estado: 'ABIERTA',
  },
  {
    planCodigo: 'GestiónAdministrativa2019',
    materiaNumero: 13,
    cicloLectivo: 2027,
    llamado: 'Febrero 2027 — 1° Llamado',
    fecha: '2027-02-19',
    hora: '18:30',
    aula: 'Aula 5',
    presidenteEmail: 'r.quintana.demo@isettrelew.edu.ar',
    vocal1Email: 'v.campos.demo@isettrelew.edu.ar',
    vocal2Email: null,
    libro: 'L-GA-02',
    folio: '115',
    estado: 'ABIERTA',
  },
  {
    planCodigo: 'Calidad2017',
    materiaNumero: 14,
    cicloLectivo: 2027,
    llamado: 'Febrero 2027 — 1° Llamado',
    fecha: '2027-02-22',
    hora: '19:00',
    aula: 'Laboratorio 2',
    presidenteEmail: 'h.alvarez.demo@isettrelew.edu.ar',
    vocal1Email: 'docente.demo@isettrelew.edu.ar',
    vocal2Email: null,
    libro: 'L-CAL-03',
    folio: '028',
    estado: 'ABIERTA',
  },
  {
    planCodigo: 'Confección2020',
    materiaNumero: 15,
    cicloLectivo: 2027,
    llamado: 'Febrero 2027 — 1° Llamado',
    fecha: '2027-02-24',
    hora: '18:00',
    aula: 'Taller Textil',
    presidenteEmail: 's.paredes.demo@isettrelew.edu.ar',
    vocal1Email: 'h.alvarez.demo@isettrelew.edu.ar',
    vocal2Email: null,
    libro: 'L-CON-01',
    folio: '064',
    estado: 'ABIERTA',
  },
  {
    planCodigo: 'Multimedios2022',
    materiaNumero: 12,
    cicloLectivo: 2027,
    llamado: 'Febrero 2027 — 1° Llamado',
    fecha: '2027-02-25',
    hora: '19:00',
    aula: 'Estudio A',
    presidenteEmail: 'd.morales.demo@isettrelew.edu.ar',
    vocal1Email: 's.paredes.demo@isettrelew.edu.ar',
    vocal2Email: null,
    libro: 'L-MUL-02',
    folio: '089',
    estado: 'ABIERTA',
  },
];

/* ================================================================== */
/* Calificaciones append-only (incluye recursadas y reintentos)       */
/* ================================================================== */
export const DEMO_CALIFICACIONES: DemoCalificacion[] = [
  // Martín Patagonia (99000101) — Logística2023 (1° año completo aprobado + 2° en curso + reintento en UC 4)
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 1, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2024-11-28', libroFolio: 'L1/F10', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 2, instancia: 'EQUIVALENCIA', condicion: 'Equivalencia', nota: null, ausente: false, fecha: '2024-04-12', libroFolio: null, resolucionEquivalencia: 'Disp. ISET 820 N° 18/2024', observaciones: 'Equivalencia aprobada por trayectoria previa.' },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 3, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2024-11-26', libroFolio: 'L1/F12', resolucionEquivalencia: null, observaciones: null },
  // Reintento real en Análisis Matemático (UC 4): desaprobada -> ausente -> aprobada en final!
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 4, instancia: 'CURSADA', condicion: 'Desaprobada', nota: 2, ausente: false, fecha: '2024-11-29', libroFolio: 'L1/F14', resolucionEquivalencia: null, observaciones: 'Recursa por parcial integrador.' },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 4, instancia: 'CURSADA', condicion: 'Cursada', nota: 6, ausente: false, fecha: '2025-11-25', libroFolio: 'L2/F05', resolucionEquivalencia: null, observaciones: 'Regularidad obtenida en segundo cursado.' },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 4, instancia: 'FINAL', condicion: 'Ausente', nota: null, ausente: true, fecha: '2025-12-16', libroFolio: 'L2/F11', resolucionEquivalencia: null, observaciones: 'No se presentó al llamado de diciembre.' },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 4, instancia: 'FINAL', condicion: 'Final', nota: 7, ausente: false, fecha: '2026-02-20', libroFolio: 'L2/F23', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 5, instancia: 'CURSADA', condicion: 'Promocionada', nota: 7, ausente: false, fecha: '2024-11-27', libroFolio: 'L1/F15', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 6, instancia: 'FINAL', condicion: 'Final', nota: 8, ausente: false, fecha: '2024-12-18', libroFolio: 'L1/F19', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 7, instancia: 'CURSADA', condicion: 'Cursada', nota: 6, ausente: false, fecha: '2024-11-28', libroFolio: 'L1/F21', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 7, instancia: 'FINAL', condicion: 'Final', nota: 8, ausente: false, fecha: '2025-02-21', libroFolio: 'L1/F30', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 8, instancia: 'LIBRE', condicion: 'Libre', nota: 6, ausente: false, fecha: '2025-07-30', libroFolio: 'L1/F41', resolucionEquivalencia: null, observaciones: 'Mesa libre aprobada.' },
  // 2° año de Martín Patagonia
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 9, instancia: 'CURSADA', condicion: 'Cursada', nota: 5, ausente: false, fecha: '2026-11-24', libroFolio: 'L2/F40', resolucionEquivalencia: null, observaciones: 'Regularizada, pendiente final.' },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 10, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2026-11-26', libroFolio: 'L2/F41', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 11, instancia: 'CURSADA', condicion: 'Cursada', nota: 6, ausente: false, fecha: '2026-11-27', libroFolio: 'L2/F42', resolucionEquivalencia: null, observaciones: 'Habilitado para rendir final (UC 7 aprobada).' },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 14, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2026-11-25', libroFolio: 'L2/F44', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000101', planCodigo: 'Logística2023', materiaNumero: 15, instancia: 'CURSADA', condicion: 'Cursada', nota: 5, ausente: false, fecha: '2026-11-27', libroFolio: 'L2/F45', resolucionEquivalencia: null, observaciones: null },

  // Camila Vallejos (99000102) — MULTI-CARRERA: GestiónAdministrativa2019 + Calidad2017
  { dni: '99000102', planCodigo: 'GestiónAdministrativa2019', materiaNumero: 1, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2024-11-22', libroFolio: 'GA1/02', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000102', planCodigo: 'GestiónAdministrativa2019', materiaNumero: 2, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2024-11-23', libroFolio: 'GA1/03', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000102', planCodigo: 'GestiónAdministrativa2019', materiaNumero: 3, instancia: 'FINAL', condicion: 'Final', nota: 7, ausente: false, fecha: '2024-12-17', libroFolio: 'GA1/08', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000102', planCodigo: 'GestiónAdministrativa2019', materiaNumero: 4, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2024-11-25', libroFolio: 'GA1/09', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000102', planCodigo: 'GestiónAdministrativa2019', materiaNumero: 5, instancia: 'CURSADA', condicion: 'Cursada', nota: 6, ausente: false, fecha: '2024-11-28', libroFolio: 'GA1/10', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000102', planCodigo: 'GestiónAdministrativa2019', materiaNumero: 5, instancia: 'FINAL', condicion: 'Desaprobada', nota: 3, ausente: false, fecha: '2024-12-19', libroFolio: 'GA1/12', resolucionEquivalencia: null, observaciones: 'Reintento en febrero.' },
  { dni: '99000102', planCodigo: 'GestiónAdministrativa2019', materiaNumero: 5, instancia: 'FINAL', condicion: 'Final', nota: 7, ausente: false, fecha: '2025-02-24', libroFolio: 'GA1/19', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000102', planCodigo: 'GestiónAdministrativa2019', materiaNumero: 6, instancia: 'CURSADA', condicion: 'Promocionada', nota: 10, ausente: false, fecha: '2024-11-24', libroFolio: 'GA1/11', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000102', planCodigo: 'GestiónAdministrativa2019', materiaNumero: 8, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2025-11-20', libroFolio: 'GA2/04', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000102', planCodigo: 'GestiónAdministrativa2019', materiaNumero: 13, instancia: 'CURSADA', condicion: 'Cursada', nota: 6, ausente: false, fecha: '2025-11-27', libroFolio: 'GA2/09', resolucionEquivalencia: null, observaciones: null },
  // Segunda carrera de Camila (Calidad2017) con equivalencias de tronco común
  { dni: '99000102', planCodigo: 'Calidad2017', materiaNumero: 1, instancia: 'EQUIVALENCIA', condicion: 'Equivalencia', nota: null, ausente: false, fecha: '2025-04-10', libroFolio: null, resolucionEquivalencia: 'Disp. ISET 820 N° 07/2025', observaciones: 'Homologada desde Gestión Administrativa.' },
  { dni: '99000102', planCodigo: 'Calidad2017', materiaNumero: 5, instancia: 'EQUIVALENCIA', condicion: 'Equivalencia', nota: null, ausente: false, fecha: '2025-04-10', libroFolio: null, resolucionEquivalencia: 'Disp. ISET 820 N° 07/2025', observaciones: null },
  { dni: '99000102', planCodigo: 'Calidad2017', materiaNumero: 8, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2025-11-26', libroFolio: 'CAL1/18', resolucionEquivalencia: null, observaciones: null },

  // Lucía Galarza (99000103) — Confección2020
  { dni: '99000103', planCodigo: 'Confección2020', materiaNumero: 1, instancia: 'CURSADA', condicion: 'Promocionada', nota: 7, ausente: false, fecha: '2024-11-21', libroFolio: 'CON1/01', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000103', planCodigo: 'Confección2020', materiaNumero: 3, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2024-06-28', libroFolio: 'CON1/02', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000103', planCodigo: 'Confección2020', materiaNumero: 7, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2024-11-26', libroFolio: 'CON1/05', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000103', planCodigo: 'Confección2020', materiaNumero: 8, instancia: 'FINAL', condicion: 'Final', nota: 7, ausente: false, fecha: '2024-12-18', libroFolio: 'CON1/09', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000103', planCodigo: 'Confección2020', materiaNumero: 9, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2024-11-29', libroFolio: 'CON1/07', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000103', planCodigo: 'Confección2020', materiaNumero: 10, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2024-11-30', libroFolio: 'CON1/08', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000103', planCodigo: 'Confección2020', materiaNumero: 15, instancia: 'CURSADA', condicion: 'Cursada', nota: 6, ausente: false, fecha: '2025-11-28', libroFolio: 'CON2/04', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000103', planCodigo: 'Confección2020', materiaNumero: 16, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2025-07-04', libroFolio: 'CON2/05', resolucionEquivalencia: null, observaciones: null },

  // Federico Bautista (99000104) — Egresado de GestiónAdministrativa2019 (muestra parcial representativa + 22 UC aprobadas)
  ...Array.from({ length: 22 }, (_, i) => ({
    dni: '99000104',
    planCodigo: 'GestiónAdministrativa2019',
    materiaNumero: i + 1,
    instancia: (i % 5 === 0 ? 'FINAL' : 'CURSADA') as InstanciaCalificacion,
    condicion: (i % 5 === 0 ? 'Final' : 'Promocionada') as CondicionCalificacion,
    nota: [8, 7, 9, 8, 10, 7, 8, 9, 7, 8][i % 10],
    ausente: false,
    fecha: i < 6 ? '2023-12-15' : i < 14 ? '2024-12-14' : '2025-12-10',
    libroFolio: `GA-EG/${String(i + 1).padStart(2, '0')}`,
    resolucionEquivalencia: null,
    observaciones: null,
  })),

  // Julieta Ocampo (99000105) — Multimedios2022
  { dni: '99000105', planCodigo: 'Multimedios2022', materiaNumero: 1, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2024-11-26', libroFolio: 'MUL1/01', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000105', planCodigo: 'Multimedios2022', materiaNumero: 4, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2024-11-27', libroFolio: 'MUL1/04', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000105', planCodigo: 'Multimedios2022', materiaNumero: 6, instancia: 'FINAL', condicion: 'Final', nota: 7, ausente: false, fecha: '2024-12-19', libroFolio: 'MUL1/09', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000105', planCodigo: 'Multimedios2022', materiaNumero: 7, instancia: 'CURSADA', condicion: 'Promocionada', nota: 10, ausente: false, fecha: '2024-11-28', libroFolio: 'MUL1/10', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000105', planCodigo: 'Multimedios2022', materiaNumero: 12, instancia: 'CURSADA', condicion: 'Cursada', nota: 6, ausente: false, fecha: '2025-11-27', libroFolio: 'MUL2/05', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000105', planCodigo: 'Multimedios2022', materiaNumero: 15, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2026-11-25', libroFolio: 'MUL3/01', resolucionEquivalencia: null, observaciones: 'UC 15 incluida correctamente (corrigiendo omisión del Excel).' },

  // Matías Salinas (99000106) — Logística2023
  { dni: '99000106', planCodigo: 'Logística2023', materiaNumero: 1, instancia: 'CURSADA', condicion: 'Promocionada', nota: 7, ausente: false, fecha: '2025-11-25', libroFolio: 'LOG2/01', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000106', planCodigo: 'Logística2023', materiaNumero: 2, instancia: 'CURSADA', condicion: 'Desaprobada', nota: 3, ausente: false, fecha: '2025-11-26', libroFolio: 'LOG2/02', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000106', planCodigo: 'Logística2023', materiaNumero: 4, instancia: 'CURSADA', condicion: 'Cursada', nota: 5, ausente: false, fecha: '2025-11-27', libroFolio: 'LOG2/04', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000106', planCodigo: 'Logística2023', materiaNumero: 7, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2025-11-28', libroFolio: 'LOG2/07', resolucionEquivalencia: null, observaciones: null },

  // Nicolás Ibarra (99000108) — Calidad2017
  { dni: '99000108', planCodigo: 'Calidad2017', materiaNumero: 1, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2024-11-22', libroFolio: 'CAL1/01', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000108', planCodigo: 'Calidad2017', materiaNumero: 3, instancia: 'FINAL', condicion: 'Final', nota: 7, ausente: false, fecha: '2024-12-16', libroFolio: 'CAL1/03', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000108', planCodigo: 'Calidad2017', materiaNumero: 4, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2024-11-25', libroFolio: 'CAL1/04', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000108', planCodigo: 'Calidad2017', materiaNumero: 5, instancia: 'CURSADA', condicion: 'Promocionada', nota: 7, ausente: false, fecha: '2024-11-26', libroFolio: 'CAL1/05', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000108', planCodigo: 'Calidad2017', materiaNumero: 7, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2024-11-27', libroFolio: 'CAL1/07', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000108', planCodigo: 'Calidad2017', materiaNumero: 8, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2024-11-28', libroFolio: 'CAL1/08', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000108', planCodigo: 'Calidad2017', materiaNumero: 14, instancia: 'CURSADA', condicion: 'Cursada', nota: 6, ausente: false, fecha: '2025-11-29', libroFolio: 'CAL2/04', resolucionEquivalencia: null, observaciones: null },

  // Valentina Zavala (99000109) — Confección2020
  { dni: '99000109', planCodigo: 'Confección2020', materiaNumero: 1, instancia: 'CURSADA', condicion: 'Promocionada', nota: 7, ausente: false, fecha: '2025-11-24', libroFolio: 'CON2/11', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000109', planCodigo: 'Confección2020', materiaNumero: 2, instancia: 'FINAL', condicion: 'Final', nota: 8, ausente: false, fecha: '2025-12-15', libroFolio: 'CON2/12', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000109', planCodigo: 'Confección2020', materiaNumero: 10, instancia: 'CURSADA', condicion: 'Cursada', nota: 5, ausente: false, fecha: '2025-11-28', libroFolio: 'CON2/15', resolucionEquivalencia: null, observaciones: null },

  // Antonella Castaño (99000111) — Multimedios2022
  { dni: '99000111', planCodigo: 'Multimedios2022', materiaNumero: 1, instancia: 'CURSADA', condicion: 'Promocionada', nota: 8, ausente: false, fecha: '2025-11-22', libroFolio: 'MUL2/11', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000111', planCodigo: 'Multimedios2022', materiaNumero: 2, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2025-11-24', libroFolio: 'MUL2/12', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000111', planCodigo: 'Multimedios2022', materiaNumero: 7, instancia: 'CURSADA', condicion: 'Desaprobada', nota: 3, ausente: false, fecha: '2025-11-28', libroFolio: 'MUL2/15', resolucionEquivalencia: null, observaciones: 'Recursa Realización Audiovisual.' },

  // Ezequiel Villalba (99000112) — Calidad2017
  { dni: '99000112', planCodigo: 'Calidad2017', materiaNumero: 2, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2025-11-25', libroFolio: 'CAL2/20', resolucionEquivalencia: null, observaciones: null },
  { dni: '99000112', planCodigo: 'Calidad2017', materiaNumero: 6, instancia: 'CURSADA', condicion: 'Promocionada', nota: 7, ausente: false, fecha: '2025-11-27', libroFolio: 'CAL2/21', resolucionEquivalencia: null, observaciones: null },
];

/* ================================================================== */
/* 2 documentos PDF de muestra (storage_mode = D1)                    */
/* ================================================================== */
export const DEMO_DOCUMENTOS: DemoDocumento[] = [
  {
    dni: '99000101',
    tipo: 'TITULO_SECUNDARIO',
    nombreArchivo: 'titulo-secundario-demo-martin.pdf',
    mimeType: 'application/pdf',
    archivoText: 'Constancia de Titulo Secundario completo (Demo ISET 820)',
    estadoValidacion: 'APROBADO',
    observacionSecretaria: 'Documentación verificada en legajo digital.',
  },
  {
    dni: '99000107',
    tipo: 'CONSTANCIA_ADEUDO',
    nombreArchivo: 'constancia-materias-adeudadas-demo.pdf',
    mimeType: 'application/pdf',
    archivoText: 'Constancia provisoria de materias adeudadas (Pendiente de revision)',
    estadoValidacion: 'PENDIENTE',
    observacionSecretaria: null,
  },
];
