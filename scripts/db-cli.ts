import fs from 'node:fs';
import path from 'node:path';
import { createNodeD1Database } from '../src/db/node-d1-adapter';
import {
  importRealSeedPayload,
  seedDemoData,
  seedPlanesEstudio,
} from '../src/db/seed';
import type { SeedImportPayload } from '../src/db/types';

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'data');
const DB_PATH = path.join(DATA_DIR, 'siga820-local.sqlite');
const MIGRATIONS_DIR = path.join(ROOT, 'src', 'db', 'migrations');
const REAL_SEED_PATH = path.join(DATA_DIR, 'seed-data-real.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

async function runMigrations() {
  ensureDataDir();
  const adapter = createNodeD1Database(DB_PATH);
  try {
    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8');
      await adapter.db.exec(sql);
      console.log(`✔ Migración aplicada: ${file}`);
    }
  } finally {
    adapter.close();
  }
}

async function runSeed(useReal: boolean) {
  ensureDataDir();
  const adapter = createNodeD1Database(DB_PATH);
  try {
    if (useReal) {
      if (!fs.existsSync(REAL_SEED_PATH)) {
        throw new Error(
          `No se encontró ${REAL_SEED_PATH}. Ejecutá primero: .venv/bin/python scripts/generate_seed_from_zip.py`
        );
      }
      const planesSummary = await seedPlanesEstudio(adapter.db);
      console.log('✔ Planes de estudio:', planesSummary);
      const raw = fs.readFileSync(REAL_SEED_PATH, 'utf-8');
      const payload = JSON.parse(raw) as SeedImportPayload;
      const result = await importRealSeedPayload(adapter.db, payload, null);
      console.log('✔ Importación real completada (sin PII):', {
        estudiantesInsertados: result.estudiantesInsertados,
        estudiantesActualizados: result.estudiantesActualizados,
        inscripcionesInsertadas: result.inscripcionesInsertadas,
        inscripcionesOmitidas: result.inscripcionesOmitidas,
        calificacionesInsertadas: result.calificacionesInsertadas,
        calificacionesOmitidasDuplicadas: result.calificacionesOmitidasDuplicadas,
        errores: result.errores.length,
      });
    } else {
      const summary = await seedDemoData(adapter.db);
      console.log('✔ Seed demo completado:', summary);
    }
  } finally {
    adapter.close();
  }
}

function resetDbFile() {
  for (const suffix of ['', '-wal', '-shm']) {
    const p = DB_PATH + suffix;
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
  }
  console.log('✔ Base local eliminada.');
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? 'migrate';
  const useReal = args.includes('--real');

  if (cmd === 'migrate') {
    await runMigrations();
  } else if (cmd === 'seed') {
    await runSeed(useReal);
  } else if (cmd === 'reset') {
    resetDbFile();
    await runMigrations();
    await runSeed(useReal);
  } else {
    console.error(
      'Uso: tsx scripts/db-cli.ts <migrate | seed [--real] | reset [--real]>'
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('✖ Error en db-cli:', err);
  process.exit(1);
});
