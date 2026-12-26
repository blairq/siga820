import { type ReactNode, useState } from 'react';
import { ArrowUpRight, LayoutGrid, Maximize2, Table2 } from 'lucide-react';
import { navigateHash } from '../lib/hash-router';

const KNOWN_SIGA_ROUTE_PREFIXES = [
  '/mapa',
  '/inscripciones',
  '/calendario_academico',
  '/calendario',
  '/documentacion',
  '/doc_institucional',
  '/doc_academica',
  '/legajo',
  '/constancia',
  '/mis-catedras',
  '/privacidad',
  '/estudiantes',
  '/validar-pdfs',
  '/mesas',
  '/planes',
  '/catedras',
  '/programas',
  '/resumen',
  '/usuarios',
  '/rbac',
  '/seed',
  '/backups',
  '/setup',
  '/avanzado',
  '/configuracion',
  '/mcp',
  '/organigrama',
  '/asistente',
  '/auditoria',
];

const ROUTE_LABELS: Record<string, string> = {
  '/mapa': 'Mapa de Correlatividades',
  '/inscripciones': 'Inscripciones',
  '/calendario': 'Mi Calendario',
  '/calendario_academico': 'Calendario Académico',
  '/documentacion': 'Documentación',
  '/doc_institucional': 'Doc. Institucional',
  '/doc_academica': 'Doc. Académica',
  '/legajo': 'Mi Legajo Digital',
  '/constancia': 'Constancias',
  '/mis-catedras': 'Mis Cátedras',
  '/privacidad': 'Mi Privacidad',
  '/estudiantes': 'Bedelía / Estudiantes',
  '/validar-pdfs': 'Validación de Legajos',
  '/mesas': 'Mesas de Examen Final',
  '/planes': 'Planes de Estudio DCI',
  '/catedras': 'Cátedras',
  '/catedras/calendario': 'Calendario Maestro',
  '/catedras/aulas': 'Aulas y Edificios 3D',
  '/catedras/roles': 'Roles de Cátedra',
  '/programas': 'Programas de Materias',
  '/resumen': 'Resumen Institucional',
  '/usuarios': 'Usuarios y Permisos',
  '/rbac': 'Matriz RBAC',
  '/seed': 'Seed Data / Importador',
  '/backups': 'Respaldos',
  '/setup': 'Google Drive / Setup',
  '/avanzado': 'Opciones Avanzadas',
  '/configuracion': 'Configuración del Sistema',
  '/mcp': 'MCP / Antigravity',
  '/organigrama': 'Organigrama',
  '/asistente': 'Asistente AI',
  '/auditoria': 'Auditoría',
};

