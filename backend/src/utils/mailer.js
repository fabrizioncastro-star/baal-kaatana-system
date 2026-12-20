// Correo transaccional: el código para recuperar la contraseña.
// SMTP con nodemailer, usando las variables SMTP_* de backend/.env.
// Sin SMTP_HOST: fuera de producción el código se escribe en la consola (para probar en
// local); en producción el envío falla con error y la ruta lo registra en el log.
import nodemailer from 'nodemailer';
import { IS_PRODUCTION } from '../config/env.js';

const SMTP_HOST = process.env.SMTP_HOST || '';
const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS = process.env.SMTP_PASS || '';
const SMTP_FROM = process.env.SMTP_FROM || SMTP_USER;

let transporter = null;
const getTransporter = () => {
  if (!SMTP_HOST) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined
    });
  }
  return transporter;
};

// Correo corto, en español, sin enlaces. Nunca se registra el código en el log de producción.
export const sendPasswordResetCode = async ({ to, code, expiresMinutes = 15 }) => {
  const transport = getTransporter();
  if (!transport) {
    if (IS_PRODUCTION) {
      throw new Error('SMTP_HOST no configurado');
    }
    console.log(`[Solo desarrollo, sin SMTP] Código de recuperación: ${code} (vence en ${expiresMinutes} min)`);
    return;
  }
  await transport.sendMail({
    from: SMTP_FROM ? `Baal Kaatana Barber Shop <${SMTP_FROM}>` : undefined,
    to,
    subject: 'Tu código para recuperar tu contraseña',
    text: [
      'Hola,',
      '',
      'Tu código para cambiar la contraseña de Baal Kaatana Barber Shop es:',
      '',
      code,
      '',
      `Vence en ${expiresMinutes} minutos. Si no pediste este código, ignora este correo.`,
      '',
      'Baal Kaatana Barber Shop'
    ].join('\n')
  });
};

// Correo de avisos de cita. Sin SMTP_HOST no se envía nada.
export const isEmailConfigured = () => Boolean(SMTP_HOST);

export const sendMail = ({ to, subject, text }) => getTransporter().sendMail({
  from: SMTP_FROM ? `Baal Kaatana Barber Shop <${SMTP_FROM}>` : undefined,
  to,
  subject,
  text
});
