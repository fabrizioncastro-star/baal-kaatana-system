/*
 * Tarjeta Baal (pase tipo Wallet). Componente único: se usa en la landing (ventana de la tarjeta)
 * y en Mi cuenta. No hace peticiones: recibe los datos ya cargados.
 *
 *   tarjetaBaal({ name, visits, rewards, nextReward, isBirthday })  →  HTMLElement
 *
 * - rewards / nextReward vienen de la API (loyalty_rewards); aquí no hay textos de premios fijos.
 */
(function () {
  const SELLOS_MINIMOS = 10; // dos filas de 5
  const LOGO_BLANCO = 'images/logo/logo-blanco.png';
  const FIGURA = 'images/logo/figura.png';

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };

  // Lo que se escribe sobre el sello que tiene premio: "50%", "FREE" o una estrella.
  const marcaDePremio = (premio) => {
    const texto = String(premio.reward_description || '');
    const porcentaje = /\d+\s*%/.exec(texto);
    if (porcentaje) return porcentaje[0].replace(/\s/g, '');
    return /gratis|free/i.test(texto) ? 'FREE' : '★';
  };

  window.tarjetaBaal = function tarjetaBaal(datos) {
    const rewards = Array.isArray(datos.rewards) ? datos.rewards : [];
    const nextReward = datos.nextReward || null;
    const visitas = Math.max(0, Number(datos.visits) || 0);
    const total = Math.max(SELLOS_MINIMOS, ...rewards.map(r => Number(r.visits_required) || 0));
    const visitasMostradas = Math.min(visitas, total);

    const premios = rewards.filter(r => visitas >= Number(r.visits_required)).length;
    const nombre = String(datos.name || '').trim().split(/\s+/)[0] || 'Cliente';

    // ── Tarjeta ──
    const card = el('article', 'tj-card');
    card.setAttribute('aria-label', 'Tarjeta Baal');

    const head = el('header', 'tj-head');
    const logo = document.createElement('img');
    logo.className = 'tj-logo';
    logo.src = LOGO_BLANCO;
    logo.alt = 'Baal Kaatana Barbershop';
    logo.width = 494;
    logo.height = 120;
    head.appendChild(logo);

    const band = el('div', 'tj-band');
    band.setAttribute('role', 'img');
    band.setAttribute('aria-label', `${visitasMostradas} de ${total} visitas`);
    for (let n = 1; n <= total; n++) {
      const sello = el('span', n <= visitasMostradas ? 'tj-sello' : 'tj-sello tj-pendiente');
      const figura = document.createElement('img');
      figura.src = FIGURA;
      figura.alt = '';
      figura.width = 201;
      figura.height = 240;
      sello.appendChild(figura);
      const premio = rewards.find(r => Number(r.visits_required) === n);
      if (premio) sello.appendChild(el('span', 'tj-premio', marcaDePremio(premio)));
      band.appendChild(sello);
    }

    const info = el('div', 'tj-info');
    const colNombre = el('div', 'tj-col');
    colNombre.append(el('span', 'tj-label', 'NOMBRE'), el('span', nombre.length > 10 ? 'tj-valor tj-largo' : 'tj-valor', nombre));
    const colPremios = el('div', 'tj-col tj-col-der');
    colPremios.append(
      el('span', 'tj-label', 'HAS GANADO'),
      el('span', 'tj-valor', premios === 1 ? '1 premio' : `${premios} premios`)
    );
    info.append(colNombre, colPremios);

    card.append(head, band, info);

    // ── Debajo de la tarjeta: cumpleaños, próximo premio y lista de premios ──
    const detalle = el('div', 'tj-detalle');
    if (datos.isBirthday) {
      detalle.appendChild(el('p', 'tj-cumple', '🎂 ¡Feliz cumpleaños! Hoy también ganas.'));
    }
    const proximo = el('p', 'tj-proximo');
    if (nextReward) {
      const faltan = Number(nextReward.visits_required) - visitas;
      proximo.append(
        document.createTextNode(faltan === 1 ? 'Te falta ' : 'Te faltan '),
        el('strong', null, String(faltan)),
        document.createTextNode(faltan === 1 ? ' visita para ' : ' visitas para '),
        document.createTextNode(`"${nextReward.reward_description}".`)
      );
    } else {
      proximo.textContent = rewards.length
        ? '¡Ya desbloqueaste todos los premios!'
        : 'Sigue viniendo para sumar visitas.';
    }
    detalle.appendChild(proximo);

    if (rewards.length) {
      const lista = el('ul', 'tj-premios-lista');
      rewards.forEach(r => {
        const ganado = visitas >= Number(r.visits_required);
        const li = el('li', ganado ? 'ganado' : null);
        li.append(
          el('span', null, `Visita ${r.visits_required} — ${r.reward_description}`),
          el('span', 'tj-marca', ganado ? '✓' : '○')
        );
        lista.appendChild(li);
      });
      detalle.appendChild(lista);
    }

    const wrap = el('div', 'tj-wrap');
    wrap.append(card, detalle);
    return wrap;
  };
})();
