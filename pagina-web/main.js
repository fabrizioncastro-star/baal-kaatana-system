// ── Hero video — carga la versión correcta según dispositivo ─────
(function () {
  const v = document.getElementById('hero-video');
  if (!v) return;
  const w = window.innerWidth;
  if (w <= 600)       v.src = 'videos/HERO-CELULAR.mp4?v=20';
  else if (w <= 1024) v.src = 'videos/HERO-TABLET.mp4?v=20';
  else if (w <= 1440) v.src = 'videos/HERO-LAPTOP.mp4?v=20';
  else                v.src = 'videos/HERO-PC.mp4?v=20';
  v.load();
  // Forzar autoplay — algunos browsers lo bloquean sin esto
  v.play().catch(function () {
    // Si el browser bloquea el play, intentar de nuevo al primer toque
    document.addEventListener('touchstart', function () { v.play(); }, { once: true });
    document.addEventListener('click', function () { v.play(); }, { once: true });
  });
})();

// ── Navbar scroll state + hide on scroll down ────────────────────
const nav = document.getElementById('nav');
let lastScrollY = window.scrollY;

window.addEventListener('scroll', () => {
  const currentScrollY = window.scrollY;

  // Fondo al hacer scroll
  nav.classList.toggle('scrolled', currentScrollY > 50);

  // Ocultar al bajar, mostrar al subir
  if (currentScrollY > lastScrollY && currentScrollY > 80) {
    nav.classList.add('nav-hidden');
  } else {
    nav.classList.remove('nav-hidden');
  }

  lastScrollY = currentScrollY;
}, { passive: true });

// ── Mobile drawer toggle ─────────────────────────────────────────
const burger = document.getElementById('burger');
const drawer = document.getElementById('drawer');
burger.addEventListener('click', () => drawer.classList.toggle('open'));
drawer.querySelectorAll('a').forEach(a => a.addEventListener('click', () => drawer.classList.remove('open')));

// ── Service category navigation + 6-per-page (desktop) / scroll nativo (móvil) ──
(function () {
  const categories = ['CABELLO', 'BARBA', 'SKIN CARE', 'COLOR HAIR'];
  const filterBtns = document.querySelectorAll('.filter-btn');
  const cards      = document.querySelectorAll('.svc-card');
  const pageNav    = document.getElementById('svc-page-nav');
  const pagePrev   = document.getElementById('svc-page-prev');
  const pageNext   = document.getElementById('svc-page-next');
  const pageInfo   = document.getElementById('svc-page-info');
  const svcArrowEl = document.getElementById('svc-prev');
  const svcGrid    = document.querySelector('.svc-grid');
  const PER_PAGE   = 6;
  let current = 0;
  let page    = 0;

  // Detecta si estamos en scroll nativo (flechas ocultas por CSS)
  function isMobileScroll() {
    return svcArrowEl && getComputedStyle(svcArrowEl).display === 'none';
  }

  function render() {
    const active   = categories[current];
    const catCards = Array.from(cards).filter(c => c.dataset.cat === active);
    filterBtns.forEach((b, i) => b.classList.toggle('active', i === current));
    cards.forEach(card => card.classList.add('hidden'));

    if (isMobileScroll()) {
      // Móvil: mostrar todas las tarjetas de la categoría, sin paginación
      catCards.forEach(card => card.classList.remove('hidden'));
      pageNav.classList.remove('visible');
      if (svcGrid) svcGrid.scrollLeft = 0;
    } else {
      // Desktop/tablet: paginación de 6
      const totalPages = Math.ceil(catCards.length / PER_PAGE);
      const start = page * PER_PAGE;
      catCards.slice(start, start + PER_PAGE).forEach(card => card.classList.remove('hidden'));
      if (totalPages > 1) {
        pageNav.classList.add('visible');
        pageInfo.textContent = (page + 1) + ' / ' + totalPages;
        pagePrev.style.opacity      = page > 0 ? '1' : '0.3';
        pagePrev.style.pointerEvents = page > 0 ? '' : 'none';
        pageNext.style.opacity      = page < totalPages - 1 ? '1' : '0.3';
        pageNext.style.pointerEvents = page < totalPages - 1 ? '' : 'none';
      } else {
        pageNav.classList.remove('visible');
      }
    }
  }

  function setCategory(index) {
    current = (index + categories.length) % categories.length;
    page = 0;
    render();
  }

  setCategory(0);

  filterBtns.forEach((btn, i) => btn.addEventListener('click', () => setCategory(i)));
  document.getElementById('svc-prev').addEventListener('click', () => setCategory(current - 1));
  document.getElementById('svc-next').addEventListener('click', () => setCategory(current + 1));

  function scrollToServices() {
    var sec = document.getElementById('servicios');
    if (!sec) return;
    window.scrollTo({ top: sec.getBoundingClientRect().top + window.scrollY - 80, behavior: 'smooth' });
  }

  pagePrev.addEventListener('click', function () {
    if (page > 0) { page--; render(); scrollToServices(); }
  });
  pageNext.addEventListener('click', function () {
    const catCards   = Array.from(cards).filter(c => c.dataset.cat === categories[current]);
    const totalPages = Math.ceil(catCards.length / PER_PAGE);
    if (page < totalPages - 1) { page++; render(); scrollToServices(); }
  });
})();