function isInternalSigaRoute(raw: string): string | null {
  const cleaned = raw.trim().replace(/^#/, '');
  if (!cleaned.startsWith('/')) return null;
  const matched = KNOWN_SIGA_ROUTE_PREFIXES.some(
    (prefix) => cleaned === prefix || cleaned.startsWith(`${prefix}/`),
  );
  return matched ? cleaned : null;
}

interface MarkdownProps {
  text: string;
  compact?: boolean;
  onNavigateRoute?: (route: string) => void;
  onRequestExpand?: () => void;
}

function InternalRouteChip({
  route,
  label,
  onNavigate,
}: {
  route: string;
  label?: string;
  onNavigate?: (route: string) => void;
}) {
  const text = label || ROUTE_LABELS[route] || route;
  return (
    <button
      type="button"
      onClick={() => {
        if (onNavigate) onNavigate(route);
        else navigateHash(route);
      }}
      title={`Ir a #${route}`}
      className="mx-0.5 inline-flex items-center gap-0.5 rounded-md border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-1.5 py-0.5 align-baseline text-[13px] font-bold text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white"
    >
      <span>{text}</span>
      <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
    </button>
  );
}

/** Renderiza negritas, cursivas, código inline, enlaces Markdown y rutas SIGA (/mesas, (/mesas), `/mesas`) como botones clicables. */
function renderInline(text: string, onNavigate?: (route: string) => void): ReactNode[] {
  const tokens: ReactNode[] = [];
  // Detecta: [label](url) | **bold** | `code` | *italic* | (/ruta) o (#/ruta) | /ruta suelta
  const regex =
    /(\[[^\]\n]+\]\((?:https?:\/\/|\/|#\/)[^)\s]+\)|\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*|\(#?\/[a-z0-9_/-]+\)|(?<![a-zA-Z0-9_/:])#?\/(?:mapa|inscripciones|calendario_academico|calendario|documentacion|doc_institucional|doc_academica|legajo|constancia|mis-catedras|privacidad|estudiantes|validar-pdfs|mesas|planes|catedras|programas|resumen|usuarios|rbac|seed|backups|setup|avanzado|configuracion|mcp|organigrama|asistente|auditoria)(?:\/[a-z0-9_-]+)*)/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];

    if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const [, label, href] = linkMatch;
        const internal = isInternalSigaRoute(href);
        if (internal) {
          tokens.push(
            <InternalRouteChip
              key={key++}
              route={internal}
              label={label}
              onNavigate={onNavigate}
            />,
          );
        } else {
          const isExternal = /^https?:\/\//i.test(href);
          tokens.push(
            <a
              key={key++}
              href={href}
              target={isExternal ? '_blank' : undefined}
              rel={isExternal ? 'noreferrer' : undefined}
              className="font-semibold text-[var(--accent)] underline underline-offset-2 hover:opacity-80"
            >
              {label}
            </a>,
          );
        }
      } else {
        tokens.push(token);
      }
    } else if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(
        <strong key={key++} className="font-bold text-[var(--text)]">
          {renderInline(token.slice(2, -2), onNavigate)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const inner = token.slice(1, -1).trim();
      const internal = isInternalSigaRoute(inner);
      if (internal) {
        tokens.push(<InternalRouteChip key={key++} route={internal} onNavigate={onNavigate} />);
      } else {
        tokens.push(
          <code
            key={key++}
            className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--accent)]"
          >
            {inner}
          </code>,
        );
      }
    } else if (token.startsWith('*') && token.endsWith('*')) {
      tokens.push(
        <em key={key++} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith('(') && token.endsWith(')')) {
      const inner = token.slice(1, -1);
      const internal = isInternalSigaRoute(inner);
      if (internal) {
        tokens.push(<InternalRouteChip key={key++} route={internal} onNavigate={onNavigate} />);
      } else {
        tokens.push(token);
      }
    } else {
      const internal = isInternalSigaRoute(token);
      if (internal) {
        tokens.push(<InternalRouteChip key={key++} route={internal} onNavigate={onNavigate} />);
      } else {
        tokens.push(token);
      }
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }
  return tokens;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function ResponsiveMarkdownTable({
  headers,
  rows,
  compact,
  onNavigate,
  onRequestExpand,
}: {
  headers: string[];
  rows: string[][];
  compact?: boolean;
  onNavigate?: (route: string) => void;
  onRequestExpand?: () => void;
}) {
  // En ventana compacta con >= 3 columnas, arrancar en vista Tarjetas (súper legible sin scroll horizontal)
  const [viewMode, setViewMode] = useState<'cards' | 'table'>(
    compact && headers.length >= 3 ? 'cards' : 'table',
  );

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
      {/* Barra de control de tabla */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-subtle)]/75 px-3 py-1.5 text-[11px]">
        <span className="font-bold text-[var(--text-muted)]">
          {rows.length} {rows.length === 1 ? 'registro' : 'registros'} · {headers.length} columnas
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-bold transition ${
              viewMode === 'cards'
                ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <LayoutGrid className="h-3 w-3" /> Tarjetas
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-bold transition ${
              viewMode === 'table'
                ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <Table2 className="h-3 w-3" /> Tabla
          </button>
          {compact && onRequestExpand && (
            <button
              type="button"
              onClick={onRequestExpand}
              title="Ver listado en modal amplio"
              className="ml-1 inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 font-bold text-[var(--accent)] hover:border-[var(--accent)]"
            >
              <Maximize2 className="h-3 w-3" /> Agrandar
            </button>
          )}
        </div>
      </div>

      {viewMode === 'cards' ? (
        <div className="divide-y divide-[var(--border)]">
          {rows.map((r, rIdx) => (
            <div key={rIdx} className="space-y-1 p-3 text-xs">
              <p className="font-display text-sm font-bold text-[#0F2744] dark:text-teal-200">
                {renderInline(r[0] ?? `Ítem ${rIdx + 1}`, onNavigate)}
              </p>
              <div className="grid grid-cols-1 gap-1 pt-0.5">
                {headers.slice(1).map((h, hIdx) => {
                  const val = r[hIdx + 1] ?? '';
                  if (!val) return null;
                  return (
                    <div key={hIdx} className="flex flex-wrap items-baseline gap-x-1.5 text-xs">
                      <span className="font-semibold text-[var(--text-muted)]">{h}:</span>
                      <span className="text-[var(--text)]">{renderInline(val, onNavigate)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="bg-[#0F2744] text-white">
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="whitespace-nowrap px-3 py-2 font-bold">
                    {renderInline(h, onNavigate)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.map((r, rIdx) => (
                <tr
                  key={rIdx}
                  className={rIdx % 2 === 1 ? 'bg-[var(--bg-subtle)]/55' : 'bg-[var(--surface)]'}
                >
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="min-w-[100px] px-3 py-2 align-top text-[var(--text)]">
                      {renderInline(r[cIdx] ?? '', onNavigate)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Visor Markdown completo (GFM) para respuestas del Asistente AI con links internos clicables y tablas adaptables. */
export function AssistantMarkdown({
  text,
  compact,
  onNavigateRoute,
  onRequestExpand,
}: MarkdownProps) {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (!line) {
      i++;
      continue;
    }

    // Bloque de código fenced (```lang ... ```)
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) i++;
      blocks.push(
        <div
          key={blockKey++}
          className="my-2 overflow-hidden rounded-xl border border-[var(--border)] bg-[#0F2744] text-slate-100"
        >
          {lang && (
            <div className="border-b border-white/10 px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-teal-200">
              {lang}
            </div>
          )}
          <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
            <code>{codeLines.join('\n')}</code>
          </pre>
        </div>,
      );
      continue;
    }

    // Tabla Markdown GFM (header + separador |---|---| + filas)
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      lines[i + 1].includes('|') &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <ResponsiveMarkdownTable
          key={blockKey++}
          headers={headers}
          rows={rows}
          compact={compact}
          onNavigate={onNavigateRoute}
          onRequestExpand={onRequestExpand}
        />,
      );
      continue;
    }

    // Separador horizontal
    if (/^[-*_]{3,}$/.test(line)) {
      blocks.push(<hr key={blockKey++} className="my-2.5 border-[var(--border)]" />);
      i++;
      continue;
    }

    // Cita (> ...)
    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote
          key={blockKey++}
          className="my-2 rounded-r-xl border-l-4 border-[var(--accent)] bg-[var(--accent-soft)]/40 px-3.5 py-2 text-sm italic text-[var(--text)]"
        >
          {renderInline(quoteLines.join(' '), onNavigateRoute)}
        </blockquote>,
      );
      continue;
    }

    // Encabezados (#, ##, ###)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2];
      blocks.push(
        <p
          key={blockKey++}
          className={
            level === 1
              ? 'mt-2.5 font-display text-base font-extrabold text-[var(--text)]'
              : level === 2
                ? 'mt-2 font-display text-[15px] font-bold text-[var(--text)]'
                : 'mt-2 font-display text-sm font-bold text-[#0F2744] dark:text-teal-200'
          }
        >
          {renderInline(content, onNavigateRoute)}
        </p>,
      );
      i++;
      continue;
    }

    // Lista con viñetas
    if (/^[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul
          key={blockKey++}
          className="my-1.5 list-disc space-y-1 pl-5 marker:text-[var(--accent)]"
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, onNavigateRoute)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Lista numerada
    if (/^\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push(
        <ol
          key={blockKey++}
          className="my-1.5 list-decimal space-y-1 pl-5 marker:font-semibold marker:text-[var(--accent)]"
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, onNavigateRoute)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Párrafo normal
    const paraLines: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3}\s+|[-*•]\s+|\d+[.)]\s+|[-*_]{3,}$|```|>)/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={blockKey++} className="leading-relaxed">
        {renderInline(paraLines.join(' '), onNavigateRoute)}
      </p>,
    );
  }

  return <div className="space-y-1.5">{blocks}</div>;
}
