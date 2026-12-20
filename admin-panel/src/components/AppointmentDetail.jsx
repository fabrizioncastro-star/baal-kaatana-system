import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { X, Award } from 'lucide-react';
import ConfirmDialog from './ConfirmDialog';
import { whatsappLink } from './ActivationShare';
import WhatsAppIcon from './WhatsAppIcon';
import './AppointmentDetail.css';

const PAYMENT_METHODS = ['Efectivo', 'Tarjeta débito', 'Tarjeta crédito', 'Yape', 'Plin', 'Transferencia'];

// Aviso de premio de la Tarjeta Baal para el cliente de esta cita, según las
// visitas actuales y los hitos de loyalty_rewards (ej: 5 visitas = 50% dscto).
const getLoyaltyHint = (visits, rewards) => {
  if (visits === null || visits === undefined || rewards.length === 0) return [];
  const sorted = [...rewards].sort((a, b) => a.visits_required - b.visits_required);
  const unlocked = sorted.filter(r => visits >= r.visits_required);
  const next = sorted.find(r => visits < r.visits_required);

  const lines = [];
  if (unlocked.length > 0) {
    lines.push(`Tiene premio disponible: ${unlocked[unlocked.length - 1].reward_description}.`);
  }
  if (next && next.visits_required - visits === 1) {
    lines.push(`Le falta 1 visita para su premio: ${next.reward_description}.`);
  }
  return lines;
};

// Aviso para enviar a mano desde el WhatsApp del local (funciona sin configurar Meta).
const noticeLink = (a) => {
  const [y, m, d] = String(a.appointment_date || '').split('-');
  const when = `el ${d}/${m}/${y} a las ${a.appointment_time}`;
  const what = `${a.service_name} con ${a.barber_name}`;
  const text = a.status === 'cancelled'
    ? `Hola ${a.client_name || ''}, se canceló tu cita en Baal Kaatana Barber Shop: ${what}, ${when}. Puedes volver a reservar en https://example.com/reservar-citas.html`
    : `Hola ${a.client_name || ''}, tu cita en Baal Kaatana Barber Shop: ${what}, ${when}. Puedes verla en https://example.com/mi-cuenta.html`;
  return whatsappLink(a.phone_number, text);
};