// ── Por qué — slideshow celular, crossfade cada 3s ───────────────
(function () {
  const slides = document.querySelectorAll('.why-slide');
  if (!slides.length) return;
  let idx = 0;
  setInterval(function () {
    slides[idx].classList.remove('active');
    idx = (idx + 1) % slides.length;
    slides[idx].classList.add('active');
  }, 3500);
})();

// ── Scroll-triggered fade-in ──────────────────────────────────────
const io = new IntersectionObserver((entries) => {
  entries.forEach(e => {
    if (e.isIntersecting) {
      e.target.classList.add('on');
      io.unobserve(e.target);
    }
  });
}, { threshold: 0.1, rootMargin: '0px 0px -28px 0px' });

document.querySelectorAll('.fi').forEach(el => io.observe(el));


// ── Before/After carrusel en celular ────────────────────────────
(function () {
  const nav     = document.querySelector('.ba-carousel-nav');
  const items   = document.querySelectorAll('.ba-item');
  const prevBtn = document.getElementById('ba-prev');
  const nextBtn = document.getElementById('ba-next');
  const info    = document.getElementById('ba-page-info');
  if (!nav || !items.length) return;

  let idx = 0;

  function isMobile() {
    return getComputedStyle(nav).display !== 'none';
  }

  function show(i) {
    items.forEach(function (item) { item.classList.remove('ba-active'); });
    items[i].classList.add('ba-active');
    info.textContent = (i + 1) + ' / ' + items.length;
  }

  function init() {
    if (isMobile()) {
      if (!items[idx].classList.contains('ba-active')) show(idx);
    } else {
      items.forEach(function (item) { item.classList.remove('ba-active'); });
    }
  }

  prevBtn.addEventListener('click', function () {
    if (!isMobile()) return;
    idx = (idx - 1 + items.length) % items.length;
    show(idx);
  });

  nextBtn.addEventListener('click', function () {
    if (!isMobile()) return;
    idx = (idx + 1) % items.length;
    show(idx);
  });

  window.addEventListener('resize', init, { passive: true });
  init();
})();

// ── Before/After sliders ─────────────────────────────────────────
document.querySelectorAll('[data-slider]').forEach(function (slider) {
  const range = slider.querySelector('.ba-range');
  const before = slider.querySelector('.ba-before');
  const handle = slider.querySelector('.ba-handle');

  function update(val) {
    before.style.clipPath = 'inset(0 ' + (100 - val) + '% 0 0)';
    handle.style.left = val + '%';
  }

  range.addEventListener('input', function () { update(this.value); });
  update(50);
});

