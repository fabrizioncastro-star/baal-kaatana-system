import express from 'express';
import cors from 'cors';
import compression from 'compression';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createServer } from 'http';
import { Server } from 'socket.io';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import db from './config/database.js';
import { dbAll, dbGet, dbRun, runInTransaction } from './utils/dbHelpers.js';
import { getAvailableSlots, getTodayInLima, getNowInLima, timeToMinutes } from './utils/availability.js';
import { UPLOADS_DIR, IS_PRODUCTION, PUBLIC_WEB_URL, FAMILY_ENABLED, corsOrigin } from './config/env.js';
import { sendPasswordResetCode, sendMail, isEmailConfigured } from './utils/mailer.js';
import { notifyAppointment, startReminders } from './utils/notifications.js';
import { agentSync, isBotOnline, panelStatus, sendCommand, validAgentToken } from './utils/whatsappOutbox.js';
import { sendWhatsAppOtp, sendWhatsAppActivation, isWhatsAppConfigured, isWhatsAppActivationConfigured } from './utils/whatsapp.js';

dotenv.config();

const JWT_SECRET = process.env.JWT_SECRET;

// Un error suelto en una ruta no debe apagar el servidor.
process.on('unhandledRejection', (error) => console.error('Error sin manejar:', error));

// La versión (`v`) viaja en el token: si la contraseña cambia o la reinicia el admin, la
// versión sube y las sesiones anteriores dejan de servir.
const signClientToken = (client) =>
  jwt.sign({ clientId: client.id, v: client.token_version || 0 }, JWT_SECRET, { expiresIn: '30d' });

const ADMIN_TOKEN_TTL = '8h';
const ADMIN_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_LOGIN_MAX_FAILURES = 100;
const ADMIN_LOGIN_MAX_PER_IP = 10;
const adminLoginByIp = new Map();

const bearerToken = (req) => {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
};

// Devuelve el payload si el token es un JWT valido emitido para el admin, o null.
const readAdminToken = (token) => {
  if (!token || !JWT_SECRET) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    return payload.role === 'admin' ? payload : null;
  } catch (err) {
    return null;
  }
};

// Rutas que una cuenta con contraseña temporal sí puede usar: saber quién es y cambiarla.
const PASSWORD_CHANGE_ALLOWED = new Set(['/api/auth/me', '/api/my/password']);

// Adjunta req.clientId si el token es valido; rechaza con 401 si no.
// Los tokens de admin no traen clientId, asi que tampoco pasan por aqui.
// Si el admin reinició la contraseña, solo deja pasar lo de PASSWORD_CHANGE_ALLOWED
// hasta que el cliente la cambie (403 con code PASSWORD_CHANGE_REQUIRED).
const requireClientAuth = async (req, res, next) => {
  const token = bearerToken(req);
  if (!token) {
    return res.status(401).json({ error: 'No autenticado' });
  }
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
    if (!payload.clientId) throw new Error('not a client token');
  } catch (err) {
    return res.status(401).json({ error: 'Sesión inválida o expirada' });
  }
  const clientId = payload.clientId;
  try {
    const client = await dbGet(db, 'SELECT must_change_password, token_version FROM clients WHERE id = ?', [clientId]);
    // Token de una versión anterior (contraseña cambiada o reiniciada): sesión cerrada.
    if (!client || (payload.v || 0) !== (client.token_version || 0)) {
      return res.status(401).json({ error: 'Sesión inválida o expirada' });
    }
    if (client.must_change_password && !PASSWORD_CHANGE_ALLOWED.has(req.path)) {
      return res.status(403).json({ error: 'Debes cambiar tu contraseña temporal para continuar.', code: 'PASSWORD_CHANGE_REQUIRED' });
    }
    req.clientId = clientId;
    next();
  } catch (err) {
    console.error('Error validating client session:', err);
    res.status(500).json({ error: 'Error validando la sesión' });
  }
};

// Rutas solo del panel admin: exigen token con role 'admin'.
const requireAdminAuth = (req, res, next) => {
  const payload = readAdminToken(bearerToken(req));
  if (!payload) {
    return res.status(401).json({ error: 'No autorizado' });
  }
  req.admin = payload;
  next();
};

// Rutas compartidas (web publica + admin): sin token responden solo lo publico;
// con token de admin responden todo (p. ej. servicios inactivos).
const optionalAdminAuth = (req, res, next) => {
  req.isAdmin = Boolean(readAdminToken(bearerToken(req)));
  next();
};

// Intentos de login admin: 10 por IP y, como último freno, 100 fallos en total cada 15 min.
let adminLoginFailures = [];
const adminLoginBlocked = () => {
  const cutoff = Date.now() - ADMIN_LOGIN_WINDOW_MS;
  adminLoginFailures = adminLoginFailures.filter((t) => t > cutoff);
  return adminLoginFailures.length >= ADMIN_LOGIN_MAX_FAILURES;
};

const publicClient = (client) => ({
  id: client.id,
  name: client.name,
  phone_number: client.phone_number,
  email: client.email,
  birthday: client.birthday,
  visits: client.visits,
  must_change_password: Boolean(client.must_change_password)
});

// Una ficha "tiene cuenta" si ya tiene contraseña. Las fichas
// sin cuenta son las que crean las citas de invitados (identificadas por celular).
const hasAccount = (client) => Boolean(client.password_hash);

// Ficha de cliente para el panel admin: nunca lleva password_hash ni google_id;
// en su lugar, indica si tiene cuenta y por qué medio.
const isFamilyPhone = (phone) => String(phone || '').startsWith('fam_');
const CLIENT_WITH_HOLDER_SQL = 'SELECT c.*, fh.name as family_holder_name, fh.phone_number as family_holder_phone FROM clients c LEFT JOIN clients fh ON fh.id = c.family_holder_id';

const adminClient = (client) => {
  const { password_hash, google_id, ...rest } = client;
  return {
    ...rest,
    phone_number: isFamilyPhone(rest.phone_number) ? '' : rest.phone_number,
    no_phone: isFamilyPhone(rest.phone_number),
    has_account: hasAccount(client),
    has_password: Boolean(password_hash)
  };
};

// Booleano de cuenta para las citas del admin. Calculado en SQL desde la ficha del cliente
// (sin devolver password_hash ni google_id). Las citas de walk-in sin ficha dan false.
const CLIENT_HAS_ACCOUNT_SQL = "(c.password_hash IS NOT NULL AND c.password_hash <> '') AS client_has_account, (SELECT fh.name FROM clients fh WHERE fh.id = c.family_holder_id) AS family_holder_name, (SELECT fh.phone_number FROM clients fh WHERE fh.id = c.family_holder_id) AS family_holder_phone";
const toAppointmentRow = (row) => (row ? {
  ...row,
  client_has_account: Boolean(row.client_has_account),
  // Un familiar sin celular se contacta por el de su titular.
  phone_number: isFamilyPhone(row.phone_number) ? (row.family_holder_phone || '') : row.phone_number
} : row);

// Celular normalizado: solo digitos. Los 9 digitos peruanos se completan con 51.
const normalizePhone = (raw) => {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length === 9 ? `51${digits}` : digits;
};
const isValidPhone = (phone) => /^\d{8,15}$/.test(phone);
// Correo opcional: si se escribe, debe ser válido. Sirve de respaldo para recibir el código.
const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

// Nombre escrito por un cliente: sale en avisos por correo y WhatsApp, así que es corto y sin enlaces.
const NAME_MAX = 60;
const NAME_ERROR = 'Revisa el nombre: máximo 60 letras y sin enlaces.';
const cleanName = (...parts) => parts.map((p) => String(p || '').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');
const isValidName = (name) => name.length > 0 && name.length <= NAME_MAX
  && !/https?:|www\.|[<>@\/\\]|\p{L}\.(com|net|org|pe|io|ly|me|info|xyz|link|app)\b/iu.test(name);

const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().startsWith(v);
const isTime = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

// Una reserva a la vez: entre revisar el horario y guardarlo no puede entrar otra.
let bookingQueue = Promise.resolve();
const oneAtATime = (handler) => (req, res) => {
  bookingQueue = bookingQueue.then(() => handler(req, res)).catch((error) => {
    console.error('Error en la reserva:', error);
    if (!res.headersSent) res.status(500).json({ error: 'No pudimos guardar la cita. Intenta de nuevo.' });
  });
};
const MAX_PENDING = 5;
const MAX_RESCHEDULES_PER_DAY = 5;
const rescheduleCount = new Map();
// Contraseñas: máximo 10 intentos por celular cada 15 min (además del límite por IP).
const loginAttempts = new Map();

// Límite de peticiones por ventana (en memoria). Detrás de ngrok (trust proxy = 1) req.ip
// es la última IP de X-Forwarded-For, la que agrega el proxy. Nunca la primera: esa la
// escribe quien llama y se podría cambiar en cada petición para saltar el límite.
const requestCounts = new Map();
const clientIp = (req) => req.ip || 'desconocida';
const rateLimit = (name, max, windowMs) => (req, res, next) => {
  const key = `${name}:${clientIp(req)}`;
  const now = Date.now();
  let entry = requestCounts.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    requestCounts.set(key, entry);
  }
  entry.count += 1;
  if (entry.count > max) {
    return res.status(429).json({ error: 'Demasiadas consultas seguidas. Intenta de nuevo en unos minutos.' });
  }
  next();
};

// Clave temporal legible (sin 0/o/1/l/i) de 10 caracteres.
const TEMP_PASSWORD_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const makeTemporaryPassword = () =>
  Array.from(crypto.randomBytes(10), (byte) => TEMP_PASSWORD_CHARS[byte % TEMP_PASSWORD_CHARS.length]).join('');

// Recuperar la contraseña por correo: código de 6 dígitos, vence en 15 min y admite
// 5 intentos. En la base se guarda un HMAC del código (con JWT_SECRET), nunca el código.
const RESET_CODE_TTL_MS = 15 * 60 * 1000;
const RESET_MAX_ATTEMPTS = 5;
const RESET_REQUEST_MESSAGE = 'Te enviamos un código por WhatsApp (o a tu correo). Si no llega, escríbenos al WhatsApp.';
const RESET_INVALID_MESSAGE = 'El código no es válido o ya venció. Pide uno nuevo.';
const makeResetCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
const hashResetCode = (code) => crypto.createHmac('sha256', JWT_SECRET || '').update(String(code)).digest('hex');
const resetCodeMatches = (storedHash, code) => {
  const expected = Buffer.from(storedHash, 'hex');
  const given = Buffer.from(hashResetCode(code), 'hex');
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
};

// Cuota por clave en memoria (p. ej. pedidos de código por celular). Devuelve false si ya se gastó.
const takeQuota = (store, key, max, windowMs) => {
  const now = Date.now();
  let entry = store.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    store.set(key, entry);
  }
  entry.count += 1;
  return entry.count <= max;
};
const resetPhoneRequests = new Map();

// Elige el canal del código: WhatsApp si está configurado; si no está o falla, correo si la
// cuenta lo tiene; en local sin nada, consola. El código nunca se loguea fuera de desarrollo.
const deliverResetCode = async ({ client, phone, code }) => {
  if (isWhatsAppConfigured()) {
    try {
      await sendWhatsAppOtp({ phone, code });
      return;
    } catch (error) {
      console.error('No se pudo enviar el código de recuperación por WhatsApp:', error.message);
    }
  }
  if (client.email) {
    try {
      await sendPasswordResetCode({ to: client.email, code, expiresMinutes: RESET_CODE_TTL_MS / 60000 });
    } catch (error) {
      console.error('No se pudo enviar el código de recuperación por correo:', error.message);
    }
    return;
  }
  if (!IS_PRODUCTION) {
    console.log(`[Solo desarrollo, sin WhatsApp ni correo] Código de recuperación: ${code} (vence en 15 min)`);
    return;
  }
  console.error('No hay canal para enviar el código de recuperación: sin WhatsApp configurado y la cuenta no tiene correo');
};

// Enlace de activación de cuenta: el admin da de alta al cliente y le manda un enlace para
// crear su contraseña. El token son 32 bytes aleatorios; en la base solo va su HMAC. Vence en 7 días,
// sirve una sola vez, un enlace nuevo invalida el anterior y admite 5 intentos.
const ACTIVATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ACTIVATION_MAX_ATTEMPTS = 5;
const ACTIVATION_INVALID_MESSAGE = 'El enlace no es válido o ya venció. Pide a Baal Kaatana uno nuevo.';
const ACTIVATION_PHONE_MESSAGE = 'Ese celular no coincide con tu ficha. Escríbenos al WhatsApp.';
const makeActivationToken = () => crypto.randomBytes(32).toString('base64url');
const hashActivationToken = (token) => crypto.createHmac('sha256', JWT_SECRET || '').update(String(token)).digest('hex');
const activationUrl = (token) => `${PUBLIC_WEB_URL}/mi-cuenta.html?activar=${token}`;

// Enlaces para que un cliente con cuenta cambie su contraseña o su celular.
const ACCOUNT_LINKS = ['clave', 'celular'];
const ACCOUNT_LINK_TTL_MS = 24 * 60 * 60 * 1000;

// Crea el enlace vigente del cliente y borra el anterior del mismo tipo.
const issueActivation = (clientId, purpose = 'activar', ttl = ACTIVATION_TTL_MS) => {
  const token = makeActivationToken();
  const expiresAt = Date.now() + ttl;
  return runInTransaction(db, async () => {
    await dbRun(db, 'DELETE FROM account_activations WHERE client_id = ? AND purpose = ?', [clientId, purpose]);
    await dbRun(
      db,
      'INSERT INTO account_activations (client_id, token_hash, expires_at, purpose) VALUES (?, ?, ?, ?)',
      [clientId, hashActivationToken(token), expiresAt, purpose]
    );
    return { token, expires_at: new Date(expiresAt).toISOString() };
  });
};

// Respuesta para el admin: el enlace y, si hay WhatsApp configurado, el envío automático.
// Sin WhatsApp (o si falla), el panel ofrece "Enviar por WhatsApp" y "Copiar mensaje".
const buildActivation = async (client, { token, expires_at }) => {
  const activation = {
    url: activationUrl(token),
    expires_at,
    whatsapp: { configured: isWhatsAppActivationConfigured(), sent: false }
  };
  if (activation.whatsapp.configured) {
    try {
      await sendWhatsAppActivation({ phone: client.phone_number, token });
      activation.whatsapp.sent = true;
    } catch (error) {
      console.error('No se pudo enviar el enlace de activación por WhatsApp:', error.message);
      activation.whatsapp.error = true;
    }
  }
  return activation;
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadsDir = path.join(UPLOADS_DIR, 'products');
fs.mkdirSync(uploadsDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname);
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      return cb(new Error('El archivo debe ser una imagen'));
    }
    cb(null, true);
  }
});