export default function AppointmentDetail({ appointment, onClose }) {
  const [formData, setFormData] = useState({
    service_id: appointment.service_id,
    barber_id: appointment.barber_id,
    appointment_date: appointment.appointment_date,
    appointment_time: appointment.appointment_time,
    status: appointment.status,
    notes: appointment.notes || '',
    courtesy_item_id: appointment.courtesy_item_id || '',
    payment_amount: appointment.payment_amount ?? '',
    payment_method: appointment.payment_method || ''
  });

  const [services, setServices] = useState([]);
  const [barbers, setBarbers] = useState([]);
  const [rewards, setRewards] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    try {
      const [servicesRes, barbersRes] = await Promise.all([
        axios.get('/api/services'),
        axios.get('/api/barbers')
      ]);
      setServices(servicesRes.data);
      setBarbers(barbersRes.data);
    } catch (err) {
      console.error('Error fetching data:', err);
      setError('Error al cargar datos');
    }

    // El aviso de premio es opcional: si falla, la cita sigue funcionando.
    axios.get('/api/loyalty-rewards')
      .then(res => setRewards(res.data))
      .catch(err => console.error('Error fetching loyalty rewards:', err));
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: value
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSuccess(false);

    try {
      await axios.put(`/api/appointments/${appointment.id}`, formData);
      setSuccess(true);
      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err) {
      console.error('Error updating appointment:', err);
      setError(err.response?.data?.error || 'Error al actualizar cita');
    } finally {
      setLoading(false);
    }
  };

  const openPayment = () => {
    setFormData(prev => ({
      ...prev,
      payment_amount: prev.payment_amount !== '' ? prev.payment_amount : getServicePrice(prev.service_id)
    }));
    setShowPayment(true);
  };

  const handleConfirmPayment = async () => {
    setLoading(true);
    setError(null);
    setSuccess(false);

    const updated = { ...formData, status: 'completed' };

    try {
      await axios.put(`/api/appointments/${appointment.id}`, updated);
      setFormData(updated);
      setSuccess(true);
      setShowPayment(false);
      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err) {
      console.error('Error registrando el pago:', err);
      setError(err.response?.data?.error || 'Error al registrar el pago');
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    setLoading(true);
    setError(null);

    try {
      await axios.delete(`/api/appointments/${appointment.id}`);
      setSuccess(true);
      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err) {
      console.error('Error cancelling appointment:', err);
      setError(err.response?.data?.error || 'Error al cancelar cita');
    } finally {
      setLoading(false);
    }
  };

  const getServicePrice = (serviceId) => {
    const service = services.find(s => s.id === parseInt(serviceId));
    return service ? service.price : 0;
  };

  return createPortal(
    <>
    <div className="detail-panel-overlay" onClick={onClose}>
      <div className="detail-panel" onClick={e => e.stopPropagation()}>
        <header className="modal-header">
          <h2>Detalles de Cita</h2>
          <button className="btn-close" onClick={onClose}><X size={18} /></button>
        </header>

        <form onSubmit={handleSubmit} className="appointment-form">
          <div className="form-section">
            <h3>Información del Cliente</h3>
            <div className="info-group">
              <div className="info-item">
                <label>Nombre</label>
                <p>
                  {appointment.client_name || 'Sin nombre'}
                  {appointment.family_holder_name && ` (familiar de ${appointment.family_holder_name})`}
                </p>
              </div>
              <div className="info-item">
                <label>Teléfono</label>
                <p>{appointment.phone_number || '-'}</p>
              </div>
              <div className="info-item">
                <label>Correo</label>
                <p>{appointment.client_email || '-'}</p>
              </div>
              {/* Solo si la cita trae el dato (la reprogramación del cliente emite una cita sin él). */}
              {appointment.client_id && typeof appointment.client_has_account === 'boolean' && (
                <div className="info-item">
                  <label>Cuenta</label>
                  <p>
                    <span className={`account-badge ${appointment.client_has_account ? 'is-with' : 'is-without'}`}>
                      {appointment.client_has_account ? 'Con cuenta' : 'Sin cuenta'}
                    </span>
                  </p>
                </div>
              )}
            </div>

            {noticeLink(appointment) && (
              <a className="notice-link" href={noticeLink(appointment)} target="_blank" rel="noreferrer">
                <WhatsAppIcon /> Avisar por WhatsApp
              </a>
            )}

            {getLoyaltyHint(appointment.client_visits, rewards).map(line => (
              <p key={line} className="loyalty-hint">
                <Award size={16} strokeWidth={1.75} aria-hidden="true" /> {line}
              </p>
            ))}
          </div>

          <div className="form-section">
            <h3>Detalles de la Cita</h3>

            <div className="form-group">
              <label htmlFor="service_id">Servicio</label>
              <select
                id="service_id"
                name="service_id"
                value={formData.service_id}
                onChange={handleInputChange}
              >
                {services.map(service => (
                  <option key={service.id} value={service.id}>
                    {service.name} - S/ {service.price}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="barber_id">Barbero</label>
              <select
                id="barber_id"
                name="barber_id"
                value={formData.barber_id}
                onChange={handleInputChange}
              >
                {barbers.map(barber => (
                  <option key={barber.id} value={barber.id}>
                    {barber.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="appointment_date">Fecha</label>
                <input
                  type="date"
                  id="appointment_date"
                  name="appointment_date"
                  value={formData.appointment_date}
                  onChange={handleInputChange}
                />
              </div>

              <div className="form-group">
                <label htmlFor="appointment_time">Hora</label>
                <input
                  type="time"
                  id="appointment_time"
                  name="appointment_time"
                  value={formData.appointment_time}
                  onChange={handleInputChange}
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="status">Estado</label>
              <select
                id="status"
                name="status"
                value={formData.status}
                onChange={handleInputChange}
              >
                <option value="pending">Pendiente</option>
                <option value="completed">Completada</option>
                <option value="cancelled">Cancelada</option>
              </select>
            </div>

            <div className="price-info">
              <strong>Precio:</strong> S/ {getServicePrice(formData.service_id)}
            </div>

            {!showPayment && (
              formData.payment_amount !== '' ? (
                <div className="payment-summary">
                  <div>
                    <strong>Pagado:</strong> S/ {formData.payment_amount} · {formData.payment_method || 'Sin método'}
                  </div>
                  <button type="button" className="btn-pay-edit" onClick={openPayment}>
                    Editar pago
                  </button>
                </div>
              ) : (
                <button type="button" className="btn-pay" onClick={openPayment}>
                  Pagar
                </button>
              )
            )}

            {showPayment && (
              <div className="payment-section">
                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="payment_amount">Monto cobrado (S/)</label>
                    <input
                      type="number"
                      id="payment_amount"
                      name="payment_amount"
                      step="0.01"
                      min="0"
                      value={formData.payment_amount}
                      onChange={handleInputChange}
                    />
                    <p className="field-hint">Por defecto es el precio del servicio, pero se puede ajustar si se cobró distinto.</p>
                  </div>

                  <div className="form-group">
                    <label htmlFor="payment_method">Método de pago</label>
                    <select
                      id="payment_method"
                      name="payment_method"
                      value={formData.payment_method}
                      onChange={handleInputChange}
                    >
                      <option value="">Seleccionar</option>
                      {PAYMENT_METHODS.map(method => (
                        <option key={method} value={method}>{method}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn-save"
                  disabled={loading || formData.payment_amount === '' || !formData.payment_method}
                  onClick={handleConfirmPayment}
                >
                  {loading ? 'Guardando...' : 'Confirmar pago'}
                </button>
              </div>
            )}
          </div>

          {error && <div className="error-message">{error}</div>}
          {success && <div className="success-message">¡Cambios guardados exitosamente!</div>}

          <div className="modal-actions">
            <button type="button" className="btn-cancel" onClick={onClose}>
              Cerrar
            </button>
            <button
              type="button"
              className="btn-delete"
              onClick={() => setShowCancelConfirm(true)}
              disabled={loading || appointment.status === 'cancelled'}
            >
              Cancelar Cita
            </button>
            <button type="submit" className="btn-save" disabled={loading}>
              {loading ? 'Guardando...' : 'Guardar Cambios'}
            </button>
          </div>
        </form>
      </div>
    </div>
    {showCancelConfirm && (
      <ConfirmDialog
        title="Cancelar cita"
        message="¿Estás seguro de que deseas cancelar esta cita?"
        confirmLabel="Sí, cancelar"
        cancelLabel="Volver"
        danger
        onConfirm={() => { setShowCancelConfirm(false); handleCancel(); }}
        onCancel={() => setShowCancelConfirm(false)}
      />
    )}
    </>,
    document.body
  );
}