// ── Por qué carousel — infinite loop, auto-play 5s ───────────────
(function () {
  // Si el carousel usa scroll nativo (overflow-x: scroll), el JS no debe interferir
  const whyCarouselEl = document.querySelector('.why-carousel');
  if (whyCarouselEl && getComputedStyle(whyCarouselEl).overflowX === 'scroll') return;

  const track = document.getElementById('why-track');
  if (!track) return;
  const cards = track.querySelectorAll('.why-card');
  const total = cards.length;
  const prevBtn = document.getElementById('why-prev');
  const nextBtn = document.getElementById('why-next');
  let idx = 0;
  let autoTimer = null;

  function getVisible() {
    const w = window.innerWidth;
    if (w <= 600) return 1;
    if (w <= 900) return 2;
    return 3;
  }

  function getMaxIdx() {
    return Math.max(0, total - getVisible());
  }

  function move(instant) {
    const maxIdx = getMaxIdx();
    if (idx > maxIdx) idx = maxIdx;

    const cardEl = track.querySelector('.why-card');
    if (!cardEl) return;
    const cardW = cardEl.getBoundingClientRect().width;
    const gap = 18;

    if (instant) {
      track.style.transition = 'none';
      track.style.transform = 'translateX(-' + (idx * (cardW + gap)) + 'px)';
      track.getBoundingClientRect(); // force reflow before re-enabling transition
      track.style.transition = '';
    } else {
      track.style.transform = 'translateX(-' + (idx * (cardW + gap)) + 'px)';
    }

    // Infinite — both arrows always active
    prevBtn.style.opacity = '1';
    prevBtn.style.pointerEvents = '';
    nextBtn.style.opacity = '1';
    nextBtn.style.pointerEvents = '';
  }

  function autoAdvance() {
    const maxIdx = getMaxIdx();
    const vis = getVisible();
    if (idx >= maxIdx) {
      idx = 0;
      move(true);
    } else {
      idx = Math.min(maxIdx, idx + vis);
      move();
    }
  }

  function startAuto() {
    clearInterval(autoTimer);
    autoTimer = setInterval(autoAdvance, 5000);
  }

  prevBtn.addEventListener('click', function () {
    const maxIdx = getMaxIdx();
    const vis = getVisible();
    idx = idx <= 0 ? maxIdx : Math.max(0, idx - vis);
    move();
    startAuto();
  });

  nextBtn.addEventListener('click', function () {
    const maxIdx = getMaxIdx();
    const vis = getVisible();
    idx = idx >= maxIdx ? 0 : Math.min(maxIdx, idx + vis);
    move();
    startAuto();
  });

  window.addEventListener('resize', function () { move(true); }, { passive: true });
  move(true);
  startAuto();
})();

// ── Products carousel — infinite loop, auto-play 5s ──────────────
(function () {
  // Si el carousel usa scroll nativo (overflow-x: scroll), el JS no debe interferir
  const catCarouselEl = document.querySelector('.cat-carousel');
  if (catCarouselEl && getComputedStyle(catCarouselEl).overflowX === 'scroll') return;

  const track = document.getElementById('cat-track');
  if (!track) return;
  const cards = track.querySelectorAll('.cat-card');
  const total = cards.length;
  const prevBtn = document.getElementById('cat-prev');
  const nextBtn = document.getElementById('cat-next');
  let idx = 0;
  let autoTimer = null;

  function getVisible() {
    const w = window.innerWidth;
    if (w <= 600) return 1;
    if (w <= 900) return 2;
    if (w >= 1280) return 4;
    return 3;
  }

  function getMaxIdx() {
    return Math.max(0, total - getVisible());
  }

  function move(instant) {
    const maxIdx = getMaxIdx();
    if (idx > maxIdx) idx = maxIdx;

    const cardEl = track.querySelector('.cat-card');
    if (!cardEl) return;
    const cardW = cardEl.getBoundingClientRect().width;
    const gap = 14;

    if (instant) {
      track.style.transition = 'none';
      track.style.transform = 'translateX(-' + (idx * (cardW + gap)) + 'px)';
      track.getBoundingClientRect();
      track.style.transition = '';
    } else {
      track.style.transform = 'translateX(-' + (idx * (cardW + gap)) + 'px)';
    }

    // Infinite — both arrows always active
    prevBtn.style.opacity = '1';
    prevBtn.style.pointerEvents = '';
    nextBtn.style.opacity = '1';
    nextBtn.style.pointerEvents = '';
  }

  function autoAdvance() {
    const maxIdx = getMaxIdx();
    if (idx >= maxIdx) {
      idx = 0;
      move(true); // instant snap back to first
    } else {
      idx++;
      move();
    }
  }

  function startAuto() {
    clearInterval(autoTimer);
    autoTimer = setInterval(autoAdvance, 5000);
  }

  prevBtn.addEventListener('click', function () {
    const maxIdx = getMaxIdx();
    idx = idx <= 0 ? maxIdx : idx - 1;
    move();
    startAuto();
  });

  nextBtn.addEventListener('click', function () {
    const maxIdx = getMaxIdx();
    idx = idx >= maxIdx ? 0 : idx + 1;
    move();
    startAuto();
  });

  window.addEventListener('resize', function () { move(true); }, { passive: true });
  move(true);
  startAuto();
})();