// El tipo de la foto sale del contenido: el nombre y el tipo declarado los elige quien sube.
const imageExtension = (filePath) => {
  const head = Buffer.alloc(12);
  const fd = fs.openSync(filePath, 'r');
  fs.readSync(fd, head, 0, 12, 0);
  fs.closeSync(fd);
  if (head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return '.jpg';
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (head.toString('latin1', 0, 4) === 'GIF8') return '.gif';
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return '.webp';
  return null;
};

const app = express();
// Detras del proxy de Hostinger, req.ip sale de X-Forwarded-For (solo el primer salto).
// Los limites por IP (p. ej. #37) dependen de esto.
app.set('trust proxy', 1);
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: corsOrigin,
    methods: ['GET', 'POST']
  },
  // Websocket primero; si el proxy de Hostinger lo corta, cae a long-polling.
  transports: ['websocket', 'polling']
});

const PORT = process.env.PORT || 3001;

// Middleware
// Comprime las respuestas: la lista de clientes viaja unas diez veces más liviana.
app.use(compression());
app.use(cors({ origin: corsOrigin }));
app.use(express.json());
// En las rutas de clientes cada campo es un texto, un número o sí/no. Un objeto o una lista
// solo llega de alguien probando a romper el servidor.
const onlyPlainFields = (req, res, next) => {
  if (Object.values(req.body || {}).some((v) => v !== null && typeof v === 'object')) {
    return res.status(400).json({ error: 'Datos no válidos' });
  }
  next();
};
app.use(['/api/auth', '/api/my'], onlyPlainFields);
app.use('/uploads', express.static(UPLOADS_DIR));

// =================== API REST ===================

// GET - Obtener todas las citas
app.get('/api/appointments', requireAdminAuth, async (req, res) => {
  try {
    const appointments = await dbAll(
      db,
      `SELECT a.*, s.name as service_name, s.price, s.duration_minutes as service_duration_minutes, b.name as barber_name, c.phone_number,
              COALESCE(c.name, a.walk_in_client_name) as client_name,
              c.dni as client_dni, c.email as client_email, c.visits as client_visits,
              ${CLIENT_HAS_ACCOUNT_SQL},
              ci.name as courtesy_item_name
       FROM appointments a
       JOIN services s ON a.service_id = s.id
       JOIN barbers b ON a.barber_id = b.id
       LEFT JOIN clients c ON a.client_id = c.id
       LEFT JOIN inventory_items ci ON a.courtesy_item_id = ci.id
       ORDER BY a.appointment_date DESC, a.appointment_time DESC`
    );
    res.json(appointments.map(toAppointmentRow));
  } catch (error) {
    console.error('Error fetching appointments:', error);
    res.status(500).json({ error: 'Error fetching appointments' });
  }
});

// GET - Obtener cita por ID
app.get('/api/appointments/:id', requireAdminAuth, async (req, res) => {
  try {
    const appointment = await dbGet(
      db,
      `SELECT a.*, s.name as service_name, s.price, s.duration_minutes as service_duration_minutes, b.name as barber_name, c.phone_number,
              COALESCE(c.name, a.walk_in_client_name) as client_name,
              c.dni as client_dni, c.email as client_email, c.visits as client_visits,
              ${CLIENT_HAS_ACCOUNT_SQL},
              ci.name as courtesy_item_name
       FROM appointments a
       JOIN services s ON a.service_id = s.id
       JOIN barbers b ON a.barber_id = b.id
       LEFT JOIN clients c ON a.client_id = c.id
       LEFT JOIN inventory_items ci ON a.courtesy_item_id = ci.id
       WHERE a.id = ?`,
      [req.params.id]
    );

    if (!appointment) {
      return res.status(404).json({ error: 'Appointment not found' });
    }

    res.json(toAppointmentRow(appointment));
  } catch (error) {
    console.error('Error fetching appointment:', error);
    res.status(500).json({ error: 'Error fetching appointment' });
  }
});

