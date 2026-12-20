import { useState, useEffect } from 'react';
import axios from 'axios';
import { Plus, Pencil, Ban, Check, X, CalendarClock } from 'lucide-react';
import BarberSchedule from './BarberSchedule';
import PhoneInput, { splitPhone, joinPhone } from './PhoneInput';
import './AppointmentDetail.css';
import './AppointmentList.css';
import './PhoneInput.css';
import './BarbersManager.css';

const emptyForm = { name: '', email: '' };
const emptyPhone = { code: '51', number: '' };

export default function BarbersManager() {
  const [barbers, setBarbers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // 'new' | barber id | null
  const [form, setForm] = useState(emptyForm);
  const [phone, setPhone] = useState(emptyPhone);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [scheduleBarber, setScheduleBarber] = useState(null);

  useEffect(() => {
    fetchBarbers();
  }, []);

  const fetchBarbers = async () => {
    try {
      const res = await axios.get('/api/barbers');
      setBarbers(res.data);
      setLoading(false);
    } catch (err) {
      console.error('Error fetching barbers:', err);
      setLoading(false);
    }
  };

  const openNew = () => {
    setForm(emptyForm);
    setPhone(emptyPhone);
    setError(null);
    setEditing('new');
  };

  const openEdit = (barber) => {
    setForm({ name: barber.name, email: barber.email || '' });
    setPhone(splitPhone(barber.phone));
    setError(null);
    setEditing(barber.id);
  };

  const closeModal = () => setEditing(null);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const payload = {
        name: form.name,
        phone: phone.number ? joinPhone(phone.code, phone.number) : null,
        email: form.email || null
      };

      if (editing === 'new') {
        await axios.post('/api/barbers', payload);
      } else {
        const current = barbers.find(b => b.id === editing);
        await axios.put(`/api/barbers/${editing}`, { ...payload, is_active: current.is_active });
      }

      await fetchBarbers();
      closeModal();
    } catch (err) {
      console.error('Error saving barber:', err);
      setError(err.response?.data?.error || 'Error al guardar el barbero');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (barber) => {
    try {
      if (barber.is_active) {
        await axios.delete(`/api/barbers/${barber.id}`);
      } else {
        await axios.put(`/api/barbers/${barber.id}`, {
          name: barber.name,
          phone: barber.phone,
          email: barber.email,
          is_active: 1
        });
      }
      await fetchBarbers();
    } catch (err) {
      console.error('Error toggling barber:', err);
    }
  };

  return (
    <section className="panel-section">
      <div className="section-header">
        <h2>Barberos</h2>
        <button className="btn-primary" onClick={openNew}>
          <Plus size={15} /> Nuevo barbero
        </button>
      </div>

      {loading ? (
        <div className="loading">Cargando barberos...</div>
      ) : barbers.length === 0 ? (
        <div className="empty-state">
          <p>No hay barberos cargados todavía</p>
        </div>
      ) : (
        <div className="barbers-list">
          <table className="barbers-table">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Teléfono</th>
                <th>Email</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {barbers.map(barber => (
                <tr key={barber.id} className={barber.is_active ? '' : 'inactive-row'}>
                  <td className="client-name">{barber.name}</td>
                  <td className="phone">{barber.phone || '-'}</td>
                  <td>{barber.email || '-'}</td>
                  <td>
                    <span className={`badge ${barber.is_active ? 'badge-confirmed' : 'badge-cancelled'}`}>
                      {barber.is_active ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>
                  <td className="actions">
                    <button className="btn-edit" onClick={() => setScheduleBarber(barber)} title="Horario">
                      <CalendarClock size={16} />
                    </button>
                    <button className="btn-edit" onClick={() => openEdit(barber)} title="Editar">
                      <Pencil size={16} />
                    </button>
                    <button
                      className="btn-edit"
                      onClick={() => toggleActive(barber)}
                      title={barber.is_active ? 'Desactivar' : 'Activar'}
                    >
                      {barber.is_active ? <Ban size={16} /> : <Check size={16} />}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing !== null && (
        <div className="modal-overlay" onClick={closeModal}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <header className="modal-header">
              <h2>{editing === 'new' ? 'Nuevo barbero' : 'Editar barbero'}</h2>
              <button className="btn-close" onClick={closeModal}><X size={18} /></button>
            </header>

            <form onSubmit={handleSubmit} className="appointment-form">
              <div className="form-group">
                <label htmlFor="name">Nombre</label>
                <input id="name" name="name" value={form.name} onChange={handleChange} required />
              </div>

              <div className="form-group">
                <label htmlFor="phone">Teléfono</label>
                <PhoneInput
                  id="phone"
                  code={phone.code}
                  number={phone.number}
                  onCodeChange={c => setPhone(prev => ({ ...prev, code: c }))}
                  onNumberChange={n => setPhone(prev => ({ ...prev, number: n }))}
                />
              </div>

              <div className="form-group">
                <label htmlFor="email">Email</label>
                <input id="email" name="email" type="email" value={form.email} onChange={handleChange} />
              </div>

              {error && <div className="error-message">{error}</div>}

              <div className="modal-actions">
                <button type="button" className="btn-cancel" onClick={closeModal}>Cancelar</button>
                <button type="submit" className="btn-save" disabled={saving}>
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {scheduleBarber && (
        <BarberSchedule barber={scheduleBarber} onClose={() => setScheduleBarber(null)} />
      )}

    </section>
  );
}
