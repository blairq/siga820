import { useEffect, useState } from 'react';

export interface ParsedHashRoute {
  /** Ruta normalizada sin `#`, siempre empezando con `/` (ej. `/estudiante/documentacion/catedras`). */
  path: string;
  /** Segmentos limpios (ej. `['estudiante', 'documentacion', 'catedras']`). */
  segments: string[];
}

export function normalizeHashPath(input: string): string {
  const withoutHash = input.replace(/^#*/, '').trim();
  const clean = withoutHash.replace(/^\/+/, '').replace(/\/+$/, '');
  return clean ? `/${clean}` : '/';
}

export function parseCurrentHash(): ParsedHashRoute {
  const raw = typeof window !== 'undefined' ? window.location.hash : '';
  const path = normalizeHashPath(raw);
  const segments = path === '/' ? [] : path.slice(1).split('/').filter(Boolean);
  return { path, segments };
}

export function navigateHash(path: string, options?: { replace?: boolean }): void {
  if (typeof window === 'undefined') return;
  const normalized = normalizeHashPath(path);
  const targetHash = `#${normalized}`;
  if (window.location.hash === targetHash) return;

  if (options?.replace) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${targetHash}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = targetHash;
  }
}

export function useHashRoute(): ParsedHashRoute {
  const [route, setRoute] = useState<ParsedHashRoute>(() => parseCurrentHash());

  useEffect(() => {
    const onHashChange = () => {
      setRoute(parseCurrentHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return route;
}