// Ajusta el stock cuando cambia la bebida de cortesia asignada a una cita.
// Revierte el item anterior (si habia) y descuenta el nuevo (si hay).
const applyCourtesyStockChange = async (oldItemId, newItemId) => {
  if (oldItemId === newItemId) return;

  if (oldItemId) {
    await dbRun(db, 'UPDATE inventory_items SET current_stock = current_stock + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [oldItemId]);
    await dbRun(db, "INSERT INTO inventory_movements (item_id, type, quantity, note) VALUES (?, 'in', 1, 'Cortesía revertida (cita editada)')", [oldItemId]);
  }
  if (newItemId) {
    await dbRun(db, 'UPDATE inventory_items SET current_stock = current_stock - 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [newItemId]);
    await dbRun(db, "INSERT INTO inventory_movements (item_id, type, quantity, note) VALUES (?, 'out', 1, 'Cortesía en cita')", [newItemId]);
  }
};

// =================== TARJETA BAAL: VISITAS AUTOMATICAS ===================
// La tarjeta tiene 10 sellos: la visita 10 reinicia el contador (igual que el
// sello manual del panel). Cada cita cobrada suma 1 visita al cliente, una sola vez.
const CARD_STAMPS = 10;

// Monto de pago vacio: el formulario manda '' cuando no hay pago registrado.
const hasPayment = (amount) => amount !== null && amount !== undefined && amount !== '';

// Una cita cuenta como visita cuando esta cobrada (completada o con pago
// registrado) y no esta cancelada.
const isChargedAppointment = (appt) =>
  appt.status !== 'cancelled' && (appt.status === 'completed' || hasPayment(appt.payment_amount));

// Alinea la visita de la cita con su estado de cobro: suma 1 la primera vez que
// se cobra y resta 1 si deja de estar cobrada o se cancela. Es idempotente: el
// UPDATE condicional sobre visit_counted solo gana una vez, aunque se cobre o
// se guarde dos veces. Debe llamarse dentro de runInTransaction.
const syncAppointmentVisit = async (appointmentId) => {
  const appt = await dbGet(
    db,
    'SELECT id, client_id, status, payment_amount, visit_counted FROM appointments WHERE id = ?',
    [appointmentId]
  );
  if (!appt || !appt.client_id) return; // walk-in sin ficha de cliente: no hay tarjeta

  const charged = isChargedAppointment(appt);
  if (charged && !appt.visit_counted) {
    const marked = await dbRun(db, 'UPDATE appointments SET visit_counted = 1 WHERE id = ? AND visit_counted = 0', [appt.id]);
    if (marked.changes > 0) {
      await dbRun(db, 'UPDATE clients SET visits = (visits + 1) % ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [CARD_STAMPS, appt.client_id]);
    }
  } else if (!charged && appt.visit_counted) {
    const unmarked = await dbRun(db, 'UPDATE appointments SET visit_counted = 0 WHERE id = ? AND visit_counted = 1', [appt.id]);
    if (unmarked.changes > 0) {
      // Deshacer la visita con el ciclo de 10 sellos: si la tarjeta quedo en 0
      // porque esa visita era la 10, al anularla vuelve a 9 (no a 0).
      await dbRun(db, 'UPDATE clients SET visits = (visits + ? - 1) % ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [CARD_STAMPS, CARD_STAMPS, appt.client_id]);
    }
  }
};

// PUT - Actualizar cita (al cobrarla o anular el pago, ajusta la visita de la tarjeta)
app.put('/api/appointments/:id', requireAdminAuth, async (req, res) => {
  try {
    const { service_id, barber_id, appointment_date, appointment_time, status, notes, courtesy_item_id, payment_amount, payment_method } = req.body;
    const id = req.params.id;
    const finalPaymentAmount = hasPayment(payment_amount) ? payment_amount : null;

    let before = null;
    await runInTransaction(db, async () => {
      const existing = await dbGet(db, 'SELECT courtesy_item_id, service_id, barber_id, appointment_date, appointment_time, status FROM appointments WHERE id = ?', [id]);
      before = existing;
      const newCourtesyItemId = courtesy_item_id || null;
      if (existing) {
        await applyCourtesyStockChange(existing.courtesy_item_id, newCourtesyItemId);
      }

      await dbRun(
        db,
        `UPDATE appointments
         SET service_id = ?, barber_id = ?, appointment_date = ?, appointment_time = ?, status = ?, notes = ?, courtesy_item_id = ?, payment_amount = ?, payment_method = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [service_id, barber_id, appointment_date, appointment_time, status, notes, newCourtesyItemId, finalPaymentAmount, payment_method ?? null, id]
      );

      await syncAppointmentVisit(id);
    });

    const updatedAppointment = await dbGet(
      db,
      `SELECT a.*, s.name as service_name, s.price, s.duration_minutes as service_duration_minutes, b.name as barber_name, c.phone_number,
              COALESCE(c.name, a.walk_in_client_name) as client_name,
              c.dni as client_dni, c.email as client_email, c.visits as client_visits,
              ${CLIENT_HAS_ACCOUNT_SQL},
              ci.name as courtesy_item_name
       FROM appointments a
       JOIN services s ON a.service_id = s.id
       JOIN barbers b ON a.barber_id = b.id
       LEFT JOIN clients c ON a.client_id = c.id
       LEFT JOIN inventory_items ci ON a.courtesy_item_id = ci.id
       WHERE a.id = ?`,
      [id]
    );

    // Emitir cambio a admin panel
    const adminAppointment = toAppointmentRow(updatedAppointment);
    io.emit('appointment_updated', adminAppointment);

    // Avisar solo lo que le importa al cliente: cancelación o cambio de día, hora, barbero o servicio.
    if (before && updatedAppointment) {
      const moved = ['service_id', 'barber_id', 'appointment_date', 'appointment_time']
        .some(key => String(before[key]) !== String(updatedAppointment[key]));
      if (updatedAppointment.status === 'cancelled') {
        if (before.status !== 'cancelled') notifyAppointment(db, id, 'cancelada');
      } else if (moved && updatedAppointment.status !== 'completed') {
        notifyAppointment(db, id, 'cambiada');
      }
    }

    res.json(adminAppointment);
  } catch (error) {
    console.error('Error updating appointment:', error);
    res.status(500).json({ error: 'Error updating appointment' });
  }
});

// Alta de cita. Compartida por tres rutas:
//  - POST /api/appointments (sitio web): exige sesion de cliente (ownClientId). Siempre
//    source 'web' y sin cortesias.
//  - POST /api/my/appointments (cliente logueado): igual que la anterior.
//  - POST /api/admin/appointments (admin, walk-in): puede usar cortesias y source.
// Las rutas no admin validan que el horario siga libre (getAvailableSlots) y
// publicView quita DNI y correo de la respuesta.
const handleCreateAppointment = async (req, res, isAdmin, { ownClientId = null, publicView = false } = {}) => {
  try {
    const { service_id, barber_id, appointment_date, appointment_time, client_name, client_phone, client_dni, client_email, client_birthday, notes, courtesy_item_id: requestedCourtesyItemId } = req.body;
    const source = isAdmin && req.body.source !== 'web' ? 'walk_in' : 'web';
    const courtesy_item_id = isAdmin ? requestedCourtesyItemId : null;

    if (!service_id || !barber_id || !appointment_date || !appointment_time) {
      return res.status(400).json({ error: 'service_id, barber_id, appointment_date y appointment_time son requeridos' });
    }

    if (!isAdmin) {
      if (!isDate(appointment_date) || !isTime(appointment_time)) {
        return res.status(400).json({ error: 'Elige una fecha y hora válidas' });
      }
      const offered = await dbGet(
        db,
        'SELECT (SELECT 1 FROM services WHERE id = ? AND is_active = 1) as service, (SELECT 1 FROM barbers WHERE id = ? AND is_active = 1) as barber',
        [service_id, barber_id]
      );
      if (!offered.service || !offered.barber) {
        return res.status(400).json({ error: 'Ese servicio o barbero ya no está disponible' });
      }
      // No se reserva en el pasado: fecha anterior a hoy, o una hora ya pasada hoy (Lima).
      const nowLima = getNowInLima();
      if (appointment_date < nowLima.date) {
        return res.status(400).json({ error: 'Esa fecha ya pasó, elige otra' });
      }
      if (appointment_date === nowLima.date && timeToMinutes(appointment_time) < nowLima.minutes) {
        return res.status(400).json({ error: 'Esa hora ya pasó, elige otra' });
      }

      const freeSlots = await getAvailableSlots(db, Number(barber_id), appointment_date, Number(service_id));
      const wanted = timeToMinutes(appointment_time);
      if (!freeSlots.some(t => timeToMinutes(t) === wanted)) {
        return res.status(400).json({ error: 'Ese horario ya no está disponible, elige otro' });
      }
    }

    // El panel puede indicar la ficha exacta (necesario para familiares sin celular).
    let clientId = ownClientId || (isAdmin && Number(req.body.client_id)) || null;
    if (!clientId && client_phone) {
      const client = await dbGet(db, 'SELECT * FROM clients WHERE phone_number = ?', [client_phone]);

      // Si el DNI ya pertenece a otro cliente (numero distinto), no lo guardamos
      // en este registro: evita duplicar DNIs sin bloquear la reserva por eso.
      let safeDni = client_dni || null;
      if (safeDni) {
        const dniOwner = await dbGet(db, 'SELECT id FROM clients WHERE dni = ? AND phone_number != ?', [safeDni, client_phone]);
        if (dniOwner) safeDni = null;
      }

      if (!client) {
        const result = await dbRun(
          db,
          'INSERT INTO clients (phone_number, name, dni, email, birthday) VALUES (?, ?, ?, ?, ?)',
          [client_phone, client_name || null, safeDni, client_email || null, client_birthday || null]
        );
        clientId = result.lastID;
      } else {
        clientId = client.id;
        // Una ficha con cuenta solo la edita su dueño desde Mi cuenta: la reserva
        // de invitado se vincula por celular sin cambiar esos datos.
        if (isAdmin || !hasAccount(client)) {
          await dbRun(
            db,
            'UPDATE clients SET name = COALESCE(?, name), dni = COALESCE(?, dni), email = COALESCE(?, email), birthday = COALESCE(?, birthday), updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [client_name || null, safeDni, client_email || null, client_birthday || null, clientId]
          );
        }
      }
    }

    if (courtesy_item_id) {
      await applyCourtesyStockChange(null, courtesy_item_id);
    }

    const result = await dbRun(
      db,
      `INSERT INTO appointments (client_id, walk_in_client_name, source, service_id, barber_id, appointment_date, appointment_time, status, notes, courtesy_item_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [clientId, clientId ? null : (client_name || 'Sin nombre'), source, service_id, barber_id, appointment_date, appointment_time, notes || null, courtesy_item_id || null]
    );

    const appointment = await dbGet(
      db,
      `SELECT a.*, s.name as service_name, s.price, s.duration_minutes as service_duration_minutes, b.name as barber_name, c.phone_number,
              COALESCE(c.name, a.walk_in_client_name) as client_name,
              c.dni as client_dni, c.email as client_email, c.visits as client_visits,
              ${CLIENT_HAS_ACCOUNT_SQL},
              ci.name as courtesy_item_name
       FROM appointments a
       JOIN services s ON a.service_id = s.id
       JOIN barbers b ON a.barber_id = b.id
       LEFT JOIN clients c ON a.client_id = c.id
       LEFT JOIN inventory_items ci ON a.courtesy_item_id = ci.id
       WHERE a.id = ?`,
      [result.lastID]
    );

    const createdAppointment = toAppointmentRow(appointment);
    io.emit('new_appointment', createdAppointment);
    notifyAppointment(db, appointment.id, 'confirmada');

    if (publicView) {
      // El panel admin recibe la cita completa por socket. La respuesta publica solo
      // trae lo que necesita la confirmacion: nunca el id de la ficha, su celular ni
      // su nombre guardado (el nombre que se muestra es el que escribio quien reserva).
      return res.status(201).json({
        id: appointment.id,
        appointment_date: appointment.appointment_date,
        appointment_time: appointment.appointment_time,
        service_name: appointment.service_name,
        barber_name: appointment.barber_name,
        price: appointment.price,
        client_name: client_name ? String(client_name).trim() : null,
        whatsapp_notice: isBotOnline()
      });
    }
    res.status(201).json(createdAppointment);
  } catch (error) {
    console.error('Error creating appointment:', error);
    res.status(500).json({ error: 'Error creating appointment' });
  }
};

// Reserva publica: exige sesion de cliente. Sin cuenta no se crea ninguna cita.
// La cita va a la ficha de quien se atiende: el cliente o un familiar suyo.
const bookOwnAppointment = async (req, res) => {
  let clientId = req.clientId;
  const memberId = Number(req.body.for_client_id) || null;
  const pending = await dbGet(
    db,
    `SELECT COUNT(*) as total FROM appointments WHERE status = 'pending' AND appointment_date >= ? AND ${OWN_OR_FAMILY_SQL}`,
    [getTodayInLima(), req.clientId, req.clientId]
  );
  if (pending.total >= MAX_PENDING) {
    return res.status(400).json({ error: `Ya tienes ${MAX_PENDING} citas pendientes. Cancela alguna o escríbenos al WhatsApp.` });
  }
  if (memberId && memberId !== clientId) {
    const member = await familyMember(clientId, memberId).catch(() => null);
    if (!member) return res.status(403).json({ error: 'Esa persona no está en tu familia' });
    clientId = member.id;
    req.body.client_name = member.name;
  }
  return handleCreateAppointment(req, res, false, { ownClientId: clientId, publicView: true });
};
app.post('/api/appointments', onlyPlainFields, requireClientAuth, oneAtATime(bookOwnAppointment));
app.post('/api/admin/appointments', requireAdminAuth, oneAtATime((req, res) => handleCreateAppointment(req, res, true)));

// DELETE - Cancelar cita
app.delete('/api/appointments/:id', requireAdminAuth, async (req, res) => {
  try {
    const id = req.params.id;

    const before = await dbGet(db, 'SELECT status FROM appointments WHERE id = ?', [id]);
    await runInTransaction(db, async () => {
      await dbRun(
        db,
        `UPDATE appointments
         SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [id]
      );
      await syncAppointmentVisit(id);
    });

    // Emitir cambio a admin panel
    io.emit('appointment_cancelled', { id });
    if (before && before.status !== 'cancelled') notifyAppointment(db, id, 'cancelada');

    res.json({ success: true, message: 'Appointment cancelled' });
  } catch (error) {
    console.error('Error cancelling appointment:', error);
    res.status(500).json({ error: 'Error cancelling appointment' });
  }
});

// =================== AUTH ADMIN (panel /sistema) ===================

// POST - Login del panel admin. Usuario en ADMIN_USER, contraseña verificada
// contra ADMIN_PASSWORD_HASH (bcrypt). Devuelve un JWT con role 'admin'.
app.post('/api/admin/login', async (req, res) => {
  try {
    const expectedUser = process.env.ADMIN_USER;
    const passwordHash = process.env.ADMIN_PASSWORD_HASH;
    if (!expectedUser || !passwordHash || !JWT_SECRET) {
      return res.status(503).json({ error: 'Login de admin no configurado en el servidor' });
    }

    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Usuario y contraseña son requeridos' });
    }
    if (adminLoginBlocked() || !takeQuota(adminLoginByIp, clientIp(req), ADMIN_LOGIN_MAX_PER_IP, ADMIN_LOGIN_WINDOW_MS)) {
      return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.' });
    }

    // Se compara siempre la contraseña, para no revelar si el usuario existe por el tiempo de respuesta.
    // El intento se cuenta antes de comparar: varios a la vez no se saltan el límite.
    adminLoginFailures.push(Date.now());
    const passwordOk = await bcrypt.compare(password, passwordHash);
    if (username !== expectedUser || !passwordOk) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    }
    adminLoginFailures.pop();
    adminLoginByIp.delete(clientIp(req));

    const token = jwt.sign({ role: 'admin', sub: expectedUser }, JWT_SECRET, { expiresIn: ADMIN_TOKEN_TTL });
    res.json({ token, user: expectedUser, expiresIn: ADMIN_TOKEN_TTL });
  } catch (error) {
    console.error('Error en login admin:', error);
    res.status(500).json({ error: 'Error al iniciar sesión' });
  }
});

// GET - Verifica que el token guardado en el panel siga siendo valido
app.get('/api/admin/me', requireAdminAuth, (req, res) => {
  res.json({ user: req.admin.sub });
});

// GET - Obtener servicios. Sin token: solo activos (sitio web). Con token de admin: todos.
app.get('/api/services', optionalAdminAuth, async (req, res) => {
  try {
    const services = await dbAll(
      db,
      `SELECT * FROM services ${req.isAdmin ? '' : 'WHERE is_active = 1'} ORDER BY id`
    );
    res.json(services);
  } catch (error) {
    console.error('Error fetching services:', error);
    res.status(500).json({ error: 'Error fetching services' });
  }
});

// POST - Crear servicio
app.post('/api/services', requireAdminAuth, async (req, res) => {
  try {
    const { name, price, duration_minutes, description } = req.body;

    if (!name || price === undefined || price === null) {
      return res.status(400).json({ error: 'name y price son requeridos' });
    }

    const result = await dbRun(
      db,
      'INSERT INTO services (name, price, duration_minutes, description) VALUES (?, ?, ?, ?)',
      [name, price, duration_minutes || 30, description || null]
    );

    const service = await dbGet(db, 'SELECT * FROM services WHERE id = ?', [result.lastID]);
    res.status(201).json(service);
  } catch (error) {
    console.error('Error creating service:', error);
    res.status(500).json({ error: 'Error creating service' });
  }
});

// PUT - Editar servicio
app.put('/api/services/:id', requireAdminAuth, async (req, res) => {
  try {
    const { name, price, duration_minutes, description, is_active } = req.body;
    const id = req.params.id;

    await dbRun(
      db,
      `UPDATE services
       SET name = ?, price = ?, duration_minutes = ?, description = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [name, price, duration_minutes, description, is_active === undefined ? 1 : is_active, id]
    );

    const service = await dbGet(db, 'SELECT * FROM services WHERE id = ?', [id]);

    if (!service) {
      return res.status(404).json({ error: 'Service not found' });
    }

    res.json(service);
  } catch (error) {
    console.error('Error updating service:', error);
    res.status(500).json({ error: 'Error updating service' });
  }
});

// DELETE - Desactivar servicio (soft delete)
app.delete('/api/services/:id', requireAdminAuth, async (req, res) => {
  try {
    await dbRun(
      db,
      'UPDATE services SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [req.params.id]
    );
    res.json({ success: true });
  } catch (error) {
    console.error('Error deactivating service:', error);
    res.status(500).json({ error: 'Error deactivating service' });
  }
});

// GET - Obtener todos los barberos (activos e inactivos, para el panel admin)
// GET - Obtener barberos. Sin token: solo activos (sitio web). Con token de admin: todos.
app.get('/api/barbers', optionalAdminAuth, async (req, res) => {
  try {
    const barbers = await dbAll(
      db,
      `SELECT * FROM barbers ${req.isAdmin ? '' : 'WHERE is_active = 1'} ORDER BY name`
    );
    // La web solo necesita nombre y foto: el contacto del barbero es del panel.
    res.json(req.isAdmin ? barbers : barbers.map(({ phone, email, ...barber }) => barber));
  } catch (error) {
    console.error('Error fetching barbers:', error);
    res.status(500).json({ error: 'Error fetching barbers' });
  }
});

// POST - Crear barbero
app.post('/api/barbers', requireAdminAuth, async (req, res) => {
  try {
    const { name, phone, email } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'name es requerido' });
    }

    const result = await dbRun(
      db,
      'INSERT INTO barbers (name, phone, email) VALUES (?, ?, ?)',
      [name, phone || null, email || null]
    );

    const barber = await dbGet(db, 'SELECT * FROM barbers WHERE id = ?', [result.lastID]);
    res.status(201).json(barber);
  } catch (error) {
    console.error('Error creating barber:', error);
    res.status(500).json({ error: 'Error creating barber' });
  }
});

// PUT - Editar barbero
app.put('/api/barbers/:id', requireAdminAuth, async (req, res) => {
  try {
    const { name, phone, email, is_active } = req.body;
    const id = req.params.id;

    await dbRun(
      db,
      `UPDATE barbers
       SET name = ?, phone = ?, email = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [name, phone, email, is_active === undefined ? 1 : is_active, id]
    );

    const barber = await dbGet(db, 'SELECT * FROM barbers WHERE id = ?', [id]);

    if (!barber) {
      return res.status(404).json({ error: 'Barber not found' });
    }

    res.json(barber);
  } catch (error) {
    console.error('Error updating barber:', error);
    res.status(500).json({ error: 'Error updating barber' });
  }
});

// DELETE - Desactivar barbero (soft delete)
app.delete('/api/barbers/:id', requireAdminAuth, async (req, res) => {
  try {
    await dbRun(
      db,
      'UPDATE barbers SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [req.params.id]
    );
    res.json({ success: true });
  } catch (error) {
    console.error('Error deactivating barber:', error);
    res.status(500).json({ error: 'Error deactivating barber' });
  }
});

// GET - Obtener horario semanal de un barbero
app.get('/api/barbers/:id/availability', async (req, res) => {
  try {
    const availability = await dbAll(
      db,
      'SELECT day_of_week, start_time, end_time FROM barber_availability WHERE barber_id = ?',
      [req.params.id]
    );
    res.json(availability);
  } catch (error) {
    console.error('Error fetching availability:', error);
    res.status(500).json({ error: 'Error fetching availability' });
  }
});

// PUT - Reemplazar el horario semanal de un barbero
app.put('/api/barbers/:id/availability', requireAdminAuth, async (req, res) => {
  try {
    const barberId = req.params.id;
    const { days } = req.body; // [{ day_of_week, start_time, end_time }, ...]

    if (!Array.isArray(days)) {
      return res.status(400).json({ error: 'days debe ser un arreglo' });
    }

    await dbRun(db, 'DELETE FROM barber_availability WHERE barber_id = ?', [barberId]);

    for (const day of days) {
      await dbRun(
        db,
        'INSERT INTO barber_availability (barber_id, day_of_week, start_time, end_time) VALUES (?, ?, ?, ?)',
        [barberId, day.day_of_week, day.start_time, day.end_time]
      );
    }

    const availability = await dbAll(
      db,
      'SELECT day_of_week, start_time, end_time FROM barber_availability WHERE barber_id = ?',
      [barberId]
    );
    res.json(availability);
  } catch (error) {
    console.error('Error updating availability:', error);
    res.status(500).json({ error: 'Error updating availability' });
  }
});

// =================== DISPONIBILIDAD (publica, usada por el sitio web) ===================

// GET - Horarios libres de un barbero en una fecha (misma logica que usa el bot)
app.get('/api/availability', async (req, res) => {
  try {
    const { barber_id, date, service_id } = req.query;

    if (!barber_id || !date || !service_id) {
      return res.status(400).json({ error: 'barber_id, date y service_id son requeridos' });
    }

    const slots = await getAvailableSlots(db, barber_id, date, service_id);
    res.json(slots);
  } catch (error) {
    console.error('Error fetching availability:', error);
    res.status(500).json({ error: 'Error fetching availability' });
  }
});

// =================== CLIENTES ===================

// GET - Listar clientes con sus visitas de fidelizacion
app.get('/api/clients', requireAdminAuth, async (req, res) => {
  try {
    const clients = await dbAll(db, `${CLIENT_WITH_HOLDER_SQL} ORDER BY c.name`);
    res.json(clients.map(adminClient));
  } catch (error) {
    console.error('Error fetching clients:', error);
    res.status(500).json({ error: 'Error fetching clients' });
  }
});

// POST - Alta manual de un cliente (sin necesidad de una cita)
app.post('/api/clients', requireAdminAuth, async (req, res) => {
  try {
    const { name, last_name, dni, birthday, email } = req.body;
    const fullName = [name, last_name].map((part) => String(part || '').trim()).filter(Boolean).join(' ') || null;
    const cleanEmail = String(email || '').trim() || null;
    if (cleanEmail && !isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Revisa tu correo electrónico.' });
    }
    // Mismo formato que en registro, reclamo y login (9 dígitos → 51 + número).
    const phone_number = normalizePhone(req.body.phone_number);

    if (!phone_number) {
      return res.status(400).json({ error: 'phone_number es requerido' });
    }
    if (!isValidPhone(phone_number)) {
      return res.status(400).json({ error: 'Revisa el número de celular: solo números, con código de país' });
    }

    const existing = await dbGet(db, 'SELECT * FROM clients WHERE phone_number = ?', [phone_number]);
    if (existing) {
      return res.status(400).json({ error: 'Ya existe un cliente con ese numero' });
    }

    if (dni) {
      const dniOwner = await dbGet(db, 'SELECT * FROM clients WHERE dni = ?', [dni]);
      if (dniOwner) {
        return res.status(400).json({ error: `Ese DNI ya pertenece a ${dniOwner.name || 'otro cliente'} (${dniOwner.phone_number})` });
      }
    }

    const result = await dbRun(
      db,
      'INSERT INTO clients (phone_number, name, dni, birthday, email) VALUES (?, ?, ?, ?, ?)',
      [phone_number, fullName, dni || null, birthday || null, cleanEmail]
    );
    const client = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [result.lastID]);
    // El enlace de activación viaja solo en esta respuesta, que solo ve el admin autenticado.
    const issued = await issueActivation(client.id);
    const activation = await buildActivation(client, issued);
    res.status(201).json({ ...adminClient(client), activation });
  } catch (error) {
    console.error('Error creating client:', error);
    if (error.message && error.message.includes('UNIQUE')) {
      return res.status(400).json({ error: 'Ese teléfono o DNI ya está registrado a otro cliente' });
    }
    res.status(500).json({ error: 'Error creating client' });
  }
});

// POST - Nuevo enlace de activación para un cliente sin cuenta (invitar o reenviar). El anterior deja de servir.
app.post('/api/clients/:id/activation-link', requireAdminAuth, async (req, res) => {
  try {
    const client = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [req.params.id]);
    if (!client) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }
    if (hasAccount(client)) {
      return res.status(400).json({ error: 'Este cliente ya tiene cuenta. Si olvidó su contraseña, envíale el enlace para cambiarla (Editar cliente).' });
    }
    if (isFamilyPhone(client.phone_number)) {
      return res.status(400).json({ error: 'Este familiar no tiene celular. Agrégale uno antes de invitarlo.' });
    }
    const issued = await issueActivation(client.id);
    res.json(await buildActivation(client, issued));
  } catch (error) {
    console.error('Error creating activation link:', error);
    res.status(500).json({ error: 'No pudimos crear el enlace de activación' });
  }
});

// POST - Enlace para que el cliente cambie su contraseña o su celular (lo pide por WhatsApp).
// Vence en 24 h y sirve una sola vez.
app.post('/api/clients/:id/account-link', requireAdminAuth, async (req, res) => {
  try {
    const type = req.body?.type;
    if (!ACCOUNT_LINKS.includes(type)) return res.status(400).json({ error: 'Tipo de enlace no válido' });
    const client = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [req.params.id]);
    if (!client) return res.status(404).json({ error: 'Cliente no encontrado' });
    if (!hasAccount(client)) return res.status(400).json({ error: 'Este cliente todavía no tiene cuenta. Usa "Invitar".' });
    const { token, expires_at } = await issueActivation(client.id, type, ACCOUNT_LINK_TTL_MS);
    res.json({ type, url: `${PUBLIC_WEB_URL}/mi-cuenta.html?${type}=${token}`, expires_at });
  } catch (error) {
    console.error('Error creating account link:', error);
    res.status(500).json({ error: 'No pudimos crear el enlace' });
  }
});

// PUT - Editar cliente (nombre, telefono, dni, cumpleanos, correo y/o
// visitas de fidelizacion). Solo se tocan los campos que vienen en el body:
// un campo ausente conserva su valor actual (antes esto no pasaba con
// birthday, que se borraba cada vez que se marcaba una visita).
// La tarjeta tiene 10 sellos: al llegar a 10 el contador vuelve a 0 (nuevo ciclo).
// Las visitas se suman solas al cobrar una cita; este cambio manual es solo una
// correccion, asi que exige un motivo y queda guardado en visit_adjustments.
app.put('/api/clients/:id', requireAdminAuth, async (req, res) => {
  try {
    const id = req.params.id;
    const existing = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [id]);
    if (!existing) {
      return res.status(404).json({ error: 'Client not found' });
    }

    const { name, visits, dni, birthday, email, visits_reason } = req.body;
    const phone_number = req.body.phone_number !== undefined ? normalizePhone(req.body.phone_number) : undefined;

    const finalName = name !== undefined ? (name || null) : existing.name;
    const finalPhone = phone_number !== undefined ? (phone_number || existing.phone_number) : existing.phone_number;
    if (phone_number !== undefined && phone_number && !isValidPhone(finalPhone)) {
      return res.status(400).json({ error: 'Revisa el número de celular: solo números, con código de país' });
    }
    const finalDni = dni !== undefined ? (dni || null) : existing.dni;
    const finalBirthday = birthday !== undefined ? (birthday || null) : existing.birthday;
    const finalEmail = email !== undefined ? (email || null) : existing.email;
    const finalVisits = (visits !== undefined && visits !== null) ? ((Number(visits) % 10) + 10) % 10 : existing.visits;
    const visitsChanged = finalVisits !== existing.visits;
    const reason = String(visits_reason || '').trim();

    if (visitsChanged && !reason) {
      return res.status(400).json({ error: 'Indica el motivo del ajuste de visitas' });
    }

    if (finalDni) {
      const dniOwner = await dbGet(db, 'SELECT * FROM clients WHERE dni = ? AND id != ?', [finalDni, id]);
      if (dniOwner) {
        return res.status(400).json({ error: `Ese DNI ya pertenece a ${dniOwner.name || 'otro cliente'} (${dniOwner.phone_number})` });
      }
    }

    if (finalPhone) {
      const phoneOwner = await dbGet(db, 'SELECT * FROM clients WHERE phone_number = ? AND id != ?', [finalPhone, id]);
      if (phoneOwner) {
        return res.status(400).json({ error: `Ese teléfono ya está registrado a ${phoneOwner.name || 'otro cliente'}` });
      }
    }

    // Vincular o quitar de una familia desde el panel: se indica el celular del titular.
    let holderId = existing.family_holder_id ?? null;
    if (FAMILY_ENABLED && req.body.family_holder_phone !== undefined) {
      const typed = String(req.body.family_holder_phone || '').trim();
      const holderPhone = normalizePhone(typed);
      if (typed && !isValidPhone(holderPhone)) return res.status(400).json({ error: 'Revisa el celular del titular' });
      holderId = null;
      if (typed) {
        const holder = await dbGet(db, 'SELECT id FROM clients WHERE phone_number = ?', [holderPhone]);
        if (!holder) return res.status(400).json({ error: 'No hay un cliente con el celular del titular' });
        if (holder.id === existing.id) return res.status(400).json({ error: 'El titular no puede ser el mismo cliente' });
        holderId = holder.id;
      }
    }

    await runInTransaction(db, async () => {
      await dbRun(
        db,
        'UPDATE clients SET name = ?, phone_number = ?, visits = ?, dni = ?, birthday = ?, email = ?, family_holder_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [finalName, finalPhone, finalVisits, finalDni, finalBirthday, finalEmail, holderId, id]
      );
      if (visitsChanged) {
        await dbRun(
          db,
          'INSERT INTO visit_adjustments (client_id, previous_visits, new_visits, reason) VALUES (?, ?, ?, ?)',
          [id, existing.visits, finalVisits, reason]
        );
      }
    });

    const client = await dbGet(db, `${CLIENT_WITH_HOLDER_SQL} WHERE c.id = ?`, [id]);
    res.json(adminClient(client));
  } catch (error) {
    console.error('Error updating client:', error);
    if (error.message && error.message.includes('UNIQUE')) {
      return res.status(400).json({ error: 'Ese DNI o teléfono ya está registrado a otro cliente' });
    }
    res.status(500).json({ error: 'Error updating client' });
  }
});

// POST - Reiniciar contraseña (panel admin): genera una clave temporal y obliga al
// cliente a cambiarla al entrar. La clave se devuelve una sola vez para pasarla por WhatsApp.
app.post('/api/clients/:id/reset-password', requireAdminAuth, async (req, res) => {
  try {
    const client = await dbGet(db, 'SELECT id FROM clients WHERE id = ?', [req.params.id]);
    if (!client) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }
    const temporary = makeTemporaryPassword();
    const password_hash = await bcrypt.hash(temporary, 10);
    // Sube token_version: cualquier sesión abierta con la contraseña anterior se cierra.
    await dbRun(
      db,
      'UPDATE clients SET password_hash = ?, must_change_password = 1, token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [password_hash, client.id]
    );
    // Un código de recuperación pendiente ya no debe servir tras un reinicio.
    await dbRun(db, 'DELETE FROM password_resets WHERE client_id = ?', [client.id]);
    res.json({ temporary_password: temporary });
  } catch (error) {
    console.error('Error resetting client password:', error);
    res.status(500).json({ error: 'No pudimos reiniciar la contraseña' });
  }
});

// DELETE - Eliminar cliente (bloqueado si tiene citas o ventas registradas,
// para no dejar referencias huerfanas en el historial)
app.delete('/api/clients/:id', requireAdminAuth, async (req, res) => {
  try {
    const id = req.params.id;
    const apptCount = await dbGet(db, 'SELECT COUNT(*) as count FROM appointments WHERE client_id = ?', [id]);
    const saleCount = await dbGet(db, 'SELECT COUNT(*) as count FROM product_sales WHERE client_id = ?', [id]);

    if (apptCount.count > 0 || saleCount.count > 0) {
      return res.status(400).json({
        error: 'No se puede eliminar: este cliente tiene citas o ventas registradas en su historial.'
      });
    }

    await dbRun(db, 'DELETE FROM account_activations WHERE client_id = ?', [id]);
    await dbRun(db, 'UPDATE clients SET family_holder_id = NULL WHERE family_holder_id = ?', [id]);
    await dbRun(db, 'UPDATE clients SET family_invite_from = NULL WHERE family_invite_from = ?', [id]);
    await dbRun(db, 'DELETE FROM clients WHERE id = ?', [id]);
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting client:', error);
    res.status(500).json({ error: 'Error deleting client' });
  }
});

// =================== CUENTAS FAMILIARES ===================
// Un familiar es una ficha con family_holder_id = titular. Los perfiles sin celular llevan
// el marcador "fam_..." en phone_number y no pueden iniciar sesión. A quien ya tiene cuenta
// propia solo se le vincula si acepta la solicitud (family_invite_from).
const FAMILY_MAX = 8;
// El titular gestiona sus citas y las de sus familiares.
const OWN_OR_FAMILY_SQL = 'client_id IN (SELECT id FROM clients WHERE id = ? OR family_holder_id = ?)';
const familyMember = (holderId, memberId) =>
  dbGet(db, 'SELECT * FROM clients WHERE id = ? AND family_holder_id = ?', [memberId, holderId]);

// Perfil creado solo con el nombre: lo único que el titular puede renombrar o borrar.
// Las fichas con celular (clientes reales vinculados por el panel) solo se desvinculan.
const isOwnProfile = (member) => isFamilyPhone(member.phone_number) && !hasAccount(member);

const familyOf = async (clientId) => {
  const members = await dbAll(db, 'SELECT * FROM clients WHERE family_holder_id = ? ORDER BY name', [clientId]);
  const me = await dbGet(db, 'SELECT family_holder_id, family_invite_from FROM clients WHERE id = ?', [clientId]);
  const inviter = me.family_invite_from ? await dbGet(db, 'SELECT phone_number FROM clients WHERE id = ?', [me.family_invite_from]) : null;
  const nameOf = async (id) => (id ? (await dbGet(db, 'SELECT name FROM clients WHERE id = ?', [id]))?.name || 'Otro cliente' : null);
  return {
    members: members.map(m => ({ id: m.id, name: m.name, visits: m.visits, has_account: hasAccount(m), editable: isOwnProfile(m) })),
    holder_name: await nameOf(me.family_holder_id),
    invite_from: await nameOf(me.family_invite_from),
    invite_from_id: me.family_invite_from,
    invite_phone_end: inviter ? String(inviter.phone_number).slice(-3) : null
  };
};

// Cada ruta devuelve [status, mensaje] si falla; si no, se responde la familia actualizada.
const familyRoute = (handler) => async (req, res) => {
  try {
    const failure = await handler(req);
    if (failure) return res.status(failure[0]).json({ error: failure[1] });
    res.json(await familyOf(req.clientId));
  } catch (error) {
    console.error('Error in family route:', error);
    res.status(500).json({ error: 'No pudimos actualizar tu familia' });
  }
};

const familyName = (raw) => {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  return name.length >= 2 && isValidName(name) ? name : null;
};

app.use('/api/my/family', (req, res, next) => (FAMILY_ENABLED ? next() : res.status(404).json({ error: 'No disponible' })));

app.get('/api/my/family', requireClientAuth, familyRoute(async () => null));

app.post('/api/my/family', requireClientAuth, familyRoute(async (req) => {
  const name = familyName(req.body.name);
  if (!name) return [400, 'Escribe el nombre de tu familiar'];
  const members = await dbAll(db, 'SELECT name FROM clients WHERE family_holder_id = ?', [req.clientId]);
  if (members.length >= FAMILY_MAX) return [400, `Puedes tener hasta ${FAMILY_MAX} familiares`];
  if (members.some(m => String(m.name).toLowerCase() === name.toLowerCase())) return [400, `Ya agregaste a ${name}`];
  await dbRun(db, 'INSERT INTO clients (phone_number, name, family_holder_id) VALUES (?, ?, ?)', [`fam_${crypto.randomUUID()}`, name, req.clientId]);
}));

// Vincular a alguien que ya tiene cuenta: queda pendiente hasta que acepte en su Mi cuenta.
app.post('/api/my/family/invite', rateLimit('family-invite', 10, 10 * 60 * 1000), requireClientAuth, familyRoute(async (req) => {
  const phone = normalizePhone(req.body.phone_number);
  if (!isValidPhone(phone)) return [400, 'Revisa el número de celular'];
  const target = await dbGet(db, 'SELECT * FROM clients WHERE phone_number = ?', [phone]);
  if (!target || !hasAccount(target)) {
    return [404, 'Ese celular todavía no tiene cuenta. Agrega a tu familiar solo con su nombre o pídele que cree su cuenta.'];
  }
  if (target.id === req.clientId) return [400, 'Ese es tu propio celular'];
  if (target.family_holder_id) return [400, 'Esa persona ya está en una familia'];
  if (target.family_invite_from && target.family_invite_from !== req.clientId) {
    return [400, 'Esa persona tiene otra solicitud pendiente. Pídele que la responda primero.'];
  }
  await dbRun(db, 'UPDATE clients SET family_invite_from = ? WHERE id = ?', [req.clientId, target.id]);
}));

app.post('/api/my/family/invite/accept', requireClientAuth, familyRoute(async (req) => {
  const result = await dbRun(
    db,
    'UPDATE clients SET family_holder_id = family_invite_from, family_invite_from = NULL WHERE id = ? AND family_invite_from = ?',
    [req.clientId, Number(req.body.invite_from_id) || 0]
  );
  if (!result.changes) return [400, 'No tienes solicitudes pendientes'];
}));

app.post('/api/my/family/invite/reject', requireClientAuth, familyRoute(async (req) => {
  await dbRun(db, 'UPDATE clients SET family_invite_from = NULL WHERE id = ? AND family_invite_from = ?', [req.clientId, Number(req.body.invite_from_id) || 0]);
}));

app.delete('/api/my/family/holder', requireClientAuth, familyRoute(async (req) => {
  await dbRun(db, 'UPDATE clients SET family_holder_id = NULL WHERE id = ?', [req.clientId]);
}));

app.put('/api/my/family/:id', requireClientAuth, familyRoute(async (req) => {
  const member = await familyMember(req.clientId, req.params.id);
  if (!member) return [404, 'Familiar no encontrado'];
  if (!isOwnProfile(member)) return [400, 'Sus datos no se pueden cambiar desde aquí'];
  const name = familyName(req.body.name);
  if (!name) return [400, 'Escribe el nombre de tu familiar'];
  await dbRun(db, 'UPDATE clients SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [name, member.id]);
}));

// Quitar: quien tiene cuenta solo se desvincula. Un perfil sin historial se borra; con
// historial queda la ficha para el panel.
app.delete('/api/my/family/:id', requireClientAuth, familyRoute(async (req) => {
  const member = await familyMember(req.clientId, req.params.id);
  if (!member) return [404, 'Familiar no encontrado'];
  if (isOwnProfile(member)) {
    const pending = await dbGet(
      db,
      "SELECT COUNT(*) as n FROM appointments WHERE client_id = ? AND status = 'pending' AND appointment_date >= ?",
      [member.id, getNowInLima().date]
    );
    if (pending.n) return [400, `${member.name} tiene citas pendientes. Cancélalas primero.`];
    const history = await dbGet(
      db,
      `SELECT (SELECT COUNT(*) FROM appointments WHERE client_id = ?) + (SELECT COUNT(*) FROM product_sales WHERE client_id = ?)
            + (SELECT COUNT(*) FROM visit_adjustments WHERE client_id = ?) as n`,
      [member.id, member.id, member.id]
    );
    if (!history.n && !member.visits) {
      await dbRun(db, 'DELETE FROM clients WHERE id = ?', [member.id]);
      return;
    }
  }
  await dbRun(db, 'UPDATE clients SET family_holder_id = NULL WHERE id = ?', [member.id]);
}));

// =================== PORTAL DE CLIENTES: AUTENTICACIÓN ===================
// Un cliente puede existir en la tabla `clients` sin cuenta (creado desde una
// cita o el panel admin). Registrarse le agrega password_hash a ese mismo
// registro en vez de crear uno duplicado, para no perder su historial.

// POST - Primer paso de "Tus datos" (sitio web): dice si el celular ya tiene cuenta,
// si es una ficha sin cuenta que se puede reclamar, o si es nuevo. Solo responde el
// estado y, si ya tiene cuenta, el primer nombre: nada más de la ficha.
app.post('/api/auth/check-phone', rateLimit('check-phone', 30, 10 * 60 * 1000), async (req, res) => {
  try {
    const phone = normalizePhone(req.body && req.body.phone_number);
    if (!isValidPhone(phone)) {
      return res.status(400).json({ error: 'Revisa tu número de celular' });
    }
    const client = await dbGet(db, 'SELECT name, email, password_hash FROM clients WHERE phone_number = ?', [phone]);
    if (!client) return res.json({ status: 'new' });
    if (!hasAccount(client)) {
      // Ficha sin cuenta: se muestra su nombre y solo se pide la contraseña.
      const name = String(client.name || '').trim().replace(/\s+/g, ' ');
      return res.json({ status: 'claimable', name, needs_name: !name.includes(' '), has_email: Boolean(client.email) });
    }
    const firstName = String(client.name || '').trim().split(/\s+/)[0];
    res.json(firstName ? { status: 'account', name: firstName } : { status: 'account' });
  } catch (error) {
    console.error('Error checking phone:', error);
    res.status(500).json({ error: 'No pudimos revisar tu celular. Intenta de nuevo.' });
  }
});

// POST - Reclamar una ficha de cliente sin cuenta (p. ej. importada de otro sistema o creada
// en el admin): crea la contraseña solo si el nombre y el apellido coinciden con la ficha.
// Con 5 intentos fallidos se bloquean 15 minutos el celular y la IP.
app.post('/api/auth/claim', rateLimit('claim', 10, 10 * 60 * 1000), async (req, res) => {
  try {
    const { name, last_name, password, email } = req.body || {};
    const phone = normalizePhone(req.body && req.body.phone_number);
    const givenEmail = String(email || '').trim();

    if (!isValidPhone(phone) || !password) {
      return res.status(400).json({ error: 'Escribe tu contraseña.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    }
    if (givenEmail && !isValidEmail(givenEmail)) {
      return res.status(400).json({ error: 'Revisa tu correo electrónico.' });
    }

    const client = await dbGet(db, 'SELECT * FROM clients WHERE phone_number = ?', [phone]);
    if (client && hasAccount(client)) {
      return res.status(400).json({ error: 'Ese celular ya tiene una cuenta. Inicia sesión.' });
    }
    if (!client) {
      return res.status(400).json({ error: 'No pudimos activar ese celular. Escríbenos al WhatsApp.' });
    }
    // Solo se pide el nombre si la ficha no lo tiene completo.
    let finalName = client.name;
    if (!String(client.name || '').trim().includes(' ')) {
      if (!name || !last_name) return res.status(400).json({ error: 'Escribe tu nombre y tu apellido.' });
      finalName = cleanName(name, last_name);
      if (!isValidName(finalName)) return res.status(400).json({ error: NAME_ERROR });
    }

    const password_hash = await bcrypt.hash(password, 10);
    // El correo de la ficha no se reemplaza: al dueño real le sirve para recuperar su cuenta.
    await dbRun(
      db,
      'UPDATE clients SET password_hash = ?, name = ?, email = ?, must_change_password = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [password_hash, finalName, client.email || givenEmail || null, client.id]
    );
    // Aviso al correo que ya estaba registrado, por si la activó otra persona.
    if (client.email && isEmailConfigured()) {
      sendMail({
        to: client.email,
        subject: 'Se activó tu cuenta — Baal Kaatana',
        text: 'Hola:\n\nSe creó la contraseña de tu cuenta en Baal Kaatana Barber Shop. Si no fuiste tú, escríbenos al WhatsApp del local.\n\nBaal Kaatana Barber Shop'
      }).catch(() => console.error(`Aviso de activación sin enviar (cliente ${client.id})`));
    }
    const updated = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [client.id]);
    res.status(201).json({ token: signClientToken(updated), client: publicClient(updated) });
  } catch (error) {
    console.error('Error claiming client account:', error);
    res.status(500).json({ error: 'No pudimos crear tu cuenta. Intenta de nuevo.' });
  }
});

// POST - Activar la cuenta con el enlace del admin: el cliente pone su celular (debe coincidir
// con la ficha), su contraseña y acepta términos. El enlace sirve una vez y la sesión queda iniciada.
app.post('/api/auth/activate', rateLimit('activate', 30, 15 * 60 * 1000), async (req, res) => {
  try {
    const body = req.body || {};
    const token = String(body.token || '').trim();
    const phone = normalizePhone(body.phone_number);
    const password = String(body.password || '');

    if (!token) {
      return res.status(400).json({ error: ACTIVATION_INVALID_MESSAGE });
    }
    if (!isValidPhone(phone)) {
      return res.status(400).json({ error: 'Revisa tu número de celular' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    }
    if (body.accept_terms !== true) {
      return res.status(400).json({ error: 'Debes aceptar los términos para crear tu cuenta.' });
    }

    const row = await dbGet(
      db,
      "SELECT id, client_id, expires_at FROM account_activations WHERE token_hash = ? AND purpose = 'activar'",
      [hashActivationToken(token)]
    );
    if (!row || Date.now() >= row.expires_at) {
      return res.status(400).json({ error: ACTIVATION_INVALID_MESSAGE });
    }
    // Cada intento cuenta (también con celular distinto); al llegar al límite el enlace deja de servir.
    const attempt = await dbRun(
      db,
      'UPDATE account_activations SET attempts = attempts + 1 WHERE id = ? AND attempts < ?',
      [row.id, ACTIVATION_MAX_ATTEMPTS]
    );
    if (attempt.changes !== 1) {
      return res.status(400).json({ error: ACTIVATION_INVALID_MESSAGE });
    }

    const client = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [row.client_id]);
    if (!client) {
      return res.status(400).json({ error: ACTIVATION_INVALID_MESSAGE });
    }
    if (client.phone_number !== phone) {
      return res.status(400).json({ error: ACTIVATION_PHONE_MESSAGE });
    }
    if (hasAccount(client)) {
      return res.status(400).json({ error: 'Esta cuenta ya está activa. Inicia sesión.' });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const activated = await runInTransaction(db, async () => {
      // Borrar el enlace es lo que lo consume: si otra petición ya lo usó, aquí no queda nada.
      const used = await dbRun(db, 'DELETE FROM account_activations WHERE id = ?', [row.id]);
      if (used.changes !== 1) return false;
      await dbRun(
        db,
        'UPDATE clients SET password_hash = ?, must_change_password = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [password_hash, client.id]
      );
      return true;
    });
    if (!activated) {
      return res.status(400).json({ error: ACTIVATION_INVALID_MESSAGE });
    }
    const updated = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [client.id]);
    res.status(201).json({ token: signClientToken(updated), client: publicClient(updated) });
  } catch (error) {
    console.error('Error activating account:', error);
    res.status(500).json({ error: 'No pudimos activar tu cuenta. Intenta de nuevo.' });
  }
});

// POST - El cliente usa el enlace que le mandó el panel: 'clave' pide su celular y la contraseña
// nueva; 'celular', solo el número nuevo (no inicia sesión: sigue necesitando su contraseña).
app.post('/api/auth/account-link', rateLimit('account-link', 30, 15 * 60 * 1000), async (req, res) => {
  try {
    const body = req.body || {};
    const type = body.type;
    const token = String(body.token || '').trim();
    const phone = normalizePhone(body.phone_number);
    const password = String(body.password || '');
    const invalid = () => res.status(400).json({ error: ACTIVATION_INVALID_MESSAGE });

    if (!ACCOUNT_LINKS.includes(type) || !token) return invalid();
    if (!isValidPhone(phone)) return res.status(400).json({ error: 'Revisa tu número de celular' });
    if (type === 'clave' && password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    }

    const row = await dbGet(
      db,
      'SELECT id, client_id, expires_at FROM account_activations WHERE token_hash = ? AND purpose = ?',
      [hashActivationToken(token), type]
    );
    if (!row || Date.now() >= row.expires_at) return invalid();
    const attempt = await dbRun(
      db,
      'UPDATE account_activations SET attempts = attempts + 1 WHERE id = ? AND attempts < ?',
      [row.id, ACTIVATION_MAX_ATTEMPTS]
    );
    if (attempt.changes !== 1) return invalid();

    const client = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [row.client_id]);
    if (!client) return invalid();

    let column = 'phone_number';
    let value = phone;
    if (type === 'clave') {
      if (client.phone_number !== phone) return res.status(400).json({ error: ACTIVATION_PHONE_MESSAGE });
      column = 'password_hash';
      value = await bcrypt.hash(password, 10);
    } else {
      const owner = await dbGet(db, 'SELECT id FROM clients WHERE phone_number = ? AND id != ?', [phone, client.id]);
      if (owner) return res.status(409).json({ error: 'Ese número ya está registrado. Escríbenos al WhatsApp.' });
    }

    const done = await runInTransaction(db, async () => {
      // Borrar el enlace es lo que lo consume.
      const used = await dbRun(db, 'DELETE FROM account_activations WHERE id = ?', [row.id]);
      if (used.changes !== 1) return false;
      // Sube la versión del token: las sesiones abiertas se cierran.
      await dbRun(
        db,
        `UPDATE clients SET ${column} = ?, token_version = COALESCE(token_version, 0) + 1, must_change_password = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [value, client.id]
      );
      await dbRun(db, 'DELETE FROM password_resets WHERE client_id = ?', [client.id]);
      return true;
    });
    if (!done) return invalid();

    if (type === 'celular') return res.json({ ok: true });
    const updated = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [client.id]);
    loginAttempts.delete(updated.phone_number);
    res.json({ token: signClientToken(updated), client: publicClient(updated) });
  } catch (error) {
    console.error('Error using account link:', error);
    res.status(500).json({ error: 'No pudimos hacer el cambio. Intenta de nuevo.' });
  }
});

// POST - Cliente nuevo (su celular no existe): nombre, apellido, contraseña, correo
// opcional y aceptar términos. Si el celular ya tiene ficha, nunca se sobrescribe:
// esa persona la reclama con /api/auth/claim.
app.post('/api/auth/register', rateLimit('register', 10, 10 * 60 * 1000), async (req, res) => {
  try {
    const { name, last_name, password, email, accept_terms } = req.body || {};
    const phone = normalizePhone(req.body && req.body.phone_number);

    if (!isValidPhone(phone)) {
      return res.status(400).json({ error: 'Revisa tu número de celular' });
    }
    if (!name || !last_name || !password) {
      return res.status(400).json({ error: 'Escribe tu nombre, tu apellido y tu contraseña.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    }
    if (accept_terms !== true) {
      return res.status(400).json({ error: 'Debes aceptar los términos para crear tu cuenta.' });
    }
    const cleanEmail = String(email || '').trim() || null;
    if (cleanEmail && !isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Revisa tu correo electrónico.' });
    }
    const fullName = cleanName(name, last_name);
    if (!isValidName(fullName)) return res.status(400).json({ error: NAME_ERROR });

    const existing = await dbGet(db, 'SELECT * FROM clients WHERE phone_number = ?', [phone]);
    if (existing) {
      const status = hasAccount(existing) ? 'account' : 'claimable';
      return res.status(409).json({
        error: status === 'account'
          ? 'Ese celular ya tiene una cuenta. Inicia sesión.'
          : 'Ese celular ya es de un cliente. Confirma tu nombre y tu apellido para crear tu contraseña.',
        status
      });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const result = await dbRun(
      db,
      'INSERT INTO clients (phone_number, name, email, password_hash) VALUES (?, ?, ?, ?)',
      [phone, fullName, cleanEmail, password_hash]
    );
    const created = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [result.lastID]);
    res.status(201).json({ token: signClientToken(created), client: publicClient(created) });
  } catch (error) {
    console.error('Error registering client account:', error);
    if (error.message && error.message.includes('UNIQUE')) {
      return res.status(400).json({ error: 'Ese teléfono ya está registrado' });
    }
    res.status(500).json({ error: 'Error registering account' });
  }
});

// POST - Pedir un código para recuperar la contraseña. Responde siempre lo mismo, exista
// o no el celular, tenga cuenta o correo o no: así nadie averigua quién es cliente. El código
// sale por correo a la ficha (utils/mailer.js) y nunca va en la respuesta. Un código nuevo
// invalida el anterior. Límites: por IP (rateLimit) y por celular (3 pedidos cada 60 min).
app.post('/api/auth/forgot-password', rateLimit('forgot-password', 10, 15 * 60 * 1000), async (req, res) => {
  try {
    const phone = normalizePhone(req.body && req.body.phone_number);
    if (!isValidPhone(phone)) {
      return res.status(400).json({ error: 'Revisa tu número de celular' });
    }
    // Celular que ya pidió demasiados códigos: misma respuesta, no se envía nada.
    if (!takeQuota(resetPhoneRequests, phone, 3, 60 * 60 * 1000)) {
      return res.json({ message: RESET_REQUEST_MESSAGE });
    }

    const client = await dbGet(db, 'SELECT id, email, password_hash, google_id FROM clients WHERE phone_number = ?', [phone]);
    if (client && hasAccount(client)) {
      const code = makeResetCode();
      await runInTransaction(db, async () => {
        await dbRun(db, 'DELETE FROM password_resets WHERE client_id = ?', [client.id]);
        await dbRun(
          db,
          'INSERT INTO password_resets (client_id, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0)',
          [client.id, hashResetCode(code), Date.now() + RESET_CODE_TTL_MS]
        );
      });
      // Sin esperar al envío: el tiempo de respuesta no depende de Meta ni del SMTP.
      deliverResetCode({ client, phone, code }).catch(() => {});
    }
    res.json({ message: RESET_REQUEST_MESSAGE });
  } catch (error) {
    console.error('Error en forgot-password:', error);
    res.status(500).json({ error: 'No pudimos enviar el código. Intenta de nuevo.' });
  }
});

// POST - Definir la contraseña nueva con el código del correo. Cada código sirve una vez,
// vence en 15 min y admite 5 intentos (el intento se cuenta antes de comparar, así que dos
// peticiones a la vez no pasan el límite). Al cambiarla, las demás sesiones quedan cerradas.
app.post('/api/auth/reset-password', rateLimit('reset-password', 30, 15 * 60 * 1000), async (req, res) => {
  try {
    const body = req.body || {};
    const phone = normalizePhone(body.phone_number);
    const code = String(body.code || '').trim();
    const password = String(body.password || '');

    if (!isValidPhone(phone)) {
      return res.status(400).json({ error: 'Revisa tu número de celular' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    }
    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: RESET_INVALID_MESSAGE });
    }

    const client = await dbGet(db, 'SELECT id FROM clients WHERE phone_number = ?', [phone]);
    const reset = client
      ? await dbGet(db, 'SELECT id, code_hash, expires_at FROM password_resets WHERE client_id = ? ORDER BY id DESC LIMIT 1', [client.id])
      : null;
    const attempt = reset && Date.now() < reset.expires_at
      ? await dbRun(db, 'UPDATE password_resets SET attempts = attempts + 1 WHERE id = ? AND attempts < ?', [reset.id, RESET_MAX_ATTEMPTS])
      : null;
    if (!attempt || attempt.changes !== 1 || !resetCodeMatches(reset.code_hash, code)) {
      return res.status(400).json({ error: RESET_INVALID_MESSAGE });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const changed = await runInTransaction(db, async () => {
      // Borrar el código es lo que lo consume: si otra petición ya lo usó, aquí no queda nada.
      const used = await dbRun(db, 'DELETE FROM password_resets WHERE id = ?', [reset.id]);
      if (used.changes !== 1) return false;
      // Sube token_version: las sesiones abiertas con la clave anterior quedan cerradas.
      await dbRun(
        db,
        'UPDATE clients SET password_hash = ?, must_change_password = 0, token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [password_hash, client.id]
      );
      return true;
    });
    if (!changed) {
      return res.status(400).json({ error: RESET_INVALID_MESSAGE });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Error en reset-password:', error);
    res.status(500).json({ error: 'No pudimos cambiar tu contraseña. Intenta de nuevo.' });
  }
});

// PUT - Cambiar la contraseña temporal que puso el admin. Solo sirve si la cuenta la tiene pendiente.
app.put('/api/my/password', requireClientAuth, async (req, res) => {
  try {
    const { new_password } = req.body || {};
    const client = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [req.clientId]);
    if (!client) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }
    if (!client.must_change_password) {
      return res.status(400).json({ error: 'Tu contraseña no necesita cambio.' });
    }
    if (!new_password || new_password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    }
    const password_hash = await bcrypt.hash(new_password, 10);
    // Sube token_version: las sesiones anteriores quedan cerradas y esta recibe un token nuevo.
    await dbRun(
      db,
      'UPDATE clients SET password_hash = ?, must_change_password = 0, token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [password_hash, req.clientId]
    );
    await dbRun(db, 'DELETE FROM password_resets WHERE client_id = ?', [req.clientId]);
    const updated = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [req.clientId]);
    res.json({ token: signClientToken(updated), client: publicClient(updated) });
  } catch (error) {
    console.error('Error changing password:', error);
    res.status(500).json({ error: 'No pudimos cambiar tu contraseña' });
  }
});

// POST - Iniciar sesión con teléfono + contraseña
app.post('/api/auth/login', rateLimit('login', 30, 10 * 60 * 1000), async (req, res) => {
  try {
    const { password } = req.body;
    const phone_number = normalizePhone(req.body.phone_number);
    if (!phone_number || !password) {
      return res.status(400).json({ error: 'phone_number y password son requeridos' });
    }

    if (!takeQuota(loginAttempts, phone_number, 10, 15 * 60 * 1000)) {
      return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos o usa "Olvidé mi contraseña".' });
    }

    const client = await dbGet(db, 'SELECT * FROM clients WHERE phone_number = ?', [phone_number]);
    if (!client || !client.password_hash) {
      return res.status(401).json({ error: 'Teléfono o contraseña incorrectos' });
    }

    const valid = await bcrypt.compare(password, client.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Teléfono o contraseña incorrectos' });
    }

    loginAttempts.delete(phone_number);
    res.json({ token: signClientToken(client), client: publicClient(client) });
  } catch (error) {
    console.error('Error logging in client:', error);
    res.status(500).json({ error: 'Error logging in' });
  }
});

// GET - Perfil del cliente logueado (para validar la sesión al cargar la página)
app.get('/api/auth/me', requireClientAuth, async (req, res) => {
  try {
    const client = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [req.clientId]);
    if (!client) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }
    res.json(publicClient(client));
  } catch (error) {
    console.error('Error fetching own profile:', error);
    res.status(500).json({ error: 'Error fetching profile' });
  }
});

// PUT - El cliente logueado edita su propio perfil (solo lo suyo, a
// diferencia de PUT /api/clients/:id que es la edición desde el panel admin)
app.put('/api/my/profile', requireClientAuth, async (req, res) => {
  try {
    const existing = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [req.clientId]);
    if (!existing) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }

    const { name, phone_number, birthday, email } = req.body;

    const finalName = name !== undefined ? (name || null) : existing.name;
    // El celular es la llave de la cuenta: lo cambia el panel, o el cliente con el enlace que le mandamos.
    if (phone_number && normalizePhone(phone_number) !== existing.phone_number) {
      return res.status(403).json({ error: 'Para cambiar tu celular, escríbenos al WhatsApp.' });
    }
    const finalBirthday = birthday !== undefined ? (birthday || null) : existing.birthday;
    // El correo es opcional; si se escribe, debe ser válido. Dejarlo vacío lo quita.
    const givenEmail = email !== undefined ? String(email || '').trim() : undefined;
    if (givenEmail && !isValidEmail(givenEmail)) {
      return res.status(400).json({ error: 'Revisa tu correo electrónico.' });
    }
    const finalEmail = givenEmail !== undefined ? (givenEmail || null) : existing.email;
    // Solo se revisa si lo cambia: un nombre antiguo no bloquea el resto del perfil.
    if (finalName && finalName !== existing.name && !isValidName(cleanName(finalName))) {
      return res.status(400).json({ error: NAME_ERROR });
    }

    await dbRun(
      db,
      'UPDATE clients SET name = ?, birthday = ?, email = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [finalName, finalBirthday, finalEmail, req.clientId]
    );
    if (finalEmail !== existing.email) {
      await dbRun(db, 'DELETE FROM password_resets WHERE client_id = ?', [req.clientId]);
    }

    const updated = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [req.clientId]);
    res.json(publicClient(updated));
  } catch (error) {
    console.error('Error updating own profile:', error);
    if (error.message && error.message.includes('UNIQUE')) {
      return res.status(400).json({ error: 'Ese teléfono ya está registrado' });
    }
    res.status(500).json({ error: 'Error updating profile' });
  }
});

