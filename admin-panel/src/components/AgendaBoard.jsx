import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Lock } from 'lucide-react';
import AppointmentDetail from './AppointmentDetail';
import { BARBER_PHOTOS, timeToMinutes, dayOfWeekFor } from '../utils/scheduling';
import './AgendaBoard.css';

const HOUR_HEIGHT = 92; // px por hora
const PX_PER_MIN = HOUR_HEIGHT / 60;
const DEFAULT_DURATION = 30;
const MIN_APPT_HEIGHT = 40;
const TALL_APPT_HEIGHT = 60; // a partir de aquí el bloque tiene línea para el texto del estado
const TWO_LINE_APPT_HEIGHT = 52; // por debajo, hora + nombre + servicio van en una sola línea

// Texto del estado de la cita: además del color del bloque (guía de UI, §4).
const APPT_STATUS_LABEL = { pending: 'Pendiente', completed: 'Completada', cancelled: 'Cancelada' };

const formatHourLabel = (minutes) => {
  const h = Math.floor(minutes / 60);
  const period = h >= 12 ? 'p. m.' : 'a. m.';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${period}`;
};

const formatBlockTime = (time) => {
  const [h, m] = time.split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12} ${period}` : `${h12}:${String(m).padStart(2, '0')} ${period}`;
};

