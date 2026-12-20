import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { X } from 'lucide-react';
import { API_BASE_URL } from '../config.js';
import ConfirmDialog from './ConfirmDialog';
import WhatsAppIcon from './WhatsAppIcon';
import './LargeModal.css';
import './WhatsAppBot.css';

const URL = `${API_BASE_URL}/api/admin/whatsapp`;
const LABELS = { conectado: 'Conectado', conectando: 'Conectando…', qr: 'Falta escanear', sin_vincular: 'Sin vincular', apagado: 'Laptop sin conexión', desactivado: 'Falta configurar' };

// Botón del menú y ventana para vincular el WhatsApp del local (envía los avisos de cita).
export default function WhatsAppBot() {
  const [open, setOpen] = useState(false);
  const [bot, setBot] = useState({ status: 'apagado', qr: null, phone: null, pending: 0 });
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);

  const call = useCallback(async (method) => {
    try {
      const { data } = await axios({ method, url: URL });
      setBot(data);
      setError(null);
    } catch {
      setError('No se pudo consultar el servidor.');
    }
  }, []);

  // Abierta, se actualiza seguido (el QR cambia); cerrada, cada minuto.
  useEffect(() => {
    call('get');
    const timer = setInterval(() => call('get'), open ? 2500 : 60000);
    return () => clearInterval(timer);
  }, [open, call]);

  const connected = bot.status === 'conectado';

  return (
    <>
      <button type="button" className="side-tab wa-bot-button" onClick={() => setOpen(true)} title={`WhatsApp: ${LABELS[bot.status]}`} aria-label={`WhatsApp: ${LABELS[bot.status]}`}>
        <WhatsAppIcon size={19} />
        <span className="side-tab-label">WhatsApp</span>
        <span className={`wa-bot-dot ${connected ? 'on' : ''}`} />
      </button>

      {open && createPortal(
        <div className="modal-overlay" onClick={() => setOpen(false)}>
          <div className="wiz-modal wiz-modal-narrow" onClick={e => e.stopPropagation()}>
            <header className="wiz-header">
              <h2>Avisos por WhatsApp</h2>
              <button className="btn-close" onClick={() => setOpen(false)} title="Cerrar"><X size={18} /></button>
            </header>
            <p className="wiz-subtitle">
              Con el WhatsApp del local vinculado, cada cliente recibe solo su confirmación, cambios y recordatorio.
            </p>

            <div className="wiz-body wa-bot-body">
              <p className={`wa-bot-status ${connected ? 'on' : ''}`}>
                {LABELS[bot.status]}{connected && bot.phone ? ` · +${bot.phone}` : ''}
              </p>

              {bot.pending > 0 && (
                <p className="wa-bot-warning">{bot.pending === 1 ? '1 mensaje en espera' : `${bot.pending} mensajes en espera`}</p>
              )}

              {bot.status === 'apagado' && (
                <p className="wa-bot-warning">Abre el programa del bot en la laptop del local. Los mensajes esperan y salen cuando vuelva.</p>
              )}
              {bot.status === 'desactivado' && (
                <p className="wa-bot-warning">El servidor no tiene la clave del bot (WHATSAPP_AGENT_TOKEN).</p>
              )}

              {bot.status === 'qr' && bot.qr && (
                <>
                  <img className="wa-bot-qr" src={bot.qr} alt="Código QR para vincular WhatsApp" />
                  <ol className="wa-bot-steps">
                    <li>Abre WhatsApp en el celular del local.</li>
                    <li>Entra a <strong>Dispositivos vinculados</strong> y toca <strong>Vincular un dispositivo</strong>.</li>
                    <li>Escanea este código.</li>
                  </ol>
                </>
              )}

              {bot.status === 'sin_vincular' && (
                <>
                  <p className="wa-bot-warning">
                    Es gratis, pero no es el servicio oficial de WhatsApp: pueden bloquear el número.
                  </p>
                  <button type="button" className="btn-primary" onClick={() => call('post')}>Vincular con QR</button>
                </>
              )}

              {['conectado', 'conectando', 'qr'].includes(bot.status) && (
                <button type="button" className="wa-bot-unlink" onClick={() => (connected ? setConfirming(true) : call('delete'))}>
                  {connected ? 'Desvincular' : 'Cancelar'}
                </button>
              )}

              {error && <div className="error-message">{error}</div>}
            </div>
          </div>

          {confirming && (
            <div onClick={e => e.stopPropagation()}>
              <ConfirmDialog
                title="Desvincular WhatsApp"
                message="Los clientes dejarán de recibir avisos por WhatsApp hasta que lo vincules de nuevo."
                confirmLabel="Desvincular"
                danger
                onCancel={() => setConfirming(false)}
                onConfirm={() => { setConfirming(false); call('delete'); }}
              />
            </div>
          )}
        </div>,
        document.body
      )}
    </>
  );
}