// =================== PORTAL DE CLIENTES: MIS CITAS Y RESEÑAS ===================

// GET - Mis citas (pasadas y futuras), con si ya la califiqué o no
// GET - Tarjeta Baal del cliente logueado (no depende de tener DNI cargado)
app.get('/api/my/loyalty', requireClientAuth, async (req, res) => {
  try {
    const client = await dbGet(db, 'SELECT * FROM clients WHERE id = ?', [req.clientId]);
    if (!client) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }
    res.json(await buildLoyaltyCard(client));
  } catch (error) {
    console.error('Error fetching own loyalty card:', error);
    res.status(500).json({ error: 'Error fetching loyalty card' });
  }
});

app.get('/api/my/appointments', requireClientAuth, async (req, res) => {
  try {
    const appointments = await dbAll(
      db,
      `SELECT a.*, s.name as service_name, s.price, s.duration_minutes as service_duration_minutes,
              b.name as barber_name, r.id as review_id, r.rating as review_rating,
              CASE WHEN a.client_id = ? THEN NULL ELSE c.name END as member_name
       FROM appointments a
       JOIN clients c ON a.client_id = c.id
       JOIN services s ON a.service_id = s.id
       JOIN barbers b ON a.barber_id = b.id
       LEFT JOIN reviews r ON r.appointment_id = a.id
       WHERE a.client_id = ? OR c.family_holder_id = ?
       ORDER BY a.appointment_date DESC, a.appointment_time DESC`,
      [req.clientId, req.clientId, req.clientId]
    );
    res.json(appointments);
  } catch (error) {
    console.error('Error fetching my appointments:', error);
    res.status(500).json({ error: 'Error fetching appointments' });
  }
});

