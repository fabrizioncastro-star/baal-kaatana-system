// Bot de WhatsApp del local. Uso: npm run bot-whatsapp.
import { startAgent } from '../src/utils/whatsappAgent.js';

try {
  startAgent();
  console.log('Bot de WhatsApp encendido. Deja esta ventana abierta.');
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
