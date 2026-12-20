// ══════════════════════════════════════════════════════════════════
// Conexion con el backend propio de Baal Kaatana (reemplaza dflowia
// para fidelizacion; la reserva de citas vive en reservar-citas.js).
// API_BASE se define en config.js (debe cargarse antes que este script).
// ══════════════════════════════════════════════════════════════════

// ══════════════════ LINKS "RESERVAR" DE LAS TARJETAS DE SERVICIO ══════════════════
// Cada tarjeta de servicio apunta a reservar-citas.html preseleccionando ese
// servicio via query string, para que el flujo arranque directo en el paso 2.
document.querySelectorAll('.svc-card .svc-reserve').forEach(link => {
  const card = link.closest('.svc-card');
  const serviceName = card ? card.querySelector('h3')?.textContent : null;
  if (serviceName) {
    link.href = `reservar-citas.html?servicio=${encodeURIComponent(serviceName)}`;
  }
});
