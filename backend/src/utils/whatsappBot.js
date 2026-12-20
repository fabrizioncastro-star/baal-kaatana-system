// Bot de WhatsApp: envía los avisos desde el WhatsApp del local, vinculado como un
// dispositivo más con un QR (igual que WhatsApp Web). Lo usa solo el programa de la laptop
// (whatsappAgent.js), nunca el servidor. No es la API oficial: no cuesta, pero
// WhatsApp no lo permite y puede bloquear el número. Queda apagado hasta que el admin lo vincula.
import fs from 'fs';
import path from 'path';
import QRCode from 'qrcode';
import pino from 'pino';
import { WHATSAPP_BOT_DIR } from '../config/env.js';

const PAUSE_MS = 3000; // pausa entre mensajes, para no mandarlos en ráfaga
const SEND_TIMEOUT_MS = 30000;
const LOGGED_OUT = 401; // desvinculado desde el celular
const FORBIDDEN = 403; // número bloqueado
const RESTART_REQUIRED = 515; // lo pide WhatsApp justo después de escanear el QR

let sock = null;
let status = 'sin_vincular'; // sin_vincular | conectando | qr | conectado
let qr = null;
let phone = null;
let retries = 0;
let retryTimer = null;
let queue = Promise.resolve();

// La sesión guardada sirve para reconectar sin QR: da acceso al WhatsApp, no se comparte.
export const isBotLinked = () => {
  try {
    return Boolean(JSON.parse(fs.readFileSync(path.join(WHATSAPP_BOT_DIR, 'creds.json'), 'utf8')).me?.id);
  } catch {
    return false;
  }
};

export const isBotReady = () => status === 'conectado';
export const botStatus = () => ({ status, qr, phone });

const forget = () => {
  fs.rmSync(WHATSAPP_BOT_DIR, { recursive: true, force: true });
  status = 'sin_vincular';
  qr = null;
  phone = null;
};

// La librería se carga solo cuando se usa: sin vincular, el servidor no depende de ella.
const defaultConnect = async () => {
  const baileys = await import('baileys');
  const { state, saveCreds } = await baileys.useMultiFileAuthState(WHATSAPP_BOT_DIR);
  const { version } = await baileys.fetchLatestBaileysVersion().catch(() => ({}));
  const socket = baileys.default({
    auth: state,
    ...(version && { version }),
    logger: pino({ level: 'silent' }),
    browser: baileys.Browsers.ubuntu('Baal Kaatana'),
    markOnlineOnConnect: false, // el celular del local sigue recibiendo sus notificaciones
    syncFullHistory: false
  });
  socket.ev.on('creds.update', saveCreds);
  return socket;
};

let connect = defaultConnect;

const open = async () => {
  clearTimeout(retryTimer);
  status = 'conectando';
  let current;
  try {
    current = await connect();
  } catch (error) {
    console.error('WhatsApp: no se pudo iniciar:', error.message);
    status = 'sin_vincular';
    return;
  }
  sock = current;

  current.ev.on('connection.update', async (update) => {
    if (sock !== current) return; // avisos de una conexión ya reemplazada
    if (update.qr) {
      qr = await QRCode.toDataURL(update.qr, { width: 320, margin: 2 });
      status = 'qr';
    }
    if (update.connection === 'open') {
      status = 'conectado';
      qr = null;
      retries = 0;
      phone = String(current.user?.id || '').split(/[:@]/)[0] || null;
      console.log('WhatsApp: conectado');
    }
    if (update.connection === 'close') {
      const code = update.lastDisconnect?.error?.output?.statusCode;
      sock = null;
      qr = null;
      if (code === LOGGED_OUT || code === FORBIDDEN) {
        console.error(`WhatsApp: la vinculación se cerró (código ${code}). Hay que vincular de nuevo desde el admin.`);
        forget();
      } else if (isBotLinked()) {
        status = 'conectando';
        const wait = code === RESTART_REQUIRED ? 0 : Math.min(60000, 5000 * 2 ** retries++);
        retryTimer = setTimeout(open, wait);
      } else {
        forget(); // nadie escaneó el QR a tiempo
      }
    }
  });
};

// Al arrancar el programa: reconecta solo si ya estaba vinculado.
export const startWhatsAppBot = () => { if (isBotLinked()) open(); };

// "Vincular" en el admin: abre la conexión y deja el QR en botStatus().
export const linkWhatsAppBot = async () => {
  if (status === 'sin_vincular') await open();
};

export const unlinkWhatsAppBot = async () => {
  clearTimeout(retryTimer);
  const current = sock;
  sock = null;
  if (current) {
    try {
      if (status === 'conectado') await current.logout();
      else current.end(undefined);
    } catch (error) {
      console.error('WhatsApp: no se pudo cerrar la sesión:', error.message);
    }
  }
  forget();
};

const withTimeout = (promise) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('WhatsApp no respondió')), SEND_TIMEOUT_MS); })
  ]).finally(() => clearTimeout(timer));
};

// Envía un texto a un celular con código de país (519XXXXXXXX). Los envíos hacen cola.
export const sendBotMessage = (to, text) => {
  const job = queue.then(async () => {
    if (!isBotReady()) throw new Error('WhatsApp desconectado');
    const [found] = await withTimeout(sock.onWhatsApp(`${to}@s.whatsapp.net`)) || [];
    if (!found?.exists) throw new Error('el número no tiene WhatsApp');
    await withTimeout(sock.sendMessage(found.jid, { text }));
  });
  queue = job.catch(() => {}).then(() => new Promise((resolve) => setTimeout(resolve, PAUSE_MS)));
  return job;
};

// Solo para pruebas: reemplaza la conexión real por una simulada.
export const setBotConnector = (fake) => { connect = fake || defaultConnect; };
