import { useRef, useState } from 'react';
import { Copy, Check, MessageCircle } from 'lucide-react';
import './ActivationShare.css';

// Mensaje con el enlace para que el cliente cree su contraseña.
export const buildActivationMessage = (name, url) => {
  const firstName = (name || '').trim().split(/\s+/)[0];
  const saludo = firstName ? `Hola ${firstName}` : 'Hola';
  return `${saludo}, ya tienes tu ficha en Baal Kaatana. Crea tu contraseña con este enlace para reservar tus citas: ${url}`;
};

// Enlace de WhatsApp con el mensaje precargado. Solo abre la app: no envía nada.
export const whatsappLink = (phone, text) => {
  const digits = (phone || '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : null;
};

const formatDate = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString('es-PE', { day: 'numeric', month: 'long' });
};

// Comparte el enlace de activación: lo manda por WhatsApp (si el servidor lo envió) o lo deja listo
// para copiar o abrir en WhatsApp. El enlace solo llega aquí, a un admin autenticado.
export default function ActivationShare({ client, activation, message, chooseChat = false }) {
  const [text, setText] = useState(() => message || buildActivationMessage(client.name, activation.url));
  const [copyState, setCopyState] = useState(null); // null | 'ok' | 'error'
  const textareaRef = useRef(null);
  // chooseChat: WhatsApp pregunta a quién enviar (p. ej. al número nuevo del cliente).
  const link = chooseChat ? `https://wa.me/?text=${encodeURIComponent(text)}` : whatsappLink(client.phone_number, text);
  const sent = Boolean(activation.whatsapp?.sent);
  const failed = Boolean(activation.whatsapp?.error);
  const notConfigured = activation.whatsapp && !activation.whatsapp.configured;
  const expires = formatDate(activation.expires_at);

  const handleCopy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Sin API de portapapeles (contexto no seguro): se selecciona el texto y se copia a mano.
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.select();
        ok = document.execCommand('copy');
      }
    }
    setCopyState(ok ? 'ok' : 'error');
  };

  return (
    <div className="activation-share">
      <p className="invite-status" aria-live="polite">
        {sent && 'Enviamos el enlace por WhatsApp. Si no le llegó, cópialo o envíalo a mano.'}
        {!sent && failed && 'No pudimos enviarlo por WhatsApp. Usa los botones de abajo.'}
        {!sent && !failed && notConfigured && 'WhatsApp no está configurado en el servidor. Envía el mensaje a mano.'}
      </p>

      <div className="form-group">
        <label htmlFor="invite_text">Mensaje (puedes editarlo)</label>
        <textarea
          id="invite_text"
          ref={textareaRef}
          className="invite-text"
          value={text}
          rows={5}
          onChange={e => { setText(e.target.value); setCopyState(null); }}
        />
        <p className="activation-help">
          {expires ? `El enlace vence el ${expires} y sirve una sola vez.` : 'El enlace sirve una sola vez.'}
        </p>
      </div>

      <div className="invite-actions">
        <button type="button" className="btn-cancel invite-btn" onClick={handleCopy}>
          {copyState === 'ok' ? <Check size={18} /> : <Copy size={18} />}
          {copyState === 'ok' ? 'Copiado' : 'Copiar mensaje'}
        </button>
        {link ? (
          <a className="btn-save invite-btn" href={link} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={18} /> Enviar por WhatsApp
          </a>
        ) : (
          <button type="button" className="btn-save invite-btn" disabled>
            <MessageCircle size={18} /> Sin celular para WhatsApp
          </button>
        )}
      </div>

      <p className="invite-status" aria-live="polite">
        {copyState === 'ok' && 'Mensaje copiado. Pégalo en WhatsApp o en otra app.'}
        {copyState === 'error' && 'No pudimos copiarlo. Selecciona el texto y cópialo a mano.'}
      </p>
    </div>
  );
}
