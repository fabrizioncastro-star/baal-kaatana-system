// Avisos de cita: confirmación, cambio, cancelación y recordatorio, por correo y
// WhatsApp. Cada canal se activa solo cuando está configurado en backend/.env. Nunca frenan
// ni hacen fallar una reserva: los errores solo se registran con el id de la cita.
import { dbAll, dbGet, dbRun } from './dbHelpers.js';
import { getNowInLima, timeToMinutes } from './availability.js';
import { PUBLIC_WEB_URL } from '../config/env.js';
import { isEmailConfigured, sendMail } from './mailer.js';
import { isWhatsAppNoticeConfigured, sendWhatsAppNotice } from './whatsapp.js';
import { isBotEnabled, queueMessage } from './whatsappOutbox.js';

// Horas antes de la cita en que sale el recordatorio.
const REMINDER_HOURS = Number(process.env.REMINDER_HOURS || 24);

const TEXTS = {
  confirmada: { subject: 'Tu cita está confirmada', intro: 'Tu cita en Baal Kaatana Barber Shop está confirmada.' },
  cambiada: { subject: 'Tu cita cambió', intro: 'Actualizamos tu cita en Baal Kaatana Barber Shop. Así queda:' },
  cancelada: { subject: 'Tu cita fue cancelada', intro: 'Se canceló tu cita en Baal Kaatana Barber Shop.' },
  recordatorio: { subject: 'Recordatorio de tu cita', intro: 'Te recordamos tu cita en Baal Kaatana Barber Shop.' }
};

const minutesUntil = (date, time) => {
  const now = getNowInLima();
  const days = (Date.parse(date) - Date.parse(now.date)) / 864e5;
  return days * 1440 + timeToMinutes(time) - now.minutes;
};

const formatDate = (iso) => new Intl.DateTimeFormat('es-PE', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
const formatTime = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};

const isPhone = (value) => /^\d{8,15}$/.test(String(value || ''));
const oneLine = (value) => String(value || '').replace(/\s+/g, ' ').trim();

// Tope de avisos por destinatario al día: nadie puede usar el sistema para llenar un buzón ajeno.
const MAX_NOTICES_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const recentNotices = new Map();
const underLimit = (to) => {
  const now = Date.now();
  const recent = (recentNotices.get(to) || []).filter((t) => now - t < DAY_MS);
  if (recent.length >= MAX_NOTICES_PER_DAY) return false;
  recentNotices.set(to, [...recent, now]);
  return true;
};

export const notifyAppointment = async (db, appointmentId, event) => {
  try {
    const a = await dbGet(
      db,
      `SELECT a.appointment_date, a.appointment_time, s.name as service_name, b.name as barber_name,
              c.name, c.phone_number, c.email, h.name as holder_name, h.phone_number as holder_phone, h.email as holder_email
       FROM appointments a
       JOIN services s ON a.service_id = s.id
       JOIN barbers b ON a.barber_id = b.id
       JOIN clients c ON a.client_id = c.id
       LEFT JOIN clients h ON c.family_holder_id = h.id
       WHERE a.id = ?`,
      [appointmentId]
    );
    if (!a) return;
    const left = minutesUntil(a.appointment_date, a.appointment_time);
    if (left <= 0) return; // citas pasadas o de mostrador en el momento: no se avisa

    // Si la cita ya está dentro del plazo del recordatorio, este aviso lo reemplaza.
    if (event !== 'cancelada' && event !== 'recordatorio') {
      await dbRun(db, 'UPDATE appointments SET reminder_sent_at = ? WHERE id = ?', [left <= REMINDER_HOURS * 60 ? new Date().toISOString() : null, appointmentId]);
    }

    // Un familiar usa su propio contacto; si no tiene, el de su titular.
    const phone = isPhone(a.phone_number) ? a.phone_number : (isPhone(a.holder_phone) ? a.holder_phone : null);
    const email = a.email || a.holder_email || null;
    const toHolder = !isPhone(a.phone_number) && a.holder_name;
    const greeting = oneLine(toHolder ? a.holder_name : a.name).slice(0, 60) || 'cliente';
    const service = oneLine(toHolder ? `${a.service_name} para ${a.name}` : a.service_name);
    const date = formatDate(a.appointment_date);
    const time = formatTime(a.appointment_time);
    const { subject, intro } = TEXTS[event];
    const link = event === 'cancelada' ? `${PUBLIC_WEB_URL}/reservar-citas.html` : `${PUBLIC_WEB_URL}/mi-cuenta.html`;

    // Mismo texto para el correo y el WhatsApp del local.
    const text = [
      `Hola, ${greeting}:`, '', intro, '',
      `Servicio: ${service}`,
      `Barbero: ${a.barber_name}`,
      `Fecha: ${date}`,
      `Hora: ${time}`, '',
      event === 'cancelada' ? `Puedes volver a reservar aquí: ${link}` : `Puedes verla, reprogramarla o cancelarla en tu cuenta: ${link}`,
      '', 'Baal Kaatana Barber Shop'
    ].join('\n');

    const jobs = [];
    if (email && isEmailConfigured() && underLimit(email)) {
      jobs.push(sendMail({ to: email, subject: `${subject} — Baal Kaatana`, text }));
    }
    // La cola del bot del local tiene prioridad sobre la API de Meta (que cobra por mensaje).
    if (phone && isBotEnabled()) {
      if (underLimit(phone)) jobs.push(queueMessage(db, { appointmentId, phone, text, expiresAt: Date.now() + left * 60000 }));
    } else if (phone && isWhatsAppNoticeConfigured(event) && underLimit(phone)) {
      jobs.push(sendWhatsAppNotice({ phone, event, params: [greeting, `${service} con ${oneLine(a.barber_name)}`, date, time] }));
    }
    for (const job of await Promise.allSettled(jobs)) {
      if (job.status === 'rejected') console.error(`Aviso de la cita ${appointmentId} (${event}) falló:`, job.reason?.message);
    }
  } catch (error) {
    console.error(`Error preparando el aviso de la cita ${appointmentId}:`, error.message);
  }
};

// Recordatorios: cada 10 minutos busca las citas pendientes que ya entraron en el plazo.
export const startReminders = (db) => {
  const run = async () => {
    if (!isEmailConfigured() && !isBotEnabled() && !isWhatsAppNoticeConfigured('recordatorio')) return;
    try {
      const today = getNowInLima().date;
      const pending = await dbAll(
        db,
        "SELECT id, appointment_date, appointment_time FROM appointments WHERE status = 'pending' AND client_id IS NOT NULL AND reminder_sent_at IS NULL AND appointment_date >= ?",
        [today]
      );
      for (const a of pending) {
        const left = minutesUntil(a.appointment_date, a.appointment_time);
        if (left <= 0 || left > REMINDER_HOURS * 60) continue;
        // Se marca antes de enviar: si el envío falla, no se repite cada 10 minutos.
        await dbRun(db, 'UPDATE appointments SET reminder_sent_at = ? WHERE id = ?', [new Date().toISOString(), a.id]);
        await notifyAppointment(db, a.id, 'recordatorio');
      }
    } catch (error) {
      console.error('Error revisando recordatorios:', error.message);
    }
  };
  setTimeout(run, 5000);
  setInterval(run, 10 * 60 * 1000);
};
