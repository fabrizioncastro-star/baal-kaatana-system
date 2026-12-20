// URL del backend (solo el host: las rutas del panel ya llevan /api).
// En desarrollo local (npm run dev) apunta a localhost:3001; en produccion, al
// subdominio api de Hostinger. Si ese dominio cambia,
// actualizar solo PRODUCTION_API_BASE_URL y volver a construir el admin.
// VITE_API_URL (opcional, p. ej. en .env.local) sobreescribe la URL, por ejemplo
// para probar contra otro puerto local sin tocar el resto.
const PRODUCTION_API_BASE_URL = 'https://api.example.com';
const DEVELOPMENT_API_BASE_URL = 'http://localhost:3001';

export const API_BASE_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV
  ? DEVELOPMENT_API_BASE_URL
  : PRODUCTION_API_BASE_URL);

// Cuentas familiares: función opcional, desactivada por defecto (ver pagina-web/config.js).
export const FAMILY_ENABLED = false;