// ── Product modal ─────────────────────────────────────────────────
(function () {
  const overlay = document.getElementById('prod-modal');
  const modalImg = document.getElementById('modal-img');
  const modalType = document.getElementById('modal-type');
  const modalName = document.getElementById('modal-name');
  const modalDesc = document.getElementById('modal-desc');
  const modalWa = document.getElementById('modal-wa');
  const closeBtn = document.getElementById('prod-modal-close');

  function openModal(card) {
    modalImg.src = card.dataset.img;
    modalImg.alt = card.dataset.name;
    modalType.textContent = card.dataset.type;
    modalName.textContent = card.dataset.name;
    modalDesc.textContent = card.dataset.desc;
    modalWa.href = 'https://wa.me/51999999999?text=Hola%2C%20me%20gustar%C3%ADa%20saber%20m%C3%A1s%20sobre%20el%20producto%3A%20' + encodeURIComponent(card.dataset.name);
    overlay.classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    overlay.classList.remove('open');
    document.body.style.overflow = '';
  }

  document.querySelectorAll('.cat-card').forEach(function (card) {
    card.addEventListener('click', function () { openModal(card); });
  });

  closeBtn.addEventListener('click', closeModal);
  overlay.addEventListener('click', function (e) { if (e.target === overlay) closeModal(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });
})();

// ── Loyalty video overlay ────────────────────────────────────────
(function () {
  const overlay = document.getElementById('loyalty-overlay');
  const video   = document.getElementById('loyalty-video');
  if (!overlay || !video) return;

  // Seek al primer frame para mostrarlo como miniatura
  video.addEventListener('loadedmetadata', function () {
    video.currentTime = 0.01;
  });

  // Click en overlay: oculta overlay y reproduce
  overlay.addEventListener('click', function () {
    overlay.classList.add('hidden');
    video.currentTime = 0;
    video.play();
  });

  // Al terminar el video: vuelve a mostrar el overlay
  video.addEventListener('ended', function () {
    overlay.classList.remove('hidden');
    video.currentTime = 0.01;
  });
})();


// ── Swipe táctil en carruseles (Por qué + Productos) ─────────────
(function () {
  function addSwipe(trackId, prevId, nextId) {
    var carousel = document.getElementById(trackId);
    if (!carousel) return;
    var prevBtn = document.getElementById(prevId);
    var nextBtn = document.getElementById(nextId);
    var startX = 0;
    var startY = 0;
    var dragging = false;

    carousel.addEventListener('touchstart', function (e) {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      dragging = true;
    }, { passive: true });

    carousel.addEventListener('touchend', function (e) {
      if (!dragging) return;
      dragging = false;
      var dx = e.changedTouches[0].clientX - startX;
      var dy = e.changedTouches[0].clientY - startY;
      // Solo horizontal (evita conflicto con scroll vertical)
      if (Math.abs(dx) < 40 || Math.abs(dy) > Math.abs(dx)) return;
      if (dx < 0) nextBtn.click();
      else prevBtn.click();
    }, { passive: true });
  }

  // Solo si NO usan scroll nativo (tablet/desktop)
  const whyC = document.querySelector('.why-carousel');
  const catC = document.querySelector('.cat-carousel');
  if (whyC && getComputedStyle(whyC).overflowX !== 'scroll') addSwipe('why-track', 'why-prev', 'why-next');
  if (catC && getComputedStyle(catC).overflowX !== 'scroll') addSwipe('cat-track', 'cat-prev', 'cat-next');
})();
