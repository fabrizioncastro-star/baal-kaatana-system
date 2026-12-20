// Envío por WhatsApp (API oficial de Meta, Cloud API) (#42, #46).
// Usa plantillas aprobadas en Meta: la de código de recuperación (botón "copiar código") y la
// de activación de cuenta (botón URL con el token como parámetro). Variables WHATSAPP_* de .env.
// Nunca se registran el código, el token ni el enlace: los errores solo llevan el estado HTTP
// y el mensaje de Meta.

const DEFAULT_API_BASE = 'https://graph.facebook.com';
// v25.0: vigente hasta el 29-jul-2028 (tabla oficial de versiones de Graph API, Meta). v21.0 caduca el 21-ene-2027.
const DEFAULT_API_VERSION = 'v25.0';

// El token se pega a mano en hPanel: sin espacios ni saltos de línea, para que nunca acabe en un log ni en la cabecera.
const senderToken = () => String(process.env.WHATSAPP_TOKEN || '').replace(/\s+/g, '');

// Solo para pruebas locales con un servidor falso. En producción se ignora siempre.
const apiBase = () => {
  if (process.env.NODE_ENV !== 'production' && process.env.WHATSAPP_API_BASE) {
    return process.env.WHATSAPP_API_BASE.replace(/\/+$/, '');
  }
  return DEFAULT_API_BASE;
};

const hasSender = () => Boolean(senderToken() && process.env.WHATSAPP_PHONE_NUMBER_ID);

export const isWhatsAppConfigured = () => hasSender() && Boolean(process.env.WHATSAPP_OTP_TEMPLATE);
export const isWhatsAppActivationConfigured = () => hasSender() && Boolean(process.env.WHATSAPP_ACTIVATION_TEMPLATE);

// Envía una plantilla aprobada. phone: número con código de país, solo dígitos.
const sendTemplate = async ({ phone, template, components }) => {
  if (!hasSender() || !template) throw new Error('WhatsApp no configurado');
  const version = process.env.WHATSAPP_API_VERSION || DEFAULT_API_VERSION;
  const url = `${apiBase()}/${version}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phone,
    type: 'template',
    template: {
      name: template,
      language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'es' },
      components
    }
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${senderToken()}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const detail = data?.error?.message ? `: ${data.error.message}` : '';
    throw new Error(`WhatsApp respondió ${res.status}${detail}`);
  }
  return res.json().catch(() => ({}));
};

// Código de recuperación: el código va en el cuerpo y en el botón "copiar código".
export const sendWhatsAppOtp = ({ phone, code }) => {
  if (!isWhatsAppConfigured()) throw new Error('WhatsApp no configurado');
  return sendTemplate({
    phone,
    template: process.env.WHATSAPP_OTP_TEMPLATE,
    components: [
      { type: 'body', parameters: [{ type: 'text', text: code }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] }
    ]
  });
};

// Enlace de activación: plantilla de utilidad con botón URL dinámico. La base de la URL
// (…/mi-cuenta.html?activar={{1}}) se define en Meta; aquí solo va el token, que se añade al final.
export const sendWhatsAppActivation = ({ phone, token }) => {
  if (!isWhatsAppActivationConfigured()) throw new Error('WhatsApp no configurado');
  return sendTemplate({
    phone,
    template: process.env.WHATSAPP_ACTIVATION_TEMPLATE,
    components: [
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: token }] }
    ]
  });
};

// Avisos de cita: plantillas de utilidad con cuatro datos en el cuerpo (nombre,
// servicio y barbero, fecha, hora). El enlace a Mi cuenta va fijo en la plantilla de Meta.
const NOTICE_TEMPLATES = {
  confirmada: 'WHATSAPP_CONFIRM_TEMPLATE',
  cambiada: 'WHATSAPP_CHANGE_TEMPLATE',
  cancelada: 'WHATSAPP_CANCEL_TEMPLATE',
  recordatorio: 'WHATSAPP_REMINDER_TEMPLATE'
};
export const isWhatsAppNoticeConfigured = (event) => hasSender() && Boolean(process.env[NOTICE_TEMPLATES[event]]);

export const sendWhatsAppNotice = ({ phone, event, params }) => sendTemplate({
  phone,
  template: process.env[NOTICE_TEMPLATES[event]],
  components: [{ type: 'body', parameters: params.map(text => ({ type: 'text', text })) }]
});
