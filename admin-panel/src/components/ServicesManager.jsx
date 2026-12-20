import { useState, useEffect } from 'react';
import axios from 'axios';
import { Plus, Pencil, Ban, Check, X } from 'lucide-react';
import './AppointmentDetail.css';
import './AppointmentList.css';
import './ServicesManager.css';

const emptyForm = { name: '', price: '', duration_minutes: 30, description: '' };

export default function ServicesManager() {
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // 'new' | service id | null
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchServices();
  }, []);

  const fetchServices = async () => {
    try {
      const res = await axios.get('/api/services');
      setServices(res.data);
      setLoading(false);
    } catch (err) {
      console.error('Error fetching services:', err);
      setLoading(false);
    }
  };

  const openNew = () => {
    setForm(emptyForm);
    setError(null);
    setEditing('new');
  };

  const openEdit = (service) => {
    setForm({
      name: service.name,
      price: service.price,
      duration_minutes: service.duration_minutes,
      description: service.description || ''
    });
    setError(null);
    setEditing(service.id);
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
        price: parseFloat(form.price),
        duration_minutes: parseInt(form.duration_minutes, 10),
        description: form.description || null
      };

      if (editing === 'new') {
        await axios.post('/api/services', payload);
      } else {
        const current = services.find(s => s.id === editing);
        await axios.put(`/api/services/${editing}`, { ...payload, is_active: current.is_active });
      }

      await fetchServices();
      closeModal();
    } catch (err) {
      console.error('Error saving service:', err);
      setError(err.response?.data?.error || 'Error al guardar el servicio');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (service) => {
    try {
      if (service.is_active) {
        await axios.delete(`/api/services/${service.id}`);
      } else {
        await axios.put(`/api/services/${service.id}`, {
          name: service.name,
          price: service.price,
          duration_minutes: service.duration_minutes,
          description: service.description,
          is_active: 1
        });
      }
      await fetchServices();
    } catch (err) {
      console.error('Error toggling service:', err);
    }
  };

  return (
    <section className="panel-section">
      <div className="section-header">
        <h2>Servicios</h2>
        <button className="btn-primary" onClick={openNew}>
          <Plus size={15} /> Nuevo servicio
        </button>
      </div>

      {loading ? (
        <div className="loading">Cargando servicios...</div>
      ) : services.length === 0 ? (
        <div className="empty-state">
          <p>No hay servicios cargados todavía</p>
        </div>
      ) : (
        <div className="services-list">
          <table className="services-table">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Precio</th>
                <th>Duración</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {services.map(service => (
                <tr key={service.id} className={service.is_active ? '' : 'inactive-row'}>
                  <td className="client-name">{service.name}</td>
                  <td className="price">S/ {service.price}</td>
                  <td className="value-num">{service.duration_minutes} min</td>
                  <td>
                    <span className={`badge ${service.is_active ? 'badge-confirmed' : 'badge-cancelled'}`}>
                      {service.is_active ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>
                  <td className="actions">
                    <button className="btn-edit" onClick={() => openEdit(service)} title="Editar">
                      <Pencil size={16} />
                    </button>
                    <button
                      className="btn-edit"
                      onClick={() => toggleActive(service)}
                      title={service.is_active ? 'Desactivar' : 'Activar'}
                    >
                      {service.is_active ? <Ban size={16} /> : <Check size={16} />}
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
              <h2>{editing === 'new' ? 'Nuevo servicio' : 'Editar servicio'}</h2>
              <button className="btn-close" onClick={closeModal}><X size={18} /></button>
            </header>

            <form onSubmit={handleSubmit} className="appointment-form">
              <div className="form-group">
                <label htmlFor="name">Nombre</label>
                <input id="name" name="name" value={form.name} onChange={handleChange} required />
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="price">Precio (S/)</label>
                  <input
                    id="price"
                    name="price"
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.price}
                    onChange={handleChange}
                    required
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="duration_minutes">Duración (min)</label>
                  <input
                    id="duration_minutes"
                    name="duration_minutes"
                    type="number"
                    min="5"
                    step="5"
                    value={form.duration_minutes}
                    onChange={handleChange}
                    required
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="description">Descripción (opcional)</label>
                <textarea
                  id="description"
                  name="description"
                  value={form.description}
                  onChange={handleChange}
                  rows="2"
                ></textarea>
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
    </section>
  );
}
