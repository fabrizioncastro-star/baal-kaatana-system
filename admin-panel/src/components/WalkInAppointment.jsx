import { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import { X, Plus, Search, User } from 'lucide-react';
import NewClientModal from './NewClientModal';
import {
  BARBER_PHOTOS, MONTH_NAMES, todayInLima, dayOfWeekFor,
  formatHour, formatSchedule, formatDayMonth
} from '../utils/scheduling';
import './AppointmentDetail.css';
import './LargeModal.css';
import './WalkInAppointment.css';

const AVATAR_COLORS = ['#4f7cff', '#8b5cf6', '#f97316', '#22c55e', '#ec4899', '#14b8a6', '#eab308'];

const initialsFor = (name) => {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return parts.slice(0, 2).map(p => p[0].toUpperCase()).join('');
};

const avatarColorFor = (id) => AVATAR_COLORS[id % AVATAR_COLORS.length];

export default function WalkInAppointment({ onClose, onCreated }) {
  const [step, setStep] = useState(1);
  const [loadingInitial, setLoadingInitial] = useState(true);

  const [services, setServices] = useState([]);
  const [barbers, setBarbers] = useState([]);
  const [schedules, setSchedules] = useState({});
  const [clients, setClients] = useState([]);

  const [clientSearch, setClientSearch] = useState('');
  const [selectedClient, setSelectedClient] = useState(null);
  const [clientMode, setClientMode] = useState(null); // null | 'client' | 'anonymous'
  const [showNewClientModal, setShowNewClientModal] = useState(false);

  const [serviceSearch, setServiceSearch] = useState('');
  const [selectedService, setSelectedService] = useState(null);

  const [selectedBarberId, setSelectedBarberId] = useState(null);
  const [calendarYear, setCalendarYear] = useState(null);
  const [calendarMonth, setCalendarMonth] = useState(null);
  const [appointmentDate, setAppointmentDate] = useState(null);
  const [appointmentTime, setAppointmentTime] = useState(null);
  const [availableSlots, setAvailableSlots] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);

  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const [svcRes, barberRes, clientsRes] = await Promise.all([
          axios.get('/api/services'),
          axios.get('/api/barbers'),
          axios.get('/api/clients')
        ]);
        const activeServices = svcRes.data.filter(s => s.is_active);
        const activeBarbers = barberRes.data.filter(b => b.is_active);
        setServices(activeServices);
        setBarbers(activeBarbers);
        setClients(clientsRes.data);

        const scheduleEntries = await Promise.all(activeBarbers.map(async (b) => {
          const res = await axios.get(`/api/barbers/${b.id}/availability`);
          return [b.id, res.data];
        }));
        setSchedules(Object.fromEntries(scheduleEntries));
      } catch (err) {
        console.error('Error cargando datos para la reserva:', err);
        setError('Error al cargar datos');
      } finally {
        setLoadingInitial(false);
      }
    };
    load();
  }, []);

  useEffect(() => {
    if (!selectedBarberId || !selectedService || !appointmentDate) {
      setAvailableSlots([]);
      return;
    }
    setLoadingSlots(true);
    axios.get('/api/availability', {
      params: { barber_id: selectedBarberId, date: appointmentDate, service_id: selectedService.id }
    })
      .then(res => setAvailableSlots(res.data))
      .catch(() => setAvailableSlots([]))
      .finally(() => setLoadingSlots(false));
  }, [selectedBarberId, selectedService, appointmentDate]);

  useEffect(() => {
    setAppointmentTime(prev => (prev && !availableSlots.includes(prev)) ? null : prev);
  }, [availableSlots]);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return [];
    return clients
      .filter(c => (c.name || '').toLowerCase().includes(q) || (c.phone_number || c.family_holder_phone || '').includes(q))
      .slice(0, 30);
  }, [clients, clientSearch]);

  const filteredServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    if (!q) return services;
    return services.filter(s =>
      s.name.toLowerCase().includes(q) || (s.category || '').toLowerCase().includes(q)
    );
  }, [services, serviceSearch]);

  const calendarCells = useMemo(() => {
    if (calendarYear == null || !selectedBarberId) return [];
    const workingDays = new Set((schedules[selectedBarberId] || []).map(d => d.day_of_week));
    const todayIso = todayInLima();
    const daysInMonth = new Date(calendarYear, calendarMonth + 1, 0).getDate();
    const firstWeekday = (new Date(calendarYear, calendarMonth, 1).getDay() + 6) % 7;

    const cells = Array.from({ length: firstWeekday }, () => null);
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${calendarYear}-${String(calendarMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const isPast = iso < todayIso;
      const works = workingDays.has(dayOfWeekFor(iso));
      cells.push({ day, iso, disabled: isPast || !works, isToday: iso === todayIso });
    }
    return cells;
  }, [calendarYear, calendarMonth, selectedBarberId, schedules]);

  const isCurrentMonth = useMemo(() => {
    const now = new Date();
    return calendarYear === now.getFullYear() && calendarMonth === now.getMonth();
  }, [calendarYear, calendarMonth]);

  const chooseClient = (client) => {
    setSelectedClient(client);
    setClientMode('client');
    setStep(2);
  };

  const chooseAnonymous = () => {
    setSelectedClient(null);
    setClientMode('anonymous');
    setStep(2);
  };

  const chooseService = (service) => {
    setSelectedService(service);
    setSelectedBarberId(null);
    setAppointmentDate(null);
    setAppointmentTime(null);
    setStep(3);
  };

  const chooseBarber = (barberId) => {
    setSelectedBarberId(barberId);
    setAppointmentDate(null);
    setAppointmentTime(null);
    const now = new Date();
    setCalendarYear(now.getFullYear());
    setCalendarMonth(now.getMonth());
  };

  const goPrevMonth = () => {
    setCalendarMonth(m => {
      if (m === 0) { setCalendarYear(y => y - 1); return 11; }
      return m - 1;
    });
  };

  const goNextMonth = () => {
    setCalendarMonth(m => {
      if (m === 11) { setCalendarYear(y => y + 1); return 0; }
      return m + 1;
    });
  };

  const canSubmit = Boolean(
    clientMode && selectedService && selectedBarberId && appointmentDate && appointmentTime
  );

  const handleSubmit = async () => {
    if (!canSubmit) {
      setError('Completa cliente, servicio y horario para continuar.');
      return;
    }
    setSaving(true);
    setError(null);

    try {
      await axios.post('/api/admin/appointments', {
        service_id: selectedService.id,
        barber_id: selectedBarberId,
        appointment_date: appointmentDate,
        appointment_time: appointmentTime,
        client_id: selectedClient ? selectedClient.id : null,
        client_name: selectedClient ? selectedClient.name : null,
        client_phone: selectedClient ? selectedClient.phone_number : null,
        client_email: selectedClient ? selectedClient.email : null
      });
      onCreated();
    } catch (err) {
      console.error('Error creating appointment:', err);
      setError(err.response?.data?.error || 'Error al crear la cita');
    } finally {
      setSaving(false);
    }
  };

  const clientSummary = clientMode === 'client'
    ? (selectedClient?.name || 'Sin nombre')
    : clientMode === 'anonymous'
      ? 'Cliente de paso (sin cliente)'
      : null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="wiz-modal" onClick={e => e.stopPropagation()}>
        <header className="wiz-header">
          <h2>Crear reserva</h2>
          <button className="btn-close" onClick={onClose}><X size={18} /></button>
        </header>
        <p className="wiz-subtitle">Selecciona cliente, servicio, fecha y hora.</p>

        <div className="wiz-steps">
          <button type="button" className={`wiz-step ${step === 1 ? 'active' : ''} ${clientMode ? 'done' : ''}`} onClick={() => setStep(1)}>
            <span className="wiz-step-num">1</span> Cliente
          </button>
          <span className="wiz-step-line" />
          <button
            type="button"
            className={`wiz-step ${step === 2 ? 'active' : ''} ${selectedService ? 'done' : ''}`}
            disabled={!clientMode}
            onClick={() => clientMode && setStep(2)}
          >
            <span className="wiz-step-num">2</span> Servicio
          </button>
          <span className="wiz-step-line" />
          <button
            type="button"
            className={`wiz-step ${step === 3 ? 'active' : ''} ${appointmentTime ? 'done' : ''}`}
            disabled={!selectedService}
            onClick={() => selectedService && setStep(3)}
          >
            <span className="wiz-step-num">3</span> Horario
          </button>
        </div>

        {step !== 1 && clientSummary && (
          <div className="wiz-selected-client">
            <User size={13} /> Cliente: <strong>{clientSummary}</strong>
          </div>
        )}

        <div className="wiz-body">
          {loadingInitial ? (
            <div className="loading">Cargando...</div>
          ) : step === 1 ? (
            <div className="wiz-client-step">
              <div className="wiz-search-row">
                <div className="wiz-search-input">
                  <Search size={16} />
                  <input
                    placeholder="Busca por nombre o teléfono..."
                    value={clientSearch}
                    onChange={e => setClientSearch(e.target.value)}
                    autoFocus
                  />
                </div>
                <button type="button" className="btn-primary" onClick={() => setShowNewClientModal(true)}>
                  <Plus size={15} /> Nuevo
                </button>
              </div>

              {clientSearch.trim() && (
                <div className="wiz-client-list">
                  {filteredClients.length === 0 ? (
                    <p className="wiz-empty-hint">No encontramos clientes con ese nombre o teléfono.</p>
                  ) : filteredClients.map(c => (
                    <button type="button" key={c.id} className="wiz-client-row" onClick={() => chooseClient(c)}>
                      <span className="wiz-avatar" style={{ background: avatarColorFor(c.id) }}>{initialsFor(c.name)}</span>
                      <span className="wiz-client-info">
                        <span className="wiz-client-name">{c.name || 'Sin nombre'}</span>
                        <span className="wiz-client-phone">{c.phone_number || (c.family_holder_name ? `Familiar de ${c.family_holder_name}` : 'Sin celular')}</span>
                      </span>
                      {c.visits > 0 && <span className="wiz-client-visits">{c.visits} visitas</span>}
                    </button>
                  ))}
                </div>
              )}

              <button type="button" className="wiz-anon-btn" onClick={chooseAnonymous}>
                <User size={15} /> Cliente de paso (sin cliente)
              </button>
            </div>
          ) : step === 2 ? (
            <div className="wiz-service-step">
              <div className="wiz-search-input">
                <Search size={16} />
                <input
                  placeholder="Busca servicio por nombre o categoría..."
                  value={serviceSearch}
                  onChange={e => setServiceSearch(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="wiz-service-list">
                {filteredServices.map(s => (
                  <button
                    type="button"
                    key={s.id}
                    className={`wiz-service-row ${selectedService?.id === s.id ? 'selected' : ''}`}
                    onClick={() => chooseService(s)}
                  >
                    <span className="wiz-service-badge">{(s.category || 'SV').slice(0, 2)}</span>
                    <span className="wiz-service-info">
                      <span className="wiz-service-name">{s.name}</span>
                      <span className="wiz-service-meta">{s.duration_minutes} min · {s.category}</span>
                    </span>
                    <span className="wiz-service-price">S/{s.price}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="wiz-horario-step">
              {!selectedBarberId ? (
                <div className="wiz-barbers-grid">
                  {barbers.map(b => (
                    <button type="button" key={b.id} className="wiz-barber-card" onClick={() => chooseBarber(b.id)}>
                      <img src={BARBER_PHOTOS[b.name]} alt={b.name} />
                      <span className="wiz-barber-name">{b.name}</span>
                      <span className="wiz-barber-role">Barbero</span>
                      <span className="wiz-barber-schedule">{formatSchedule(schedules[b.id] || [])}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <button type="button" className="wiz-change-barber" onClick={() => setSelectedBarberId(null)}>
                    ‹ Cambiar barbero
                  </button>

                  <div className="wiz-calendar-row">
                    <div className="wiz-calendar">
                      <div className="wiz-cal-header">
                        <span className="wiz-cal-title">{MONTH_NAMES[calendarMonth]} {calendarYear}</span>
                        <div className="wiz-cal-nav">
                          <button type="button" onClick={goPrevMonth} disabled={isCurrentMonth}>‹</button>
                          <button type="button" onClick={goNextMonth}>›</button>
                        </div>
                      </div>
                      <div className="wiz-cal-weekdays">
                        <span>L</span><span>M</span><span>M</span><span>J</span><span>V</span><span>S</span><span>D</span>
                      </div>
                      <div className="wiz-cal-grid">
                        {calendarCells.map((c, i) => c === null ? (
                          <span key={`empty-${i}`} className="wiz-cal-cell empty" />
                        ) : (
                          <button
                            type="button"
                            key={c.iso}
                            disabled={c.disabled}
                            className={`wiz-cal-cell ${c.isToday ? 'today' : ''} ${appointmentDate === c.iso ? 'selected' : ''}`}
                            onClick={() => setAppointmentDate(c.iso)}
                          >
                            <span className="wiz-cal-day">{c.day}</span>
                            {!c.disabled && <span className="wiz-cal-dot" />}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="wiz-slots-col">
                      <p className="wiz-slots-heading">
                        {appointmentDate ? `Elige un horario para ${formatDayMonth(appointmentDate)}` : 'Elige un día en el calendario'}
                      </p>
                      <div className="wiz-slots-grid">
                        {!appointmentDate ? null
                          : loadingSlots ? <p className="wiz-hint">Buscando horarios...</p>
                          : availableSlots.length === 0 ? <p className="wiz-hint">No hay horarios disponibles ese día.</p>
                          : availableSlots.map(t => (
                            <button
                              type="button"
                              key={t}
                              className={`wiz-slot-pill ${appointmentTime === t ? 'selected' : ''}`}
                              onClick={() => setAppointmentTime(t)}
                            >
                              {formatHour(t)}
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {error && <div className="error-message wiz-error">{error}</div>}

        <footer className="wiz-footer wiz-footer-split">
          <div className="wiz-summary">
            <span className="wiz-total-label">Total</span>
            <span className="wiz-total-value">S/ {selectedService ? selectedService.price.toFixed(2) : '0.00'}</span>
            <span className="wiz-duration">{selectedService ? selectedService.duration_minutes : 0} min</span>
          </div>
          <div className="wiz-actions">
            <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
            <button type="button" className="btn-save" disabled={!canSubmit || saving} onClick={handleSubmit}>
              {saving ? 'Guardando...' : 'Confirmar reserva'}
            </button>
          </div>
        </footer>
      </div>

      {showNewClientModal && (
        <NewClientModal
          onClose={() => setShowNewClientModal(false)}
          onCreated={(client) => {
            setClients(prev => [...prev, client]);
            setShowNewClientModal(false);
            chooseClient(client);
          }}
        />
      )}
    </div>
  );
}