// POST - Reservar desde Mi cuenta (cliente logueado): la cita va a su propia ficha
// y pasa por las mismas validaciones que la reserva de invitado.
app.post('/api/my/appointments', requireClientAuth, oneAtATime(bookOwnAppointment));

// PUT - Cancelar una cita propia (misma política de 1 hora que se muestra
// en el sitio al reservar)
app.put('/api/my/appointments/:id/cancel', requireClientAuth, async (req, res) => {
  try {
    const appt = await dbGet(db, `SELECT * FROM appointments WHERE id = ? AND ${OWN_OR_FAMILY_SQL}`, [req.params.id, req.clientId, req.clientId]);
    if (!appt) {
      return res.status(404).json({ error: 'Cita no encontrada' });
    }
    if (appt.status === 'cancelled') {
      return res.status(400).json({ error: 'Esta cita ya está cancelada' });
    }
    if (appt.status === 'completed') {
      return res.status(400).json({ error: 'No se puede cancelar una cita ya completada' });
    }

    const now = getNowInLima();
    if (appt.appointment_date < now.date) {
      return res.status(400).json({ error: 'Esta cita ya pasó' });
    }
    if (appt.appointment_date === now.date && timeToMinutes(appt.appointment_time) - now.minutes < 60) {
      return res.status(400).json({ error: 'Ya no se puede cancelar: faltan menos de 1 hora para tu cita' });
    }

    await runInTransaction(db, async () => {
      await dbRun(db, "UPDATE appointments SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [appt.id]);
      await syncAppointmentVisit(appt.id);
    });
    io.emit('appointment_cancelled', { id: appt.id });
    notifyAppointment(db, appt.id, 'cancelada');
    res.json({ success: true });
  } catch (error) {
    console.error('Error cancelling own appointment:', error);
    res.status(500).json({ error: 'Error cancelling appointment' });
  }
});

// PUT - Reprogramar una cita propia a otra fecha/hora (valida que el nuevo
// horario no choque con otra cita del mismo barbero, excluyendose a si misma)
app.put('/api/my/appointments/:id/reschedule', requireClientAuth, oneAtATime(async (req, res) => {
  try {
    const { appointment_date, appointment_time } = req.body;
    if (!appointment_date || !appointment_time) {
      return res.status(400).json({ error: 'appointment_date y appointment_time son requeridos' });
    }

    const appt = await dbGet(db, `SELECT * FROM appointments WHERE id = ? AND ${OWN_OR_FAMILY_SQL}`, [req.params.id, req.clientId, req.clientId]);
    if (!appt) {
      return res.status(404).json({ error: 'Cita no encontrada' });
    }
    if (appt.status !== 'pending') {
      return res.status(400).json({ error: 'Solo se pueden reprogramar citas pendientes' });
    }

    if (!isDate(appointment_date) || !isTime(appointment_time)) {
      return res.status(400).json({ error: 'Elige una fecha y hora válidas' });
    }
    const now = getNowInLima();
    // Misma regla que cancelar: no se puede mover una cita que ya pasó o a la que le falta menos de 1 hora.
    if (appt.appointment_date < now.date) {
      return res.status(400).json({ error: 'Esta cita ya pasó' });
    }
    if (appt.appointment_date === now.date && timeToMinutes(appt.appointment_time) - now.minutes < 60) {
      return res.status(400).json({ error: 'Ya no se puede reprogramar: faltan menos de 1 hora para tu cita' });
    }
    if (appointment_date < now.date || (appointment_date === now.date && timeToMinutes(appointment_time) <= now.minutes)) {
      return res.status(400).json({ error: 'Elige una fecha y hora futuras' });
    }

    const freeSlots = await getAvailableSlots(db, appt.barber_id, appointment_date, appt.service_id, appt.id);
    if (!freeSlots.some(t => timeToMinutes(t) === timeToMinutes(appointment_time))) {
      return res.status(400).json({ error: 'Ese horario ya no está disponible, elige otro' });
    }
    if (!takeQuota(rescheduleCount, req.clientId, MAX_RESCHEDULES_PER_DAY, 24 * 60 * 60 * 1000)) {
      return res.status(429).json({ error: 'Ya reprogramaste varias veces hoy. Escríbenos al WhatsApp.' });
    }

    await dbRun(
      db,
      'UPDATE appointments SET appointment_date = ?, appointment_time = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [appointment_date, appointment_time, appt.id]
    );
    const updated = await dbGet(
      db,
      `SELECT a.*, s.name as service_name, b.name as barber_name
       FROM appointments a JOIN services s ON a.service_id = s.id JOIN barbers b ON a.barber_id = b.id
       WHERE a.id = ?`,
      [appt.id]
    );
    io.emit('appointment_updated', updated);
    notifyAppointment(db, appt.id, 'cambiada');
    res.json(updated);
  } catch (error) {
    console.error('Error rescheduling own appointment:', error);
    res.status(500).json({ error: 'Error rescheduling appointment' });
  }
}));

// POST - Calificar una cita completada (una reseña por cita)
app.post('/api/my/reviews', requireClientAuth, async (req, res) => {
  try {
    const { appointment_id, rating, comment } = req.body;
    const ratingNum = parseInt(rating, 10);
    if (!appointment_id || !ratingNum || ratingNum < 1 || ratingNum > 5) {
      return res.status(400).json({ error: 'appointment_id y rating (1 a 5) son requeridos' });
    }

    const appt = await dbGet(db, 'SELECT * FROM appointments WHERE id = ? AND client_id = ?', [appointment_id, req.clientId]);
    if (!appt) {
      return res.status(404).json({ error: 'Cita no encontrada' });
    }
    if (appt.status !== 'completed') {
      return res.status(400).json({ error: 'Solo puedes calificar citas ya completadas' });
    }

    const existing = await dbGet(db, 'SELECT id FROM reviews WHERE appointment_id = ?', [appointment_id]);
    if (existing) {
      return res.status(400).json({ error: 'Ya calificaste esta cita' });
    }

    const result = await dbRun(
      db,
      'INSERT INTO reviews (appointment_id, client_id, barber_id, rating, comment) VALUES (?, ?, ?, ?, ?)',
      [appointment_id, req.clientId, appt.barber_id, ratingNum, comment || null]
    );
    const review = await dbGet(db, 'SELECT * FROM reviews WHERE id = ?', [result.lastID]);
    res.status(201).json(review);
  } catch (error) {
    console.error('Error creating review:', error);
    res.status(500).json({ error: 'Error creating review' });
  }
});

// Reseñas de un barbero: dos vistas. La pública no expone datos personales
// (solo nombre abreviado: "Fabrizio C."); la de admin trae el nombre completo.
const listBarberReviews = (barberId) => dbAll(
  db,
  `SELECT r.id, r.client_id, r.appointment_id, r.rating, r.comment, r.created_at,
          COALESCE(c.name, 'Cliente') as client_name
   FROM reviews r
   LEFT JOIN clients c ON r.client_id = c.id
   WHERE r.barber_id = ?
   ORDER BY r.created_at DESC`,
  [barberId]
);

const shortClientName = (name) => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] || 'Cliente';
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
};

