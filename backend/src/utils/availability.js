import { dbGet, dbAll } from './dbHelpers.js';

// La barbería opera en hora de Lima, Peru. No depender de la zona horaria
// del servidor (puede estar en UTC u otra) para calcular el dia de semana
// ni la hora actual.
const LIMA_TIMEZONE = 'America/Lima';

// Slots candidatos cada 15 minutos (permite horarios como 10:15, 11:45, etc,
// que es lo que realmente dura cada servicio).
const SLOT_STEP_MINUTES = 15;
const DEFAULT_DURATION_MINUTES = 30;

const timeToMinutes = (time) => {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
};

const minutesToTime = (totalMinutes) => {
  const hour = Math.floor(totalMinutes / 60);
  const minute = totalMinutes % 60;
  return `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
};

const getNowInLima = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: LIMA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(new Date());

  const value = (type) => parts.find(p => p.type === type).value;

  return {
    date: `${value('year')}-${value('month')}-${value('day')}`,
    minutes: Number(value('hour')) * 60 + Number(value('minute'))
  };
};

export const getTodayInLima = () => getNowInLima().date;
export { getNowInLima, timeToMinutes };

// Genera los horarios libres de un barbero para una fecha (YYYY-MM-DD) y un
// servicio dado, segun su horario de trabajo configurado en el panel admin,
// descontando el rango que ocupan las citas ya reservadas ese dia (cada una
// segun la duracion de SU servicio, no un bloque fijo de una hora) y sin
// ofrecer horas que ya pasaron si la fecha es hoy. Usado por la API publica
// (/api/availability) y el widget de reservas del sitio.
export const getAvailableSlots = async (db, barberId, date, serviceId, exceptAppointmentId = 0) => {
  const dayOfWeek = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: LIMA_TIMEZONE });

  const schedule = await dbGet(
    db,
    'SELECT start_time, end_time FROM barber_availability WHERE barber_id = ? AND day_of_week = ?',
    [barberId, dayOfWeek]
  );

  if (!schedule) {
    return [];
  }

  const service = await dbGet(db, 'SELECT duration_minutes FROM services WHERE id = ?', [serviceId]);
  const duration = service?.duration_minutes || DEFAULT_DURATION_MINUTES;

  const startMinutes = timeToMinutes(schedule.start_time);
  const endMinutes = timeToMinutes(schedule.end_time);

  const booked = await dbAll(
    db,
    `SELECT a.appointment_time, s.duration_minutes FROM appointments a
     JOIN services s ON a.service_id = s.id
     WHERE a.barber_id = ? AND a.appointment_date = ? AND a.status != 'cancelled' AND a.id != ?`,
    [barberId, date, exceptAppointmentId]
  );
  const bookedRanges = booked.map(b => {
    const bookedStart = timeToMinutes(b.appointment_time);
    return [bookedStart, bookedStart + (b.duration_minutes || DEFAULT_DURATION_MINUTES)];
  });

  const now = getNowInLima();
  const earliestAllowed = date === now.date ? now.minutes : -Infinity;

  const slots = [];
  for (let start = startMinutes; start + duration <= endMinutes; start += SLOT_STEP_MINUTES) {
    if (start < earliestAllowed) continue;

    const end = start + duration;
    const overlapsExisting = bookedRanges.some(([bookedStart, bookedEnd]) => start < bookedEnd && end > bookedStart);
    if (!overlapsExisting) {
      slots.push(minutesToTime(start));
    }
  }

  return slots;
};
