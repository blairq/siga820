import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type {
  D1Database,
  D1ExecResult,
  D1PreparedStatement,
  D1Result,
} from '@cloudflare/workers-types';

function toSqlValues(params: unknown[]): SQLInputValue[] {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (typeof p === 'number' || typeof p === 'string' || typeof p === 'bigint') {
      return p;
    }
    if (p instanceof Uint8Array) return p;
    if (p instanceof ArrayBuffer) return new Uint8Array(p);
    return String(p);
  });
}

function cloneRow<T>(row: unknown): T {
  if (row && typeof row === 'object') {
    return { ...(row as Record<string, unknown>) } as T;
  }
  return row as T;
}

class NodeD1PreparedStatement implements D1PreparedStatement {
  private readonly db: DatabaseSync;
  private readonly sql: string;
  private readonly params: unknown[];

  constructor(db: DatabaseSync, sql: string, params: unknown[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new NodeD1PreparedStatement(this.db, this.sql, values);
  }

  private execAllSync(): Record<string, unknown>[] {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...toSqlValues(this.params));
    return rows.map((row) => cloneRow<Record<string, unknown>>(row));
  }

  private execRunSync(): D1Result {
    const start = performance.now();
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...toSqlValues(this.params));
    const duration = performance.now() - start;
    const changes = Number(info.changes ?? 0);
    const lastRowId = Number(info.lastInsertRowid ?? 0);
    return {
      success: true,
      results: [],
      meta: {
        duration,
        size_after: 0,
        rows_read: 0,
        rows_written: changes,
        last_row_id: lastRowId,
        changed_db: changes > 0,
        changes,
      },
    } as D1Result;
  }

  async first<T = unknown>(colName: string): Promise<T | null>;
  async first<T = Record<string, unknown>>(): Promise<T | null>;
  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...toSqlValues(this.params));
    if (row === undefined || row === null) return null;
    const cloned = cloneRow<Record<string, unknown>>(row);
    if (colName !== undefined) {
      return (cloned[colName] ?? null) as T | null;
    }
    return cloned as T;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.execRunSync() as D1Result<T>;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const start = performance.now();
    const results = this.execAllSync() as T[];
    const duration = performance.now() - start;
    return {
      success: true,
      results,
      meta: {
        duration,
        size_after: 0,
        rows_read: results.length,
        rows_written: 0,
        last_row_id: 0,
        changed_db: false,
        changes: 0,
      },
    } as D1Result<T>;
  }

  async raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  async raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  async raw<T = unknown[]>(options?: {
    columnNames?: boolean;
  }): Promise<T[] | [string[], ...T[]]> {
    const rows = this.execAllSync();
    const columnNames = rows.length > 0 ? Object.keys(rows[0]) : [];
    const tuples = rows.map((r) => Object.values(r) as T);
    if (options?.columnNames) {
      return [columnNames, ...tuples];
    }
    return tuples;
  }

  /** Helper interno usado por batch() para correr dentro de una transacción */
  _executeForBatch(): D1Result {
    const trimmed = this.sql.trim().toUpperCase();
    const returnsRows =
      trimmed.startsWith('SELECT') ||
      trimmed.startsWith('PRAGMA') ||
      trimmed.startsWith('WITH') ||
      trimmed.includes('RETURNING ');
    if (returnsRows) {
      const start = performance.now();
      const results = this.execAllSync();
      return {
        success: true,
        results,
        meta: {
          duration: performance.now() - start,
          size_after: 0,
          rows_read: results.length,
          rows_written: 0,
          last_row_id: 0,
          changed_db: false,
          changes: 0,
        },
      } as D1Result;
    }
    return this.execRunSync();
  }
}

export interface NodeD1Adapter {
  db: D1Database;
  sqlite: DatabaseSync;
  close(): void;
}

export function createNodeD1Database(
  filePath: string = ':memory:'
): NodeD1Adapter {
  const sqlite = new DatabaseSync(filePath);
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec('PRAGMA journal_mode = WAL;');

  const d1 = {
    prepare(query: string): D1PreparedStatement {
      return new NodeD1PreparedStatement(sqlite, query);
    },

    async batch<T = unknown>(
      statements: D1PreparedStatement[]
    ): Promise<D1Result<T>[]> {
      sqlite.exec('BEGIN IMMEDIATE;');
      try {
        const results: D1Result<T>[] = [];
        for (const stmt of statements) {
          results.push(
            (stmt as NodeD1PreparedStatement)._executeForBatch() as D1Result<T>
          );
        }
        sqlite.exec('COMMIT;');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK;');
        throw err;
      }
    },

    async exec(query: string): Promise<D1ExecResult> {
      const start = performance.now();
      sqlite.exec(query);
      const statements = query
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !s.startsWith('--'));
      return {
        count: statements.length,
        duration: performance.now() - start,
      };
    },

    withSession(): D1Database {
      return d1 as unknown as D1Database;
    },

    async dump(): Promise<ArrayBuffer> {
      throw new Error('dump() no está implementado en NodeD1Adapter');
    },
  } as unknown as D1Database;

  return {
    db: d1,
    sqlite,
    close() {
      sqlite.close();
    },
  };
}
