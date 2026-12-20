// ══════════════════════════════════════════════════════════════════
// Portal de clientes: login/registro, ver/cancelar/reprogramar citas,
// y enlazar la reseña en Google despues de una cita completada.
// API_BASE se define en config.js (debe cargarse antes que este script).
// ══════════════════════════════════════════════════════════════════

const todayInLima = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });

const MONTH_NAMES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const formatDayMonth = (iso) => {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} de ${MONTH_NAMES[m - 1]}`;
};
const formatHour = (time) => {
  const [h, m] = time.split(':').map(Number);
  const period = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12} ${period}` : `${h12}:${String(m).padStart(2, '0')} ${period}`;
};

const STATUS_LABEL = { pending: 'Pendiente', completed: 'Completada', cancelled: 'Cancelada' };

// Fotos reales de los barberos (mismas rutas que reservar-citas.js).
const BARBER_PHOTOS = {
  'Barbero 1': 'images/barbers/BARBERO1.webp?v=20',
  'Barbero 2': 'images/barbers/BARBERO2.webp?v=20',
  'Barbero 3': 'images/barbers/BARBERO3.webp?v=20',
  'Barbero 4': 'images/barbers/BARBERO4.webp?v=20'
};

const DAY_NAMES_LONG = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const SHORT_DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

