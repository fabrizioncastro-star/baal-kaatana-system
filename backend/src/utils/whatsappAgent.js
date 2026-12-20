// Programa del bot (laptop del local): pide al servidor los avisos pendientes y los envía.
// No usa la base de datos: solo habla con el servidor y con WhatsApp.
import { BOT_API_URL, WHATSAPP_AGENT_TOKEN } from '../config/env.js';
import { botStatus, isBotReady, linkWhatsAppBot, sendBotMessage, startWhatsAppBot, unlinkWhatsAppBot } from './whatsappBot.js';

const EVERY_MS = 1000; // el servidor retiene cada consulta hasta que hay algo
const RETRY_MS = 5000;

export const startAgent = ({ url = BOT_API_URL, token = WHATSAPP_AGENT_TOKEN, every = EVERY_MS } = {}) => {
  if (token.length < 32) throw new Error('Falta WHATSAPP_AGENT_TOKEN (32 caracteres o más) en backend/.env');
  const base = new URL(url);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !local) throw new Error('BOT_API_URL debe empezar con https://');

  const results = []; // envíos todavía no informados al servidor
  let reachable = null;

  const deliver = async ({ id, phone, text }) => {
    try {
      await sendBotMessage(phone, text);
      results.push({ id, ok: true });
      console.log(`Mensaje ${id} enviado`);
    } catch (error) {
      if (!isBotReady()) return; // sin WhatsApp no cuenta como fallo: se vuelve a ofrecer luego
      results.push({ id, ok: false, error: error.message, permanent: error.message === 'el número no tiene WhatsApp' });
      console.error(`Mensaje ${id}: ${error.message}`);
    }
  };

  const tick = async () => {
    const report = results.splice(0);
    try {
      const res = await fetch(new URL('/api/bot/sync', base), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...botStatus(), results: report }),
        signal: AbortSignal.timeout(45000)
      });
      if (!res.ok) throw new Error(`el servidor respondió ${res.status}`);
      const { command, messages } = await res.json();
      if (reachable !== true) console.log('Conectado con el sistema');
      reachable = true;
      if (command === 'link') await linkWhatsAppBot();
      if (command === 'unlink') await unlinkWhatsAppBot();
      messages.forEach(deliver); // hacen cola dentro de sendBotMessage
    } catch (error) {
      results.unshift(...report);
      if (reachable !== false) console.error('Sin conexión con el sistema:', error.message);
      reachable = false;
    }
    setTimeout(tick, reachable ? every : RETRY_MS);
  };

  startWhatsAppBot();
  tick();
};