export default function AgendaBoard({ appointments, onUpdate, selectedDate }) {
  const [barbers, setBarbers] = useState([]);
  const [schedules, setSchedules] = useState({});
  const [selectedAppointment, setSelectedAppointment] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await axios.get('/api/barbers');
        const activeBarbers = res.data.filter(b => b.is_active);
        setBarbers(activeBarbers);

        const scheduleEntries = await Promise.all(activeBarbers.map(async (b) => {
          const availRes = await axios.get(`/api/barbers/${b.id}/availability`);
          return [b.id, availRes.data];
        }));
        setSchedules(Object.fromEntries(scheduleEntries));
      } catch (err) {
        console.error('Error cargando barberos para la agenda:', err);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const dayOfWeek = useMemo(() => dayOfWeekFor(selectedDate), [selectedDate]);

  const dayAppointments = useMemo(
    () => appointments.filter(a => a.appointment_date === selectedDate && a.status !== 'cancelled'),
    [appointments, selectedDate]
  );

  // Rango de horas a mostrar: desde la apertura mas temprana hasta el cierre
  // mas tardio entre los barberos que trabajan ese dia.
  const { gridStart, gridEnd } = useMemo(() => {
    let start = null;
    let end = null;
    barbers.forEach(b => {
      const today = (schedules[b.id] || []).find(d => d.day_of_week === dayOfWeek);
      if (!today) return;
      const s = timeToMinutes(today.start_time);
      const e = timeToMinutes(today.end_time);
      if (start === null || s < start) start = s;
      if (end === null || e > end) end = e;
    });
    if (start === null) { start = 10 * 60; end = 21 * 60; }
    return { gridStart: Math.floor(start / 60) * 60, gridEnd: Math.ceil(end / 60) * 60 };
  }, [barbers, schedules, dayOfWeek]);

  const hourMarks = useMemo(() => {
    const marks = [];
    for (let t = gridStart; t < gridEnd; t += 60) marks.push(t);
    return marks;
  }, [gridStart, gridEnd]);

  const totalHeight = (gridEnd - gridStart) * PX_PER_MIN;

  if (loading) {
    return <div className="loading">Cargando agenda...</div>;
  }

  return (
    <div className="agenda-board">
      {barbers.length === 0 ? (
        <div className="empty-state"><p>No hay barberos activos</p></div>
      ) : (
        <div className="agenda-scroll">
          <div className="agenda-grid" style={{ '--agenda-cols': barbers.length }}>
            <div className="agenda-corner" />
            {barbers.map(b => {
              const count = dayAppointments.filter(a => a.barber_id === b.id).length;
              return (
                <div className="agenda-barber-header" key={b.id}>
                  <img src={BARBER_PHOTOS[b.name]} alt={b.name} className="agenda-barber-photo" />
                  <div className="agenda-barber-name">{b.name}</div>
                  <div className="agenda-barber-role">Barbero</div>
                  <span className="agenda-barber-count">{count} {count === 1 ? 'cita' : 'citas'}</span>
                </div>
              );
            })}

            <div className="agenda-hours-col" style={{ height: totalHeight }}>
              {hourMarks.map(t => (
                <div key={t} className="agenda-hour-label" style={{ height: HOUR_HEIGHT }}>
                  {formatHourLabel(t)}
                </div>
              ))}
            </div>

            {barbers.map(b => {
              const today = (schedules[b.id] || []).find(d => d.day_of_week === dayOfWeek);
              const workStart = today ? timeToMinutes(today.start_time) : null;
              const workEnd = today ? timeToMinutes(today.end_time) : null;
              const barberAppointments = dayAppointments.filter(a => a.barber_id === b.id);

              return (
                <div
                  className="agenda-col"
                  key={b.id}
                  style={{
                    height: totalHeight,
                    backgroundSize: `100% ${HOUR_HEIGHT}px`
                  }}
                >
                  {!today && (
                    <div className="agenda-block-off" style={{ top: 0, height: totalHeight }}>
                      <Lock size={12} /> Día libre
                    </div>
                  )}
                  {today && workStart > gridStart && (
                    <div className="agenda-block-off" style={{ top: 0, height: (workStart - gridStart) * PX_PER_MIN }}>
                      <Lock size={12} /> Horario bloqueado
                    </div>
                  )}
                  {today && workEnd < gridEnd && (
                    <div
                      className="agenda-block-off"
                      style={{ top: (workEnd - gridStart) * PX_PER_MIN, height: (gridEnd - workEnd) * PX_PER_MIN }}
                    >
                      <Lock size={12} /> Horario bloqueado
                    </div>
                  )}

                  {barberAppointments.map(a => {
                    const start = timeToMinutes(a.appointment_time);
                    const duration = a.service_duration_minutes || DEFAULT_DURATION;
                    const top = (start - gridStart) * PX_PER_MIN;
                    const height = Math.max(duration * PX_PER_MIN, MIN_APPT_HEIGHT);
                    const statusText = APPT_STATUS_LABEL[a.status] || a.status;
                    // Con alto suficiente, el texto del estado va en la línea del servicio.
                    // En citas de 30 min solo hay hora, punto de estado y nombre.
                    const isTall = height >= TALL_APPT_HEIGHT;
                    // Sin alto para dos líneas (citas de 30 min): todo va en una sola línea
                    // y el servicio se recorta con "…" en vez de quedar cortado por abajo.
                    const isCompact = height < TWO_LINE_APPT_HEIGHT;
                    const service = (
                      <span className="agenda-appt-service" title={a.service_name}>
                        {isTall && <span className="agenda-appt-status">{statusText} · </span>}
                        {a.service_name}
                      </span>
                    );
                    return (
                      <button
                        type="button"
                        key={a.id}
                        className={`agenda-appt status-${a.status}${isCompact ? ' is-compact' : ''}`}
                        style={{ top, height }}
                        onClick={() => setSelectedAppointment(a)}
                        title={`${a.client_name || 'Sin nombre'} · ${statusText} · ${a.service_name}`}
                        aria-label={`${formatBlockTime(a.appointment_time)} ${a.client_name || 'Sin nombre'}, ${statusText}, ${a.service_name}`}
                      >
                        <div className="agenda-appt-row">
                          <span className="agenda-appt-time">{formatBlockTime(a.appointment_time)}</span>
                          <span className="agenda-appt-dot" title={statusText} aria-label={statusText} role="img" />
                          <span className="agenda-appt-name">{a.client_name || 'Sin nombre'}</span>
                          {isCompact && service}
                        </div>
                        {!isCompact && service}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {selectedAppointment && (
        <AppointmentDetail
          appointment={selectedAppointment}
          onClose={() => {
            setSelectedAppointment(null);
            onUpdate();
          }}
        />
      )}
    </div>
  );
}
