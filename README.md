# Baal Kaatana · Reservas y gestión para barbería

Sistema completo para una barbería de Lima: los clientes reservan en línea y el equipo gestiona agenda, ventas, caja e inventario desde un panel en tiempo real.

Web pública: [baalkaatana.com](https://baalkaatana.com) · Sistema de reservas en etapa previa al lanzamiento.

## Qué resuelve

- **Reservas en línea** con horarios calculados según servicio, barbero y disponibilidad.
- **Portal del cliente:** citas, reprogramación y tarjeta de fidelización.
- **Agenda en tiempo real:** cada cambio se refleja al instante en el panel.
- **Operación del negocio:** ventas, ingresos y egresos, inventario, clientes y estadísticas.
- **Avisos automáticos** por correo y WhatsApp: confirmación, cambio, cancelación y recordatorio.

## Arquitectura

```mermaid
flowchart LR
  W[Web pública<br/>HTML, CSS, JS] -->|REST + JWT| API[API<br/>Node.js + Express]
  P[Panel interno<br/>React + Vite] -->|REST + JWT| API
  API -->|Socket.IO| P
  API --> DB[(SQLite)]
  API --> M[Correo SMTP]
  API --> Q[Cola de avisos] --> B[Bot de WhatsApp]
```

| Carpeta | Contenido | Tecnología |
|---|---|---|
| `pagina-web/` | Landing, reservas y cuenta del cliente | HTML, CSS y JavaScript |
| `admin-panel/` | Panel del negocio | React 18, Vite, Socket.IO |
| `backend/` | API, base de datos y avisos | Node.js 20+, Express, SQLite |

## Decisiones técnicas

- Contraseñas con bcrypt y sesiones JWT separadas para clientes y administración.
- El bot de WhatsApp corre aparte del servidor: la API encola los avisos y sigue funcionando si el bot se cae.
- Copias de seguridad con `VACUUM INTO`, sin detener el servidor.
- Horarios siempre en la zona `America/Lima`.

## Cómo ejecutarlo

```bash
cd backend
npm install
cp .env.example .env              # define JWT_SECRET, ADMIN_USER y ADMIN_PASSWORD_HASH
npm run hash-password -- "tu-clave-larga"
npm run dev                       # http://localhost:3001

cd ../admin-panel
npm install
npm run dev                       # http://localhost:5173/sistema/
```

La web se abre con cualquier servidor estático sobre `pagina-web/`. Las fotos, videos y tipografías de la marca no se incluyen.

## Sobre este repositorio

Versión de portafolio publicada con autorización del negocio. No incluye credenciales, datos de clientes ni configuración de producción; los nombres, precios y contactos son de demostración. El código se comparte para revisión, no para reutilización comercial.

**Autor:** Fabrizio Castro · [GitHub](https://github.com/fabrizioncastro-star) · [LinkedIn](https://www.linkedin.com/in/fabrizio-castro-roca)