const reviewSummary = (reviews) => ({
  average: reviews.length ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length : null,
  count: reviews.length
});

const isValidId = (value) => /^\d+$/.test(String(value));

// GET - Reseñas públicas de un barbero (para mostrar estrellas en el sitio)
app.get('/api/barbers/:id/reviews', async (req, res) => {
  if (!isValidId(req.params.id)) {
    return res.status(400).json({ error: 'ID de barbero inválido' });
  }
  try {
    const rows = await listBarberReviews(req.params.id);
    const reviews = rows.map(r => ({
      rating: r.rating,
      comment: r.comment,
      created_at: r.created_at,
      client_name: shortClientName(r.client_name)
    }));
    res.json({ reviews, ...reviewSummary(rows) });
  } catch (error) {
    console.error('Error fetching barber reviews:', error);
    res.status(500).json({ error: 'Error fetching reviews' });
  }
});

// GET - Reseñas de un barbero para el panel admin (nombre completo, IDs internos)
app.get('/api/admin/barbers/:id/reviews', requireAdminAuth, async (req, res) => {
  if (!isValidId(req.params.id)) {
    return res.status(400).json({ error: 'ID de barbero inválido' });
  }
  try {
    const reviews = await listBarberReviews(req.params.id);
    res.json({ reviews, ...reviewSummary(reviews) });
  } catch (error) {
    console.error('Error fetching admin barber reviews:', error);
    res.status(500).json({ error: 'Error fetching reviews' });
  }
});