// "Lun 14 dic"
const formatShortDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${SHORT_DAYS[new Date(y, m - 1, d).getDay()]} ${d} ${SHORT_MONTHS[m - 1]}`;
};

// Días desde hoy (hora de Lima) hasta una fecha ISO.
const daysFromToday = (iso) => {
  const [y1, m1, d1] = todayInLima().split('-').map(Number);
  const [y2, m2, d2] = iso.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
};

// Iniciales para el avatar: "Fabrizio Castro" → "FC".
const initialsOf = (name) => {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '·';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
};

const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

(function () {
  const $ = (sel) => document.querySelector(sel);

  let session = null; // { token, client }
  let appointments = [];
  let rescheduleTarget = null;

  const saveSession = (data) => {
    session = data;
    localStorage.setItem('bk_session', JSON.stringify(data));
  };

  const loadSession = () => {
    try {
      const raw = localStorage.getItem('bk_session');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const clearSession = () => {
    session = null;
    localStorage.removeItem('bk_session');
  };

  const setError = (el, text) => {
    el.textContent = text;
    el.hidden = false;
  };

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${session.token}`
  });

  // ── Modal de mensaje/confirmación propio (en vez de confirm()/alert()) ──
  let messageOnConfirm = null;

  const showMessage = ({ title = '', message, confirmLabel = 'Entendido', cancelLabel = 'Cancelar', showCancel = false, onConfirm = null }) => {
    $('#message-title').textContent = title;
    $('#message-title').hidden = !title;
    $('#message-text').textContent = message;
    $('#message-confirm-btn').textContent = confirmLabel;
    $('#message-cancel-btn').hidden = !showCancel;
    $('#message-cancel-btn').textContent = cancelLabel;
    messageOnConfirm = onConfirm;
    $('#message-modal').classList.add('bk-open');
  };

  const closeMessage = () => {
    $('#message-modal').classList.remove('bk-open');
    messageOnConfirm = null;
  };

  $('#message-close').addEventListener('click', closeMessage);
  $('#message-cancel-btn').addEventListener('click', closeMessage);
  $('#message-confirm-btn').addEventListener('click', () => {
    const cb = messageOnConfirm;
    closeMessage();
    if (cb) cb();
  });

  // ── Vistas ──
  const showAuthView = () => {
    $('#auth-view').hidden = false;
    $('#link-view').hidden = true;
    $('#activate-view').hidden = true;
    $('#dashboard-view').hidden = true;
    $('#header-action').textContent = '‹ Volver al sitio';
    $('#header-action').href = 'index.html';
  };

  const showDashboardView = () => {
    $('#auth-view').hidden = true;
    $('#link-view').hidden = true;
    $('#activate-view').hidden = true;
    $('#dashboard-view').hidden = false;
    $('#header-action').textContent = 'Cerrar sesión';
    $('#header-action').removeAttribute('href');
  };

  $('#header-action').addEventListener('click', (e) => {
    if (session) {
      e.preventDefault();
      clearSession();
      showAuthView();
    }
  });

  // ── Tabs login/registro ──
  document.querySelectorAll('.mc-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.mc-tab').forEach(t => t.classList.remove('mc-tab-active'));
      tab.classList.add('mc-tab-active');
      $('#login-form').hidden = tab.dataset.tab !== 'login';
      $('#register-form').hidden = tab.dataset.tab !== 'register';
    });
  });

  // ── Login ──
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('#login-error');
    errorEl.hidden = true;
    $('#login-notice').hidden = true;

    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone_number: $('#login-phone').value.trim(),
          password: $('#login-password').value
        })
      });
      const data = await res.json();
      if (!res.ok) {
        errorEl.textContent = data.error || 'No pudimos iniciar sesión.';
        errorEl.hidden = false;
        return;
      }
      saveSession(data);
      await enterDashboard();
    } catch (err) {
      console.error('Error en login:', err);
      errorEl.textContent = 'No pudimos conectar con el servidor. Intenta de nuevo.';
      errorEl.hidden = false;
    }
  });

  const showAuthPanel = (panel) => {
    $('#auth-view').hidden = panel !== 'auth';
    $('#link-view').hidden = panel !== 'link';
    $('#activate-view').hidden = panel !== 'activate';
  };

  // ── Cambiar contraseña o celular con el enlace que manda el local (?clave= / ?celular=) ──
  const LINK_TEXTS = {
    clave: {
      title: 'Cambia tu contraseña',
      hint: 'Escribe tu celular y tu contraseña nueva.',
      phoneLabel: 'Tu celular',
      secondLabel: 'Contraseña nueva',
      secondType: 'password',
      submit: 'Cambiar contraseña'
    },
    celular: {
      title: 'Cambia tu celular',
      hint: 'Escribe tu número nuevo dos veces. Después entrarás con él y tu misma contraseña.',
      phoneLabel: 'Celular nuevo',
      secondLabel: 'Repite tu celular nuevo',
      secondType: 'tel',
      submit: 'Cambiar celular'
    }
  };
  let accountLink = null; // { type, token }

  // El token se quita de la barra de direcciones al leerlo.
  const takeAccountLink = () => {
    const params = new URLSearchParams(window.location.search);
    const type = Object.keys(LINK_TEXTS).find((key) => params.get(key));
    if (!type) return null;
    const token = params.get(type).trim();
    params.delete(type);
    const query = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (query ? '?' + query : ''));
    return { type, token };
  };

  const openAccountLink = (link) => {
    accountLink = link;
    const texts = LINK_TEXTS[link.type];
    $('#link-title').textContent = texts.title;
    $('#link-hint').textContent = texts.hint;
    $('#link-phone-label').textContent = texts.phoneLabel;
    $('#link-second-label').textContent = texts.secondLabel;
    $('#link-second').type = texts.secondType;
    $('#link-second').autocomplete = link.type === 'clave' ? 'new-password' : 'tel';
    $('#link-submit').textContent = texts.submit;
    $('#link-error').hidden = true;
    showAuthPanel('link');
    $('#link-phone').focus();
  };

  const backToLogin = (notice) => {
    accountLink = null;
    $('#login-password').value = '';
    $('#login-error').hidden = true;
    $('#login-notice').textContent = notice || '';
    $('#login-notice').hidden = !notice;
    document.querySelector('.mc-tab[data-tab="login"]').click();
    showAuthPanel('auth');
  };

  $('#link-back').addEventListener('click', () => backToLogin());

  $('#link-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('#link-error');
    errorEl.hidden = true;
    const { type, token } = accountLink;
    const phone = $('#link-phone').value.trim();
    const second = $('#link-second').value.trim();
    if (!phone) return setError(errorEl, 'Escribe tu celular.');
    if (type === 'clave' && second.length < 6) return setError(errorEl, 'La contraseña debe tener al menos 6 caracteres.');
    if (type === 'celular' && second.replace(/\D/g, '') !== phone.replace(/\D/g, '')) return setError(errorEl, 'Los dos números no coinciden.');

    try {
      const res = await fetch(`${API_BASE}/auth/account-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, token, phone_number: phone, password: type === 'clave' ? $('#link-second').value : undefined })
      });
      const data = await res.json();
      if (!res.ok) return setError(errorEl, data.error || 'No pudimos hacer el cambio. Intenta de nuevo.');
      $('#link-form').reset();
      if (type === 'celular') {
        backToLogin('Listo. Entra con tu celular nuevo y tu contraseña.');
        $('#login-phone').value = phone;
        return;
      }
      accountLink = null;
      saveSession(data);
      await enterDashboard();
    } catch (err) {
      console.error('Error usando el enlace:', err);
      setError(errorEl, 'No pudimos conectar con el servidor. Intenta de nuevo.');
    }
  });

  // ── Registro: cliente nuevo. Si su celular ya es una ficha, la reclama al reservar. ──
  $('#register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('#register-error');
    errorEl.hidden = true;

    if (!$('#register-terms').checked) {
      errorEl.textContent = 'Acepta los términos para crear tu cuenta.';
      errorEl.hidden = false;
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: $('#register-name').value.trim(),
          last_name: $('#register-last').value.trim(),
          phone_number: $('#register-phone').value.trim(),
          email: $('#register-email').value.trim() || null,
          password: $('#register-password').value,
          accept_terms: true
        })
      });
      const data = await res.json();
      if (!res.ok) {
        errorEl.textContent = data.status === 'claimable'
          ? 'Ya eres cliente de Baal Kaatana. Crea tu contraseña al reservar tu próxima cita.'
          : (data.error || 'No pudimos crear tu cuenta.');
        errorEl.hidden = false;
        return;
      }
      saveSession(data);
      await enterDashboard();
    } catch (err) {
      console.error('Error en registro:', err);
      errorEl.textContent = 'No pudimos conectar con el servidor. Intenta de nuevo.';
      errorEl.hidden = false;
    }
  });

  // ── Crear contraseña con el enlace del admin ──
  // El token viene de ?activar=…; se quita de la barra de direcciones al leerlo.
  let activationToken = null;

  const takeActivationToken = () => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('activar');
    if (params.has('activar')) {
      params.delete('activar');
      const query = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (query ? '?' + query : '') + window.location.hash);
    }
    return token ? token.trim() : null;
  };

  const openActivation = (token) => {
    activationToken = token;
    ['#activate-phone-error', '#activate-password-error', '#activate-terms-error', '#activate-error']
      .forEach((sel) => { $(sel).hidden = true; });
    $('#activate-password').value = '';
    $('#activate-terms').checked = false;
    showAuthPanel('activate');
    $('#activate-phone').focus();
  };

  // El servidor responde un texto por error: se muestra junto al campo que corresponde.
  const activateErrorTarget = (message) => {
    if (/celular|número/i.test(message)) return '#activate-phone-error';
    if (/contraseña/i.test(message)) return '#activate-password-error';
    if (/términos/i.test(message)) return '#activate-terms-error';
    return '#activate-error';
  };

  $('#activate-back').addEventListener('click', () => {
    activationToken = null;
    showAuthPanel('auth');
  });

  $('#activate-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    ['#activate-phone-error', '#activate-password-error', '#activate-terms-error', '#activate-error']
      .forEach((sel) => { $(sel).hidden = true; });

    const phone = $('#activate-phone').value.trim();
    const password = $('#activate-password').value;
    const terms = $('#activate-terms').checked;
    let firstBad = null;
    if (!phone) {
      setError($('#activate-phone-error'), 'Escribe tu celular, el mismo de tu ficha.');
      firstBad = firstBad || $('#activate-phone');
    }
    if (password.length < 6) {
      setError($('#activate-password-error'), 'La contraseña debe tener al menos 6 caracteres.');
      firstBad = firstBad || $('#activate-password');
    }
    if (!terms) {
      setError($('#activate-terms-error'), 'Acepta los términos para crear tu cuenta.');
      firstBad = firstBad || $('#activate-terms');
    }
    if (firstBad) {
      firstBad.focus();
      return;
    }
    if (!activationToken) {
      setError($('#activate-error'), 'El enlace no es válido o ya venció. Pide a Baal Kaatana uno nuevo.');
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/auth/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: activationToken, phone_number: phone, password, accept_terms: true })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError($(activateErrorTarget(data.error || '')), data.error || 'No pudimos activar tu cuenta.');
        return;
      }
      activationToken = null;
      saveSession(data);
      await enterDashboard();
    } catch (err) {
      console.error('Error al activar la cuenta:', err);
      setError($('#activate-error'), 'No pudimos conectar con el servidor. Intenta de nuevo.');
    }
  });

  // ── Contraseña temporal (la reinició el admin): la cambia antes de ver sus citas ──
  $('#force-password-btn').addEventListener('click', async () => {
    const errorEl = $('#force-password-error');
    errorEl.hidden = true;
    const password = $('#force-password-input').value;
    if (password.length < 6) {
      errorEl.textContent = 'La contraseña debe tener al menos 6 caracteres.';
      errorEl.hidden = false;
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/my/password`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ new_password: password })
      });
      const data = await res.json();
      if (!res.ok) {
        errorEl.textContent = data.error || 'No pudimos cambiar tu contraseña.';
        errorEl.hidden = false;
        return;
      }
      saveSession(data);
      await enterDashboard();
    } catch (err) {
      console.error('Error cambiando la contraseña:', err);
      errorEl.textContent = 'No pudimos conectar con el servidor. Intenta de nuevo.';
      errorEl.hidden = false;
    }
  });

  // ── Agregar correo a una cuenta que no lo tiene (necesario para recuperar la contraseña) ──
  $('#email-prompt-btn').addEventListener('click', async () => {
    const errorEl = $('#email-prompt-error');
    errorEl.hidden = true;
    const email = $('#email-prompt-input').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError(errorEl, 'Revisa tu correo electrónico.');
      $('#email-prompt-input').focus();
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/my/profile`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ email })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(errorEl, data.error || 'No pudimos guardar tu correo. Intenta de nuevo.');
        return;
      }
      session.client = data;
      saveSession(session);
      $('#email-prompt').hidden = true;
    } catch (err) {
      console.error('Error guardando el correo:', err);
      setError(errorEl, 'No pudimos conectar con el servidor. Intenta de nuevo.');
    }
  });

  // ── Dashboard ──
  const enterDashboard = async () => {
    showDashboardView();
    const firstName = (session.client.name || '').trim().split(/\s+/)[0];
    $('#dashboard-greeting').textContent = firstName ? `Hola, ${firstName}` : 'Hola de nuevo';
    $('#dashboard-avatar').textContent = initialsOf(session.client.name);
    const [y, m, d] = todayInLima().split('-').map(Number);
    const dayName = DAY_NAMES_LONG[new Date(y, m - 1, d).getDay()];
    $('#dashboard-date').textContent = `${dayName.charAt(0).toUpperCase()}${dayName.slice(1)} ${d} de ${MONTH_NAMES[m - 1].toLowerCase()}`;
    const mustChange = Boolean(session.client.must_change_password);
    $('#force-password').hidden = !mustChange;
    $('#email-prompt').hidden = mustChange || Boolean(session.client.email);
    if (mustChange) return;
    await loadAppointments();
    await loadLoyalty();
    $('#family-section').hidden = !FAMILY_ENABLED;
    if (FAMILY_ENABLED) await familyRequest();
  };

  // ── Tarjeta Baal: progreso del cliente logueado (funciona aunque no tenga DNI) ──
  const loadLoyalty = async () => {
    const card = $('#loyalty-card');
    card.hidden = true;
    if (!session) return;
    try {
      const res = await fetch(`${API_BASE}/my/loyalty`, { headers: authHeaders() });
      if (!res.ok) return;
      renderLoyalty(await res.json());
    } catch (err) {
      console.error('Error cargando la tarjeta Baal:', err);
    }
  };

  const renderLoyalty = (data) => {
    const rewards = data.rewards || [];
    if (!rewards.length) return;
    const card = $('#loyalty-card');
    card.replaceChildren(tarjetaBaal({
      name: data.name,
      visits: Number(data.visits) || 0,
      rewards,
      nextReward: data.nextReward,
      isBirthday: data.isBirthday
    }));
    card.hidden = false;
  };

  // ── Mi familia ──
  let family = null; // { members, holder_name, invite_from }

  const renderFamily = () => {
    if (!family) return;
    $('#family-invite').hidden = !family.invite_from;
    $('#family-invite-text').textContent = `${family.invite_from} (celular terminado en ${family.invite_phone_end}) quiere agregarte a su familia: podrá reservar por ti y ver tus citas.`;
    $('#family-holder').hidden = !family.holder_name;
    $('#family-holder span').textContent = `Estás en la familia de ${family.holder_name}.`;

    const list = $('#family-list');
    list.innerHTML = '';
    family.members.forEach(m => {
      const div = document.createElement('div');
      div.className = 'mc-appt-card';
      div.innerHTML = `
        <div class="mc-appt-info">
          <span class="mc-appt-service">${escapeHtml(m.name)}</span>
          <span class="mc-appt-meta">${m.visits} de 10 visitas${m.has_account ? ' · con cuenta propia' : ''}</span>
        </div>
        <div class="mc-appt-actions">
          ${!m.editable ? '' : '<button type="button" class="mc-btn mc-btn-outline mc-family-edit">Editar</button>'}
          <button type="button" class="mc-btn mc-btn-quiet mc-family-remove">Quitar</button>
        </div>
      `;
      div.querySelector('.mc-family-edit')?.addEventListener('click', () => {
        const name = window.prompt('Nombre de tu familiar', m.name);
        if (name !== null) familyRequest(`/${m.id}`, 'PUT', { name });
      });
      div.querySelector('.mc-family-remove').addEventListener('click', () => showMessage({
        title: 'Quitar familiar',
        message: `¿Quitar a ${m.name} de tu familia?`,
        confirmLabel: 'Sí, quitar',
        cancelLabel: 'Volver',
        showCancel: true,
        onConfirm: () => familyRequest(`/${m.id}`, 'DELETE')
      }));
      list.appendChild(div);
    });
  };

  // Todas las rutas de familia responden la familia actualizada.
  const familyRequest = async (path = '', method = 'GET', body) => {
    if (!session) return false; // la sesión venció mientras cargaba
    const errorEl = $('#family-error');
    errorEl.hidden = true;
    try {
      const res = await fetch(`${API_BASE}/my/family${path}`, {
        method,
        headers: authHeaders(),
        body: body ? JSON.stringify(body) : undefined
      });
      const data = await res.json();
      if (!res.ok) {
        errorEl.textContent = data.error || 'No pudimos actualizar tu familia.';
        errorEl.hidden = false;
        return false;
      }
      family = data;
      renderFamily();
      // Quitar o aceptar cambia qué citas se ven.
      if (method !== 'GET') await loadAppointments();
      return true;
    } catch (err) {
      console.error('Error con la familia:', err);
      errorEl.textContent = 'No pudimos conectar con el servidor. Intenta de nuevo.';
      errorEl.hidden = false;
      return false;
    }
  };

  const closeFamilyForm = () => {
    $('#family-form').hidden = true;
    $('#family-add').hidden = false;
    $('#family-name').value = '';
    $('#family-phone').value = '';
  };

  $('#family-add').addEventListener('click', () => {
    $('#family-add').hidden = true;
    $('#family-form').hidden = false;
    $('#family-name').focus();
  });
  $('#family-save').addEventListener('click', async () => {
    if (await familyRequest('', 'POST', { name: $('#family-name').value })) closeFamilyForm();
  });
  $('#family-invite-send').addEventListener('click', async () => {
    if (await familyRequest('/invite', 'POST', { phone_number: $('#family-phone').value })) {
      closeFamilyForm();
      showMessage({ title: 'Solicitud enviada', message: 'Cuando entre a su Mi cuenta podrá aceptarla.' });
    }
  });
  $('#family-accept').addEventListener('click', () => familyRequest('/invite/accept', 'POST', { invite_from_id: family.invite_from_id }));
  $('#family-reject').addEventListener('click', () => familyRequest('/invite/reject', 'POST', { invite_from_id: family.invite_from_id }));
  $('#family-leave').addEventListener('click', () => familyRequest('/holder', 'DELETE'));

  const loadAppointments = async () => {
    try {
      const res = await fetch(`${API_BASE}/my/appointments`, { headers: authHeaders() });
      if (res.status === 401) {
        clearSession();
        showAuthView();
        return;
      }
      appointments = await res.json();
      renderAppointments();
    } catch (err) {
      console.error('Error cargando tus citas:', err);
    }
  };

  // Texto de "En N días" para la próxima cita.
  const inDaysLabel = (iso) => {
    const n = daysFromToday(iso);
    if (n <= 0) return 'Hoy';
    if (n === 1) return 'Mañana';
    return `En ${n} días`;
  };

  // Tarjeta grande de la próxima cita: foto, servicio, fecha y acciones.
  const nextCard = (a) => {
    const div = document.createElement('div');
    div.className = 'mc-card mc-next';
    div.innerHTML = `
      <div class="mc-next-top">
        <span class="mc-next-label">${inDaysLabel(a.appointment_date)}${a.member_name ? ` · para ${escapeHtml(a.member_name)}` : ''}</span>
      </div>
      <div class="mc-next-body">
        <img class="mc-next-img" src="${BARBER_PHOTOS[a.barber_name] || 'images/logo/LOGO.png'}" alt="${escapeHtml(a.barber_name)}">
        <div class="mc-next-info">
          <span class="mc-next-service">${escapeHtml(a.service_name)}</span>
          <span class="mc-next-when">${formatShortDate(a.appointment_date)} · ${formatHour(a.appointment_time)}</span>
          <span class="mc-next-meta">con ${escapeHtml(a.barber_name)} · S/ ${a.price}</span>
        </div>
      </div>
      <div class="mc-next-actions">
        <button type="button" class="mc-btn mc-btn-outline mc-reschedule-btn">Reprogramar</button>
        <button type="button" class="mc-btn mc-btn-quiet mc-cancel-btn">Cancelar</button>
      </div>
    `;
    div.querySelector('.mc-reschedule-btn').addEventListener('click', () => openReschedule(a));
    div.querySelector('.mc-cancel-btn').addEventListener('click', () => cancelAppointment(a));
    return div;
  };

  // Fila del historial o de otras citas próximas.
  const apptCard = (a, { upcoming, askReview = false }) => {
    const div = document.createElement('div');
    div.className = 'mc-appt-card';
    const canManage = upcoming && a.status === 'pending';
    // La reseña es solo en Google: se ofrece en la última visita completada.
    const canReview = askReview && typeof GOOGLE_REVIEW_URL === 'string' && GOOGLE_REVIEW_URL;

    div.innerHTML = `
      <div class="mc-appt-info">
        <span class="mc-appt-service">${escapeHtml(a.service_name)}${a.member_name ? ` · ${escapeHtml(a.member_name)}` : ''}</span>
        <span class="mc-appt-meta">${formatShortDate(a.appointment_date)} · ${escapeHtml(a.barber_name)}</span>
        <span class="mc-appt-status mc-status-${a.status}">${STATUS_LABEL[a.status] || a.status}</span>
      </div>
      <div class="mc-appt-actions">
        ${canManage ? `<button type="button" class="mc-btn mc-btn-outline mc-reschedule-btn">Reprogramar</button>` : ''}
        ${canManage ? `<button type="button" class="mc-btn mc-btn-quiet mc-cancel-btn">Cancelar</button>` : ''}
        ${canReview ? `<a class="mc-btn mc-btn-outline mc-google-review" href="${GOOGLE_REVIEW_URL}" target="_blank" rel="noopener">★ Calificar en Google</a>` : ''}
      </div>
    `;

    if (canManage) {
      div.querySelector('.mc-reschedule-btn').addEventListener('click', () => openReschedule(a));
      div.querySelector('.mc-cancel-btn').addEventListener('click', () => cancelAppointment(a));
    }
    return div;
  };

  const PAST_PREVIEW = 3;
  let showAllPast = false;

  const renderAppointments = () => {
    const today = todayInLima();
    // La API devuelve las citas de más nueva a más vieja: las próximas van de la más cercana.
    const upcoming = appointments
      .filter(a => a.status === 'pending' && a.appointment_date >= today)
      .sort((x, y) => (x.appointment_date + x.appointment_time).localeCompare(y.appointment_date + y.appointment_time));
    const past = appointments.filter(a => a.status !== 'pending' || a.appointment_date < today);

    const nextEl = $('#next-appt');
    nextEl.innerHTML = '';
    if (upcoming.length) nextEl.appendChild(nextCard(upcoming[0]));
    $('#next-empty').hidden = upcoming.length > 0;
    nextEl.hidden = upcoming.length === 0;

    const upcomingList = $('#upcoming-list');
    upcomingList.innerHTML = '';
    upcoming.slice(1).forEach(a => upcomingList.appendChild(apptCard(a, { upcoming: true })));
    $('#upcoming-title').hidden = upcoming.length < 2;

    // Historial: las 3 más recientes; el resto se abre con el botón.
    const pastList = $('#past-list');
    pastList.innerHTML = '';
    const visibles = showAllPast ? past : past.slice(0, PAST_PREVIEW);
    const ultimaVisita = past.find(a => a.status === 'completed');
    visibles.forEach(a => pastList.appendChild(apptCard(a, { upcoming: false, askReview: a === ultimaVisita })));
    $('#past-empty').hidden = past.length > 0;
    const more = $('#past-more');
    more.hidden = past.length <= PAST_PREVIEW;
    more.textContent = showAllPast ? 'Ver menos' : `Ver todo el historial (${past.length})`;
  };

  $('#past-more').addEventListener('click', () => {
    showAllPast = !showAllPast;
    renderAppointments();
  });

  // ── Cancelar ──
  const cancelAppointment = (a) => {
    showMessage({
      title: 'Cancelar cita',
      message: '¿Seguro que quieres cancelar esta cita? Recuerda que debe ser con al menos 1 hora de anticipación.',
      confirmLabel: 'Sí, cancelar',
      cancelLabel: 'Volver',
      showCancel: true,
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_BASE}/my/appointments/${a.id}/cancel`, {
            method: 'PUT',
            headers: authHeaders()
          });
          const data = await res.json();
          if (!res.ok) {
            showMessage({ message: data.error || 'No pudimos cancelar tu cita.' });
            return;
          }
          await loadAppointments();
        } catch (err) {
          console.error('Error cancelando cita:', err);
          showMessage({ message: 'No pudimos conectar con el servidor. Intenta de nuevo.' });
        }
      }
    });
  };

  // ── Reprogramar ──
  // Mismo calendario y mismos horarios (Mañana/Tarde/Noche) que la reserva nueva,
  // compartidos desde calendario-horarios.js. Un barbero y un servicio fijos: los de la cita.
  const RS = {
    calYear: 0,
    calMonth: 0,
    date: null,        // día nuevo elegido (YYYY-MM-DD)
    time: null,        // hora nueva elegida (HH:MM)
    workingDays: new Set(),
    dayStatus: {},     // iso -> nº de horarios libres (días ya consultados)
    slotCache: {},     // iso -> promesa de horas libres
    monthToken: 0,     // invalida cargas de meses anteriores
    slotToken: 0       // invalida horarios de días anteriores
  };

  const rsFetchDay = (date) => {
    if (!RS.slotCache[date]) {
      const t = rescheduleTarget;
      RS.slotCache[date] = fetch(`${API_BASE}/availability?barber_id=${t.barber_id}&date=${date}&service_id=${t.service_id}`)
        .then(async res => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const slots = await res.json();
          return Array.isArray(slots) ? slots : [];
        })
        .catch(err => { delete RS.slotCache[date]; throw err; });
    }
    return RS.slotCache[date];
  };

  // Botón y resumen del pie: el motivo de estar deshabilitado se ve en el resumen.
  const rsUpdateFooter = () => {
    const confirm = $('#reschedule-confirm');
    const summary = $('#reschedule-summary');
    const ready = Boolean(RS.date && RS.time);
    summary.textContent = ready ? `${formatShortDate(RS.date)}, ${formatHour(RS.time)}` : 'Elige un horario';
    summary.classList.toggle('is-set', ready);
    confirm.disabled = !ready;
  };

  const rsRenderCalendar = () => {
    const grid = $('#reschedule-grid');
    $('#reschedule-cal-title').textContent = `${BKCalendario.MONTH_NAMES[RS.calMonth]} ${RS.calYear}`;
    grid.innerHTML = BKCalendario.monthCellsHtml({
      year: RS.calYear,
      month: RS.calMonth,
      todayIso: todayInLima(),
      workingDays: RS.workingDays,
      dayStatus: RS.dayStatus,
      selectedIso: RS.date
    });
    grid.querySelectorAll('.bk-cal-cell:not(.empty):not(:disabled)').forEach(cell => {
      cell.addEventListener('click', () => rsPickDate(cell.dataset.date));
    });
    const now = new Date();
    $('#reschedule-prev').disabled = RS.calYear === now.getFullYear() && RS.calMonth === now.getMonth();
  };

  const rsLoadMonth = () => {
    const token = ++RS.monthToken;
    BKCalendario.loadMonthStatus({
      year: RS.calYear,
      month: RS.calMonth,
      todayIso: todayInLima(),
      workingDays: RS.workingDays,
      dayStatus: RS.dayStatus,
      fetchDay: rsFetchDay,
      isStale: () => token !== RS.monthToken,
      onUpdate: rsRenderCalendar
    });
  };

  const rsShowSlots = async (date) => {
    const token = ++RS.slotToken;
    const list = $('#reschedule-slots');
    $('#reschedule-slots-heading').textContent = `Horarios para ${formatShortDate(date)}`;
    list.innerHTML = '<p class="bk-hint">Buscando horarios...</p>';
    try {
      const slots = await rsFetchDay(date);
      if (token !== RS.slotToken) return;
      if (slots.length === 0) {
        list.innerHTML = '<p class="bk-hint">No hay horarios libres ese día. Prueba otra fecha.</p>';
        return;
      }
      list.innerHTML = BKCalendario.groupSlotsHtml(slots, { format: formatHour });
      list.querySelectorAll('.bk-slot-pill').forEach(btn => {
        btn.addEventListener('click', () => {
          RS.time = btn.dataset.time;
          list.querySelectorAll('.bk-slot-pill').forEach(b => {
            const on = b === btn;
            b.classList.toggle('selected', on);
            b.setAttribute('aria-pressed', String(on));
          });
          rsUpdateFooter();
        });
      });
    } catch (err) {
      if (token !== RS.slotToken) return;
      console.error('Error cargando horarios:', err);
      list.innerHTML = '<p class="bk-hint">No pudimos cargar los horarios. Intenta de nuevo.</p>';
    }
  };

  const rsPickDate = (date) => {
    RS.date = date;
    RS.time = null;
    rsRenderCalendar();
    rsShowSlots(date);
    rsUpdateFooter();
  };

  const closeReschedule = () => {
    $('#reschedule-modal').classList.remove('bk-open');
    rescheduleTarget = null;
    RS.monthToken++;
    RS.slotToken++;
  };

  const openReschedule = async (a) => {
    rescheduleTarget = a;
    RS.date = null;
    RS.time = null;
    RS.dayStatus = {};
    RS.slotCache = {};
    RS.workingDays = new Set();

    // Arranca en el mes de la cita, o en el de hoy si la cita cae en un mes ya pasado.
    const [ay, am] = a.appointment_date.split('-').map(Number);
    const [ty, tm] = todayInLima().split('-').map(Number);
    const useToday = ay * 12 + am < ty * 12 + tm;
    RS.calYear = useToday ? ty : ay;
    RS.calMonth = (useToday ? tm : am) - 1;

    $('#reschedule-current').innerHTML = `
      <span class="bk-rs-current-label">Tu cita actual</span>
      <span class="bk-rs-current-main">${escapeHtml(a.service_name)} · con ${escapeHtml(a.barber_name)}</span>
      <span class="bk-rs-current-when">${formatShortDate(a.appointment_date)} · ${formatHour(a.appointment_time)}</span>`;
    $('#reschedule-slots-heading').textContent = 'Elige un día en el calendario';
    $('#reschedule-slots').innerHTML = '';
    $('#reschedule-notice').hidden = true;
    $('#reschedule-error').hidden = true;
    rsUpdateFooter();
    $('#reschedule-modal').classList.add('bk-open');
    rsRenderCalendar();

    // Días de trabajo del barbero de la cita (sin ellos no se sabe qué días habilitar).
    try {
      const res = await fetch(`${API_BASE}/barbers/${a.barber_id}/availability`);
      const days = res.ok ? await res.json() : [];
      if (rescheduleTarget !== a) return;
      RS.workingDays = BKCalendario.workingDaysOf(days);
    } catch (err) {
      console.error('Error cargando horario del barbero:', err);
      if (rescheduleTarget !== a) return;
    }
    rsRenderCalendar();
    rsLoadMonth();
  };

  $('#reschedule-prev').addEventListener('click', () => {
    RS.calMonth--;
    if (RS.calMonth < 0) { RS.calMonth = 11; RS.calYear--; }
    rsRenderCalendar();
    rsLoadMonth();
  });

  $('#reschedule-next').addEventListener('click', () => {
    RS.calMonth++;
    if (RS.calMonth > 11) { RS.calMonth = 0; RS.calYear++; }
    rsRenderCalendar();
    rsLoadMonth();
  });

  $('#reschedule-close').addEventListener('click', closeReschedule);

  $('#reschedule-confirm').addEventListener('click', async () => {
    const date = RS.date;
    const time = RS.time;
    const errorEl = $('#reschedule-error');
    const confirm = $('#reschedule-confirm');
    errorEl.hidden = true;
    if (!date || !time || !rescheduleTarget) return;
    confirm.disabled = true;
    const target = rescheduleTarget;

    try {
      const res = await fetch(`${API_BASE}/my/appointments/${target.id}/reschedule`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ appointment_date: date, appointment_time: time })
      });
      const data = await res.json();
      if (!res.ok) {
        errorEl.textContent = data.error || 'No pudimos reprogramar tu cita.';
        errorEl.hidden = false;
        // La hora ya la tomó otra persona: se olvidan los horarios guardados y se vuelve a
        // pedir el día, para no ofrecer de nuevo la hora ocupada.
        if (String(data.error || '').includes('ya no está disponible') && rescheduleTarget === target) {
          RS.slotCache = {};
          RS.dayStatus = {};
          RS.time = null;
          rsRenderCalendar();
          rsLoadMonth();
          if (RS.date) rsShowSlots(RS.date);
        }
        rsUpdateFooter();
        return;
      }
      closeReschedule();
      await loadAppointments();
    } catch (err) {
      console.error('Error reprogramando cita:', err);
      errorEl.textContent = 'No pudimos conectar con el servidor. Intenta de nuevo.';
      errorEl.hidden = false;
      rsUpdateFooter();
    }
  });

  document.querySelectorAll('.bk-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.classList.remove('bk-open');
    });
  });

  // ── Arranque ──
  const init = () => {
    // Los enlaces se leen (y se quitan de la URL) antes de cualquier otra cosa.
    const activateParam = takeActivationToken();
    const linkParam = takeAccountLink();
    const saved = loadSession();
    if (linkParam) {
      // El enlace de cambio manda aunque haya una sesión guardada: el cambio la cierra.
      clearSession();
      openAccountLink(linkParam);
    } else if (saved) {
      // Con sesión guardada, el enlace de activación se ignora.
      session = saved;
      enterDashboard().catch(() => showAuthView());
    } else if (activateParam) {
      openActivation(activateParam);
    } else {
      showAuthView();
    }
  };

  init();
})();
