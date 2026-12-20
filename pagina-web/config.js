// URL del backend. Detecta automaticamente si la pagina se esta viendo en
// local (localhost/127.0.0.1) o en el dominio real, para no tener que
// cambiar esto a mano cada vez que se sube a Hostinger.
// Produccion: app Node.js de Hostinger en el subdominio api.
// Si el dominio del backend cambia, actualizar solo PRODUCTION_API_BASE.
const PRODUCTION_API_BASE = 'https://api.example.com/api';
const LOCAL_API_BASE = 'http://localhost:3001/api';

// Solo usa el backend de produccion cuando la pagina esta en el dominio real.
// Cualquier otro caso (localhost, 127.0.0.1, abrir el archivo con doble clic
// via file://, IP de la red local, etc.) usa el backend local.
const API_BASE = (location.hostname === 'example.com' || location.hostname.endsWith('.example.com'))
  ? PRODUCTION_API_BASE
  : LOCAL_API_BASE;

// Cuentas familiares: función opcional, desactivada por defecto.
// Para encenderlas: true aquí y en admin-panel/src/config.js, y FAMILY_ENABLED=1 en el backend.
const FAMILY_ENABLED = false;

// Enlace para dejar la reseña en Google (Perfil de Negocio > "Pedir reseñas").
// Es la única calificación: Mi cuenta enlaza aquí. Vacío = no se muestra el botón.
const GOOGLE_REVIEW_URL = 'https://search.google.com/local/writereview?placeid=TU_PLACE_ID';