// =================== FIDELIZACION ===================

// GET - Hitos configurados (ej: 5 visitas = 50% dscto)
app.get('/api/loyalty-rewards', requireAdminAuth, async (req, res) => {
  try {
    const rewards = await dbAll(db, 'SELECT * FROM loyalty_rewards ORDER BY visits_required');
    res.json(rewards);
  } catch (error) {
    console.error('Error fetching loyalty rewards:', error);
    res.status(500).json({ error: 'Error fetching loyalty rewards' });
  }
});

// POST - Crear hito nuevo
app.post('/api/loyalty-rewards', requireAdminAuth, async (req, res) => {
  try {
    const { visits_required, reward_description } = req.body;

    if (!visits_required || !reward_description) {
      return res.status(400).json({ error: 'visits_required y reward_description son requeridos' });
    }

    const result = await dbRun(
      db,
      'INSERT INTO loyalty_rewards (visits_required, reward_description) VALUES (?, ?)',
      [visits_required, reward_description]
    );
    const reward = await dbGet(db, 'SELECT * FROM loyalty_rewards WHERE id = ?', [result.lastID]);
    res.status(201).json(reward);
  } catch (error) {
    console.error('Error creating loyalty reward:', error);
    res.status(500).json({ error: 'Error creating loyalty reward' });
  }
});

// PUT - Editar hito
app.put('/api/loyalty-rewards/:id', requireAdminAuth, async (req, res) => {
  try {
    const { visits_required, reward_description } = req.body;
    const id = req.params.id;

    await dbRun(
      db,
      'UPDATE loyalty_rewards SET visits_required = ?, reward_description = ? WHERE id = ?',
      [visits_required, reward_description, id]
    );

    const reward = await dbGet(db, 'SELECT * FROM loyalty_rewards WHERE id = ?', [id]);
    if (!reward) {
      return res.status(404).json({ error: 'Reward not found' });
    }
    res.json(reward);
  } catch (error) {
    console.error('Error updating loyalty reward:', error);
    res.status(500).json({ error: 'Error updating loyalty reward' });
  }
});

// DELETE - Eliminar hito
app.delete('/api/loyalty-rewards/:id', requireAdminAuth, async (req, res) => {
  try {
    await dbRun(db, 'DELETE FROM loyalty_rewards WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting loyalty reward:', error);
    res.status(500).json({ error: 'Error deleting loyalty reward' });
  }
});

// Arma la respuesta de tarjeta de fidelizacion a partir de un cliente ya cargado
const buildLoyaltyCard = async (client) => {
  const visits = client.visits;
  const rewards = await dbAll(db, 'SELECT * FROM loyalty_rewards ORDER BY visits_required');
  const unlockedRewards = rewards.filter(r => visits >= r.visits_required);
  const nextReward = rewards.find(r => visits < r.visits_required) || null;

  let isBirthday = false;
  if (client.birthday) {
    const today = getTodayInLima();
    isBirthday = today.slice(5) === client.birthday.slice(5); // compara MM-DD
  }

  return {
    name: client.name,
    phone_number: client.phone_number,
    birthday: client.birthday,
    isBirthday,
    visits,
    rewards,
    unlockedRewards,
    nextReward
  };
};

app.get('/api/loyalty/card/:phone', requireAdminAuth, async (req, res) => {
  try {
    const client = await dbGet(db, 'SELECT * FROM clients WHERE phone_number = ?', [req.params.phone]);
    if (!client) {
      return res.status(404).json({ error: 'No encontramos un cliente con ese numero' });
    }
    res.json(await buildLoyaltyCard(client));
  } catch (error) {
    console.error('Error fetching loyalty card:', error);
    res.status(500).json({ error: 'Error fetching loyalty card' });
  }
});

// =================== INVENTARIO ===================

// GET - Obtener todos los items de inventario
app.get('/api/inventory', requireAdminAuth, async (req, res) => {
  try {
    const items = await dbAll(db, 'SELECT * FROM inventory_items ORDER BY name');
    res.json(items);
  } catch (error) {
    console.error('Error fetching inventory:', error);
    res.status(500).json({ error: 'Error fetching inventory' });
  }
});

// POST - Subir foto de un producto (devuelve la URL para guardar en el item)
app.post('/api/inventory/upload-image', requireAdminAuth, (req, res) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Error al subir la imagen' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No se recibió ninguna imagen' });
    }
    const ext = imageExtension(req.file.path);
    if (!ext) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'Sube una foto JPG, PNG, WEBP o GIF' });
    }
    const filename = `${path.parse(req.file.filename).name}${ext}`;
    fs.renameSync(req.file.path, path.join(uploadsDir, filename));
    res.status(201).json({ image_url: `/uploads/products/${filename}` });
  });
});

// POST - Crear item de inventario
app.post('/api/inventory', requireAdminAuth, async (req, res) => {
  try {
    const { name, current_stock, sale_price, barber_commission, image_url } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'name es requerido' });
    }

    const result = await dbRun(
      db,
      `INSERT INTO inventory_items (name, current_stock, sale_price, barber_commission, image_url)
       VALUES (?, ?, ?, ?, ?)`,
      [name, current_stock || 0, sale_price || 0, barber_commission || 0, image_url || null]
    );

    const item = await dbGet(db, 'SELECT * FROM inventory_items WHERE id = ?', [result.lastID]);
    res.status(201).json(item);
  } catch (error) {
    console.error('Error creating inventory item:', error);
    res.status(500).json({ error: 'Error creating inventory item' });
  }
});

// PUT - Editar item de inventario
app.put('/api/inventory/:id', requireAdminAuth, async (req, res) => {
  try {
    const { name, current_stock, sale_price, barber_commission, image_url } = req.body;
    const id = req.params.id;

    await dbRun(
      db,
      `UPDATE inventory_items
       SET name = ?, current_stock = ?, sale_price = ?, barber_commission = ?, image_url = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [name, current_stock, sale_price || 0, barber_commission || 0, image_url || null, id]
    );

    const item = await dbGet(db, 'SELECT * FROM inventory_items WHERE id = ?', [id]);

    if (!item) {
      return res.status(404).json({ error: 'Item not found' });
    }

    res.json(item);
  } catch (error) {
    console.error('Error updating inventory item:', error);
    res.status(500).json({ error: 'Error updating inventory item' });
  }
});

// DELETE - Eliminar item de inventario
app.delete('/api/inventory/:id', requireAdminAuth, async (req, res) => {
  try {
    await dbRun(db, 'DELETE FROM inventory_items WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting inventory item:', error);
    res.status(500).json({ error: 'Error deleting inventory item' });
  }
});

// POST - Registrar entrada o salida de stock
app.post('/api/inventory/:id/movements', requireAdminAuth, async (req, res) => {
  try {
    const itemId = req.params.id;
    const { type, quantity, note } = req.body;

    if (type !== 'in' && type !== 'out') {
      return res.status(400).json({ error: "type debe ser 'in' o 'out'" });
    }
    if (!quantity || quantity <= 0) {
      return res.status(400).json({ error: 'quantity debe ser mayor a 0' });
    }

    const item = await dbGet(db, 'SELECT * FROM inventory_items WHERE id = ?', [itemId]);
    if (!item) {
      return res.status(404).json({ error: 'Item not found' });
    }

    const newStock = type === 'in' ? item.current_stock + quantity : item.current_stock - quantity;

    await dbRun(
      db,
      'UPDATE inventory_items SET current_stock = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [newStock, itemId]
    );

    await dbRun(
      db,
      'INSERT INTO inventory_movements (item_id, type, quantity, note) VALUES (?, ?, ?, ?)',
      [itemId, type, quantity, note || null]
    );

    const updatedItem = await dbGet(db, 'SELECT * FROM inventory_items WHERE id = ?', [itemId]);
    res.json(updatedItem);
  } catch (error) {
    console.error('Error registering inventory movement:', error);
    res.status(500).json({ error: 'Error registering inventory movement' });
  }
});

// =================== VENTA DE PRODUCTOS ===================

// POST - Vender un producto a un cliente (descuenta stock, cuenta como
// ingreso y calcula la comision del barbero como % de la venta, definido
// al momento de vender)
app.post('/api/product-sales', requireAdminAuth, async (req, res) => {
  try {
    const { inventory_item_id, barber_id, quantity, client_id, commission_percent } = req.body;

    if (!inventory_item_id || !barber_id || !quantity || quantity <= 0) {
      return res.status(400).json({ error: 'inventory_item_id, barber_id y quantity son requeridos' });
    }

    const item = await dbGet(db, 'SELECT * FROM inventory_items WHERE id = ?', [inventory_item_id]);
    if (!item) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }
    if (item.current_stock < quantity) {
      return res.status(400).json({ error: 'No hay suficiente stock para esta venta' });
    }

    const unitPrice = item.sale_price || 0;
    const totalAmount = unitPrice * quantity;
    const commissionPercent = parseFloat(commission_percent) || 0;
    const totalCommission = totalAmount * (commissionPercent / 100);
    const unitCommission = totalCommission / quantity;
    const today = getTodayInLima();

    await dbRun(
      db,
      'UPDATE inventory_items SET current_stock = current_stock - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [quantity, inventory_item_id]
    );

    await dbRun(
      db,
      "INSERT INTO inventory_movements (item_id, type, quantity, note) VALUES (?, 'out', ?, 'Venta a cliente')",
      [inventory_item_id, quantity]
    );

    const result = await dbRun(
      db,
      `INSERT INTO product_sales (inventory_item_id, barber_id, quantity, unit_price, unit_commission, total_amount, total_commission, sale_date, client_id, commission_percent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [inventory_item_id, barber_id, quantity, unitPrice, unitCommission, totalAmount, totalCommission, today, client_id || null, commissionPercent]
    );

    const sale = await dbGet(
      db,
      `SELECT ps.*, i.name as item_name, b.name as barber_name, c.name as client_name
       FROM product_sales ps
       JOIN inventory_items i ON ps.inventory_item_id = i.id
       JOIN barbers b ON ps.barber_id = b.id
       LEFT JOIN clients c ON ps.client_id = c.id
       WHERE ps.id = ?`,
      [result.lastID]
    );

    io.emit('new_product_sale', sale);
    res.status(201).json(sale);
  } catch (error) {
    console.error('Error registering product sale:', error);
    res.status(500).json({ error: 'Error registering product sale' });
  }
});

// GET - Listar ventas de productos recientes
app.get('/api/product-sales', requireAdminAuth, async (req, res) => {
  try {
    const sales = await dbAll(
      db,
      `SELECT ps.*, i.name as item_name, b.name as barber_name, c.name as client_name
       FROM product_sales ps
       JOIN inventory_items i ON ps.inventory_item_id = i.id
       JOIN barbers b ON ps.barber_id = b.id
       LEFT JOIN clients c ON ps.client_id = c.id
       ORDER BY ps.created_at DESC
       LIMIT 50`
    );
    res.json(sales);
  } catch (error) {
    console.error('Error fetching product sales:', error);
    res.status(500).json({ error: 'Error fetching product sales' });
  }
});

// =================== TIPOS DE EGRESO (servicio/otros) ===================

// GET - Obtener tipos de egreso (Luz, Internet, Sueldos, ...)
app.get('/api/expense-types', requireAdminAuth, async (req, res) => {
  try {
    const types = await dbAll(db, 'SELECT * FROM expense_types ORDER BY name');
    res.json(types);
  } catch (error) {
    console.error('Error fetching expense types:', error);
    res.status(500).json({ error: 'Error fetching expense types' });
  }
});

// POST - Crear un tipo de egreso nuevo
app.post('/api/expense-types', requireAdminAuth, async (req, res) => {
  try {
    const { name, category } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'name es requerido' });
    }
    if (category !== 'fijo' && category !== 'operativo') {
      return res.status(400).json({ error: "category debe ser 'fijo' u 'operativo'" });
    }

    const result = await dbRun(db, 'INSERT INTO expense_types (name, category) VALUES (?, ?)', [name, category]);
    const type = await dbGet(db, 'SELECT * FROM expense_types WHERE id = ?', [result.lastID]);
    res.status(201).json(type);
  } catch (error) {
    if (error.message && error.message.includes('UNIQUE')) {
      return res.status(400).json({ error: 'Ese tipo ya existe' });
    }
    console.error('Error creating expense type:', error);
    res.status(500).json({ error: 'Error creating expense type' });
  }
});

// =================== FINANZAS (EGRESOS) ===================

const EXPENSE_SELECT = `
  SELECT e.*, i.name as item_name
  FROM expenses e
  LEFT JOIN inventory_items i ON e.inventory_item_id = i.id
`;

