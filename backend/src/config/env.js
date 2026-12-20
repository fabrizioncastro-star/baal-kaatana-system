// Rutas y orígenes que cambian según el entorno (local o Hostinger).
// Se leen de backend/.env o de las variables del proceso (así las pone Hostinger).
// Sin variables, las rutas son las de siempre (backend/db, backend/uploads,
// backend/backups), así que en local no cambia nada.
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
dotenv.config({ path: path.join(BACKEND_DIR, '.env') });

// Rutas relativas se resuelven desde backend/, no desde la carpeta desde donde se lanza node.
const fromBackend = (p) => path.resolve(BACKEND_DIR, p);

// Base SQLite. Debe quedar FUERA de la carpeta que Hostinger reemplaza en cada despliegue.
export const DATABASE_PATH = fromBackend(process.env.DATABASE_PATH || 'db/barbershop.db');
// Fotos subidas desde el admin (se sirven en /uploads). Igual que la base: fuera del despliegue.
export const UPLOADS_DIR = fromBackend(process.env.UPLOADS_DIR || 'uploads');
// Copias de seguridad de `npm run backup`.
export const BACKUP_DIR = fromBackend(process.env.BACKUP_DIR || 'backups');
// Sesión del bot de WhatsApp (da acceso al WhatsApp del local): fuera del despliegue y de git.
export const WHATSAPP_BOT_DIR = fromBackend(process.env.WHATSAPP_BOT_DIR || 'whatsapp-sesion');
// Clave compartida entre el servidor y el programa del bot (32 caracteres o más) y, para ese
// programa, la dirección del servidor.
export const WHATSAPP_AGENT_TOKEN = process.env.WHATSAPP_AGENT_TOKEN || '';
export const BOT_API_URL = process.env.BOT_API_URL || 'http://localhost:3001';

// Cuentas familiares: función opcional, desactivada por defecto. FAMILY_ENABLED=1 las enciende.
export const FAMILY_ENABLED = process.env.FAMILY_ENABLED === '1';

export const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Dirección pública de la web (enlaces de activación de cuenta). En local, la web de prueba en el 8080.
export const PUBLIC_WEB_URL = (process.env.PUBLIC_WEB_URL || (IS_PRODUCTION ? 'https://example.com' : 'http://localhost:8080')).replace(/\/+$/, '');

const PRODUCTION_ORIGINS = ['https://example.com', 'https://www.example.com'];

// ALLOWED_ORIGINS: lista separada por comas que reemplaza la lista de produccion.
// FRONTEND_URL: un origen extra (se suma a la lista).
const configuredOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
  : PRODUCTION_ORIGINS;
const ALLOWED_ORIGINS = new Set(
  [...configuredOrigins, process.env.FRONTEND_URL?.trim()].filter(Boolean)
);

// En desarrollo (NODE_ENV distinto de production) se aceptan localhost en cualquier
// puerto y las páginas abiertas con file:// (origen "null").
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

// Función para cors() y socket.io. Sin cabecera Origin (curl, el propio servidor) no hay nada que validar.
export const corsOrigin = (origin, callback) => {
  const allowed =
    !origin ||
    ALLOWED_ORIGINS.has(origin) ||
    (!IS_PRODUCTION && (origin === 'null' || LOCAL_ORIGIN.test(origin)));
  callback(null, allowed);
};
