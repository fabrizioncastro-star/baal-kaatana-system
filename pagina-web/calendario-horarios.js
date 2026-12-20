// ══════════════════════════════════════════════════════════════════
// Calendario y horarios compartidos: reserva nueva (reservar-citas.js)
// y reprogramar cita (mi-cuenta.js). Solo lógica y HTML de celdas/horarios;
// los estilos viven en booking.css y el estado de cada pantalla en su script.
// Debe cargarse antes que reservar-citas.js o mi-cuenta.js.
// ══════════════════════════════════════════════════════════════════
(function (global) {
  const DAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const DAY_LABEL = { Monday: 'Lun', Tuesday: 'Mar', Wednesday: 'Mié', Thursday: 'Jue', Friday: 'Vie', Saturday: 'Sáb', Sunday: 'Dom' };
  const MONTH_NAMES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

  // Franjas para agrupar los horarios del día.
  const PERIODS = [
    { name: 'Mañana', hint: 'hasta las 12 pm', test: h => h < 12 },
    { name: 'Tarde', hint: '12 pm a 6 pm', test: h => h >= 12 && h < 18 },
    { name: 'Noche', hint: 'desde las 6 pm', test: h => h >= 18 }
  ];

  const pad = (n) => String(n).padStart(2, '0');
  const isoOf = (year, month0, day) => `${year}-${pad(month0 + 1)}-${pad(day)}`;
  const dowOf = (year, month0, day) => DAY_ORDER[(new Date(year, month0, day).getDay() + 6) % 7];

  // Días de la semana en que trabaja el barbero (según GET /barbers/:id/availability).
  const workingDaysOf = (schedules) => new Set((schedules || []).map(d => d.day_of_week));

  // Celdas del mes. Quedan deshabilitados: los días anteriores a hoy, los que el barbero
  // no trabaja y los que ya se consultaron y no tienen horarios libres.
  const monthCellsHtml = ({ year, month, todayIso, workingDays, dayStatus, selectedIso }) => {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7; // 0 = Lunes
    let html = '';
    for (let i = 0; i < firstWeekday; i++) {
      html += '<span class="bk-cal-cell empty"></span>';
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = isoOf(year, month, day);
      const isPast = iso < todayIso;
      const works = workingDays.has(dowOf(year, month, day));
      const known = dayStatus[iso]; // undefined mientras no se ha consultado el día
      const disabled = isPast || !works || known === 0;
      html += `
        <button type="button" class="bk-cal-cell${iso === todayIso ? ' today' : ''}${iso === selectedIso ? ' selected' : ''}"
          data-date="${iso}" ${disabled ? 'disabled' : ''}>
          <span class="bk-cal-day">${day}</span>
          ${!disabled && known > 0 ? '<span class="bk-cal-dot" title="Hay horarios libres"></span>' : ''}
        </button>`;
    }
    return html;
  };

  // Horarios agrupados en Mañana / Tarde / Noche. Cada hora es un botón .bk-slot-pill con data-time.
  const groupSlotsHtml = (slots, { selectedTime = null, format = (t) => t } = {}) => PERIODS.map(p => {
    const times = slots.filter(t => p.test(Number(t.split(':')[0])));
    if (!times.length) return '';
    return `
      <div class="bk-slot-group">
        <h4 class="bk-slot-group-title">${p.name} <span>${p.hint}</span></h4>
        <div class="bk-slot-grid">
          ${times.map(t => {
            const on = t === selectedTime;
            return `<button type="button" class="bk-slot-pill${on ? ' selected' : ''}" data-time="${t}" aria-pressed="${on}">${format(t)}</button>`;
          }).join('')}
        </div>
      </div>`;
  }).join('');

  // Consulta los días del mes visible (desde hoy y con días de trabajo), de 4 en 4, y guarda
  // cuántos horarios libres tiene cada uno en dayStatus. fetchDay(iso) devuelve la lista de horas.
  // isStale() indica si ya se pidió otro mes (así no se pintan datos viejos).
  const loadMonthStatus = ({ year, month, todayIso, workingDays, dayStatus, fetchDay, isStale, onUpdate }) => {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const pending = [];
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = isoOf(year, month, day);
      if (iso >= todayIso && workingDays.has(dowOf(year, month, day)) && dayStatus[iso] === undefined) pending.push(iso);
    }
    let next = 0;
    const worker = async () => {
      while (next < pending.length) {
        const iso = pending[next++];
        let slots;
        try {
          slots = await fetchDay(iso);
        } catch (err) {
          // Sin datos de ese día: queda habilitado y se consulta al tocarlo.
          console.error('Error revisando disponibilidad:', err);
          continue;
        }
        if (isStale()) return;
        dayStatus[iso] = slots.length;
        onUpdate();
      }
    };
    return Promise.all([worker(), worker(), worker(), worker()]);
  };

  global.BKCalendario = {
    DAY_ORDER, DAY_LABEL, MONTH_NAMES, PERIODS,
    isoOf, dowOf, workingDaysOf, monthCellsHtml, groupSlotsHtml, loadMonthStatus
  };
})(window);