// GET - Obtener egresos (opcionalmente filtrados por mes)
app.get('/api/expenses', requireAdminAuth, async (req, res) => {
  try {
    const { year, month } = req.query;
    let expenses;

    if (year && month) {
      const prefix = `${year}-${String(month).padStart(2, '0')}`;
      expenses = await dbAll(
        db,
        `${EXPENSE_SELECT} WHERE strftime('%Y-%m', e.expense_date) = ? ORDER BY e.expense_date DESC`,
        [prefix]
      );
    } else {
      expenses = await dbAll(db, `${EXPENSE_SELECT} ORDER BY e.expense_date DESC`);
    }

    res.json(expenses);
  } catch (error) {
    console.error('Error fetching expenses:', error);
    res.status(500).json({ error: 'Error fetching expenses' });
  }
});

// POST - Crear egreso. Si es de producto, suma el stock comprado al inventario.
app.post('/api/expenses', requireAdminAuth, async (req, res) => {
  try {
    const { kind, inventory_item_id, quantity, service_type, description, amount, expense_date } = req.body;

    if (!kind || !amount || !expense_date) {
      return res.status(400).json({ error: 'kind, amount y expense_date son requeridos' });
    }

    if (kind === 'producto') {
      if (!inventory_item_id || !quantity || quantity <= 0) {
        return res.status(400).json({ error: 'Para egresos de producto, inventory_item_id y quantity son requeridos' });
      }

      const item = await dbGet(db, 'SELECT * FROM inventory_items WHERE id = ?', [inventory_item_id]);
      if (!item) {
        return res.status(404).json({ error: 'Producto no encontrado' });
      }

      await dbRun(
        db,
        'UPDATE inventory_items SET current_stock = current_stock + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [quantity, inventory_item_id]
      );
      await dbRun(
        db,
        "INSERT INTO inventory_movements (item_id, type, quantity, note) VALUES (?, 'in', ?, 'Compra registrada en Finanzas')",
        [inventory_item_id, quantity]
      );
    } else if (kind === 'servicio') {
      if (!service_type) {
        return res.status(400).json({ error: 'Para egresos de servicio/otros, service_type es requerido' });
      }
    } else if (kind === 'sueldo') {
      if (!description || !description.trim()) {
        return res.status(400).json({ error: 'Para sueldos, el nombre del empleado (description) es requerido' });
      }
    } else {
      return res.status(400).json({ error: "kind debe ser 'producto', 'servicio' o 'sueldo'" });
    }

    const result = await dbRun(
      db,
      `INSERT INTO expenses (kind, inventory_item_id, quantity, service_type, description, amount, expense_date)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        kind,
        kind === 'producto' ? inventory_item_id : null,
        kind === 'producto' ? quantity : null,
        kind === 'servicio' ? service_type : null,
        description || null,
        amount,
        expense_date
      ]
    );

    const expense = await dbGet(db, `${EXPENSE_SELECT} WHERE e.id = ?`, [result.lastID]);
    res.status(201).json(expense);
  } catch (error) {
    console.error('Error creating expense:', error);
    res.status(500).json({ error: 'Error creating expense' });
  }
});

// PUT - Editar egreso (solo monto, fecha y descripcion; el tipo/producto/cantidad
// no se pueden cambiar aca para no desincronizar el stock ya sumado)
app.put('/api/expenses/:id', requireAdminAuth, async (req, res) => {
  try {
    const { description, amount, expense_date } = req.body;
    const id = req.params.id;

    await dbRun(
      db,
      'UPDATE expenses SET description = ?, amount = ?, expense_date = ? WHERE id = ?',
      [description, amount, expense_date, id]
    );

    const expense = await dbGet(db, `${EXPENSE_SELECT} WHERE e.id = ?`, [id]);

    if (!expense) {
      return res.status(404).json({ error: 'Expense not found' });
    }

    res.json(expense);
  } catch (error) {
    console.error('Error updating expense:', error);
    res.status(500).json({ error: 'Error updating expense' });
  }
});

// DELETE - Eliminar egreso (si era de producto, revierte el stock que habia sumado)
app.delete('/api/expenses/:id', requireAdminAuth, async (req, res) => {
  try {
    const expense = await dbGet(db, 'SELECT * FROM expenses WHERE id = ?', [req.params.id]);

    if (!expense) {
      return res.status(404).json({ error: 'Expense not found' });
    }

    if (expense.kind === 'producto' && expense.inventory_item_id) {
      await dbRun(
        db,
        'UPDATE inventory_items SET current_stock = current_stock - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [expense.quantity, expense.inventory_item_id]
      );
      await dbRun(
        db,
        "INSERT INTO inventory_movements (item_id, type, quantity, note) VALUES (?, 'out', ?, 'Egreso eliminado en Finanzas')",
        [expense.inventory_item_id, expense.quantity]
      );
    }

    await dbRun(db, 'DELETE FROM expenses WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting expense:', error);
    res.status(500).json({ error: 'Error deleting expense' });
  }
});

// GET - Reporte mensual (citas por origen, ingresos, egresos, ranking de barberos, stock bajo)
app.get('/api/stats/monthly', requireAdminAuth, async (req, res) => {
  try {
    const now = new Date();
    const year = req.query.year || now.getFullYear();
    const month = req.query.month || (now.getMonth() + 1);
    const prefix = `${year}-${String(month).padStart(2, '0')}`;

    const appointmentsBySource = await dbAll(
      db,
      `SELECT source, COUNT(*) as count FROM appointments
       WHERE strftime('%Y-%m', appointment_date) = ? AND status != 'cancelled'
       GROUP BY source`,
      [prefix]
    );

    const revenueRow = await dbGet(
      db,
      `SELECT SUM(s.price) as total FROM appointments a
       JOIN services s ON a.service_id = s.id
       WHERE strftime('%Y-%m', a.appointment_date) = ? AND a.status != 'cancelled'`,
      [prefix]
    );

    const expensesByCategory = await dbAll(
      db,
      `SELECT COALESCE(i.name, e.service_type) as category, SUM(e.amount) as total
       FROM expenses e
       LEFT JOIN inventory_items i ON e.inventory_item_id = i.id
       WHERE strftime('%Y-%m', e.expense_date) = ? AND e.kind != 'sueldo'
       GROUP BY category`,
      [prefix]
    );

    const totalExpensesRow = await dbGet(
      db,
      "SELECT SUM(amount) as total FROM expenses WHERE strftime('%Y-%m', expense_date) = ?",
      [prefix]
    );

    // Sueldos: propio kind, desglosado por empleado (description = nombre).
    const salaries = await dbAll(
      db,
      `SELECT description as employee_name, amount, expense_date
       FROM expenses
       WHERE kind = 'sueldo' AND strftime('%Y-%m', expense_date) = ?
       ORDER BY description`,
      [prefix]
    );

    // Gastos fijos: solo servicio/otros cuyo tipo esta marcado como 'fijo'.
    const fixedExpensesRow = await dbGet(
      db,
      `SELECT SUM(e.amount) as total FROM expenses e
       JOIN expense_types et ON e.service_type = et.name
       WHERE e.kind = 'servicio' AND et.category = 'fijo' AND strftime('%Y-%m', e.expense_date) = ?`,
      [prefix]
    );

    // Gastos operativos: compras de producto + servicio/otros marcados 'operativo'.
    const operationalExpensesRow = await dbGet(
      db,
      `SELECT SUM(e.amount) as total FROM expenses e
       LEFT JOIN expense_types et ON e.service_type = et.name
       WHERE strftime('%Y-%m', e.expense_date) = ?
         AND (e.kind = 'producto' OR (e.kind = 'servicio' AND et.category = 'operativo'))`,
      [prefix]
    );

    const topBarbers = await dbAll(
      db,
      `SELECT b.name as barber_name, COUNT(*) as appointment_count
       FROM appointments a
       JOIN barbers b ON a.barber_id = b.id
       WHERE strftime('%Y-%m', a.appointment_date) = ? AND a.status != 'cancelled'
       GROUP BY a.barber_id
       ORDER BY appointment_count DESC`,
      [prefix]
    );

    const productRevenueRow = await dbGet(
      db,
      `SELECT SUM(total_amount) as total FROM product_sales WHERE strftime('%Y-%m', sale_date) = ?`,
      [prefix]
    );

    const commissionsRow = await dbGet(
      db,
      `SELECT SUM(total_commission) as total FROM product_sales WHERE strftime('%Y-%m', sale_date) = ?`,
      [prefix]
    );

    const barberProductRanking = await dbAll(
      db,
      `SELECT b.name as barber_name, SUM(ps.quantity) as units_sold, SUM(ps.total_amount) as revenue, SUM(ps.total_commission) as commission
       FROM product_sales ps
       JOIN barbers b ON ps.barber_id = b.id
       WHERE strftime('%Y-%m', ps.sale_date) = ?
       GROUP BY ps.barber_id
       ORDER BY units_sold DESC`,
      [prefix]
    );

    const productRotation = await dbAll(
      db,
      `SELECT i.name as item_name, SUM(ps.quantity) as units_sold
       FROM product_sales ps
       JOIN inventory_items i ON ps.inventory_item_id = i.id
       WHERE strftime('%Y-%m', ps.sale_date) = ?
       GROUP BY ps.inventory_item_id
       ORDER BY units_sold DESC`,
      [prefix]
    );

    // Consumo de bebidas de cortesia este mes, para comparar contra el total
    // de citas (appointmentsBySource) y detectar si no es proporcional.
    const courtesyConsumption = await dbAll(
      db,
      `SELECT i.name as item_name, COUNT(*) as count
       FROM appointments a
       JOIN inventory_items i ON a.courtesy_item_id = i.id
       WHERE strftime('%Y-%m', a.appointment_date) = ? AND a.status != 'cancelled'
       GROUP BY a.courtesy_item_id
       ORDER BY count DESC`,
      [prefix]
    );

    const productRevenue = productRevenueRow.total || 0;
    const totalCommissions = commissionsRow.total || 0;
    const revenue = (revenueRow.total || 0) + productRevenue;
    const totalExpenses = totalExpensesRow.total || 0;
    const totalSalaries = salaries.reduce((sum, s) => sum + s.amount, 0);
    const totalFixed = fixedExpensesRow.total || 0;
    const totalOperational = operationalExpensesRow.total || 0;

    res.json({
      year: Number(year),
      month: Number(month),
      appointmentsBySource: {
        bot: appointmentsBySource.find(r => r.source === 'bot')?.count || 0,
        walk_in: appointmentsBySource.find(r => r.source === 'walk_in')?.count || 0
      },
      revenue,
      productRevenue,
      totalExpenses,
      totalCommissions,
      totalFixed,
      totalOperational,
      totalSalaries,
      salaries,
      expensesByCategory,
      netIncome: revenue - totalExpenses - totalCommissions,
      topBarbers,
      barberProductRanking,
      productRotation,
      courtesyConsumption
    });
  } catch (error) {
    console.error('Error fetching monthly stats:', error);
    res.status(500).json({ error: 'Error fetching monthly stats' });
  }
});

// GET - Obtener estadísticas
app.get('/api/stats', requireAdminAuth, async (req, res) => {
  try {
    const totalAppointments = await dbGet(
      db,
      'SELECT COUNT(*) as count FROM appointments'
    );

    const completedAppointments = await dbGet(
      db,
      "SELECT COUNT(*) as count FROM appointments WHERE status = 'completed'"
    );

    const totalClients = await dbGet(
      db,
      'SELECT COUNT(*) as count FROM clients'
    );

    const revenue = await dbGet(
      db,
      `SELECT SUM(s.price) as total FROM appointments a
       JOIN services s ON a.service_id = s.id
       WHERE a.status != 'cancelled'`
    );

    const productRevenue = await dbGet(db, 'SELECT SUM(total_amount) as total FROM product_sales');

    res.json({
      totalAppointments: totalAppointments.count,
      completedAppointments: completedAppointments.count,
      totalClients: totalClients.count,
      revenue: (revenue.total || 0) + (productRevenue.total || 0)
    });
  } catch (error) {
    console.error('Error fetching stats:', error);
    res.status(500).json({ error: 'Error fetching stats' });
  }
});

// =================== SOCKET.IO ===================

// Solo entran al socket los clientes que envien un token de admin valido en auth.token.
io.use((socket, next) => {
  if (readAdminToken(socket.handshake.auth?.token)) return next();
  next(new Error('No autorizado'));
});

io.on('connection', (socket) => {
  console.log('Admin connected:', socket.id);

  // El socket no vive más que el token con el que entró.
  const { exp = 0 } = readAdminToken(socket.handshake.auth?.token) || {};
  const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, exp * 1000 - Date.now()));
  socket.on('disconnect', () => clearTimeout(expiry));

  // Enviar citas actuales al conectar
  (async () => {
    try {
      const appointments = await dbAll(
        db,
        `SELECT a.*, s.name as service_name, s.price, s.duration_minutes as service_duration_minutes, b.name as barber_name, c.phone_number,
                COALESCE(c.name, a.walk_in_client_name) as client_name,
                c.dni as client_dni, c.email as client_email, c.visits as client_visits,
                ${CLIENT_HAS_ACCOUNT_SQL},
              ci.name as courtesy_item_name
         FROM appointments a
         JOIN services s ON a.service_id = s.id
         JOIN barbers b ON a.barber_id = b.id
         LEFT JOIN clients c ON a.client_id = c.id
       LEFT JOIN inventory_items ci ON a.courtesy_item_id = ci.id
         ORDER BY a.appointment_date DESC, a.appointment_time DESC`
      );
      socket.emit('load_appointments', appointments.map(toAppointmentRow));
    } catch (error) {
      console.error('Error loading appointments:', error);
    }
  })();

  socket.on('disconnect', () => {
    console.log('Admin disconnected:', socket.id);
  });
});

// =================== MANEJO DE ERRORES ===================

// Bot de WhatsApp del local: el admin ve su estado y le pide vincular o desvincular; el programa
// de la laptop consulta /api/bot/sync con su clave (ver utils/whatsappOutbox.js).
const sendPanelStatus = async (res) => {
  try {
    res.json(await panelStatus(db));
  } catch (error) {
    console.error('Error consultando el bot de WhatsApp:', error.message);
    res.status(500).json({ error: 'No se pudo consultar el bot' });
  }
};
app.get('/api/admin/whatsapp', requireAdminAuth, (req, res) => sendPanelStatus(res));
app.post('/api/admin/whatsapp', requireAdminAuth, (req, res) => {
  sendCommand('link');
  return sendPanelStatus(res);
});
app.delete('/api/admin/whatsapp', requireAdminAuth, (req, res) => {
  sendCommand('unlink');
  return sendPanelStatus(res);
});
app.post('/api/bot/sync', async (req, res) => {
  if (!validAgentToken(bearerToken(req))) return res.status(401).json({ error: 'No autorizado' });
  try {
    res.json(await agentSync(db, req.body || {}, () => req.socket.destroyed));
  } catch (error) {
    console.error('Error en la consulta del bot:', error.message);
    res.status(500).json({ error: 'Error consultando los mensajes' });
  }
});

app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// =================== INICIAR SERVIDOR ===================

startReminders(db);

httpServer.listen(PORT, () => {
  console.log(`\n✅ Backend running on port ${PORT}`);
  console.log(`🔗 API Base: http://localhost:${PORT}/api\n`);
});

export default app;
