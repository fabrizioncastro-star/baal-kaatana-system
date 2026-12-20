import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { X } from 'lucide-react';
import ActivationShare from './ActivationShare';
import './AppointmentDetail.css';
import './LargeModal.css';
import './InviteClientModal.css';

// Invitar a un cliente sin cuenta: crea el enlace de activación y lo muestra para compartir.
// Usa el mismo enlace que el alta. Con WhatsApp configurado, el servidor lo envía al celular.
export default function InviteClientModal({ client, onClose }) {
  const [activation, setActivation] = useState(null);
  const [error, setError] = useState(null);
  const requested = useRef(false);

  useEffect(() => {
    // Una sola petición por apertura (evita dos enlaces y dos envíos en modo estricto de React).
    if (requested.current) return;
    requested.current = true;
    axios.post(`/api/clients/${client.id}/activation-link`)
      .then(res => setActivation(res.data))
      .catch(err => {
        console.error('Error creating activation link:', err);
        setError(err.response?.data?.error || 'No pudimos crear el enlace de activación');
      });
  }, [client.id]);

  return (
    <div className="modal-overlay" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="wiz-modal invite-modal" onClick={e => e.stopPropagation()}>
        <header className="wiz-header">
          <h2>{client.name ? `Invitar a ${client.name}` : 'Invitar cliente'}</h2>
          <button className="btn-close" onClick={onClose} title="Cerrar"><X size={18} /></button>
        </header>
        <p className="wiz-subtitle">
          Su ficha no tiene cuenta todavía. El enlace le sirve para crear su contraseña.
        </p>

        <div className="wiz-body">
          {activation && <ActivationShare client={client} activation={activation} />}
          {!activation && !error && <p className="invite-status">Creando el enlace...</p>}
          {error && <div className="error-message wiz-error">{error}</div>}
        </div>
      </div>
    </div>
  );
}
