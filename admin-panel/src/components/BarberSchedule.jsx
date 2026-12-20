import { useState, useEffect } from 'react';
import axios from 'axios';
import { X } from 'lucide-react';
import './AppointmentDetail.css';
import './BarberSchedule.css';

const DAYS = [
  { key: 'Monday', label: 'Lunes' },
  { key: 'Tuesday', label: 'Martes' },
  { key: 'Wednesday', label: 'Miércoles' },
  { key: 'Thursday', label: 'Jueves' },
  { key: 'Friday', label: 'Viernes' },
  { key: 'Saturday', label: 'Sábado' },
  { key: 'Sunday', label: 'Domingo' }
];

const defaultDay = () => ({ enabled: false, start_time: '09:00', end_time: '18:00' });

export default function BarberSchedule({ barber, onClose }) {
  const [schedule, setSchedule] = useState(() =>
    Object.fromEntries(DAYS.map(d => [d.key, defaultDay()]))
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    fetchAvailability();
  }, []);

  const fetchAvailability = async () => {
    try {
      const res = await axios.get(`/api/barbers/${barber.id}/availability`);
      setSchedule(prev => {
        const next = { ...prev };
        res.data.forEach(row => {
          next[row.day_of_week] = { enabled: true, start_time: row.start_time, end_time: row.end_time };
        });
        return next;
      });
      setLoading(false);
    } catch (err) {
      console.error('Error fetching availability:', err);
      setLoading(false);
    }
  };

  const updateDay = (key, changes) => {
    setSchedule(prev => ({ ...prev, [key]: { ...prev[key], ...changes } }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(false);

    try {
      const days = DAYS
        .filter(d => schedule[d.key].enabled)
        .map(d => ({
          day_of_week: d.key,
          start_time: schedule[d.key].start_time,
          end_time: schedule[d.key].end_time
        }));

      await axios.put(`/api/barbers/${barber.id}/availability`, { days });
      setSuccess(true);
      setTimeout(onClose, 1000);
    } catch (err) {
      console.error('Error saving availability:', err);
      setError(err.response?.data?.error || 'Error al guardar el horario');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={e => e.stopPropagation()}>
        <header className="modal-header">
          <h2>Horario de {barber.name}</h2>
          <button className="btn-close" onClick={onClose}><X size={18} /></button>
        </header>

        {loading ? (
          <div className="loading">Cargando horario...</div>
        ) : (
          <form onSubmit={handleSubmit} className="appointment-form">
            <div className="schedule-days">
              {DAYS.map(day => {
                const value = schedule[day.key];
                return (
                  <div key={day.key} className={`schedule-day ${value.enabled ? '' : 'day-off'}`}>
                    <label className="day-toggle">
                      <input
                        type="checkbox"
                        checked={value.enabled}
                        onChange={e => updateDay(day.key, { enabled: e.target.checked })}
                      />
                      {day.label}
                    </label>
                    <div className="day-times">
                      <input
                        type="time"
                        value={value.start_time}
                        onChange={e => updateDay(day.key, { start_time: e.target.value })}
                        disabled={!value.enabled}
                      />
                      <span>a</span>
                      <input
                        type="time"
                        value={value.end_time}
                        onChange={e => updateDay(day.key, { end_time: e.target.value })}
                        disabled={!value.enabled}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {error && <div className="error-message">{error}</div>}
            {success && <div className="success-message">¡Horario guardado!</div>}

            <div className="modal-actions">
              <button type="button" className="btn-cancel" onClick={onClose}>Cerrar</button>
              <button type="submit" className="btn-save" disabled={saving}>
                {saving ? 'Guardando...' : 'Guardar horario'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
