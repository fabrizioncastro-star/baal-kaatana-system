// Cola de avisos de WhatsApp. El servidor solo guarda los mensajes; los envía el programa
// del bot en la laptop del local (`npm run bot-whatsapp`), que consulta cada pocos segundos con
// WHATSAPP_AGENT_TOKEN. Con la laptop apagada, los mensajes esperan hasta la hora de la cita.
import crypto from 'crypto';
import { WHATSAPP_AGENT_TOKEN } from '../config/env.js';
import { dbAll, dbGet, dbRun } from './dbHelpers.js';

const ONLINE_MS = 30000; // sin consultar este tiempo, la laptop se da por apagada
const HOLD_MS = 20000; // la consulta de la laptop queda abierta hasta que haya algo que enviar
const CLAIM_MS = 3 * 60 * 1000; // un mensaje entregado sin respuesta se vuelve a ofrecer después
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 3;
const BATCH = 5;
const STATUSES = ['sin_vincular', 'conectando', 'qr', 'conectado'];

// Estado que informa la laptop y orden pendiente del admin ('link' o 'unlink').
let agent = { status: 'sin_vincular', qr: null, phone: null, seenAt: 0 };
let command = null;

// Libera la consulta abierta en cuanto entra un aviso o una orden.
let news = 0;
let wake = null;
const announce = () => { news += 1; wake?.(); };
const waitForNews = (seen) => new Promise((resolve) => {
  if (news !== seen) return resolve();
  wake?.(); // una consulta anterior que siga abierta se libera
  const done = () => { clearTimeout(timer); wake = null; resolve(); };
  const timer = setTimeout(done, HOLD_MS);
  wake = done;
});

export const isBotEnabled = () => WHATSAPP_AGENT_TOKEN.length >= 32;
const online = () => Date.now() - agent.seenAt < ONLINE_MS;
export const isBotOnline = () => online() && agent.status === 'conectado';

export const validAgentToken = (given) => {
  if (!isBotEnabled()) return false;
  const hash = (v) => crypto.createHash('sha256').update(String(v || '')).digest();
  return crypto.timingSafeEqual(hash(given), hash(WHATSAPP_AGENT_TOKEN));
};

export const panelStatus = async (db) => {
  const { pending } = await dbGet(db, 'SELECT COUNT(*) AS pending FROM whatsapp_outbox WHERE sent_at IS NULL AND failed_at IS NULL AND expires_at > ?', [Date.now()]);
  const status = !isBotEnabled() ? 'desactivado' : !online() ? 'apagado' : agent.status;
  return { status, qr: status === 'qr' ? agent.qr : null, phone: status === 'conectado' ? agent.phone : null, pending };
};

export const sendCommand = (value) => {
  if (!online()) return;
  command = value;
  announce();
};

// Un aviso nuevo de una cita reemplaza al que todavía no salió.
export const queueMessage = async (db, { appointmentId, phone, text, expiresAt }) => {
  await dbRun(db, 'DELETE FROM whatsapp_outbox WHERE appointment_id = ? AND sent_at IS NULL', [appointmentId]);
  await dbRun(db, 'INSERT INTO whatsapp_outbox (appointment_id, phone, body, expires_at) VALUES (?, ?, ?, ?)', [appointmentId, phone, text, expiresAt]);
  announce();
};

const nextMessages = (db) => {
  const now = Date.now();
  return dbAll(
    db,
    'SELECT id, phone, body AS text FROM whatsapp_outbox WHERE sent_at IS NULL AND failed_at IS NULL AND expires_at > ? AND (claimed_at IS NULL OR claimed_at < ?) ORDER BY id LIMIT ?',
    [now, now - CLAIM_MS, BATCH]
  );
};

// Consulta de la laptop: informa su estado y los envíos hechos, y recibe los pendientes.
export const agentSync = async (db, { status, qr, phone, results }, isGone = () => false) => {
  const now = Date.now();
  agent = {
    status: STATUSES.includes(status) ? status : 'sin_vincular',
    qr: typeof qr === 'string' && qr.startsWith('data:image/png;base64,') ? qr : null,
    phone: /^\d{8,15}$/.test(phone || '') ? phone : null,
    seenAt: now
  };

  for (const r of Array.isArray(results) ? results.slice(0, 50) : []) {
    const id = Number(r && r.id);
    if (!id) continue;
    if (r.ok) {
      await dbRun(db, 'UPDATE whatsapp_outbox SET sent_at = ? WHERE id = ?', [now, id]);
    } else {
      await dbRun(
        db,
        'UPDATE whatsapp_outbox SET attempts = attempts + 1, claimed_at = ?, error = ?, failed_at = CASE WHEN ? = 1 OR attempts + 1 >= ? THEN ? END WHERE id = ?',
        [now, String(r.error || '').slice(0, 200), r.permanent ? 1 : 0, MAX_ATTEMPTS, now, id]
      );
    }
  }

  await dbRun(db, 'DELETE FROM whatsapp_outbox WHERE (sent_at IS NULL AND expires_at <= ?) OR sent_at < ?', [now, now - KEEP_MS]);

  const ready = agent.status === 'conectado';
  const seen = news;
  let messages = ready ? await nextMessages(db) : [];
  // Sin nada que hacer, espera novedades (con el QR en pantalla responde enseguida: cambia solo).
  if (!messages.length && !command && (ready || agent.status === 'sin_vincular')) {
    await waitForNews(seen);
    agent.seenAt = Date.now();
    if (ready && !isGone()) messages = await nextMessages(db);
  }
  if (isGone()) return { command: null, messages: [] };

  const order = command;
  command = null;
  for (const m of messages) await dbRun(db, 'UPDATE whatsapp_outbox SET claimed_at = ? WHERE id = ?', [Date.now(), m.id]);
  return { command: order, messages };
};
