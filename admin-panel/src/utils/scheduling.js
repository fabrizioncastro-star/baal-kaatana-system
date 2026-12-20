import barbero1Photo from '../assets/barbers/BARBERO1.webp';
import barbero2Photo from '../assets/barbers/BARBERO2.webp';
import barbero3Photo from '../assets/barbers/BARBERO3.webp';
import barbero4Photo from '../assets/barbers/BARBERO4.webp';

// El sitio no trae foto de barbero desde la API (photo_url no está en uso);
// las fotos reales se mapean por nombre, igual que en pagina-web.
export const BARBER_PHOTOS = {
  'Barbero 1': barbero1Photo,
  'Barbero 2': barbero2Photo,
  'Barbero 3': barbero3Photo,
  'Barbero 4': barbero4Photo
};

export const DAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const DAY_LABEL = { Monday: 'Lun', Tuesday: 'Mar', Wednesday: 'Mié', Thursday: 'Jue', Friday: 'Vie', Saturday: 'Sáb', Sunday: 'Dom' };
export const MONTH_NAMES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

export const todayInLima = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });

export const timeToMinutes = (time) => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

export const dayOfWeekFor = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return DAY_ORDER[(new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay() + 6) % 7];
};

export const addDays = (iso, delta) => {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
};

export const formatHour = (time) => {
  const [h, m] = time.split(':').map(Number);
  const period = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12} ${period}` : `${h12}:${String(m).padStart(2, '0')} ${period}`;
};

// Agrupa dias consecutivos con el mismo horario (ej: Lun-Vie 10:15 am-9 pm).
export const formatSchedule = (days) => {
  if (!days.length) return 'Horario no disponible';
  const byDay = {};
  days.forEach(d => { byDay[d.day_of_week] = d; });

  const groups = [];
  let i = 0;
  while (i < DAY_ORDER.length) {
    const day = byDay[DAY_ORDER[i]];
    if (!day) { i++; continue; }
    let j = i;
    while (
      j + 1 < DAY_ORDER.length &&
      byDay[DAY_ORDER[j + 1]] &&
      byDay[DAY_ORDER[j + 1]].start_time === day.start_time &&
      byDay[DAY_ORDER[j + 1]].end_time === day.end_time
    ) {
      j++;
    }
    const label = i === j ? DAY_LABEL[DAY_ORDER[i]] : `${DAY_LABEL[DAY_ORDER[i]]}-${DAY_LABEL[DAY_ORDER[j]]}`;
    groups.push(`${label} ${formatHour(day.start_time)}-${formatHour(day.end_time)}`);
    i = j + 1;
  }
  return groups.join(' · ');
};

export const formatDayMonth = (iso) => {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} de ${MONTH_NAMES[m - 1]}`;
};

export const formatDateHeading = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  const label = new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('es-PE', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
};
