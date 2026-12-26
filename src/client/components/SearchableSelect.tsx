import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, Plus, Search, X } from 'lucide-react';

export interface SearchableOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
  /** Extra searchable text (e.g. DNI, email, planCodigo, UC number) */
  keywords?: string;
}

export interface SearchableSelectProps {
  options: SearchableOption[];
  value: string;
  onChange: (value: string, option?: SearchableOption) => void;
  /** Display override when selected option may not be in the current remote results */
  selectedLabel?: string;
  selectedSublabel?: string;
  selectedBadge?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  clearable?: boolean;
  clearLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  /** If provided, disables client-side filtering and calls onRemoteSearch (debounced) */
  onRemoteSearch?: (query: string) => void;
  debounceMs?: number;
  /** Optional footer action button inside dropdown (e.g. "+ Registrar alumno nuevo") */
  footerAction?: {
    label: string;
    onClick: () => void;
  };
  className?: string;
  size?: 'sm' | 'md';
  ariaLabel?: string;
}

function normalizeText(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function SearchableSelect({
  options,
  value,
  onChange,
  selectedLabel,
  selectedSublabel,
  selectedBadge,
  placeholder = 'Seleccionar...',
  searchPlaceholder = 'Escribí para filtrar...',
  emptyText = 'Sin resultados',
  clearable = false,
  clearLabel = 'Todos / Ninguno',
  disabled = false,
  loading = false,
  onRemoteSearch,
  debounceMs = 240,
  footerAction,
  className = '',
  size = 'sm',
  ariaLabel,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const remoteSearchRef = useRef(onRemoteSearch);
  remoteSearchRef.current = onRemoteSearch;

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value),
    [options, value],
  );

  const displayLabel = selectedOption?.label ?? (value ? selectedLabel : undefined);
  const displayBadge = selectedOption?.badge ?? (value ? selectedBadge : undefined);
  const displaySublabel = selectedOption?.sublabel ?? (value ? selectedSublabel : undefined);

  // Close on click outside
  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  // Focus search input when opening
  useEffect(() => {
    if (open) {
      setHighlightIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      setQuery('');
    }
  }, [open]);

  // Debounced remote search
  useEffect(() => {
    if (!open || !remoteSearchRef.current) return;
    const timer = window.setTimeout(() => {
      remoteSearchRef.current?.(query);
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [open, query, debounceMs]);

  const filteredOptions = useMemo(() => {
    if (onRemoteSearch) return options;
    const q = normalizeText(query);
    if (!q) return options;
    const tokens = q.split(/\s+/).filter(Boolean);
    return options.filter((opt) => {
      const haystack = normalizeText(
        `${opt.label} ${opt.sublabel ?? ''} ${opt.badge ?? ''} ${opt.keywords ?? ''}`,
      );
      return tokens.every((t) => haystack.includes(t));
    });
  }, [options, query, onRemoteSearch]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [filteredOptions.length, query]);

  const handleSelect = (opt: SearchableOption) => {
    onChange(opt.value, opt);
    setOpen(false);
  };

  const handleClear = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    onChange('', undefined);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((idx) => Math.min(filteredOptions.length - 1, idx + 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((idx) => Math.max(0, idx - 1));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredOptions[highlightIdx];
      if (target) handleSelect(target);
    }
  };

  const triggerPadding = size === 'md' ? 'px-3 py-2 text-sm' : 'px-3 py-2 text-xs';

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] text-left transition hover:border-[var(--border-strong)] focus:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55 ${triggerPadding}`}
      >
        <div className="min-w-0 flex-1">
          {displayLabel ? (
            <div className="flex items-center gap-1.5 truncate">
              <span className="truncate font-medium text-[var(--text)]">{displayLabel}</span>
              {displayBadge && (
                <span className="shrink-0 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent)]">
                  {displayBadge}
                </span>
              )}
            </div>
          ) : (
            <span className="block truncate text-[var(--text-muted)]">{placeholder}</span>
          )}
          {displaySublabel && size === 'md' && (
            <p className="truncate text-[11px] text-[var(--text-muted)]">{displaySublabel}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {clearable && value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Limpiar selección"
              onClick={handleClear}
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text)]"
            >
              <X className="h-3.5 w-3.5" />
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 text-[var(--text-muted)] transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </div>
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] shadow-xl">
          <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg)] px-2.5 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-xs text-[var(--text)] outline-none placeholder:text-[var(--text-muted)]"
            />
            {loading && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />}
            {query && !loading && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="text-[var(--text-muted)] hover:text-[var(--text)]"
                aria-label="Borrar filtro"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div role="listbox" className="max-h-60 overflow-y-auto py-1">
            {clearable && !query.trim() && (
              <button
                type="button"
                onClick={() => handleClear()}
                className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition hover:bg-[var(--bg-subtle)] ${
                  !value ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]' : 'text-[var(--text-muted)]'
                }`}
              >
                <span>{clearLabel}</span>
                {!value && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>
            )}

            {loading && filteredOptions.length === 0 ? (
              <div className="flex items-center justify-center gap-2 px-3 py-4 text-xs text-[var(--text-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Buscando...
              </div>
            ) : filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                {emptyText}
              </div>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightIdx;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => handleSelect(opt)}
                    className={`flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                      isSelected
                        ? 'bg-[var(--accent-soft)] text-[var(--text)]'
                        : isHighlighted
                          ? 'bg-[var(--bg-subtle)] text-[var(--text)]'
                          : 'text-[var(--text)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`truncate ${isSelected ? 'font-bold text-[var(--accent)]' : 'font-semibold'}`}>
                          {opt.label}
                        </span>
                        {opt.badge && (
                          <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-muted)]">
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      {opt.sublabel && (
                        <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                          {opt.sublabel}
                        </p>
                      )}
                    </div>
                    {isSelected && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                  </button>
                );
              })
            )}
          </div>

          {footerAction && (
            <div className="border-t border-[var(--border)] bg-[var(--bg-subtle)]/60 p-1.5">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  footerAction.onClick();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-bold text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                {footerAction.label}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
