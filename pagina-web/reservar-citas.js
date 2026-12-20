// ══════════════════════════════════════════════════════════════════
// Pagina de reserva de citas (example.com/reservar-citas.html).
// Conecta con el backend propio de Baal Kaatana.
// API_BASE se define en config.js (debe cargarse antes que este script).
// ══════════════════════════════════════════════════════════════════

// La barbería opera en hora de Lima. Usar la fecha UTC del navegador (ej. via
// toISOString) puede adelantarse un dia entero respecto a Lima (UTC-5) en las
// ultimas horas de la tarde, bloqueando turnos de hoy que aun estan abiertos.
const todayInLima = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });

// El sitio no trae foto de barbero desde la API (photo_url no está en uso);
// las fotos reales viven en images/barbers/ y se mapean por nombre, igual
// que en index.html.
const BARBER_PHOTOS = {
  'Barbero 1': 'images/barbers/BARBERO1.webp?v=20',
  'Barbero 2': 'images/barbers/BARBERO2.webp?v=20',
  'Barbero 3': 'images/barbers/BARBERO3.webp?v=20',
  'Barbero 4': 'images/barbers/BARBERO4.webp?v=20'
};

// Calendario y horarios compartidos con "Reprogramar cita" (calendario-horarios.js).
const { DAY_ORDER, DAY_LABEL, MONTH_NAMES, monthCellsHtml, groupSlotsHtml, loadMonthStatus } = BKCalendario;

