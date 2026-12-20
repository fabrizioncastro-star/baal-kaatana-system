import { useState } from 'react';
import axios from 'axios';
import { X } from 'lucide-react';
import './AppointmentDetail.css';
import './LargeModal.css';

// Ajuste manual de los sellos de la Tarjeta Baal. Las visitas se suman solas al
// cobrar una cita; este ajuste es solo para corregir, y exige un motivo que
// queda guardado en el historial del cliente.
export default function AjusteVisitasModal({ client, nuevasVisitas, onClose, onSaved }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('Escribe el motivo del ajuste para continuar');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const res = await axios.put(`/api/clients/${client.id}`, {
        visits: nuevasVisitas,
        visits_reason: reason.trim()
      });
      onSaved(res.data);
    } catch (err) {
      console.error('Error ajustando visitas:', err);
      setError(err.response?.data?.error || 'Error al ajustar las visitas');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="wiz-modal wiz-modal-narrow" onClick={e => e.stopPropagation()}>
        <header className="wiz-header">
          <h2>Ajustar visitas</h2>
          <button className="btn-close" onClick={onClose}><X size={18} /></button>
        </header>
        <p className="wiz-subtitle">
          {client.name || client.phone_number}: pasa de {client.visits} a {nuevasVisitas} visitas.
        </p>

        <div className="wiz-body">
          <form id="ajuste-visitas-form" onSubmit={handleSubmit} className="appointment-form">
            <div className="form-group">
              <label htmlFor="visit_reason">Motivo del ajuste</label>
              <input
                type="text"
                id="visit_reason"
                name="visit_reason"
                value={reason}
                placeholder="Ej: visitas anteriores a la Tarjeta digital"
                onChange={e => setReason(e.target.value)}
                autoFocus
              />
              <p className="ajuste-note">Las visitas de las citas cobradas se suman solas; usa esto solo para corregir.</p>
            </div>
          </form>
        </div>

        {error && <div className="error-message wiz-error">{error}</div>}

        <footer className="wiz-footer">
          <div className="wiz-actions">
            <button type="button" className="btn-cancel" onClick={onClose}>Cancelar</button>
            <button type="submit" form="ajuste-visitas-form" className="btn-save" disabled={saving}>
              {saving ? 'Guardando...' : 'Guardar ajuste'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
