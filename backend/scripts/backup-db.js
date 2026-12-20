// Backup de la base de datos SQLite (DATABASE_PATH, por defecto db/barbershop.db).
//
// Uso (desde backend/):  npm run backup
//
// Copia la base a BACKUP_DIR (por defecto backups/) como barbershop-YYYY-MM-DD_HHmm.db usando
// "VACUUM INTO", que produce una copia consistente aunque el servidor
// esté escribiendo. Después conserva solo los 14 backups más recientes.
import sqlite3 from 'sqlite3';
import fs from 'fs';
import path from 'path';
import { DATABASE_PATH as DB_PATH, BACKUP_DIR } from '../src/config/env.js';

const KEEP = 14;
const BACKUP_RE = /^barbershop-\d{4}-\d{2}-\d{2}_\d{4}\.db$/;

const pad = (n) => String(n).padStart(2, '0');

function timestamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function openReadOnly(file) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(file, sqlite3.OPEN_READONLY, (err) => (err ? reject(err) : resolve(db)));
  });
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (err) => (err ? reject(err) : resolve()));
  });
}

function close(db) {
  return new Promise((resolve, reject) => {
    db.close((err) => (err ? reject(err) : resolve()));
  });
}

async function createBackup(target) {
  const db = await openReadOnly(DB_PATH);
  try {
    db.configure('busyTimeout', 5000);
    await run(db, 'VACUUM INTO ?', [target]);
  } catch (err) {
    fs.rmSync(target, { force: true });
    throw err;
  } finally {
    await close(db);
  }
}

// Borra los backups más viejos y deja solo los KEEP más recientes.
// Los nombres tienen formato fijo, así que el orden alfabético es cronológico.
function rotate() {
  const files = fs.readdirSync(BACKUP_DIR).filter((f) => BACKUP_RE.test(f)).sort();
  const toDelete = files.slice(0, Math.max(0, files.length - KEEP));
  for (const file of toDelete) {
    fs.rmSync(path.join(BACKUP_DIR, file));
  }
  return { kept: files.length - toDelete.length, deleted: toDelete };
}

async function main() {
  if (!fs.existsSync(DB_PATH)) {
    throw new Error(`No existe la base de datos: ${DB_PATH}`);
  }
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const name = `barbershop-${timestamp()}.db`;
  const target = path.join(BACKUP_DIR, name);
  if (fs.existsSync(target)) {
    throw new Error(`Ya existe el backup ${name}. Vuelve a intentar en un minuto.`);
  }

  await createBackup(target);
  const { kept, deleted } = rotate();

  console.log(`Backup creado: ${target}`);
  for (const file of deleted) {
    console.log(`Backup antiguo eliminado: ${file}`);
  }
  console.log(`Backups conservados: ${kept} (máximo ${KEEP})`);
}

main().catch((err) => {
  console.error('Error al hacer backup:', err.message);
  process.exitCode = 1;
});