const formatHour = (time) => {
  const [h, m] = time.split(':').map(Number);
  const period = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12} ${period}` : `${h12}:${String(m).padStart(2, '0')} ${period}`;
};

// Agrupa dias consecutivos con el mismo horario (ej: Lun-Vie 10:15am-9pm).
const formatSchedule = (days) => {
  if (!days.length) return 'Horario no disponible';
  const byDay = {};
  days.forEach(d => { byDay[d.day_of_week] = d; });

  const groups = [];
  let i = 0;
  while (i < DAY_ORDER.length) {
    const day = byDay[DAY_ORDER[i]];
    if (!day) { i++; continue; }
    let j = i;
    while (
      j + 1 < DAY_ORDER.length &&
      byDay[DAY_ORDER[j + 1]] &&
      byDay[DAY_ORDER[j + 1]].start_time === day.start_time &&
      byDay[DAY_ORDER[j + 1]].end_time === day.end_time
    ) {
      j++;
    }
    const label = i === j ? DAY_LABEL[DAY_ORDER[i]] : `${DAY_LABEL[DAY_ORDER[i]]}-${DAY_LABEL[DAY_ORDER[j]]}`;
    groups.push(`${label} ${formatHour(day.start_time)}-${formatHour(day.end_time)}`);
    i = j + 1;
  }
  return groups.join(' · ');
};

(function () {
  const SESSION_KEY = 'bk_session';

  let services = [];
  let barbers = [];
  // "Cualquier barbero": el sistema asigna al primero libre en la hora elegida.
  const ANY_BARBER = 'any';
  let selected = { serviceId: null, barberId: null, assignedBarberId: null, date: null, time: null, forId: null };
  const barberSchedules = {};
  // Horarios por barbero, servicio y fecha (se piden una vez) y disponibilidad por día del mes.
  const slotCache = {};
  let dayStatus = {}; // iso -> nº de horarios libres (solo días ya consultados)
  let monthToken = 0;
  let currentOwners = {}; // hora -> barberos libres a esa hora (fetchDaySlots)
  let currentStep = 'service';
  let calendarYear, calendarMonth;
  // Cada búsqueda de horarios toma un número; si llega otra, la anterior se descarta.
  let dayToken = 0;
  // Barbero llegado por ?barbero=<id> (validado contra los activos). Se aplica
  // una sola vez: al entrar al paso de barbero salta la lista.
  let presetBarberId = null;

  // Celular del paso 3 mientras la persona avanza, y primer nombre de su cuenta.
  let claimNeedsName = false;
  let pendingPhone = null; // { phone } con código de país
  let pendingFirstName = '';
  // Sesión de cliente (bk_session) confirmada con el servidor; null = sin sesión.
  let session = null; // { token, client }
  // Cita recién confirmada (para la pantalla de éxito).
  let lastBooking = null; // { phone }

  const root = document.querySelector('.bk-page-card');
  const $ = (sel) => root.querySelector(sel);
  const steps = root.querySelectorAll('.bk-step');

  // Reinicia la animación de entrada (fade + slide) en un elemento que
  // acaba de volverse visible, forzando un reflow para que se note el reinicio.
  const animateIn = (el) => {
    el.classList.remove('bk-anim-in');
    void el.offsetWidth;
    el.classList.add('bk-anim-in');
  };

  // Progreso de la reserva (4 pasos). La pantalla de éxito no lo muestra.
  const progressEl = $('.bk-progress');
  const STEP_NUMBER = { service: 1, barber: 2, contact: 3, review: 4 };
  const updateProgress = (name) => {
    const n = STEP_NUMBER[name];
    progressEl.hidden = !n;
    if (!n) return;
    progressEl.querySelectorAll('.bk-progress-bar span').forEach((s, i) => s.classList.toggle('on', i < n));
    progressEl.querySelector('.bk-progress-label').textContent = `Paso ${n} de 4`;
  };

  const showStep = (name) => {
    steps.forEach(s => { s.hidden = s.dataset.step !== name; });
    currentStep = name;
    updateProgress(name);
    updateSummaryPanel();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    const active = root.querySelector(`.bk-step[data-step="${name}"]`);
    if (active) animateIn(active);
  };

  const showError = (el, text) => { el.textContent = text; el.hidden = false; };
  const hideError = (el) => { el.textContent = ''; el.hidden = true; };

  const loadData = async () => {
    try {
      const [svcRes, barberRes] = await Promise.all([
        fetch(`${API_BASE}/services`),
        fetch(`${API_BASE}/barbers`)
      ]);
      services = (await svcRes.json()).filter(s => s.is_active);
      barbers = (await barberRes.json()).filter(b => b.is_active);

      // Precargar el horario de cada barbero antes de mostrar
      // sus tarjetas: si el texto llega despues (async) las tarjetas cambian de
      // alto y corren el módulo de fecha/hora justo cuando se hace scroll hacia él.
      await Promise.all(barbers.map(b =>
        fetch(`${API_BASE}/barbers/${b.id}/availability`)
          .then(res => res.json())
          .then(days => { barberSchedules[b.id] = days; })
          .catch(() => { barberSchedules[b.id] = []; })
      ));

      await validateSession();
      renderServices();

      // ?barbero=<id>: solo se usa si el barbero existe y está activo; si no,
      // el flujo sigue normal (lista de barberos).
      const params = new URLSearchParams(location.search);
      const barberParam = Number(params.get('barbero'));
      if (Number.isInteger(barberParam) && barbers.some(b => b.id === barberParam)) {
        presetBarberId = barberParam;
      }

      const preselect = params.get('servicio');
      if (preselect) {
        const match = services.find(s => s.name.toLowerCase() === preselect.toLowerCase());
        if (match) {
          selected.serviceId = match.id;
          enterBarberStep();
          return;
        }
      }
      showStep('service');
    } catch (err) {
      console.error('Error cargando datos de reserva:', err);
      $('.bk-service-list').innerHTML = '<p class="bk-hint">No pudimos cargar los servicios. Recarga la página.</p>';
    }
  };

  // Paquete = combina dos o más servicios en el nombre ("Corte de Cabello y Ritual de Barba").
  // El resto son individuales. La base no tiene un campo para esto, así que se deduce del nombre.
  const isPackage = (s) => /,| y /i.test(s.name);

  const serviceCard = (s) => `
      <button type="button" class="svc-card" data-id="${s.id}">
        <div class="svc-card-top">
          <h3>${s.name}</h3>
          <span class="svc-price">S/${s.price}</span>
        </div>
        ${s.description ? `<p class="svc-desc">${s.description}</p>` : ''}
        <div class="svc-footer">
          <span class="svc-duration">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            ${s.duration_minutes} min
          </span>
          <span class="svc-reserve">Elegir</span>
        </div>
      </button>`;

  const renderServices = () => {
    const list = $('.bk-service-list');
    const groups = [
      { title: 'Individuales', items: services.filter(s => !isPackage(s)) },
      { title: 'Paquetes', items: services.filter(isPackage) }
    ].filter(g => g.items.length);
    list.innerHTML = groups.map(g => `
      <section class="bk-svc-group">
        <h4 class="bk-group-title">${g.title}</h4>
        <div class="svc-grid">${g.items.map(serviceCard).join('')}</div>
      </section>
    `).join('');
    list.querySelectorAll('.svc-card').forEach(btn => {
      btn.addEventListener('click', () => {
        selected.serviceId = Number(btn.dataset.id);
        enterBarberStep();
      });
    });
  };

  const renderBarbers = () => {
    selected.barberId = null;
    selected.assignedBarberId = null;
    selected.date = null;
    selected.time = null;
    $('.bk-barber-view').hidden = false;
    $('.bk-datetime-section').hidden = true;

    const list = $('.bk-barber-list');
    list.innerHTML = `
      <button type="button" class="barber-card bk-any-barber" data-id="${ANY_BARBER}">
        <div class="barber-img bk-any-img">
          <img src="images/logo/LOGO.png" alt="">
        </div>
        <div class="barber-info">
          <h3>Cualquier barbero</h3>
          <p class="barber-role">Te asignamos el primero libre</p>
          <p class="barber-schedule">Elegimos al barbero según la hora que escojas</p>
        </div>
      </button>` + barbers.map(b => `
      <button type="button" class="barber-card" data-id="${b.id}">
        <div class="barber-img">
          <img src="${BARBER_PHOTOS[b.name] || 'images/logo/LOGO.png'}" alt="${b.name}">
        </div>
        <div class="barber-info">
          <h3>${b.name}</h3>
          <p class="barber-role">Barbero</p>
          <p class="barber-schedule">${formatSchedule(barberSchedules[b.id] || [])}</p>
        </div>
      </button>
    `).join('');

    list.querySelectorAll('.barber-card').forEach(btn => {
      btn.addEventListener('click', () => selectBarber(btn.dataset.id === ANY_BARBER ? ANY_BARBER : Number(btn.dataset.id)));
    });
  };

  // Marca al barbero elegido, abre su calendario y oculta la lista de barberos.
  // Lo usan el clic en su tarjeta y el parámetro ?barbero= (que salta ese paso).
  const selectBarber = (barberId) => {
    selected.barberId = barberId;
    selected.assignedBarberId = null;
    selected.date = null;
    selected.time = null;
    stripStart = null;
    dayStatus = {};
    $('.bk-barber-list').querySelectorAll('.barber-card').forEach(b => {
      b.classList.toggle('selected', b.dataset.id === String(barberId));
    });

    // Calendario en el mes de hoy (hora de Lima); pickInitialDay elige el día.
    const [ty, tm] = todayInLima().split('-').map(Number);
    calendarYear = ty;
    calendarMonth = tm - 1;
    refreshCalendar();
    updateSummaryPanel();

    $('.bk-barber-view').hidden = true;
    const dtSection = $('.bk-datetime-section');
    dtSection.hidden = false;
    animateIn(dtSection);
    pickInitialDay();
  };

  // ── Resumen de la reserva: columna lateral en escritorio; barra inferior expandible en celular.
  // Se ve desde que se elige el servicio hasta la confirmación.
  const isAnyBarber = () => selected.barberId === ANY_BARBER;
  // Barbero que atenderá: el elegido, o el asignado a la hora en "Cualquier barbero".
  const resolvedBarberId = () => (isAnyBarber() ? selected.assignedBarberId : selected.barberId);

  const panelEl = $('.bk-summary-panel');
  const panelToggle = $('.bk-sp-toggle');
  panelToggle.addEventListener('click', () => {
    const open = !panelEl.classList.contains('open');
    panelEl.classList.toggle('open', open);
    panelToggle.setAttribute('aria-expanded', String(open));
  });

  const updateSummaryPanel = () => {
    const service = services.find(s => s.id === selected.serviceId);
    const show = Boolean(service) && currentStep !== 'success';
    panelEl.hidden = !show;
    root.classList.toggle('bk-has-summary', show);
    if (!show) return;

    const barber = barbers.find(b => b.id === resolvedBarberId());
    let barberText = 'Por elegir';
    if (isAnyBarber()) barberText = barber ? `Cualquier barbero: ${barber.name}` : 'Cualquier barbero';
    else if (barber) barberText = barber.name;
    const hasTime = Boolean(selected.date && selected.time);
    let whenText = 'Por elegir';
    if (hasTime) whenText = `${formatShortDate(selected.date)} · ${formatHour(selected.time)}`;
    else if (selected.date) whenText = `${formatShortDate(selected.date)} · elige una hora`;
    const compactBarber = barber ? barber.name : (isAnyBarber() ? 'Cualquier barbero' : 'Barbero por elegir');

    $('.bk-sp-c1').textContent = `${service.name} · S/${service.price}`;
    $('.bk-sp-c2').textContent = `${compactBarber} · ${hasTime ? whenText : 'Elige fecha y hora'}`;
    $('.bk-sp-service').textContent = service.name;
    $('.bk-sp-barber').textContent = barberText;
    $('.bk-sp-when').textContent = whenText;
    $('.bk-sp-duration').textContent = `${service.duration_minutes} min`;
    $('.bk-sp-price').textContent = `S/${service.price}`;
  };

  // Vuelve de horarios a la lista de barberos (botón "Cambiar" y "Atrás").
  const backToBarbers = () => {
    $('.bk-datetime-section').hidden = true;
    const barberView = $('.bk-barber-view');
    barberView.hidden = false;
    animateIn(barberView);
  };

  // Botones "Cambiar" del resumen: vuelven al servicio o al barbero con un toque.
  root.querySelectorAll('.bk-sp-edit').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.go === 'service') { showStep('service'); return; }
      if (currentStep === 'barber') backToBarbers(); else showStep('barber');
    });
  });

  // Entra al paso de barbero. Con un barbero preseleccionado por URL va directo
  // al calendario de ese barbero; el botón "Atrás" sigue permitiendo cambiarlo.
  const enterBarberStep = () => {
    renderBarbers();
    if (presetBarberId) {
      selectBarber(presetBarberId);
      presetBarberId = null;
    }
    showStep('barber');
  };

  // Dibuja el mes actual del calendario: dias antes de hoy o en los que el
  // barbero no trabaja (segun su horario semanal) quedan deshabilitados.
  const renderCalendar = () => {
    const todayIso = todayInLima();

    $('.bk-cal-title').textContent = `${MONTH_NAMES[calendarMonth]} ${calendarYear}`;

    const grid = $('.bk-cal-grid');
    grid.innerHTML = monthCellsHtml({
      year: calendarYear,
      month: calendarMonth,
      todayIso,
      workingDays: workingDaysFor(),
      dayStatus,
      selectedIso: selected.date
    });
    grid.querySelectorAll('.bk-cal-cell:not(.empty):not(:disabled)').forEach(cell => {
      cell.addEventListener('click', () => {
        selected.date = cell.dataset.date;
        renderCalendar();
        loadSlots();
      });
    });

    // No dejar navegar a meses ya pasados.
    const now = new Date();
    $('.bk-cal-prev').disabled = calendarYear === now.getFullYear() && calendarMonth === now.getMonth();

    renderStrip();
  };

  // Franja de 5 días (HOY primero). Empieza hoy; si el día elegido queda fuera
  // de ella (p. ej. al elegirlo en el calendario), la franja arranca en ese día.
  let stripStart = null;
  const parseIso = (iso) => iso.split('-').map(Number);
  const addDays = (iso, n) => {
    const [y, m, d] = parseIso(iso);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  };
  const daysBetween = (fromIso, toIso) => {
    const [y1, m1, d1] = parseIso(fromIso);
    const [y2, m2, d2] = parseIso(toIso);
    return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  };

  const renderStrip = () => {
    const todayIso = todayInLima();
    if (!stripStart) stripStart = todayIso;
    if (selected.date) {
      const offset = daysBetween(stripStart, selected.date);
      if (offset < 0 || offset > 4) stripStart = selected.date;
    }

    const [sy, sm] = parseIso(stripStart);
    $('.bk-strip-month').textContent = `${MONTH_NAMES[sm - 1]} ${sy}`;

    const workingDays = workingDaysFor();
    let html = '';
    for (let i = 0; i < 5; i++) {
      const iso = addDays(stripStart, i);
      const [y, m, d] = parseIso(iso);
      const dow = DAY_ORDER[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7];
      const disabled = iso < todayIso || !workingDays.has(dow) || dayStatus[iso] === 0;
      const label = iso === todayIso ? 'Hoy' : DAY_LABEL[dow];
      html += `
        <button type="button" class="bk-strip-day${iso === selected.date ? ' selected' : ''}" data-date="${iso}" ${disabled ? 'disabled' : ''}>
          <span class="bk-strip-wd">${label}</span>
          <span class="bk-strip-num">${d}</span>
        </button>`;
    }

    const strip = $('.bk-strip');
    strip.innerHTML = html;
    strip.querySelectorAll('.bk-strip-day:not(:disabled)').forEach(btn => {
      btn.addEventListener('click', () => {
        selected.date = btn.dataset.date;
        const [y, m] = parseIso(selected.date);
        calendarYear = y;
        calendarMonth = m - 1;
        renderCalendar();
        loadSlots();
      });
    });
  };

  // Días de trabajo: los del barbero elegido, o los de todo el equipo con "Cualquier barbero".
  const workingDaysFor = () => new Set(
    targetBarberIds().flatMap(id => (barberSchedules[id] || []).map(d => d.day_of_week))
  );

  // Calendario al día: dibuja el mes y pide la disponibilidad de sus días.
  const refreshCalendar = () => {
    renderCalendar();
    loadMonthAvailability();
  };

  // Consulta los días del mes visible (desde hoy y con días de trabajo), de 4 en 4.
  // Los días con horarios libres muestran su punto; los que no tienen, quedan deshabilitados.
  const loadMonthAvailability = async () => {
    const token = ++monthToken;
    await loadMonthStatus({
      year: calendarYear,
      month: calendarMonth,
      todayIso: todayInLima(),
      workingDays: workingDaysFor(),
      dayStatus,
      fetchDay: (iso) => fetchDaySlots(iso).then(info => info.slots),
      isStale: () => token !== monthToken,
      onUpdate: renderCalendar
    });
  };

  // "Ver calendario" despliega el mes completo (en escritorio siempre se ve).
  $('.bk-cal-toggle').addEventListener('click', (e) => {
    const cal = $('.bk-calendar');
    cal.hidden = !cal.hidden;
    e.currentTarget.textContent = cal.hidden ? 'Ver calendario' : 'Ocultar calendario';
    e.currentTarget.setAttribute('aria-expanded', String(!cal.hidden));
  });

  $('.bk-cal-prev').addEventListener('click', () => {
    calendarMonth--;
    if (calendarMonth < 0) { calendarMonth = 11; calendarYear--; }
    refreshCalendar();
  });

  $('.bk-cal-next').addEventListener('click', () => {
    calendarMonth++;
    if (calendarMonth > 11) { calendarMonth = 0; calendarYear++; }
    refreshCalendar();
  });

  // Fecha corta: "Mar 8 dic".
  const SHORT_DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const formatShortDate = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return `${SHORT_DAYS[new Date(y, m - 1, d).getDay()]} ${d} ${SHORT_MONTHS[m - 1]}`;
  };

  const showDayNotice = (text) => {
    const el = $('.bk-day-notice');
    el.textContent = text;
    el.hidden = !text;
  };

  // Botón Continuar del paso de horario: deshabilitado hasta elegir uno.
  const updateContinue = () => {
    const btn = $('.bk-slots-continue');
    btn.disabled = !selected.time;
    btn.textContent = selected.time ? 'Continuar' : 'Elige un horario para continuar';
    const summary = $('.bk-slots-summary');
    summary.hidden = !selected.time;
    if (selected.time) summary.innerHTML = `Elegiste: <strong>${formatShortDate(selected.date)} · ${formatHour(selected.time)}</strong>`;
    updateSummaryPanel();
  };

  const setSlotsMessage = (text) => {
    selected.time = null;
    selected.assignedBarberId = null;
    updateContinue();
    $('.bk-slots-list').innerHTML = `<p class="bk-hint">${text}</p>`;
  };

  // Horarios libres de un barbero en una fecha. Se guardan: el mismo día no se pide dos veces.
  const fetchBarberSlots = (barberId, date) => {
    const key = `${barberId}|${selected.serviceId}|${date}`;
    if (!slotCache[key]) {
      slotCache[key] = fetch(`${API_BASE}/availability?barber_id=${barberId}&date=${date}&service_id=${selected.serviceId}`)
        .then(res => res.json())
        .then(slots => (Array.isArray(slots) ? slots : []))
        .catch(err => { delete slotCache[key]; throw err; });
    }
    return slotCache[key];
  };

  // Barberos que se consultan: el elegido o, con "Cualquier barbero", todo el equipo activo.
  const targetBarberIds = () => (isAnyBarber() ? barbers.map(b => b.id) : [selected.barberId]);

  // Horarios de un día: horas libres (ordenadas) y, para cada una, los barberos libres en ese orden.
  const fetchDaySlots = async (date) => {
    const perBarber = await Promise.all(
      targetBarberIds().map(id => fetchBarberSlots(id, date).then(times => [id, times]))
    );
    const owners = {};
    perBarber.forEach(([id, times]) => times.forEach(t => { (owners[t] = owners[t] || []).push(id); }));
    return { slots: Object.keys(owners).sort(), owners };
  };

  // Pinta los horarios agrupados en Mañana / Tarde / Noche. info = { slots, owners } (fetchDaySlots).
  const showSlots = ({ slots, owners }, date) => {
    selected.date = date;
    selected.time = null;
    selected.assignedBarberId = null;
    currentOwners = owners;
    updateContinue();
    $('.bk-slots-heading').textContent = `Elige un horario para ${formatShortDate(date)}`;
    const list = $('.bk-slots-list');
    list.innerHTML = groupSlotsHtml(slots, { format: formatHour });
    animateIn(list);
    list.querySelectorAll('.bk-slot-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        selected.time = btn.dataset.time;
        // "Cualquier barbero": se asigna el primero de la lista que esté libre a esa hora.
        if (isAnyBarber()) selected.assignedBarberId = currentOwners[selected.time][0];
        list.querySelectorAll('.bk-slot-pill').forEach(b => {
          const on = b === btn;
          b.classList.toggle('selected', on);
          b.setAttribute('aria-pressed', String(on));
        });
        updateContinue();
      });
    });
  };

  // Al tocar un día del calendario.
  const loadSlots = async () => {
    const token = ++dayToken;
    showDayNotice('');
    setSlotsMessage('Buscando horarios...');
    try {
      const info = await fetchDaySlots(selected.date);
      if (token !== dayToken) return;
      if (!info.slots.length) {
        setSlotsMessage('No hay horarios disponibles ese día. Prueba otra fecha.');
        return;
      }
      showSlots(info, selected.date);
    } catch (err) {
      console.error('Error cargando horarios:', err);
      if (token === dayToken) setSlotsMessage('Error al cargar horarios. Intenta de nuevo.');
    }
  };

  // Primer día desde startIso (hasta 4 semanas) en que el barbero trabaja y tiene horarios libres.
  const findFirstDayWithSlots = async (startIso, token) => {
    const workingDays = workingDaysFor();
    const [y, m, d] = startIso.split('-').map(Number);
    const day = new Date(y, m - 1, d);
    for (let i = 0; i < 28; i++) {
      const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      if (workingDays.has(DAY_ORDER[(day.getDay() + 6) % 7])) {
        const info = await fetchDaySlots(iso);
        if (token !== dayToken) return null;
        if (info.slots.length) return { date: iso, info };
      }
      day.setDate(day.getDate() + 1);
    }
    return null;
  };

  // Al entrar al paso de horario o al cambiar de barbero: deja HOY seleccionado
  // y carga sus horarios. Si hoy no tiene libres, va al siguiente día con horarios y lo avisa.
  const pickInitialDay = async () => {
    const token = ++dayToken;
    const today = todayInLima();
    showDayNotice('');
    setSlotsMessage('Buscando horarios...');
    try {
      const found = await findFirstDayWithSlots(today, token);
      if (token !== dayToken) return;
      if (!found) {
        selected.date = null;
        renderCalendar();
        setSlotsMessage('No hay horarios disponibles en las próximas semanas. Prueba con otro barbero.');
        return;
      }
      const [y, m] = found.date.split('-').map(Number);
      calendarYear = y;
      calendarMonth = m - 1;
      showSlots(found.info, found.date); // fija selected.date antes de pintar el calendario
      renderCalendar();
      if (found.date !== today) {
        showDayNotice(`Hoy no hay horarios libres, te mostramos el ${formatShortDate(found.date)}`);
      }
    } catch (err) {
      console.error('Error buscando horarios:', err);
      if (token === dayToken) setSlotsMessage('Error al cargar horarios. Intenta de nuevo.');
    }
  };

  // ══════════════════════════════════════════════════════════════════
  // Sesión de cliente (misma clave que mi-cuenta.js: bk_session)
  // ══════════════════════════════════════════════════════════════════

  const loadStoredSession = () => {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const saveSession = (data) => {
    session = data;
    localStorage.setItem(SESSION_KEY, JSON.stringify(data));
  };

  const clearSession = () => {
    session = null;
    localStorage.removeItem(SESSION_KEY);
  };

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${session.token}`
  });

  // Confirma con el servidor que el token sigue vivo. Si no, lo descarta.
  // Sin conexión se usa lo guardado.
  const validateSession = async () => {
    const stored = loadStoredSession();
    if (!stored || !stored.token) return;
    try {
      const res = await fetch(`${API_BASE}/auth/me`, { headers: { Authorization: `Bearer ${stored.token}` } });
      if (!res.ok) { localStorage.removeItem(SESSION_KEY); return; }
      saveSession({ token: stored.token, client: await res.json() });
    } catch {
      session = stored;
    }
  };

  // ══════════════════════════════════════════════════════════════════
  // Paso 3: "Tus datos". Primero el celular; el sistema decide qué sigue.
  //   phone   → escribe su celular
  //   login   → ya tiene cuenta: contraseña
  //   claim   → ficha sin cuenta: nombre y apellido para crear la contraseña
  //   new     → cliente nuevo: nombre, apellido, contraseña, correo y términos
  //   changePassword → contraseña temporal del admin: la cambia antes de reservar
  //   session → "Reservando como …"
  // ══════════════════════════════════════════════════════════════════

  const CONTACT_STAGE_SELECTORS = {
    phone: '.bk-phone-stage',
    login: '.bk-login-stage',
    claim: '.bk-claim-stage',
    new: '.bk-new-stage',
    changePassword: '.bk-change-password-stage',
    session: '.bk-session-stage'
  };

  const showContactStage = (name) => {
    Object.entries(CONTACT_STAGE_SELECTORS).forEach(([key, sel]) => {
      $(sel).hidden = key !== name;
    });
    // Al cambiar de pantalla no quedan errores de la anterior.
    root.querySelectorAll('[data-step="contact"] .bk-field-error').forEach(hideError);
  };

  // Código de país del select (con "Otro" se usa el campo libre).
  const phoneCodeOf = (selectEl, customEl) => {
    const value = selectEl.value === 'other' && customEl ? customEl.value : selectEl.value;
    return String(value || '').replace(/\D/g, '');
  };

  // Celular = código de país + número (solo dígitos). En Perú son 9 números que empiezan con 9.
  const readPhone = (code, rawNumber) => {
    const digits = String(rawNumber || '').replace(/\D/g, '');
    if (!code || !digits) return { error: 'Escribe tu número de celular.' };
    if (code === '51' && !/^9\d{8}$/.test(digits)) {
      return { error: 'Revisa tu celular: en Perú son 9 números y empieza con 9.' };
    }
    if (code !== '51' && !/^\d{7,12}$/.test(digits)) return { error: 'Revisa tu número de celular.' };
    return { phone: code + digits };
  };

  // Muestra la pantalla que corresponde a la sesión: "Reservando como" o el paso de celular.
  const renderContactStage = () => {
    if (!session) {
      showContactStage('phone');
      return;
    }
    if (session.client.must_change_password) {
      showContactStage('changePassword');
      return;
    }
    showContactStage('session');
    $('.bk-session-name').textContent = session.client.name || 'tu cuenta';
  };

  // Entra al paso 3 (desde el horario, desde Atrás o desde el resumen).
  const enterContactStep = () => {
    root.querySelectorAll('[data-step="contact"] .bk-error').forEach(hideError);
    renderContactStage();
    showStep('contact');
  };

  const showContactError = (selector, text) => showError($(selector), text);

  // ── Errores en línea (guía de UI): debajo de cada campo, al salir de él y al enviar.
  // El error de un campo vive en el elemento "<id del campo>-error". Al enviar se enfoca el primero.
  const fieldErrorOf = (input) => root.querySelector(`#${input.id}-error`);
  const setFieldError = (input, text) => {
    const el = fieldErrorOf(input);
    if (el) {
      el.textContent = text || '';
      el.hidden = !text;
    }
    input.setAttribute('aria-invalid', String(Boolean(text)));
  };
  const requiredRule = (message) => (input) => (input.value.trim() ? '' : message);
  const minPasswordRule = (input) => {
    if (input.value.length >= 6) return '';
    return input.value ? 'La contraseña debe tener al menos 6 caracteres.' : 'Escribe una contraseña.';
  };
  const optionalEmailRule = (input) => {
    const email = input.value.trim();
    return !email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? '' : 'Revisa tu correo electrónico, o déjalo vacío.';
  };
  const FIELD_RULES = {
    'bk-phone-number': (input) => readPhone(phoneCodeOf($('.bk-phone-code'), $('.bk-phone-custom-code')), input.value).error || '',
    'bk-login-password': requiredRule('Escribe tu contraseña.'),
    'bk-claim-name': requiredRule('Escribe tu nombre.'),
    'bk-claim-last': requiredRule('Escribe tu apellido.'),
    'bk-claim-email': optionalEmailRule,
    'bk-claim-password': minPasswordRule,
    'bk-new-name': requiredRule('Escribe tu nombre.'),
    'bk-new-last': requiredRule('Escribe tu apellido.'),
    'bk-new-password': minPasswordRule,
    'bk-new-email': optionalEmailRule,
    'bk-new-terms': (input) => (input.checked ? '' : 'Acepta los términos para crear tu cuenta.'),
    'bk-changed-password': minPasswordRule
  };
  const validateField = (input) => {
    const rule = FIELD_RULES[input.id];
    const message = rule ? rule(input) : '';
    setFieldError(input, message);
    return !message;
  };
  // Valida los campos en orden y enfoca el primero con error. true si todos están bien.
  const validateFields = (ids) => {
    let firstInvalid = null;
    ids.forEach((id) => {
      const input = $(`#${id}`);
      if (!validateField(input) && !firstInvalid) firstInvalid = input;
    });
    if (firstInvalid) firstInvalid.focus();
    return !firstInvalid;
  };
  // Al salir del campo se valida; si ya hay un error visible, se revisa al corregirlo.
  Object.keys(FIELD_RULES).forEach((id) => {
    const input = $(`#${id}`);
    const liveEvent = input.type === 'checkbox' ? 'change' : 'input';
    input.addEventListener('blur', () => validateField(input));
    input.addEventListener(liveEvent, () => {
      const el = fieldErrorOf(input);
      if (el && !el.hidden) validateField(input);
    });
  });

  // Entró o creó su cuenta: va directo a la revisión, sin otro "Continuar".
  // Si todavía falta algo (contraseña temporal), se queda en esa pantalla.
  const afterSignIn = () => {
    if (session.client.must_change_password) {
      renderContactStage();
      return;
    }
    renderReview();
    showStep('review');
  };

  $('.bk-slots-continue').addEventListener('click', () => {
    if (!selected.time) return;
    enterContactStep();
  });

  $('.bk-phone-code').addEventListener('change', (e) => {
    $('.bk-phone-custom-code').hidden = e.target.value !== 'other';
  });

  // Botones "Mostrar" de las contraseñas (área táctil de 44 px).
  root.querySelectorAll('.bk-password-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = btn.parentElement.querySelector('input');
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Ocultar' : 'Mostrar';
      btn.setAttribute('aria-pressed', String(show));
    });
  });

  // "Usar otro celular": vuelve a la primera pantalla del paso 3.
  root.querySelectorAll('.bk-change-phone').forEach(btn => {
    btn.addEventListener('click', () => showContactStage('phone'));
  });

  // Paso 3a: el celular. El servidor dice si ya es cliente, tiene cuenta o es nuevo.
  $('.bk-phone-stage').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('.bk-phone-error');
    hideError(errorEl);
    if (!validateFields(['bk-phone-number'])) return;
    const phoneRes = readPhone(phoneCodeOf($('.bk-phone-code'), $('.bk-phone-custom-code')), $('.bk-phone-number').value);

    const btn = $('.bk-phone-continue');
    btn.disabled = true;
    try {
      const res = await fetch(`${API_BASE}/auth/check-phone`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone_number: phoneRes.phone })
      });
      const data = await res.json();
      if (!res.ok) {
        showError(errorEl, data.error || 'No pudimos revisar tu celular. Intenta de nuevo.');
        return;
      }
      pendingPhone = { phone: phoneRes.phone };
      pendingFirstName = data.name || '';
      if (data.status === 'account') {
        $('.bk-login-greeting').textContent = pendingFirstName
          ? `Hola, ${pendingFirstName}. Ingresa tu contraseña`
          : 'Ingresa tu contraseña';
        $('.bk-login-password').value = '';
        showContactStage('login');
        $('.bk-login-password').focus();
      } else if (data.status === 'claimable') {
        // El nombre sale de su ficha; solo se pide lo que falta.
        claimNeedsName = Boolean(data.needs_name);
        $('.bk-claim-greeting').textContent = data.name ? `¡Hola, ${data.name}!` : '¡Hola!';
        $('.bk-claim-hint').textContent = claimNeedsName
          ? 'Ya eres cliente de Baal Kaatana. Completa tu nombre y crea una contraseña para activar tu cuenta.'
          : 'Ya eres cliente de Baal Kaatana. Solo crea una contraseña para activar tu cuenta.';
        $('.bk-claim-name-fields').hidden = !claimNeedsName;
        $('.bk-claim-email-fields').hidden = Boolean(data.has_email);
        $('.bk-claim-name').value = claimNeedsName ? (data.name || '') : '';
        $('.bk-claim-last').value = '';
        $('.bk-claim-email').value = '';
        $('.bk-claim-password').value = '';
        showContactStage('claim');
        $(claimNeedsName ? '.bk-claim-name' : '.bk-claim-password').focus();
      } else {
        $('.bk-new-name').focus();
        showContactStage('new');
      }
    } catch (err) {
      console.error('Error revisando el celular:', err);
      showError(errorEl, 'No pudimos conectar con el servidor. Intenta de nuevo.');
    } finally {
      btn.disabled = false;
    }
  });

  // Pide una sesión al servidor (login, reclamo o registro) y entra con ella.
  const requestSession = async (url, body, errorEl, btn) => {
    hideError(errorEl);
    btn.disabled = true;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json();
      if (!res.ok) {
        showError(errorEl, data.error || 'No pudimos continuar. Intenta de nuevo.');
        return false;
      }
      saveSession(data);
      afterSignIn();
      return true;
    } catch (err) {
      console.error('Error al entrar:', err);
      showError(errorEl, 'No pudimos conectar con el servidor. Intenta de nuevo.');
      return false;
    } finally {
      btn.disabled = false;
    }
  };

  // Paso 3b (ya tiene cuenta): contraseña.
  $('.bk-login-stage').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('.bk-login-error');
    const passwordEl = $('.bk-login-password');
    if (!validateFields(['bk-login-password'])) return;
    const ok = await requestSession(
      `${API_BASE}/auth/login`,
      { phone_number: pendingPhone.phone, password: passwordEl.value },
      errorEl,
      $('.bk-login-submit')
    );
    if (ok) passwordEl.value = '';
  });

  // Paso 3c (ficha sin cuenta): crea su contraseña (y el nombre solo si la ficha no lo tiene).
  $('.bk-claim-stage').addEventListener('submit', (e) => {
    e.preventDefault();
    const errorEl = $('.bk-claim-error');
    const name = $('.bk-claim-name').value.trim();
    const lastName = $('.bk-claim-last').value.trim();
    const email = $('.bk-claim-email').value.trim();
    const passwordEl = $('.bk-claim-password');
    const fields = claimNeedsName ? ['bk-claim-name', 'bk-claim-last'] : [];
    if (!validateFields([...fields, 'bk-claim-email', 'bk-claim-password'])) return;
    requestSession(
      `${API_BASE}/auth/claim`,
      { phone_number: pendingPhone.phone, name, last_name: lastName, email: email || null, password: passwordEl.value },
      errorEl,
      $('.bk-claim-submit')
    );
  });

  // Paso 3d (cliente nuevo): cuenta creada aquí mismo.
  $('.bk-new-stage').addEventListener('submit', (e) => {
    e.preventDefault();
    const errorEl = $('.bk-new-error');
    const name = $('.bk-new-name').value.trim();
    const lastName = $('.bk-new-last').value.trim();
    const passwordEl = $('.bk-new-password');
    const email = $('.bk-new-email').value.trim();
    if (!validateFields(['bk-new-name', 'bk-new-last', 'bk-new-password', 'bk-new-email', 'bk-new-terms'])) return;
    requestSession(
      `${API_BASE}/auth/register`,
      {
        phone_number: pendingPhone.phone,
        name,
        last_name: lastName,
        password: passwordEl.value,
        email: email || null,
        accept_terms: true
      },
      errorEl,
      $('.bk-new-submit')
    );
  });

  // Contraseña temporal (la reinició el admin): la cambia antes de seguir.
  $('.bk-change-password-stage').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('.bk-changed-error');
    hideError(errorEl);
    const passwordEl = $('.bk-changed-password');
    if (!validateFields(['bk-changed-password'])) return;
    const btn = $('.bk-changed-submit');
    btn.disabled = true;
    try {
      const res = await fetch(`${API_BASE}/my/password`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ new_password: passwordEl.value })
      });
      const data = await res.json();
      if (res.status === 401) { handleExpiredSession(); return; }
      if (!res.ok) {
        showError(errorEl, data.error || 'No pudimos cambiar tu contraseña.');
        return;
      }
      passwordEl.value = '';
      saveSession(data);
      afterSignIn();
    } catch (err) {
      console.error('Error cambiando la contraseña:', err);
      showError(errorEl, 'No pudimos conectar con el servidor. Intenta de nuevo.');
    } finally {
      btn.disabled = false;
    }
  });

  // Paso 3 con la sesión abierta: sigue a la revisión.
  $('.bk-session-continue').addEventListener('click', () => {
    renderReview();
    showStep('review');
  });

  $('.bk-logout').addEventListener('click', () => {
    clearSession();
    pendingPhone = null;
    enterContactStep();
  });

  // Sesión vencida al confirmar: vuelve al paso 3 y lo avisa.
  const handleExpiredSession = () => {
    clearSession();
    pendingPhone = null;
    enterContactStep();
    showContactError('.bk-phone-error', 'Tu sesión venció. Inicia sesión de nuevo.');
    showContactStage('phone');
  };

  // ══════════════════════════════════════════════════════════════════
  // Paso 4: revisión y confirmación
  // ══════════════════════════════════════════════════════════════════

  // ¿Para quién es la cita?: el titular (forId null) o un familiar.
  let family = [];
  const reviewName = () => family.find(m => m.id === selected.forId)?.name || session.client.name || 'Sin nombre';

  const renderWho = () => {
    const list = $('.bk-who-list');
    list.innerHTML = '';
    const chip = (label, on, action) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = on ? 'bk-who-chip is-selected' : 'bk-who-chip';
      btn.textContent = label;
      btn.addEventListener('click', action);
      list.appendChild(btn);
    };
    const pick = (id) => () => {
      selected.forId = id;
      $('.bk-who-form').hidden = true;
      renderWho();
    };
    chip('Para mí', !selected.forId, pick(null));
    family.forEach(m => chip(m.name, selected.forId === m.id, pick(m.id)));
    chip('+ Familiar', false, () => {
      $('.bk-who-form').hidden = false;
      $('.bk-who-name').focus();
    });
    $('.bk-review-name').textContent = reviewName();
  };

  const setFamily = (members) => {
    family = members;
    if (!family.some(m => m.id === selected.forId)) selected.forId = null;
    renderWho();
  };

  const loadFamily = async () => {
    try {
      const res = await fetch(`${API_BASE}/my/family`, { headers: authHeaders() });
      if (res.ok) setFamily((await res.json()).members);
    } catch (err) {
      console.error('Error cargando la familia:', err);
    }
  };

  root.querySelector('.bk-who-save').addEventListener('click', async () => {
    const errorEl = root.querySelector('[data-step="review"] .bk-error');
    hideError(errorEl);
    const name = $('.bk-who-name').value.trim();
    try {
      const res = await fetch(`${API_BASE}/my/family`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ name }) });
      const data = await res.json();
      if (!res.ok) {
        showError(errorEl, data.error || 'No pudimos agregar a tu familiar.');
        return;
      }
      const added = data.members.find(m => m.name.toLowerCase() === name.replace(/\s+/g, ' ').toLowerCase());
      selected.forId = added ? added.id : null;
      $('.bk-who-name').value = '';
      $('.bk-who-form').hidden = true;
      setFamily(data.members);
    } catch (err) {
      console.error('Error agregando familiar:', err);
      showError(errorEl, 'No pudimos conectar con el servidor. Intenta de nuevo.');
    }
  });

  const renderReview = () => {
    const service = services.find(s => s.id === selected.serviceId);
    const barber = barbers.find(b => b.id === resolvedBarberId());

    $('.bk-review-service').textContent = service ? `${service.name} · ${service.duration_minutes} min` : '';
    $('.bk-review-barber').textContent = barber ? (isAnyBarber() ? `Cualquier barbero: ${barber.name}` : barber.name) : '';
    $('.bk-review-date').textContent = formatShortDate(selected.date);
    $('.bk-review-time').textContent = formatHour(selected.time);
    $('.bk-review-price').textContent = service ? `S/${service.price}` : '';
    $('.bk-review-phone').textContent = `+${session.client.phone_number}`;
    $('.bk-who').hidden = !FAMILY_ENABLED;
    renderWho(); // también pinta el nombre del resumen
    if (FAMILY_ENABLED) loadFamily();
  };

  // Errores del paso 4 se muestran en su propio bloque.
  const reviewErrorEl = () => root.querySelector('[data-step="review"] .bk-error');
  const submitBtn = () => root.querySelector('[data-step="review"] .bk-submit');

  // Archivo de calendario, con alarma 2 horas antes en el celular del cliente.
  const setCalendarLink = (data) => {
    const service = services.find(s => s.id === selected.serviceId);
    const what = `${data.service_name} con ${data.barber_name}`;
    const who = selected.forId ? ` para ${reviewName()}` : '';

    const start = Date.parse(`${selected.date}T${selected.time.slice(0, 5)}:00-05:00`); // hora de Lima
    const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Baal Kaatana//Reservas//ES', 'BEGIN:VEVENT',
      `UID:cita-${data.id}@example.com`, `DTSTAMP:${stamp(Date.now())}`,
      `DTSTART:${stamp(start)}`, `DTEND:${stamp(start + (service?.duration_minutes || 30) * 60000)}`,
      `SUMMARY:Baal Kaatana: ${what}${who}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Tu cita en Baal Kaatana', 'TRIGGER:-PT2H', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR'
    ].join('\r\n');
    $('.bk-ics').href = `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
  };

  const showSuccess = (data) => {
    setCalendarLink(data);
    $('.bk-success-msg').innerHTML = `
      ${selected.forId ? `<p class="bk-success-detail bk-success-for"></p>` : ''}
      <p class="bk-success-detail"><strong>${data.service_name}</strong> con <strong>${data.barber_name}</strong></p>
      <p class="bk-success-datetime">${formatShortDate(selected.date)} · ${formatHour(selected.time)}</p>
      <p class="bk-success-tagline">Te esperamos en Baal Kaatana.</p>
    `;
    const forEl = root.querySelector('.bk-success-for');
    if (forEl) forEl.textContent = `Cita para ${reviewName()}`;
    const channels = [data.whatsapp_notice && 'por WhatsApp', session.client.email && 'a tu correo'].filter(Boolean);
    const notice = channels.length
      ? `Te enviamos la confirmación ${channels.join(' y ')}.`
      : 'Agrega tu correo en Mi cuenta para recibir tus confirmaciones.';
    root.querySelector('.bk-account-note').textContent = `${notice} En Mi cuenta puedes ver, reprogramar o cancelar tu cita.`;
    root.querySelector('.bk-account-done').hidden = false;
    showStep('success');
  };

  // Confirmar la reserva: siempre con la sesión abierta; la cita va a su cuenta.
  root.querySelector('[data-step="review"] .bk-submit').addEventListener('click', async () => {
    const errorEl = reviewErrorEl();
    hideError(errorEl);
    const btn = submitBtn();

    if (!session) {
      handleExpiredSession();
      return;
    }

    btn.disabled = true;
    try {
      const res = await fetch(`${API_BASE}/my/appointments`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          service_id: selected.serviceId,
          barber_id: resolvedBarberId(),
          appointment_date: selected.date,
          appointment_time: selected.time,
          for_client_id: selected.forId || undefined,
          source: 'web'
        })
      });

      if (res.status === 401) {
        handleExpiredSession();
        return;
      }

      const data = await res.json();

      if (res.status === 403 && data.code === 'PASSWORD_CHANGE_REQUIRED') {
        saveSession({ token: session.token, client: { ...session.client, must_change_password: true } });
        enterContactStep();
        return;
      }

      if (!res.ok) {
        // La hora ya la tomó otra persona: se olvidan los horarios guardados y se vuelve a
        // pedir el día, para no ofrecer de nuevo la hora ocupada (ni asignarla en "Cualquier barbero").
        if (String(data.error || '').includes('ya no está disponible')) {
          Object.keys(slotCache).forEach(k => delete slotCache[k]);
          Object.keys(dayStatus).forEach(k => delete dayStatus[k]);
          selected.time = null;
          selected.assignedBarberId = null;
          showStep('barber');
          $('.bk-barber-view').hidden = true;
          $('.bk-datetime-section').hidden = false;
          refreshCalendar();
          loadSlots();
          showDayNotice(data.error);
          return;
        }
        showError(errorEl, data.error || 'No pudimos confirmar tu cita. Intenta de nuevo.');
        return;
      }

      lastBooking = { phone: session.client.phone_number };
      showSuccess(data);
    } catch (err) {
      console.error('Error creando la reserva:', err);
      showError(errorEl, 'No pudimos conectar con el servidor. Intenta de nuevo.');
    } finally {
      btn.disabled = false;
    }
  });

  // Único control de "volver": el del encabezado. Retrocede un paso dentro
  // del flujo; solo sale del sitio si no hay a dónde retroceder (paso de
  // servicio o éxito).
  const pageBack = document.querySelector('.bk-page-back');
  if (pageBack) {
    pageBack.addEventListener('click', (e) => {
      const barberStep = root.querySelector('.bk-step[data-step="barber"]');
      const contactStep = root.querySelector('.bk-step[data-step="contact"]');
      const reviewStep = root.querySelector('.bk-step[data-step="review"]');

      if (barberStep && !barberStep.hidden) {
        e.preventDefault();
        const dtSection = $('.bk-datetime-section');
        if (dtSection && !dtSection.hidden) {
          backToBarbers();
        } else {
          showStep('service');
        }
      } else if (contactStep && !contactStep.hidden) {
        e.preventDefault();
        showStep('barber');
      } else if (reviewStep && !reviewStep.hidden) {
        e.preventDefault();
        enterContactStep();
      }
      // Si no hay paso anterior (servicio o éxito), deja que el enlace
      // navegue normalmente de vuelta al sitio.
    });
  }

  loadData();
})();
