import { isFirebaseConfigured, isCloudinaryConfigured } from './firebase-config.js';
import * as fb from './firebase-service.js';

(() => {
  'use strict';

  const SESSION_STORAGE_KEY = 'al_bayan_firebase_session_v2';

  // ==================== GLOBAL ANTI-SHORTCUT & ANTI-RIGHT-CLICK ====================
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  }, true);

  document.addEventListener('copy', (e) => e.preventDefault(), true);
  document.addEventListener('cut', (e) => e.preventDefault(), true);
  document.addEventListener('paste', (e) => e.preventDefault(), true);
  document.addEventListener('dragstart', (e) => e.preventDefault(), true);

  let quizSessionActive = false;

  document.addEventListener('keydown', (e) => {
    const key = (e.key || '').toLowerCase();
    const ctrlOrMeta = e.ctrlKey || e.metaKey;

    if (
      e.key === 'F12' ||
      e.key === 'PrintScreen' ||
      (ctrlOrMeta && ['u', 's', 'p', 'c', 'x', 'v', 'a'].includes(key)) ||
      (ctrlOrMeta && e.shiftKey && ['i', 'j', 'c', 'k', 'e'].includes(key))
    ) {
      e.preventDefault();
      e.stopPropagation();
      if (quizSessionActive) {
        triggerMalpractice('Restricted keyboard shortcut pressed during quiz');
      }
      return false;
    }

    if (quizSessionActive && (e.key === 'Escape' || e.altKey || e.metaKey || e.key === 'F11')) {
      e.preventDefault();
      e.stopPropagation();
      triggerMalpractice(`Restricted key (${e.key}) pressed during quiz`);
      return false;
    }
  }, true);

  // ==================== STATE ====================
  const state = {
    authenticated: false,
    role: null,
    user: null,
    activePage: 'home',
    adminUsers: [],
    whatsappGroupLink: '',
    adminQuizData: null,
    editingQuestionId: null,
    adminSectionFilter: 'all',
    shuffleDrawerOpen: false,
    selectedShuffleUserId: null,
    shuffleUserSearch: '',
    quizQuestions: [],
    quizCurrentIdx: 0,
    quizAnswers: {},
    quizTimerHandle: null,
    quizCountdownHandle: null,
    quizQuestionEndsAt: 0,
    quizQuestionDuration: 0,
    quizQuestionTransitioning: false,
    malpracticeArmed: false,
    submittingQuiz: false
  };

  // ==================== HELPERS ====================
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, type = 'info', durationMs = 3800) {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, durationMs);
  }

  function saveLocalSession(role, user, activePage = state.activePage) {
    localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({
        role,
        userId: user?.id || null,
        activePage: activePage || 'home'
      })
    );
  }

  function readLocalSession() {
    try {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function clearLocalSession() {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  }

  function getAllowedPages(role) {
    return role === 'admin'
      ? ['home', 'users', 'video', 'quiz', 'result']
      : ['home', 'video', 'quiz', 'result'];
  }

  function getInitialPageForRole(role, savedPage) {
    const allowed = getAllowedPages(role);
    const hashPage = (window.location.hash || '').replace(/^#/, '').toLowerCase();
    if (allowed.includes(hashPage)) return hashPage;
    if (allowed.includes(savedPage)) return savedPage;
    return 'home';
  }

  function toLocalInputValue(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fromLocalInputValue(localStr) {
    if (!localStr) return '';
    const d = new Date(localStr);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  }

  function formatDateTime(isoStr) {
    if (!isoStr) return 'Not set';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return 'Not set';
    return d.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short'
    });
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    let val = bytes;
    while (val >= 1024 && i < units.length - 1) {
      val /= 1024;
      i++;
    }
    return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function openModal(id) {
    $(id).classList.remove('hidden');
  }

  function closeModal(id) {
    $(id).classList.add('hidden');
  }

  document.addEventListener('click', (e) => {
    const closeTarget = e.target.closest('[data-close-modal]');
    if (closeTarget) {
      closeModal(closeTarget.getAttribute('data-close-modal'));
    }
  });

  // ==================== POSTER SLIDER & ZOOMABLE IMAGE LIGHTBOX ====================
  const OFFICIAL_POSTERS = [
    { src: '/assets/poster.jpg', title: 'Official Program Poster (1 / 5)' },
    { src: '/assets/poster1.jpg', title: 'Official Program Poster (2 / 5)' },
    { src: '/assets/poster2.jpg', title: 'Official Program Poster (3 / 5)' },
    { src: '/assets/poster3.jpg', title: 'Official Program Poster (4 / 5)' },
    { src: '/assets/poster4.jpg', title: 'Official Program Poster (5 / 5)' }
  ];

  const lightboxState = {
    items: [],
    index: 0,
    scale: 1,
    tx: 0,
    ty: 0,
    dragOffsetX: 0
  };

  function clampPan(tx, ty, scale) {
    if (scale <= 1) return { tx: 0, ty: 0 };
    const stage = $('image-modal-stage');
    const maxX = Math.max(80, (stage.clientWidth * (scale - 1)) / 2 + 40);
    const maxY = Math.max(80, (stage.clientHeight * (scale - 1)) / 2 + 40);
    return {
      tx: Math.max(-maxX, Math.min(maxX, tx)),
      ty: Math.max(-maxY, Math.min(maxY, ty))
    };
  }

  function applyLightboxTransform(skipTransition = false) {
    const img = $('image-modal-src');
    const viewport = $('image-modal-viewport');
    img.classList.toggle('no-transition', skipTransition);
    const x = lightboxState.tx + lightboxState.dragOffsetX;
    const y = lightboxState.ty;
    img.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${lightboxState.scale})`;
    $('image-zoom-level').textContent = `${Math.round(lightboxState.scale * 100)}%`;
    viewport.classList.toggle('is-zoomed', lightboxState.scale > 1);
  }

  function resetLightboxZoom() {
    lightboxState.scale = 1;
    lightboxState.tx = 0;
    lightboxState.ty = 0;
    lightboxState.dragOffsetX = 0;
    applyLightboxTransform(false);
  }

  function setLightboxZoom(nextScale) {
    const clamped = Math.max(1, Math.min(4, Math.round(nextScale * 100) / 100));
    lightboxState.scale = clamped;
    if (clamped <= 1) {
      lightboxState.tx = 0;
      lightboxState.ty = 0;
    } else {
      const clampedPan = clampPan(lightboxState.tx, lightboxState.ty, clamped);
      lightboxState.tx = clampedPan.tx;
      lightboxState.ty = clampedPan.ty;
    }
    lightboxState.dragOffsetX = 0;
    applyLightboxTransform(false);
  }

  function renderLightboxCurrentItem() {
    const item = lightboxState.items[lightboxState.index];
    if (!item) return;
    $('image-modal-title').textContent = item.title || 'Image Preview';
    $('image-modal-src').src = item.src;

    const multi = lightboxState.items.length > 1;
    const counter = $('image-modal-counter');
    const prevBtn = $('image-prev-btn');
    const nextBtn = $('image-next-btn');
    const dotsWrap = $('image-modal-dots');

    counter.classList.toggle('hidden', !multi);
    prevBtn.classList.toggle('hidden', !multi);
    nextBtn.classList.toggle('hidden', !multi);
    dotsWrap.classList.toggle('hidden', !multi);

    if (multi) {
      counter.textContent = `${lightboxState.index + 1} / ${lightboxState.items.length}`;
      dotsWrap.innerHTML = lightboxState.items.map((_, i) => `
        <button
          type="button"
          class="poster-dot ${i === lightboxState.index ? 'active' : ''}"
          data-lightbox-dot="${i}"
          aria-label="View poster ${i + 1}"
        ></button>
      `).join('');
    } else {
      dotsWrap.innerHTML = '';
    }

    resetLightboxZoom();
  }

  function stepLightboxSlide(delta) {
    const len = lightboxState.items.length;
    if (len <= 1) return;
    lightboxState.index = (lightboxState.index + delta + len) % len;
    renderLightboxCurrentItem();
  }

  function openLightboxGallery(items, startIndex = 0) {
    lightboxState.items = items;
    lightboxState.index = Math.max(0, Math.min(items.length - 1, startIndex));
    renderLightboxCurrentItem();
    openModal('image-modal');
  }

  window.openImageLightbox = function (src, title) {
    openLightboxGallery([{ src, title: title || 'Image Preview' }], 0);
  };

  window.openPosterLightbox = function (startIndex = 0) {
    openLightboxGallery(OFFICIAL_POSTERS, startIndex);
  };

  (function initLightboxControls() {
    const zoomInBtn = $('image-zoom-in');
    const zoomOutBtn = $('image-zoom-out');
    const zoomResetBtn = $('image-zoom-reset');
    const prevBtn = $('image-prev-btn');
    const nextBtn = $('image-next-btn');
    const stage = $('image-modal-stage');
    const viewport = $('image-modal-viewport');
    const dotsWrap = $('image-modal-dots');

    zoomInBtn.addEventListener('click', () => setLightboxZoom(lightboxState.scale + 0.5));
    zoomOutBtn.addEventListener('click', () => setLightboxZoom(lightboxState.scale - 0.5));
    zoomResetBtn.addEventListener('click', resetLightboxZoom);
    prevBtn.addEventListener('click', () => stepLightboxSlide(-1));
    nextBtn.addEventListener('click', () => stepLightboxSlide(1));

    dotsWrap.addEventListener('click', (e) => {
      const dot = e.target.closest('[data-lightbox-dot]');
      if (!dot) return;
      lightboxState.index = Number(dot.getAttribute('data-lightbox-dot')) || 0;
      renderLightboxCurrentItem();
    });

    stage.addEventListener('wheel', (e) => {
      if ($('image-modal').classList.contains('hidden')) return;
      e.preventDefault();
      const step = e.deltaY < 0 ? 0.25 : -0.25;
      setLightboxZoom(lightboxState.scale + step);
    }, { passive: false });

    viewport.addEventListener('dblclick', (e) => {
      e.preventDefault();
      setLightboxZoom(lightboxState.scale > 1 ? 1 : 2.2);
    });

    const activePointers = new Map();
    let dragMode = null; // 'pan' | 'slide' | 'pinch' | null
    let startX = 0;
    let startY = 0;
    let baseTx = 0;
    let baseTy = 0;
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let lastTapAt = 0;

    function getPinchDistance() {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return 0;
      return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }

    viewport.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size === 2) {
        dragMode = 'pinch';
        pinchStartDist = getPinchDistance();
        pinchStartScale = lightboxState.scale;
        return;
      }

      if (activePointers.size === 1) {
        startX = e.clientX;
        startY = e.clientY;
        baseTx = lightboxState.tx;
        baseTy = lightboxState.ty;
        if (lightboxState.scale > 1) {
          dragMode = 'pan';
          viewport.classList.add('is-panning');
        } else if (lightboxState.items.length > 1) {
          dragMode = 'slide';
        } else {
          dragMode = null;
        }
      }
    });

    viewport.addEventListener('pointermove', (e) => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (dragMode === 'pinch' && activePointers.size >= 2) {
        const dist = getPinchDistance();
        if (pinchStartDist > 0) {
          const next = Math.max(1, Math.min(4, pinchStartScale * (dist / pinchStartDist)));
          lightboxState.scale = Math.round(next * 100) / 100;
          if (lightboxState.scale <= 1) {
            lightboxState.tx = 0;
            lightboxState.ty = 0;
          }
          applyLightboxTransform(true);
        }
        return;
      }

      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (dragMode && Math.hypot(dx, dy) >= 6 && !viewport.hasPointerCapture(e.pointerId)) {
        try {
          viewport.setPointerCapture(e.pointerId);
        } catch {}
      }

      if (dragMode === 'pan' && activePointers.size === 1) {
        const clamped = clampPan(baseTx + dx, baseTy + dy, lightboxState.scale);
        lightboxState.tx = clamped.tx;
        lightboxState.ty = clamped.ty;
        applyLightboxTransform(true);
      } else if (dragMode === 'slide' && activePointers.size === 1) {
        lightboxState.dragOffsetX = dx;
        applyLightboxTransform(true);
      }
    });

    function endPointer(e) {
      if (!activePointers.has(e.pointerId)) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      activePointers.delete(e.pointerId);
      viewport.classList.remove('is-panning');
      if (viewport.hasPointerCapture(e.pointerId)) {
        try {
          viewport.releasePointerCapture(e.pointerId);
        } catch {}
      }

      if (dragMode === 'slide' && activePointers.size === 0) {
        if (Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 0.7) {
          stepLightboxSlide(dx < 0 ? 1 : -1);
        } else {
          lightboxState.dragOffsetX = 0;
          applyLightboxTransform(false);
        }
      } else if (dragMode === 'pan' && activePointers.size === 0) {
        applyLightboxTransform(false);
      }

      if (e.pointerType === 'touch' && Math.hypot(dx, dy) < 8 && activePointers.size === 0) {
        const now = Date.now();
        if (now - lastTapAt < 280) {
          setLightboxZoom(lightboxState.scale > 1 ? 1 : 2.2);
          lastTapAt = 0;
        } else {
          lastTapAt = now;
        }
      }

      if (activePointers.size < 2 && dragMode === 'pinch') {
        dragMode = null;
      }
    }

    viewport.addEventListener('pointerup', endPointer);
    viewport.addEventListener('pointercancel', endPointer);

    document.addEventListener('keydown', (e) => {
      if (quizSessionActive || $('image-modal').classList.contains('hidden')) return;
      if (e.key === 'Escape') {
        closeModal('image-modal');
      } else if (e.key === 'ArrowLeft') {
        stepLightboxSlide(-1);
      } else if (e.key === 'ArrowRight') {
        stepLightboxSlide(1);
      } else if (e.key === '+' || e.key === '=') {
        setLightboxZoom(lightboxState.scale + 0.5);
      } else if (e.key === '-') {
        setLightboxZoom(lightboxState.scale - 0.5);
      } else if (e.key === '0') {
        resetLightboxZoom();
      }
    });
  })();

  function renderPosterSliderHtml() {
    const slidesHtml = OFFICIAL_POSTERS.map((poster, i) => `
      <div class="poster-slide" data-poster-index="${i}">
        <img
          src="${escapeHtml(poster.src)}"
          alt="Al-Bayan Qur'an Premio Poster ${i + 1}"
          class="poster-img"
          draggable="false"
        />
      </div>
    `).join('');

    const dotsHtml = OFFICIAL_POSTERS.map((_, i) => `
      <button
        type="button"
        class="poster-dot ${i === 0 ? 'active' : ''}"
        data-poster-dot="${i}"
        aria-label="Show poster ${i + 1}"
      ></button>
    `).join('');

    return `
      <div class="poster-slider" data-poster-slider>
        <div class="poster-slider-viewport">
          <div class="poster-slider-track">${slidesHtml}</div>
          <button type="button" class="poster-nav-btn prev" aria-label="Previous poster">&#10094;</button>
          <button type="button" class="poster-nav-btn next" aria-label="Next poster">&#10095;</button>
          <span class="poster-counter" data-poster-counter>1 / ${OFFICIAL_POSTERS.length}</span>
          <span class="poster-zoom-hint">Click poster to zoom</span>
        </div>
        <div class="poster-dots" role="tablist" aria-label="Official posters">${dotsHtml}</div>
      </div>
    `;
  }

  function initPosterSliders(root) {
    root.querySelectorAll('[data-poster-slider]').forEach((slider) => {
      const track = slider.querySelector('.poster-slider-track');
      const prevBtn = slider.querySelector('.poster-nav-btn.prev');
      const nextBtn = slider.querySelector('.poster-nav-btn.next');
      const counter = slider.querySelector('[data-poster-counter]');
      const dots = Array.from(slider.querySelectorAll('[data-poster-dot]'));
      const total = OFFICIAL_POSTERS.length;
      let currentIdx = 0;

      function syncIndicators(idx) {
        currentIdx = Math.max(0, Math.min(total - 1, idx));
        counter.textContent = `${currentIdx + 1} / ${total}`;
        dots.forEach((dot, i) => dot.classList.toggle('active', i === currentIdx));
      }

      function goToSlide(idx, instant = false) {
        const targetIdx = (idx + total) % total;
        const width = track.clientWidth || 1;
        track.scrollTo({
          left: targetIdx * width,
          behavior: instant ? 'auto' : 'smooth'
        });
        syncIndicators(targetIdx);
      }

      prevBtn.addEventListener('click', () => goToSlide(currentIdx - 1));
      nextBtn.addEventListener('click', () => goToSlide(currentIdx + 1));
      dots.forEach((dot) => {
        dot.addEventListener('click', () => {
          const idx = Number(dot.getAttribute('data-poster-dot')) || 0;
          goToSlide(idx);
        });
      });

      let scrollTimer = null;
      track.addEventListener('scroll', () => {
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => {
          const width = track.clientWidth || 1;
          const idx = Math.round(track.scrollLeft / width);
          syncIndicators(idx);
        }, 40);
      }, { passive: true });

      let mouseDragging = false;
      let dragStartX = 0;
      let dragStartScroll = 0;
      let suppressNextClick = false;

      track.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        mouseDragging = true;
        dragStartX = e.clientX;
        dragStartScroll = track.scrollLeft;
        suppressNextClick = false;
      });

      track.addEventListener('pointermove', (e) => {
        if (!mouseDragging) return;
        const dx = e.clientX - dragStartX;
        if (!suppressNextClick && Math.abs(dx) >= 8) {
          suppressNextClick = true;
          track.classList.add('is-dragging');
          try {
            track.setPointerCapture(e.pointerId);
          } catch {}
        }
        if (suppressNextClick) {
          track.scrollLeft = dragStartScroll - dx;
        }
      });

      function finishMouseDrag(e) {
        if (!mouseDragging) return;
        mouseDragging = false;
        track.classList.remove('is-dragging');
        if (track.hasPointerCapture(e.pointerId)) {
          try {
            track.releasePointerCapture(e.pointerId);
          } catch {}
        }
        if (!suppressNextClick) return;
        const width = track.clientWidth || 1;
        const dx = e.clientX - dragStartX;
        let target = Math.round(track.scrollLeft / width);
        if (Math.abs(dx) > 40 && Math.abs(dx) < width * 0.5) {
          target = dx < 0 ? currentIdx + 1 : currentIdx - 1;
        }
        target = Math.max(0, Math.min(total - 1, target));
        track.scrollTo({ left: target * width, behavior: 'smooth' });
        syncIndicators(target);
      }

      track.addEventListener('pointerup', finishMouseDrag);
      track.addEventListener('pointercancel', finishMouseDrag);

      track.addEventListener('click', (e) => {
        if (suppressNextClick) {
          suppressNextClick = false;
          return;
        }
        const slide = e.target.closest('[data-poster-index]');
        const idx = slide ? (Number(slide.getAttribute('data-poster-index')) || 0) : currentIdx;
        window.openPosterLightbox(idx);
      });
    });
  }

  // ==================== INITIALIZATION ====================
  async function init() {
    if (!isFirebaseConfigured()) {
      $('firebase-setup-banner').classList.remove('hidden');
      showLoginScreen();
      return;
    }

    if (!isCloudinaryConfigured()) {
      $('firebase-setup-banner').innerHTML =
        '<strong>Free File Storage Setup Required:</strong> Create a free Cloudinary account (no card needed) and paste your <code>cloudName</code> &amp; unsigned <code>uploadPreset</code> in <code>public/firebase-config.js</code>.';
      $('firebase-setup-banner').classList.remove('hidden');
    }

    try {
      fb.ensureFirebaseReady();
      const saved = readLocalSession();
      if (saved?.role === 'admin') {
        state.authenticated = true;
        state.role = 'admin';
        state.user = { name: 'admin', registerId: 'albayan' };
        const initialPage = getInitialPageForRole('admin', saved.activePage);
        showAppShell(initialPage);
        return;
      }

      if (saved?.role === 'user' && saved.userId) {
        const user = await fb.fetchUserProfile(saved.userId);
        if (user && user.registerId && user.password) {
          state.authenticated = true;
          state.role = 'user';
          state.user = user;
          const initialPage = getInitialPageForRole('user', saved.activePage);
          showAppShell(initialPage);
          return;
        }
        clearLocalSession();
      }

      if (window.location.hash === '#register') {
        showRegisterPage();
      } else {
        showLoginScreen();
      }
    } catch (err) {
      toast(err.message, 'error');
      showLoginScreen();
    }
  }

  function showLoginScreen() {
    state.authenticated = false;
    state.role = null;
    state.user = null;
    $('app-view').classList.add('hidden');
    $('register-view').classList.add('hidden');
    $('login-view').classList.remove('hidden');
    if (window.location.hash) {
      history.replaceState(null, '', window.location.pathname);
    }
  }

  function showRegisterPage() {
    $('login-view').classList.add('hidden');
    $('app-view').classList.add('hidden');
    $('register-view').classList.remove('hidden');
    window.location.hash = 'register';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showAppShell(initialPage = 'home') {
    $('login-view').classList.add('hidden');
    $('register-view').classList.add('hidden');
    $('app-view').classList.remove('hidden');
    renderTopbarProfile();
    navigateTo(initialPage);
  }

  // ==================== LOGIN & DEDICATED REGISTRATION PAGE ====================
  $('toggle-login-password').addEventListener('click', () => {
    const inp = $('login-password');
    const btn = $('toggle-login-password');
    const isHidden = inp.type === 'password';
    inp.type = isHidden ? 'text' : 'password';
    btn.textContent = isHidden ? 'Hide' : 'Show';
  });

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('login-submit-btn');
    const registerId = $('login-register-id').value.trim();
    const password = $('login-password').value.trim();
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const data = await fb.loginAccount(registerId, password);
      state.authenticated = true;
      state.role = data.role;
      state.user = data.user;
      saveLocalSession(data.role, data.user, 'home');
      $('login-form').reset();
      toast('Welcome back!', 'success');
      showAppShell('home');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Login';
    }
  });

  function resetRegisterForm() {
    $('register-form').reset();
    const previewReset = [
      ['reg-p1-profile-preview', 'reg-p1-profile-label', 'Upload Profile Photo'],
      ['reg-p1-idcard-preview', 'reg-p1-idcard-label', 'Upload College ID Card'],
      ['reg-p2-profile-preview', 'reg-p2-profile-label', 'Upload Profile Photo'],
      ['reg-p2-idcard-preview', 'reg-p2-idcard-label', 'Upload College ID Card'],
      ['reg-p2-payment-preview', 'reg-p2-payment-label', 'Upload Team Payment Screenshot']
    ];
    for (const [prevId, lblId, text] of previewReset) {
      $(prevId).classList.add('hidden');
      $(prevId).src = '';
      $(lblId).textContent = text;
    }
  }

  $('open-register-btn').addEventListener('click', () => {
    resetRegisterForm();
    showRegisterPage();
  });

  $('back-to-login-btn').addEventListener('click', showLoginScreen);
  $('reg-cancel-btn').addEventListener('click', showLoginScreen);

  function bindImagePreview(inputId, previewId, labelId) {
    $(inputId).addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      const img = $(previewId);
      img.src = url;
      img.classList.remove('hidden');
      $(labelId).textContent = file.name;
      fb.precompressImage(file);
    });
  }

  bindImagePreview('reg-p1-profile', 'reg-p1-profile-preview', 'reg-p1-profile-label');
  bindImagePreview('reg-p1-idcard', 'reg-p1-idcard-preview', 'reg-p1-idcard-label');
  bindImagePreview('reg-p2-profile', 'reg-p2-profile-preview', 'reg-p2-profile-label');
  bindImagePreview('reg-p2-idcard', 'reg-p2-idcard-preview', 'reg-p2-idcard-label');
  bindImagePreview('reg-p2-payment', 'reg-p2-payment-preview', 'reg-p2-payment-label');

  document.querySelectorAll('[data-qr-zoom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.openImageLightbox('/assets/qrcode.jpg', 'Payment QR Code (₹150)');
    });
  });

  $('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('reg-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Preparing images...';
    try {
      const message = await fb.registerParticipant({
        p1: {
          name: $('reg-p1-name').value.trim(),
          place: $('reg-p1-place').value.trim(),
          whatsapp: $('reg-p1-whatsapp').value.trim(),
          dob: $('reg-p1-dob').value,
          college: $('reg-p1-college').value.trim(),
          profileFile: $('reg-p1-profile').files?.[0],
          idCardFile: $('reg-p1-idcard').files?.[0],
          paymentFile: null
        },
        p2: {
          name: $('reg-p2-name').value.trim(),
          place: $('reg-p2-place').value.trim(),
          whatsapp: $('reg-p2-whatsapp').value.trim(),
          dob: $('reg-p2-dob').value,
          college: $('reg-p2-college').value.trim(),
          profileFile: $('reg-p2-profile').files?.[0],
          idCardFile: $('reg-p2-idcard').files?.[0],
          paymentFile: $('reg-p2-payment').files?.[0]
        },
        onProgress: ({ stage, percent }) => {
          if (stage === 'saving') {
            btn.textContent = 'Saving registration...';
          } else {
            btn.textContent = `Uploading (${percent}%)...`;
          }
        }
      });
      resetRegisterForm();
      showLoginScreen();
      toast(message, 'success', 7500);
    } catch (err) {
      toast(err.message, 'error', 5500);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit Team Registration';
    }
  });

  // ==================== TOPBAR & NAVIGATION DRAWER ====================
  function renderTopbarProfile() {
    const container = $('topbar-profile');
    if (state.role === 'admin') {
      container.innerHTML = `
        <div class="admin-avatar-badge">A</div>
        <div class="profile-meta">
          <span class="profile-name">admin</span>
          <span class="profile-regid">Al-Bayan Administrator</span>
        </div>
      `;
    } else {
      const avatar = state.user.profilePic
        ? `<img src="${escapeHtml(state.user.profilePic)}" alt="Profile" class="profile-avatar-circle" />`
        : `<div class="admin-avatar-badge">${escapeHtml((state.user.name || 'U')[0].toUpperCase())}</div>`;
      const teammateLabel = state.user.teammate?.name ? ` & ${state.user.teammate.name}` : '';
      container.innerHTML = `
        ${avatar}
        <div class="profile-meta">
          <span class="profile-name">${escapeHtml(state.user.name + teammateLabel)}</span>
          <span class="profile-regid">ID: ${escapeHtml(state.user.registerId)}</span>
        </div>
      `;
    }
  }

  function renderNavMenu() {
    const items = state.role === 'admin'
      ? [
          { id: 'home', label: 'Home' },
          { id: 'users', label: 'Users' },
          { id: 'video', label: 'Video' },
          { id: 'quiz', label: 'Quiz' },
          { id: 'result', label: 'Result' }
        ]
      : [
          { id: 'home', label: 'Home' },
          { id: 'video', label: 'Video' },
          { id: 'quiz', label: 'Quiz' },
          { id: 'result', label: 'Result' }
        ];

    const list = $('nav-menu-list');
    list.innerHTML = items.map(item => `
      <li>
        <button type="button" class="nav-item-btn ${state.activePage === item.id ? 'active' : ''}" data-nav="${item.id}">
          ${item.label}
        </button>
      </li>
    `).join('') + `
      <li>
        <button type="button" class="nav-item-btn logout-btn" id="nav-logout-btn">Logout</button>
      </li>
    `;

    list.querySelectorAll('[data-nav]').forEach(btn => {
      btn.addEventListener('click', () => {
        closeNavDrawer();
        navigateTo(btn.getAttribute('data-nav'));
      });
    });

    $('nav-logout-btn').addEventListener('click', () => {
      closeNavDrawer();
      clearLocalSession();
      toast('Logged out successfully.', 'info');
      showLoginScreen();
    });
  }

  function openNavDrawer() {
    $('nav-drawer').classList.remove('hidden');
    $('hamburger-btn').setAttribute('aria-expanded', 'true');
  }

  function closeNavDrawer() {
    $('nav-drawer').classList.add('hidden');
    $('hamburger-btn').setAttribute('aria-expanded', 'false');
  }

  $('hamburger-btn').addEventListener('click', openNavDrawer);
  $('nav-close-btn').addEventListener('click', closeNavDrawer);
  $('nav-drawer-backdrop').addEventListener('click', closeNavDrawer);

  function navigateTo(page) {
    if (state.quizCountdownHandle) {
      clearInterval(state.quizCountdownHandle);
      state.quizCountdownHandle = null;
    }
    const allowed = getAllowedPages(state.role);
    const target = allowed.includes(page) ? page : 'home';
    state.activePage = target;
    saveLocalSession(state.role, state.user, target);
    window.location.hash = target;
    renderNavMenu();

    if (target === 'home') renderHomePage();
    else if (target === 'users' && state.role === 'admin') renderAdminUsersPage();
    else if (target === 'video') {
      if (state.role === 'admin') renderAdminVideoPage();
      else renderUserVideoPage();
    } else if (target === 'quiz') {
      if (state.role === 'admin') renderAdminQuizPage();
      else renderUserQuizPage();
    } else if (target === 'result') {
      if (state.role === 'admin') renderAdminResultPage();
      else renderUserResultPage();
    }
  }

  window.addEventListener('hashchange', () => {
    if (!state.authenticated) return;
    const next = (window.location.hash || '').replace(/^#/, '').toLowerCase();
    if (next && next !== state.activePage && getAllowedPages(state.role).includes(next)) {
      navigateTo(next);
    }
  });

  // ==================== HOME PAGE ====================
  async function renderHomePage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading overview...</div>`;
    try {
      const s = await fb.getOverviewStats(state.role, state.user?.id);

      if (state.role === 'admin') {
        main.innerHTML = `
          <div class="stats-grid">
            <div class="stat-card">
              <div class="stat-label">Registered Teams</div>
              <div class="stat-value">${s.totalUsers}</div>
              <div class="stat-sub">${s.assignedUsers} with credentials assigned</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Uploaded Videos</div>
              <div class="stat-value">${s.uploadedVideos}</div>
              <div class="stat-sub">Deadline: ${escapeHtml(formatDateTime(s.videoDeadline))}</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Quiz Questions</div>
              <div class="stat-value">${s.quizQuestions}</div>
              <div class="stat-sub">Total Marks: ${s.maxQuizScore}</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Quiz Submissions</div>
              <div class="stat-value">${s.quizSubmissions}</div>
              <div class="stat-sub">Window: ${escapeHtml(formatDateTime(s.quizStartTime))}</div>
            </div>
          </div>
          <div class="home-split">
            <div class="card">
              <div class="card-header">
                <h2 class="card-title">Admin Control Center</h2>
                <span class="badge badge-indigo">Al-Bayan 2026</span>
              </div>
              <p class="subtitle" style="margin-bottom:18px;">
                Manage team registrations, verify ID cards &amp; payment screenshots, assign Register IDs &amp; Passwords, configure your WhatsApp Group link, review videos, grade quizzes, and publish next-round results.
              </p>
              <div style="display:flex; flex-wrap:wrap; gap:10px;">
                <button type="button" class="btn btn-primary" data-jump="users">Manage Users</button>
                <button type="button" class="btn btn-outline" data-jump="video">Review Videos</button>
                <button type="button" class="btn btn-outline" data-jump="quiz">Quiz &amp; Scores</button>
                <button type="button" class="btn btn-outline" data-jump="result">Publish Results</button>
              </div>
            </div>
            <div class="card">
              <h2 class="card-title" style="margin-bottom:14px;">Official Program Posters</h2>
              ${renderPosterSliderHtml()}
            </div>
          </div>
        `;
      } else {
        const quizBadge = s.quizSubmitted
          ? (s.quizPublished
              ? `<span class="badge badge-green">Score Published: ${s.quizScore} / ${s.maxQuizScore}</span>`
              : `<span class="badge badge-amber">Submitted — Awaiting Admin Publish</span>`)
          : `<span class="badge badge-indigo">Not Attempted Yet</span>`;

        main.innerHTML = `
          <div class="stats-grid">
            <div class="stat-card">
              <div class="stat-label">Your Register ID</div>
              <div class="stat-value" style="font-size:1.35rem;">${escapeHtml(state.user.registerId)}</div>
              <div class="stat-sub">${escapeHtml(state.user.place)}</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Video Submission</div>
              <div class="stat-value" style="font-size:1.35rem;">${s.videoUploaded ? 'Uploaded' : 'Pending'}</div>
              <div class="stat-sub">Last Date: ${escapeHtml(formatDateTime(s.videoDeadline))}</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Quiz Status</div>
              <div style="margin-top:8px;">${quizBadge}</div>
              <div class="stat-sub" style="margin-top:8px;">Starts: ${escapeHtml(formatDateTime(s.quizStartTime))}</div>
            </div>
          </div>
          <div class="home-split">
            <div class="card">
              <div class="card-header">
                <h2 class="card-title">Welcome, ${escapeHtml(state.user.name)}</h2>
                <span class="badge badge-indigo">Team Participant</span>
              </div>
              <p class="subtitle" style="margin-bottom:18px;">
                Use the top-right menu to upload your selection round video before the deadline, attend the online quiz during the scheduled window, and check your selection result.
              </p>
              <div style="display:flex; flex-wrap:wrap; gap:10px;">
                <button type="button" class="btn btn-primary" data-jump="video">Video Upload</button>
                <button type="button" class="btn btn-outline" data-jump="quiz">Quiz</button>
                <button type="button" class="btn btn-outline" data-jump="result">View Result</button>
              </div>
            </div>
            <div class="card">
              <h2 class="card-title" style="margin-bottom:14px;">Program Guidelines &amp; Posters</h2>
              ${renderPosterSliderHtml()}
            </div>
          </div>
        `;
      }

      initPosterSliders(main);

      main.querySelectorAll('[data-jump]').forEach(btn => {
        btn.addEventListener('click', () => navigateTo(btn.getAttribute('data-jump')));
      });
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ==================== ADMIN: USERS PAGE ====================
  async function renderAdminUsersPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading registered users...</div>`;
    try {
      const [users, groupLink] = await Promise.all([fb.getAllUsers(), fb.getWhatsappGroupLink()]);
      state.adminUsers = users;
      state.whatsappGroupLink = groupLink;
      drawAdminUsersShell('');
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  function buildWhatsAppShareUrl(u) {
    const digits = (u.whatsapp || '').replace(/[^\d]/g, '');
    if (!digits) return '';
    const groupText = state.whatsappGroupLink ? state.whatsappGroupLink : 'Currently not set';
    const teamLine = u.teammate?.name ? `${u.name} & ${u.teammate.name}` : u.name;
    const msg =
      `Assalamu Alaikum ${teamLine},\n` +
      `Your Al-Bayan Qur'an Premio login details:\n` +
      `Register ID: ${u.registerId}\n` +
      `Password: ${u.password}\n` +
      `Website: ${window.location.origin}\n` +
      `WhatsApp Group Link: ${groupText}`;
    return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
  }

  function drawAdminUsersShell(searchQuery) {
    const main = $('main-content');
    const hasLink = Boolean(state.whatsappGroupLink);

    main.innerHTML = `
      <!-- WhatsApp Group Link Card -->
      <div class="card group-link-card">
        <div class="card-header" style="margin-bottom:12px;">
          <div>
            <h2 class="card-title">WhatsApp Group Link</h2>
            <p class="modal-sub">Included automatically when sharing Register ID &amp; Password via WhatsApp.</p>
          </div>
          <span id="wa-group-status-badge" class="badge ${hasLink ? 'badge-green' : 'badge-amber'}">
            ${hasLink ? 'Group Link Active' : 'Currently Not Set'}
          </span>
        </div>
        <form id="wa-group-link-form" style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
          <input type="text" id="wa-group-link-input" class="inline-input" style="flex:1 1 260px;" placeholder="Paste WhatsApp group invite link (e.g. https://chat.whatsapp.com/...)" value="${escapeHtml(state.whatsappGroupLink)}" />
          <button type="submit" class="btn btn-success btn-sm">Save Group Link</button>
          <button type="button" id="wa-group-clear-btn" class="btn btn-ghost btn-sm">Clear</button>
        </form>
      </div>

      <!-- Registered Teams Card -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Registered Teams &amp; Users (<span id="users-count-span">${state.adminUsers.length}</span>)</h2>
            <p class="modal-sub">Inspect Participant 1 &amp; 2 documents, edit profiles, add users manually, and share credentials via WhatsApp.</p>
          </div>
          <button type="button" id="add-user-btn" class="btn btn-primary">+ Add User Manually</button>
        </div>

        <div class="toolbar">
          <input type="text" id="user-search-input" class="search-input" placeholder="Search by name, teammate, place, college, WhatsApp, or ID..." value="${escapeHtml(searchQuery)}" />
        </div>

        <div id="users-list-container" class="users-list"></div>
      </div>
    `;

    $('add-user-btn').addEventListener('click', () => openUserModal(null));

    $('wa-group-link-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const saved = await fb.saveWhatsappGroupLink($('wa-group-link-input').value);
        state.whatsappGroupLink = saved;
        const badge = $('wa-group-status-badge');
        badge.className = `badge ${saved ? 'badge-green' : 'badge-amber'}`;
        badge.textContent = saved ? 'Group Link Active' : 'Currently Not Set';
        renderAdminUsersList($('user-search-input').value);
        toast('WhatsApp Group link saved!', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('wa-group-clear-btn').addEventListener('click', async () => {
      $('wa-group-link-input').value = '';
      await fb.saveWhatsappGroupLink('');
      state.whatsappGroupLink = '';
      const badge = $('wa-group-status-badge');
      badge.className = 'badge badge-amber';
      badge.textContent = 'Currently Not Set';
      renderAdminUsersList($('user-search-input').value);
      toast('WhatsApp Group link cleared.', 'info');
    });

    $('user-search-input').addEventListener('input', (e) => {
      renderAdminUsersList(e.target.value);
    });

    renderAdminUsersList(searchQuery);
  }

  function renderAdminUsersList(searchQuery) {
    const container = $('users-list-container');
    $('users-count-span').textContent = String(state.adminUsers.length);
    const q = (searchQuery || '').trim().toLowerCase();
    const filtered = state.adminUsers.filter(u =>
      !q ||
      (u.name || '').toLowerCase().includes(q) ||
      (u.place || '').toLowerCase().includes(q) ||
      (u.college || '').toLowerCase().includes(q) ||
      (u.whatsapp || '').toLowerCase().includes(q) ||
      (u.registerId || '').toLowerCase().includes(q) ||
      (u.teammate?.name || '').toLowerCase().includes(q) ||
      (u.teammate?.college || '').toLowerCase().includes(q)
    );

    if (filtered.length === 0) {
      container.innerHTML = `<p class="muted-text">No users found.</p>`;
      return;
    }

    container.innerHTML = filtered.map(u => {
      const hasCreds = Boolean(u.registerId && u.password);
      const waLink = buildWhatsAppShareUrl(u);
      const t = u.teammate || {};

      return `
        <div class="user-row-card" data-user-id="${escapeHtml(u.id)}">
          <div class="user-row-pics">
            ${u.profilePic
              ? `<img src="${escapeHtml(u.profilePic)}" alt="P1 Profile" class="user-avatar-lg" title="Participant 1 Profile" onclick="openImageLightbox('${escapeHtml(u.profilePic)}', '${escapeHtml(u.name)} — Profile Photo')" style="cursor:pointer;" />`
              : `<div class="user-avatar-lg" style="display:flex;align-items:center;justify-content:center;font-weight:800;color:#28258a;">${escapeHtml((u.name || 'U')[0].toUpperCase())}</div>`}
          </div>

          <div class="user-row-info">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <h3>${escapeHtml(u.name)}${t.name ? ` &amp; ${escapeHtml(t.name)}` : ''}</h3>
              <span class="badge ${hasCreds ? 'badge-green' : 'badge-amber'}">${hasCreds ? 'Active' : 'Pending ID'}</span>
            </div>

            <div class="team-members-grid">
              <div class="team-member-box">
                <div><strong>Participant 1:</strong> ${escapeHtml(u.name)}</div>
                <div><strong>Place:</strong> ${escapeHtml(u.place)} &bull; <strong>WA:</strong> ${escapeHtml(u.whatsapp)}</div>
                ${u.dob ? `<div><strong>DOB:</strong> ${escapeHtml(u.dob)}</div>` : ''}
                ${u.college ? `<div><strong>College:</strong> ${escapeHtml(u.college)}</div>` : ''}
                <div class="thumb-strip">
                  ${u.profilePic ? `<img src="${escapeHtml(u.profilePic)}" class="mini-doc-thumb circle" title="P1 Profile Pic" onclick="openImageLightbox('${escapeHtml(u.profilePic)}', '${escapeHtml(u.name)} — Profile Photo')" />` : ''}
                  ${u.idCard ? `<img src="${escapeHtml(u.idCard)}" class="mini-doc-thumb" title="P1 ID Card" onclick="openImageLightbox('${escapeHtml(u.idCard)}', '${escapeHtml(u.name)} — ID Card')" />` : ''}
                </div>
              </div>

              ${t.name ? `
                <div class="team-member-box">
                  <div><strong>Participant 2:</strong> ${escapeHtml(t.name)}</div>
                  <div><strong>Place:</strong> ${escapeHtml(t.place || '-')} &bull; <strong>WA:</strong> ${escapeHtml(t.whatsapp || '-')}</div>
                  ${t.dob ? `<div><strong>DOB:</strong> ${escapeHtml(t.dob)}</div>` : ''}
                  ${t.college ? `<div><strong>College:</strong> ${escapeHtml(t.college)}</div>` : ''}
                  <div class="thumb-strip">
                    ${t.profilePic ? `<img src="${escapeHtml(t.profilePic)}" class="mini-doc-thumb circle" title="P2 Profile Pic" onclick="openImageLightbox('${escapeHtml(t.profilePic)}', '${escapeHtml(t.name)} — Profile Photo')" />` : ''}
                    ${t.idCard ? `<img src="${escapeHtml(t.idCard)}" class="mini-doc-thumb" title="P2 ID Card" onclick="openImageLightbox('${escapeHtml(t.idCard)}', '${escapeHtml(t.name)} — ID Card')" />` : ''}
                    ${t.paymentScreenshot ? `<img src="${escapeHtml(t.paymentScreenshot)}" class="mini-doc-thumb" title="P2 Payment Screenshot" onclick="openImageLightbox('${escapeHtml(t.paymentScreenshot)}', '${escapeHtml(t.name)} — Payment Screenshot')" />` : ''}
                  </div>
                </div>
              ` : ''}
            </div>

            <form class="cred-inline-form" data-cred-form="${escapeHtml(u.id)}">
              <input type="text" class="inline-input" name="registerId" placeholder="Register ID" value="${escapeHtml(u.registerId || '')}" />
              <input type="text" class="inline-input" name="password" placeholder="Password" value="${escapeHtml(u.password || '')}" />
              <button type="submit" class="btn btn-primary btn-sm">Save ID &amp; Pass</button>
              ${hasCreds && waLink ? `<a href="${waLink}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-sm">Share WhatsApp</a>` : ''}
            </form>
          </div>

          <div class="user-row-actions">
            <button type="button" class="btn btn-outline btn-sm" data-edit-user="${escapeHtml(u.id)}">Edit Details</button>
            <button type="button" class="btn btn-danger btn-sm" data-delete-user="${escapeHtml(u.id)}">Delete</button>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('[data-cred-form]').forEach(form => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const uid = form.getAttribute('data-cred-form');
        const registerId = form.elements.registerId.value.trim();
        const password = form.elements.password.value.trim();
        try {
          const updated = await fb.updateUserByAdmin(uid, { registerId, password });
          const idx = state.adminUsers.findIndex(x => x.id === uid);
          if (idx > -1) state.adminUsers[idx] = updated;
          toast('Register ID & Password saved!', 'success');
          renderAdminUsersList($('user-search-input').value);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    container.querySelectorAll('[data-edit-user]').forEach(btn => {
      btn.addEventListener('click', () => {
        const u = state.adminUsers.find(x => x.id === btn.getAttribute('data-edit-user'));
        if (u) openUserModal(u);
      });
    });

    container.querySelectorAll('[data-delete-user]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uid = btn.getAttribute('data-delete-user');
        if (!confirm('Delete this team and all their uploads/quiz data?')) return;
        try {
          await fb.deleteUserByAdmin(uid);
          state.adminUsers = state.adminUsers.filter(x => x.id !== uid);
          toast('User deleted.', 'info');
          renderAdminUsersList($('user-search-input').value);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  function openUserModal(user) {
    $('user-modal-form').reset();
    $('um-id').value = user ? user.id : '';
    $('user-modal-title').textContent = user ? `Edit Team — ${user.name}` : 'Add New Team / User Manually';
    $('um-regid').value = user ? (user.registerId || '') : '';
    $('um-password').value = user ? (user.password || '') : '';

    $('um-name').value = user ? user.name : '';
    $('um-place').value = user ? user.place : '';
    $('um-whatsapp').value = user ? user.whatsapp : '';
    $('um-dob').value = user ? (user.dob || '') : '';
    $('um-college').value = user ? (user.college || '') : '';

    const t = user?.teammate || {};
    $('um-p2-name').value = t.name || '';
    $('um-p2-place').value = t.place || '';
    $('um-p2-whatsapp').value = t.whatsapp || '';
    $('um-p2-dob').value = t.dob || '';
    $('um-p2-college').value = t.college || '';

    openModal('user-modal');
  }

  $('user-modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('um-id').value;
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Saving...';

    const fields = {
      name: $('um-name').value.trim(),
      place: $('um-place').value.trim(),
      whatsapp: $('um-whatsapp').value.trim(),
      dob: $('um-dob').value,
      college: $('um-college').value.trim(),
      registerId: $('um-regid').value.trim(),
      password: $('um-password').value.trim(),
      profileFile: $('um-profile-pic').files[0] || null,
      idCardFile: $('um-idcard-pic').files[0] || null,
      paymentFile: null,
      teammate: {
        name: $('um-p2-name').value.trim(),
        place: $('um-p2-place').value.trim(),
        whatsapp: $('um-p2-whatsapp').value.trim(),
        dob: $('um-p2-dob').value,
        college: $('um-p2-college').value.trim(),
        profileFile: $('um-p2-profile-pic').files[0] || null,
        idCardFile: $('um-p2-idcard-pic').files[0] || null,
        paymentFile: $('um-p2-payment-pic').files[0] || null
      }
    };

    try {
      if (id) {
        const updated = await fb.updateUserByAdmin(id, fields);
        const idx = state.adminUsers.findIndex(x => x.id === id);
        if (idx > -1) state.adminUsers[idx] = updated;
        toast('Team details updated!', 'success');
      } else {
        const created = await fb.createUserByAdmin(fields);
        state.adminUsers.unshift(created);
        toast('User added successfully.', 'success');
      }
      closeModal('user-modal');
      renderAdminUsersList($('user-search-input')?.value || '');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Save User';
    }
  });

  // ==================== ADMIN: VIDEO PAGE ====================
  async function renderAdminVideoPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading videos...</div>`;
    try {
      const data = await fb.getAdminVideos();
      const deadlineLocal = toLocalInputValue(data.videoDeadline);
      const isClosed = data.videoDeadline && Date.now() > new Date(data.videoDeadline).getTime();

      main.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Video Submission Deadline</h2>
              <p class="modal-sub">Set the last date and time until participants can upload or re-upload their video.</p>
            </div>
            <span id="admin-vd-badge" class="badge ${isClosed ? 'badge-red' : 'badge-green'}">
              ${data.videoDeadline ? (isClosed ? 'Deadline Passed' : 'Accepting Uploads') : 'No Deadline Set'}
            </span>
          </div>
          <form id="video-deadline-form" style="display:flex; flex-wrap:wrap; gap:12px; align-items:flex-end;">
            <div class="form-group" style="margin-bottom:0; min-width:240px; flex:1;">
              <label for="admin-video-deadline">Last Date &amp; Time for Upload</label>
              <input type="datetime-local" id="admin-video-deadline" value="${escapeHtml(deadlineLocal)}" />
            </div>
            <button type="submit" class="btn btn-primary">Save Deadline</button>
            <button type="button" id="clear-video-deadline-btn" class="btn btn-ghost">Clear</button>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">All Uploaded Videos (${data.videos.length})</h2>
          </div>
          <div class="video-stack">
            ${data.videos.length === 0
              ? `<p class="muted-text">No participants have uploaded videos yet.</p>`
              : data.videos.map(item => `
                <div class="video-item-card">
                  <div class="video-item-head">
                    <div style="display:flex; align-items:center; gap:12px;">
                      ${item.profilePic
                        ? `<img src="${escapeHtml(item.profilePic)}" class="profile-avatar-circle" style="border-color:var(--indigo-700);" alt="" />`
                        : `<div class="admin-avatar-badge">${escapeHtml((item.name || 'U')[0].toUpperCase())}</div>`}
                      <div>
                        <strong style="font-size:1.05rem; color:var(--indigo-950);">${escapeHtml(item.name)}</strong>
                        <div class="muted-text">Register ID: <strong>${escapeHtml(item.registerId)}</strong> &bull; ${escapeHtml(item.place)}</div>
                      </div>
                    </div>
                    <span class="badge badge-indigo">Uploaded: ${escapeHtml(formatDateTime(item.video.uploadedAt))}</span>
                  </div>
                  <video class="video-player" controls preload="metadata" controlsList="nodownload">
                    <source src="${escapeHtml(item.video.url)}" />
                    Your browser does not support video playback.
                  </video>
                </div>
              `).join('')}
          </div>
        </div>
      `;

      $('video-deadline-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const iso = fromLocalInputValue($('admin-video-deadline').value);
        try {
          await fb.setVideoDeadline(iso);
          const closed = iso && Date.now() > new Date(iso).getTime();
          const badge = $('admin-vd-badge');
          badge.className = `badge ${closed ? 'badge-red' : 'badge-green'}`;
          badge.textContent = iso ? (closed ? 'Deadline Passed' : 'Accepting Uploads') : 'No Deadline Set';
          toast('Video deadline saved!', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      $('clear-video-deadline-btn').addEventListener('click', async () => {
        await fb.setVideoDeadline('');
        $('admin-video-deadline').value = '';
        const badge = $('admin-vd-badge');
        badge.className = 'badge badge-green';
        badge.textContent = 'No Deadline Set';
        toast('Video deadline cleared.', 'info');
      });
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ==================== USER: VIDEO PAGE ====================
  async function renderUserVideoPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading video submission status...</div>`;
    try {
      const data = await fb.getUserVideoStatus(state.user.id);
      const hasVideo = Boolean(data.video);
      const isExpired = Boolean(data.isExpired);

      main.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Video Submission</h2>
              <p class="modal-sub">Last Date &amp; Time: <strong>${escapeHtml(formatDateTime(data.videoDeadline))}</strong></p>
            </div>
            <span class="badge ${isExpired ? 'badge-red' : 'badge-green'}">
              ${isExpired ? 'Upload Closed' : 'Upload Open'}
            </span>
          </div>

          ${!isExpired ? `
            <div class="upload-box">
              <p style="margin:0 0 14px; font-weight:600; color:var(--indigo-950);">
                ${hasVideo ? 'You can edit / re-upload your video until the deadline.' : 'Select your recitation video file to upload.'}
              </p>
              <input type="file" id="user-video-input" accept="video/*" hidden />
              <button type="button" id="user-video-pick-btn" class="btn btn-primary">
                ${hasVideo ? 'Edit / Re-upload Video' : 'Upload Video'}
              </button>

              <div id="user-upload-progress-wrap" class="upload-progress-card hidden">
                <div style="display:flex; justify-content:space-between; font-weight:700; font-size:0.9rem;">
                  <span id="upload-status-text">Uploading video...</span>
                  <span id="upload-percent-text">0%</span>
                </div>
                <div class="progress-track">
                  <div id="upload-progress-fill" class="progress-fill"></div>
                </div>
                <div id="upload-size-text" class="muted-text"></div>
              </div>

              <div id="upload-complete-banner" class="upload-complete-banner hidden">
                <span class="tick-circle">&#10003;</span>
                <span>Upload Completed!</span>
              </div>
            </div>
          ` : `
            <div class="instructions-box" style="border-left-color:var(--red-600); background:var(--red-100); color:#7f1d1d;">
              The upload deadline has passed. Upload and edit options are disabled — you may only play your uploaded video below.
            </div>
          `}

          ${hasVideo ? `
            <div style="margin-top:24px;">
              <h3 style="margin:0 0 10px; color:var(--indigo-950);">Your Uploaded Video</h3>
              <p class="muted-text" style="margin:0 0 12px;">
                File: ${escapeHtml(data.video.originalName)} (${formatBytes(data.video.size)}) &bull; Uploaded ${escapeHtml(formatDateTime(data.video.uploadedAt))}
              </p>
              <video class="video-player" controls preload="metadata" controlsList="nodownload">
                <source src="${escapeHtml(data.video.url)}" />
                Your browser does not support video playback.
              </video>
            </div>
          ` : (isExpired ? `<p class="muted-text" style="margin-top:16px;">No video was uploaded before the deadline.</p>` : '')}
        </div>
      `;

      if (!isExpired) {
        const fileInput = $('user-video-input');
        const pickBtn = $('user-video-pick-btn');
        pickBtn.addEventListener('click', () => fileInput.click());

        fileInput.addEventListener('change', () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          uploadUserVideoWithProgress(file);
        });
      }
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function uploadUserVideoWithProgress(file) {
    const wrap = $('user-upload-progress-wrap');
    const fill = $('upload-progress-fill');
    const pctText = $('upload-percent-text');
    const statusText = $('upload-status-text');
    const sizeText = $('upload-size-text');
    const completeBanner = $('upload-complete-banner');
    const pickBtn = $('user-video-pick-btn');

    wrap.classList.remove('hidden');
    completeBanner.classList.add('hidden');
    pickBtn.disabled = true;
    fill.style.width = '0%';
    pctText.textContent = '0%';
    statusText.textContent = `Uploading ${file.name}...`;

    try {
      await fb.uploadUserVideo(state.user.id, file, (pct, transferred, total) => {
        fill.style.width = `${pct}%`;
        pctText.textContent = `${pct}%`;
        sizeText.textContent = `${formatBytes(transferred)} / ${formatBytes(total)}`;
        if (pct === 100) {
          statusText.textContent = 'Finalizing upload...';
        }
      });

      fill.style.width = '100%';
      pctText.textContent = '100%';
      statusText.textContent = 'Done!';
      completeBanner.classList.remove('hidden');
      toast('Video upload completed!', 'success');
      setTimeout(() => renderUserVideoPage(), 1100);
    } catch (err) {
      wrap.classList.add('hidden');
      toast(err.message, 'error');
    } finally {
      pickBtn.disabled = false;
    }
  }

  // ==================== ADMIN: QUIZ PAGE (SECTIONS, SHUFFLE & IN-PLACE UPDATES) ====================
  function fisherYatesShuffle(arr) {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function formatDurationCompact(totalSeconds) {
    const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
    if (s < 60) return `${s}s`;
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    if (mins < 60) return secs ? `${mins}m ${secs}s` : `${mins}m`;
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return remMins ? `${hrs}h ${remMins}m` : `${hrs}h`;
  }

  function getCanonicalAdminQuestions() {
    const quiz = state.adminQuizData?.quiz || {};
    return fb.sortQuestionsBySectionOrder(quiz.questions || [], quiz.sections || []);
  }

  function getQuestionNumberById(canonicalQuestions, qId) {
    const idx = canonicalQuestions.findIndex((q) => q.id === qId);
    return idx >= 0 ? idx + 1 : null;
  }

  function parseCustomOrderInput(rawText, totalCount) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) {
      return {
        valid: false,
        empty: true,
        message: 'Enter question numbers separated by commas (e.g. 1,2,3,4 or 10,11,12,13).'
      };
    }
    if (totalCount <= 0) {
      return { valid: false, message: 'Add questions before setting a custom order.' };
    }

    const tokens = trimmed.split(/[\s,;]+/).filter(Boolean);
    const specified = [];
    const seen = new Set();

    for (const tok of tokens) {
      if (!/^\d+$/.test(tok)) {
        return { valid: false, message: `"${tok}" is not a valid question number. Use numbers like 1,2,3,4.` };
      }
      const num = Number(tok);
      if (num < 1 || num > totalCount) {
        return { valid: false, message: `Question #${num} is out of range. Please use numbers from 1 to ${totalCount}.` };
      }
      if (seen.has(num)) {
        return { valid: false, message: `Duplicate question number #${num}. Each number can appear only once.` };
      }
      seen.add(num);
      specified.push(num);
    }

    const remaining = [];
    for (let n = 1; n <= totalCount; n += 1) {
      if (!seen.has(n)) remaining.push(n);
    }

    return {
      valid: true,
      specified,
      remaining,
      fullNumbers: [...specified, ...remaining],
      autoCompletedCount: remaining.length,
      message: remaining.length > 0
        ? `First ${specified.length} question(s) set in your order; remaining ${remaining.length} follow automatically. Users always see them numbered 1 to ${totalCount}.`
        : `All ${totalCount} questions ordered! Users will see them numbered cleanly from 1 to ${totalCount}.`
    };
  }

  function renderOrderPreviewChips(questionIds, canonicalQuestions, isUserCustom = false) {
    if (!questionIds.length) return '';
    return questionIds.map((qid, posIdx) => {
      const origNum = getQuestionNumberById(canonicalQuestions, qid);
      const q = canonicalQuestions.find((x) => x.id === qid);
      if (!q || !origNum) return '';
      const secShort = q.sectionName || 'General';
      return `
        <span class="quiz-order-chip ${isUserCustom ? 'is-user-custom' : ''}" title="User sees Q${posIdx + 1}: ${escapeHtml(q.text)}">
          <span class="pos-tag">Q${posIdx + 1}</span>
          <span>&larr;</span>
          <span class="orig-tag">#${origNum}</span>
          <span>${escapeHtml(secShort)}</span>
        </span>
      `;
    }).join('');
  }

  async function renderAdminQuizPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading quiz setup, sections, and scores...</div>`;
    try {
      state.adminQuizData = await fb.getAdminQuizData();
      state.adminQuizData.quiz.questions = getCanonicalAdminQuestions();
      state.editingQuestionId = null;
      state.adminSectionFilter = 'all';
      drawAdminQuizPage();
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  function recalcAdminQuizMaxScore() {
    const questions = getCanonicalAdminQuestions();
    state.adminQuizData.quiz.questions = questions;
    const max = questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
    state.adminQuizData.quiz.maxScore = max;
    const badge = $('admin-quiz-max-badge');
    if (badge) badge.textContent = `Max Score: ${max} pts`;
    renderAdminQuizKpis();
  }

  function renderAdminQuizKpis() {
    const host = $('admin-quiz-kpi-container');
    if (!host || !state.adminQuizData) return;
    const quiz = state.adminQuizData.quiz;
    const questions = quiz.questions || [];
    const sections = quiz.sections || [];
    const submissions = state.adminQuizData.submissions || [];
    const shuffle = quiz.shuffle || {};
    const customUserCount = Object.keys(shuffle.userOrders || {}).length;
    const totalTime = questions.reduce((sum, q) => sum + (Number(q.timeLimit) || 30), 0);
    const publishedCount = submissions.filter((s) => s.published).length;

    host.innerHTML = `
      <div class="quiz-admin-kpi-grid">
        <div class="quiz-kpi-card">
          <span class="quiz-kpi-label">Sections</span>
          <span class="quiz-kpi-value">${sections.length}</span>
          <span class="quiz-kpi-sub">${sections.length ? 'Organized topics' : 'Add sections below'}</span>
        </div>
        <div class="quiz-kpi-card">
          <span class="quiz-kpi-label">Questions</span>
          <span class="quiz-kpi-value">${questions.length}</span>
          <span class="quiz-kpi-sub">${formatDurationCompact(totalTime)} total time</span>
        </div>
        <div class="quiz-kpi-card accent-gold">
          <span class="quiz-kpi-label">Total Marks</span>
          <span class="quiz-kpi-value">${quiz.maxScore || 0}</span>
          <span class="quiz-kpi-sub">Maximum score</span>
        </div>
        <div class="quiz-kpi-card">
          <span class="quiz-kpi-label">Shuffled Users</span>
          <span class="quiz-kpi-value">${customUserCount}</span>
          <span class="quiz-kpi-sub">${shuffle.globalMixedOrder?.length ? 'Global mix active' : 'Default section order'}</span>
        </div>
        <div class="quiz-kpi-card accent-green">
          <span class="quiz-kpi-label">Submissions</span>
          <span class="quiz-kpi-value">${submissions.length}</span>
          <span class="quiz-kpi-sub">${publishedCount} published</span>
        </div>
      </div>
    `;
  }

  function drawAdminQuizPage() {
    const main = $('main-content');
    const { quiz } = state.adminQuizData;

    main.innerHTML = `
      <!-- KPI Overview -->
      <div id="admin-quiz-kpi-container"></div>

      <!-- 1. Quiz Schedule & Instructions -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Quiz Schedule &amp; Instructions</h2>
            <p class="modal-sub">Participants can attend the quiz only once between the starting and ending date &amp; time.</p>
          </div>
          <span id="admin-quiz-max-badge" class="badge badge-indigo">Max Score: ${quiz.maxScore} pts</span>
        </div>
        <form id="quiz-config-form">
          <div class="form-group">
            <label for="qc-instructions">Quiz Instructions</label>
            <textarea id="qc-instructions" rows="4" placeholder="Enter instructions shown to participants before starting...">${escapeHtml(quiz.instructions || '')}</textarea>
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label for="qc-start">Starting Date &amp; Time</label>
              <input type="datetime-local" id="qc-start" value="${escapeHtml(toLocalInputValue(quiz.startTime))}" />
            </div>
            <div class="form-group">
              <label for="qc-end">Ending Date &amp; Time</label>
              <input type="datetime-local" id="qc-end" value="${escapeHtml(toLocalInputValue(quiz.endTime))}" />
            </div>
          </div>
          <button type="submit" id="qc-save-btn" class="btn btn-primary">Save Instructions &amp; Schedule</button>
        </form>
      </div>

      <!-- 2. Quiz Sections / Sessions Manager -->
      <div class="card" id="admin-sections-card"></div>

      <!-- 3. Question Builder & Grouped Questions List -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title" id="qb-heading">Add Quiz Question</h2>
            <p class="modal-sub">Choose a section so each participant clearly sees the section name at the top of every question.</p>
          </div>
          <button type="button" id="qb-cancel-edit" class="btn btn-ghost btn-sm hidden">Cancel Edit</button>
        </div>
        <form id="question-builder-form">
          <div class="form-grid">
            <div class="form-group">
              <label for="qb-section">Section / Session</label>
              <div class="qb-section-picker-row">
                <select id="qb-section"></select>
                <button type="button" id="qb-quick-add-section-btn" class="btn btn-outline btn-sm">+ New</button>
              </div>
            </div>
            <div class="form-group">
              <label for="qb-type">Question Type</label>
              <select id="qb-type">
                <option value="optional">Optional (Multiple Choice)</option>
                <option value="descriptive">Descriptive (Written Answer)</option>
              </select>
            </div>
            <div class="form-group two-col-mini full-span">
            <div class="form-group">
              <label>Text Alignment (R / L)</label>
              <div class="qb-align-toggle" role="group" aria-label="Question text alignment">
                <button type="button" id="qb-align-left-btn" class="qb-align-btn active" data-align-val="left" aria-pressed="true" title="Left Aligned (English / Malayalam)">
                  <span class="qb-align-chip-letter">L</span> Left
                </button>
                <button type="button" id="qb-align-right-btn" class="qb-align-btn" data-align-val="right" aria-pressed="false" title="Right Aligned (Arabic / RTL)">
                  <span class="qb-align-chip-letter">R</span> Right
                </button>
              </div>
            </div>
            <div class="form-group two-col-mini">
              <div>
                <label for="qb-points">Custom Mark (Points)</label>
                <input type="number" id="qb-points" min="0.5" step="0.5" value="2" required />
              </div>
              <div>
                <label for="qb-time">Time (Seconds)</label>
                <input type="number" id="qb-time" min="5" value="30" required />
              </div>
            </div>
            <div class="form-group full-span">
              <label for="qb-text">Question *</label>
              <textarea id="qb-text" rows="2" placeholder="Enter your question here..." required></textarea>
              <label for="qb-text">Question * <span class="muted-text" style="font-weight:500;">(Supports English, Arabic &amp; Malayalam)</span></label>
              <textarea id="qb-text" class="quiz-text-ltr" dir="ltr" rows="3" placeholder="Enter your question in English, Arabic, or Malayalam..." required></textarea>
            </div>
          </div>

          <div id="qb-options-section">
            <label style="display:block; font-size:0.86rem; font-weight:600; color:var(--slate-700); margin-bottom:8px;">
              Options (tick the correct answer)
            </label>
            <div id="qb-options-list"></div>
            <button type="button" id="qb-add-option-btn" class="btn btn-outline btn-sm" style="margin-top:4px;">+ Add Option</button>
          </div>

          <div id="qb-descriptive-note" class="instructions-box hidden" style="margin-bottom:14px;">
            Descriptive question: Participant writes their answer. Admin reads the answer and awards up to the custom mark after submission.
          </div>

          <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-top:16px;">
            <label style="display:flex; align-items:center; gap:8px; font-weight:600; cursor:pointer;">
              <input type="checkbox" id="qb-required" checked />
              Mark this question as Required
            </label>
            <button type="submit" id="qb-submit-btn" class="btn btn-primary">Add Question</button>
          </div>
        </form>

        <hr style="border:none; border-top:1px solid var(--slate-200); margin:24px 0;" />

        <div id="admin-questions-list-container"></div>

        <!-- Shuffle Button at Bottom of Quiz Questions -->
        <div id="admin-shuffle-launcher-container"></div>
      </div>

      <!-- 4. Participant Scores & Grading -->
      <div class="card" id="admin-submissions-container"></div>
    `;

    $('quiz-config-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = $('qc-save-btn');
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      try {
        const cfg = {
          instructions: $('qc-instructions').value,
          startTime: fromLocalInputValue($('qc-start').value),
          endTime: fromLocalInputValue($('qc-end').value)
        };
        await fb.saveQuizConfig(cfg);
        state.adminQuizData.quiz.instructions = cfg.instructions;
        state.adminQuizData.quiz.startTime = cfg.startTime;
        state.adminQuizData.quiz.endTime = cfg.endTime;
        toast('Quiz instructions & schedule saved!', 'success');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Instructions & Schedule';
      }
    });

    renderAdminQuizKpis();
    renderAdminSectionsCard();
    setupQuestionBuilderInPlace();
    renderBuilderSectionOptions();
    renderAdminQuestionsList();
    renderAdminShuffleSection();
    renderAdminSubmissionsTable();
  }

  function renderBuilderSectionOptions(preferredSectionId = undefined) {
    const sel = $('qb-section');
    if (!sel) return;
    const prev = preferredSectionId !== undefined ? preferredSectionId : sel.value;
    const sections = state.adminQuizData?.quiz?.sections || [];

    sel.innerHTML = [
      `<option value="">General (No Section)</option>`,
      ...sections.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`)
    ].join('');

    if (prev && sections.some((s) => s.id === prev)) {
      sel.value = prev;
    } else if (!state.editingQuestionId && sections.length > 0 && preferredSectionId === undefined && !prev) {
      sel.value = '';
    } else {
      sel.value = '';
    }
  }

  async function addQuizSectionByName(rawName, selectAfter = false) {
    const name = String(rawName || '').trim();
    if (!name) {
      toast('Please enter a section name.', 'warning');
      return null;
    }
    const sections = [...(state.adminQuizData.quiz.sections || [])];
    if (sections.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      toast(`Section "${name}" already exists.`, 'warning');
      return null;
    }
    const newSec = {
      id: `sec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      order: sections.length
    };
    sections.push(newSec);
    const saved = await fb.saveQuizSections(sections);
    state.adminQuizData.quiz.sections = saved;
    state.adminQuizData.quiz.questions = getCanonicalAdminQuestions();
    renderAdminSectionsCard();
    renderBuilderSectionOptions(selectAfter ? newSec.id : undefined);
    renderAdminQuestionsList();
    renderAdminShuffleSection();
    renderAdminQuizKpis();
    toast(`Section "${name}" added!`, 'success');
    return newSec;
  }

  function renderAdminSectionsCard() {
    const card = $('admin-sections-card');
    if (!card || !state.adminQuizData) return;
    const sections = state.adminQuizData.quiz.sections || [];
    const questions = state.adminQuizData.quiz.questions || [];

    card.innerHTML = `
      <div class="card-header">
        <div>
          <h2 class="card-title">Quiz Sections / Sessions (${sections.length})</h2>
          <p class="modal-sub">Create topic sections like Addition, Subtraction, Multiplication, Division, then add questions under each section.</p>
        </div>
      </div>

      <form id="add-section-form" class="quiz-section-add-row">
        <input type="text" id="new-section-name" placeholder="Enter section name (e.g. Addition, Subtraction, Multiplication, Division)" maxlength="80" required />
        <button type="submit" id="add-section-btn" class="btn btn-primary">+ Add Section</button>
      </form>

      ${sections.length === 0 ? `
        <div class="instructions-box" style="margin-bottom:0;">
          No sections created yet. Add your first section above (e.g., <strong>Addition</strong>) to organize your quiz cleanly. Unsectioned questions appear under <strong>General</strong>.
        </div>
      ` : `
        <div class="quiz-sections-chips-grid">
          ${sections.map((sec, idx) => {
            const secQs = questions.filter((q) => q.sectionId === sec.id);
            const secPts = secQs.reduce((s, q) => s + (Number(q.points) || 0), 0);
            return `
              <div class="quiz-sec-manage-card">
                <div class="quiz-sec-manage-top">
                  <span class="quiz-sec-name-pill">
                    <span class="quiz-sec-dot"></span>
                    ${escapeHtml(sec.name)}
                  </span>
                  <span class="badge badge-indigo">#${idx + 1}</span>
                </div>
                <div class="quiz-sec-meta">
                  <span class="badge badge-green">${secQs.length} Question${secQs.length === 1 ? '' : 's'}</span>
                  <span class="badge badge-amber">${secPts} Mark${secPts === 1 ? '' : 's'}</span>
                </div>
                <div class="quiz-sec-actions">
                  <button type="button" class="quiz-mini-icon-btn" data-sec-addq="${escapeHtml(sec.id)}" title="Add question in this section">+ Q</button>
                  <button type="button" class="quiz-mini-icon-btn" data-sec-up="${idx}" ${idx === 0 ? 'disabled' : ''} title="Move section up">&uarr;</button>
                  <button type="button" class="quiz-mini-icon-btn" data-sec-down="${idx}" ${idx === sections.length - 1 ? 'disabled' : ''} title="Move section down">&darr;</button>
                  <button type="button" class="quiz-mini-icon-btn" data-sec-rename="${escapeHtml(sec.id)}" title="Rename section">Edit</button>
                  <button type="button" class="quiz-mini-icon-btn danger" data-sec-del="${escapeHtml(sec.id)}" title="Delete section">&times;</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    `;

    $('add-section-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = $('new-section-name');
      const btn = $('add-section-btn');
      btn.disabled = true;
      try {
        const added = await addQuizSectionByName(inp.value, false);
        if (added) inp.value = '';
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    card.querySelectorAll('[data-sec-addq]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = btn.getAttribute('data-sec-addq');
        resetQuestionBuilderForm();
        renderBuilderSectionOptions(sid);
        $('question-builder-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('qb-text').focus();
      });
    });

    card.querySelectorAll('[data-sec-up], [data-sec-down]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const isUp = btn.hasAttribute('data-sec-up');
        const idx = Number(btn.getAttribute(isUp ? 'data-sec-up' : 'data-sec-down'));
        const swapIdx = isUp ? idx - 1 : idx + 1;
        const arr = [...(state.adminQuizData.quiz.sections || [])];
        if (swapIdx < 0 || swapIdx >= arr.length) return;
        [arr[idx], arr[swapIdx]] = [arr[swapIdx], arr[idx]];
        try {
          const saved = await fb.saveQuizSections(arr);
          state.adminQuizData.quiz.sections = saved;
          state.adminQuizData.quiz.questions = getCanonicalAdminQuestions();
          renderAdminSectionsCard();
          renderBuilderSectionOptions();
          renderAdminQuestionsList();
          renderAdminShuffleSection();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    card.querySelectorAll('[data-sec-rename]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sid = btn.getAttribute('data-sec-rename');
        const sections = [...(state.adminQuizData.quiz.sections || [])];
        const target = sections.find((s) => s.id === sid);
        if (!target) return;
        const nextName = prompt('Enter new section name:', target.name);
        if (nextName === null) return;
        const clean = nextName.trim();
        if (!clean) {
          toast('Section name cannot be empty.', 'warning');
          return;
        }
        if (sections.some((s) => s.id !== sid && s.name.toLowerCase() === clean.toLowerCase())) {
          toast(`Section "${clean}" already exists.`, 'warning');
          return;
        }
        target.name = clean;
        try {
          const saved = await fb.saveQuizSections(sections);
          state.adminQuizData.quiz.sections = saved;
          state.adminQuizData.quiz.questions = getCanonicalAdminQuestions();
          renderAdminSectionsCard();
          renderBuilderSectionOptions();
          renderAdminQuestionsList();
          renderAdminShuffleSection();
          toast('Section renamed!', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    card.querySelectorAll('[data-sec-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sid = btn.getAttribute('data-sec-del');
        const target = (state.adminQuizData.quiz.sections || []).find((s) => s.id === sid);
        if (!target) return;
        const affected = (state.adminQuizData.quiz.questions || []).filter((q) => q.sectionId === sid);
        const msg = affected.length
          ? `Delete section "${target.name}"? Its ${affected.length} question(s) will move to "General".`
          : `Delete section "${target.name}"?`;
        if (!confirm(msg)) return;
        try {
          const nextSections = (state.adminQuizData.quiz.sections || []).filter((s) => s.id !== sid);
          const saved = await fb.saveQuizSections(nextSections);
          if (affected.length) {
            await Promise.all(
              affected.map((q) =>
                fb.saveQuizQuestion(q.id, {
                  type: q.type,
                  text: q.text,
                  points: q.points,
                  timeLimit: q.timeLimit,
                  required: q.required,
                  options: q.options || [],
                  correctOptionIndex: q.correctOptionIndex,
                  align: q.align === 'right' ? 'right' : 'left',
                  sectionId: '',
                  sectionName: 'General'
                })
              )
            );
          }
          state.adminQuizData.quiz.sections = saved;
          state.adminQuizData.quiz.questions = (state.adminQuizData.quiz.questions || []).map((q) =>
            q.sectionId === sid ? { ...q, sectionId: '', sectionName: 'General' } : q
          );
          state.adminQuizData.quiz.questions = getCanonicalAdminQuestions();
          if (state.adminSectionFilter === sid) state.adminSectionFilter = 'all';
          renderAdminSectionsCard();
          renderBuilderSectionOptions();
          renderAdminQuestionsList();
          renderAdminShuffleSection();
          renderAdminQuizKpis();
          toast(`Section "${target.name}" deleted.`, 'info');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  let qbOptionsState = ['', '', '', ''];
  let qbCorrectIdxState = 0;
  let qbAlignState = 'left';

  function applyBuilderAlignPreview() {
    const isRtl = qbAlignState === 'right';
    const leftBtn = $('qb-align-left-btn');
    const rightBtn = $('qb-align-right-btn');
    if (leftBtn) {
      leftBtn.classList.toggle('active', !isRtl);
      leftBtn.setAttribute('aria-pressed', !isRtl ? 'true' : 'false');
    }
    if (rightBtn) {
      rightBtn.classList.toggle('active', isRtl);
      rightBtn.setAttribute('aria-pressed', isRtl ? 'true' : 'false');
    }
    const ta = $('qb-text');
    if (ta) {
      ta.setAttribute('dir', isRtl ? 'rtl' : 'ltr');
      ta.classList.toggle('quiz-text-rtl', isRtl);
      ta.classList.toggle('quiz-text-ltr', !isRtl);
    }
    document.querySelectorAll('#qb-options-list input[type="text"]').forEach((inp) => {
      inp.setAttribute('dir', isRtl ? 'rtl' : 'ltr');
      inp.classList.toggle('quiz-text-rtl', isRtl);
      inp.classList.toggle('quiz-text-ltr', !isRtl);
    });
  }

  function renderBuilderOptionsRows() {
    const optList = $('qb-options-list');
    if (!optList) return;
    const isRtl = qbAlignState === 'right';
    optList.innerHTML = qbOptionsState.map((val, i) => `
      <div class="option-row-builder">
        <input type="radio" name="qb-correct" value="${i}" ${i === qbCorrectIdxState ? 'checked' : ''} title="Tick as correct answer" />
        <input type="text" class="inline-input" data-opt-idx="${i}" placeholder="Option ${i + 1}" value="${escapeHtml(val)}" />
        <input type="text" class="inline-input ${isRtl ? 'quiz-text-rtl' : 'quiz-text-ltr'}" dir="${isRtl ? 'rtl' : 'ltr'}" data-opt-idx="${i}" placeholder="Option ${i + 1}" value="${escapeHtml(val)}" />
        ${qbOptionsState.length > 2 ? `<button type="button" class="btn btn-danger btn-sm" data-rm-opt="${i}">&times;</button>` : ''}
      </div>
    `).join('');

    optList.querySelectorAll('input[name="qb-correct"]').forEach((r) => {
      r.addEventListener('change', () => { qbCorrectIdxState = Number(r.value); });
    });
    optList.querySelectorAll('[data-opt-idx]').forEach((inp) => {
      inp.addEventListener('input', () => {
        qbOptionsState[Number(inp.getAttribute('data-opt-idx'))] = inp.value;
      });
    });
    optList.querySelectorAll('[data-rm-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-rm-opt'));
        qbOptionsState.splice(idx, 1);
        if (qbCorrectIdxState >= qbOptionsState.length) qbCorrectIdxState = 0;
        renderBuilderOptionsRows();
      });
    });
  }

  function resetQuestionBuilderForm() {
    state.editingQuestionId = null;
    $('qb-heading').textContent = 'Add Quiz Question';
    $('qb-submit-btn').textContent = 'Add Question';
    $('qb-cancel-edit').classList.add('hidden');
    $('qb-type').value = 'optional';
    $('qb-points').value = '2';
    $('qb-time').value = '30';
    $('qb-text').value = '';
    $('qb-required').checked = true;
    qbOptionsState = ['', '', '', ''];
    qbCorrectIdxState = 0;
    qbAlignState = 'left';
    $('qb-options-section').classList.remove('hidden');
    $('qb-descriptive-note').classList.add('hidden');
    renderBuilderOptionsRows();
    applyBuilderAlignPreview();
  }

  function loadQuestionIntoBuilder(q) {
    state.editingQuestionId = q.id;
    $('qb-heading').textContent = 'Edit Question';
    $('qb-submit-btn').textContent = 'Update Question';
    $('qb-cancel-edit').classList.remove('hidden');
    renderBuilderSectionOptions(q.sectionId || '');
    $('qb-type').value = q.type;
    $('qb-points').value = q.points;
    $('qb-time').value = q.timeLimit;
    $('qb-text').value = q.text;
    $('qb-required').checked = Boolean(q.required);
    qbAlignState = q.align === 'right' ? 'right' : 'left';

    const isOpt = q.type === 'optional';
    $('qb-options-section').classList.toggle('hidden', !isOpt);
    $('qb-descriptive-note').classList.toggle('hidden', isOpt);
    qbOptionsState = isOpt && Array.isArray(q.options) && q.options.length >= 2 ? [...q.options] : ['', '', '', ''];
    qbCorrectIdxState = isOpt && Number.isInteger(q.correctOptionIndex) ? q.correctOptionIndex : 0;
    renderBuilderOptionsRows();
    applyBuilderAlignPreview();
    $('question-builder-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function setupQuestionBuilderInPlace() {
    const typeSel = $('qb-type');
    qbOptionsState = ['', '', '', ''];
    qbCorrectIdxState = 0;
    qbAlignState = 'left';

    typeSel.addEventListener('change', () => {
      const isOpt = typeSel.value === 'optional';
      $('qb-options-section').classList.toggle('hidden', !isOpt);
      $('qb-descriptive-note').classList.toggle('hidden', isOpt);
    });

    ['qb-align-left-btn', 'qb-align-right-btn'].forEach((btnId) => {
      const btn = $(btnId);
      if (btn) {
        btn.addEventListener('click', () => {
          qbAlignState = btn.getAttribute('data-align-val') === 'right' ? 'right' : 'left';
          applyBuilderAlignPreview();
        });
      }
    });

    $('qb-quick-add-section-btn').addEventListener('click', async () => {
      const name = prompt('Enter new section name (e.g. Addition, Division):');
      if (name === null) return;
      try {
        await addQuizSectionByName(name, true);
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('qb-add-option-btn').addEventListener('click', () => {
      qbOptionsState.push('');
      renderBuilderOptionsRows();
    });

    $('qb-cancel-edit').addEventListener('click', resetQuestionBuilderForm);

    renderBuilderOptionsRows();
    applyBuilderAlignPreview();

    $('question-builder-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = $('qb-submit-btn');
      const wasEditing = Boolean(state.editingQuestionId);
      submitBtn.disabled = true;
      submitBtn.textContent = wasEditing ? 'Updating...' : 'Adding...';

      const selectedSectionId = $('qb-section').value || '';
      const matchedSection = (state.adminQuizData.quiz.sections || []).find((s) => s.id === selectedSectionId);

      const payload = {
        sectionId: matchedSection ? matchedSection.id : '',
        sectionName: matchedSection ? matchedSection.name : 'General',
        type: typeSel.value,
        align: qbAlignState,
        text: $('qb-text').value.trim(),
        points: Number($('qb-points').value),
        timeLimit: Number($('qb-time').value),
        required: $('qb-required').checked,
        options: qbOptionsState,
        correctOptionIndex: qbCorrectIdxState
      };

      try {
        const savedQ = await fb.saveQuizQuestion(state.editingQuestionId, payload);
        if (wasEditing) {
          const idx = state.adminQuizData.quiz.questions.findIndex((x) => x.id === savedQ.id);
          if (idx > -1) state.adminQuizData.quiz.questions[idx] = { ...state.adminQuizData.quiz.questions[idx], ...savedQ };
          toast('Question updated!', 'success');
        } else {
          state.adminQuizData.quiz.questions.push(savedQ);
          toast(`Question added to ${payload.sectionName}!`, 'success');
        }
        state.adminQuizData.quiz.questions = getCanonicalAdminQuestions();
        recalcAdminQuizMaxScore();
        resetQuestionBuilderForm();
        // Keep the section selected when adding multiple questions in the same section
        if (!wasEditing) renderBuilderSectionOptions(payload.sectionId);
        renderAdminSectionsCard();
        renderAdminQuestionsList();
        renderAdminShuffleSection();
      } catch (err) {
        toast(err.message, 'error');
        submitBtn.textContent = wasEditing ? 'Update Question' : 'Add Question';
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  function renderAdminQuestionsList() {
    const container = $('admin-questions-list-container');
    if (!container) return;
    const questions = getCanonicalAdminQuestions();
    const sections = state.adminQuizData.quiz.sections || [];
    const globalNumberMap = new Map(questions.map((q, i) => [q.id, i + 1]));

    const generalQs = questions.filter((q) => !q.sectionId);
    const groups = sections.map((sec) => ({
      id: sec.id,
      name: sec.name,
      questions: questions.filter((q) => q.sectionId === sec.id)
    }));
    if (generalQs.length > 0 || sections.length === 0) {
      groups.push({ id: '__general__', name: 'General', questions: generalQs });
    }

    const activeFilter = state.adminSectionFilter || 'all';
    const visibleGroups = activeFilter === 'all'
      ? groups
      : groups.filter((g) => g.id === activeFilter);

    container.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:12px;">
        <div>
          <h3 style="margin:0; color:var(--indigo-950);">Questions List (${questions.length})</h3>
          <p class="modal-sub" style="margin:3px 0 0;">Gold badges (<strong>#1, #2, #3...</strong>) are the reference numbers used when entering custom per-user shuffle orders below.</p>
        </div>
      </div>

      ${questions.length > 0 && groups.length > 1 ? `
        <div class="quiz-filter-bar">
          <button type="button" class="quiz-filter-pill ${activeFilter === 'all' ? 'active' : ''}" data-qfilter="all">
            All Sections (${questions.length})
          </button>
          ${groups.map((g) => `
            <button type="button" class="quiz-filter-pill ${activeFilter === g.id ? 'active' : ''}" data-qfilter="${escapeHtml(g.id)}">
              ${escapeHtml(g.name)} (${g.questions.length})
            </button>
          `).join('')}
        </div>
      ` : ''}

      ${questions.length === 0 ? `<p class="muted-text">No questions added yet. Add a section above and create your first question!</p>` : visibleGroups.map((g) => {
        if (g.questions.length === 0 && activeFilter === 'all' && sections.length > 0 && g.id !== '__general__') {
          return `
            <div class="quiz-section-group">
              <div class="quiz-section-group-head">
                <div class="quiz-section-group-title">
                  <span>${escapeHtml(g.name)}</span>
                  <span class="sec-count-badge">0 questions</span>
                </div>
                <button type="button" class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.12); color:#fff; border-color:rgba(255,255,255,0.35);" data-group-addq="${escapeHtml(g.id)}">+ Add Question Here</button>
              </div>
              <div class="quiz-section-group-body">
                <p class="muted-text" style="margin:4px 0;">No questions in this section yet.</p>
              </div>
            </div>
          `;
        }
        if (g.questions.length === 0) return '';
        const secPts = g.questions.reduce((s, q) => s + (Number(q.points) || 0), 0);
        return `
          <div class="quiz-section-group">
            <div class="quiz-section-group-head">
              <div class="quiz-section-group-title">
                <span>${escapeHtml(g.name)}</span>
                <span class="sec-count-badge">${g.questions.length} Q &bull; ${secPts} pts</span>
              </div>
              ${g.id !== '__general__' ? `<button type="button" class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.12); color:#fff; border-color:rgba(255,255,255,0.35);" data-group-addq="${escapeHtml(g.id)}">+ Add Question Here</button>` : ''}
            </div>
            <div class="quiz-section-group-body">
              ${g.questions.map((q) => {
                const gNum = globalNumberMap.get(q.id);
                const isRtl = q.align === 'right';
                return `
                  <div class="question-card-admin">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap;">
                      <div style="flex:1; min-width:220px;">
                        <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
                          <span class="q-global-num-badge">#${gNum}</span>
                          <span class="q-sec-tag-badge">${escapeHtml(q.sectionName || 'General')}</span>
                          <span class="q-align-badge ${isRtl ? 'is-rtl' : 'is-ltr'}" title="${isRtl ? 'Right aligned (RTL)' : 'Left aligned (LTR)'}">${isRtl ? 'R • Right' : 'L • Left'}</span>
                          <span class="badge ${q.type === 'optional' ? 'badge-green' : 'badge-amber'}">${q.type === 'optional' ? 'Optional' : 'Descriptive'}</span>
                          <span class="badge badge-indigo">${q.points} Mark(s) &bull; ${q.timeLimit}s</span>
                          ${q.required ? `<span class="badge badge-red">Required</span>` : ''}
                        </div>
                        <p style="margin:10px 0 4px; font-weight:700; color:var(--slate-900); line-height:1.45;">${escapeHtml(q.text)}</p>
                        <p class="${isRtl ? 'quiz-text-rtl' : 'quiz-text-ltr'}" dir="${isRtl ? 'rtl' : 'ltr'}" style="margin:10px 0 4px; font-weight:700; color:var(--slate-900);">${escapeHtml(q.text)}</p>
                      </div>
                      <div style="display:flex; gap:8px;">
                        <button type="button" class="btn btn-outline btn-sm" data-edit-q="${escapeHtml(q.id)}">Edit</button>
                        <button type="button" class="btn btn-danger btn-sm" data-del-q="${escapeHtml(q.id)}">Delete</button>
                      </div>
                    </div>
                    ${q.type === 'optional' ? `
                      <ul class="option-list-preview">
                      <ul class="option-list-preview ${isRtl ? 'is-rtl' : ''}" dir="${isRtl ? 'rtl' : 'ltr'}">
                        ${(q.options || []).map((opt, oi) => `
                          <li class="${oi === q.correctOptionIndex ? 'correct-opt' : ''}">
                            ${oi === q.correctOptionIndex ? '&#10003; ' : ''}${escapeHtml(opt)}
                          </li>
                        `).join('')}
                      </ul>
                    ` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }).join('')}
    `;

    container.querySelectorAll('[data-qfilter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.adminSectionFilter = btn.getAttribute('data-qfilter');
        renderAdminQuestionsList();
      });
    });

    container.querySelectorAll('[data-group-addq]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = btn.getAttribute('data-group-addq');
        resetQuestionBuilderForm();
        renderBuilderSectionOptions(sid);
        $('question-builder-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('qb-text').focus();
      });
    });

    container.querySelectorAll('[data-edit-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = questions.find((x) => x.id === btn.getAttribute('data-edit-q'));
        if (q) loadQuestionIntoBuilder(q);
      });
    });

    container.querySelectorAll('[data-del-q]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const qid = btn.getAttribute('data-del-q');
        if (!confirm('Delete this question?')) return;
        await fb.deleteQuizQuestion(qid);
        state.adminQuizData.quiz.questions = state.adminQuizData.quiz.questions.filter((x) => x.id !== qid);
        state.adminQuizData.quiz.questions = getCanonicalAdminQuestions();
        if (state.editingQuestionId === qid) resetQuestionBuilderForm();
        recalcAdminQuizMaxScore();
        renderAdminSectionsCard();
        renderAdminQuestionsList();
        renderAdminShuffleSection();
        toast('Question deleted.', 'info');
      });
    });
  }

  function renderAdminShuffleSection() {
    const container = $('admin-shuffle-launcher-container');
    if (!container || !state.adminQuizData) return;

    const questions = getCanonicalAdminQuestions();
    const users = state.adminQuizData.users || [];
    const submissions = state.adminQuizData.submissions || [];
    const submittedUserIds = new Set(submissions.map((s) => s.userId || s.id));
    const shuffle = state.adminQuizData.quiz.shuffle || { globalMixedOrder: [], userOrders: {} };
    const userOrders = shuffle.userOrders || {};
    const customCount = Object.keys(userOrders).length;
    const hasGlobalMix = Array.isArray(shuffle.globalMixedOrder) && shuffle.globalMixedOrder.length > 0;

    const search = String(state.shuffleUserSearch || '').trim().toLowerCase();
    const filteredUsers = users.filter((u) => {
      if (!search) return true;
      return (
        String(u.name || '').toLowerCase().includes(search) ||
        String(u.registerId || '').toLowerCase().includes(search) ||
        String(u.place || '').toLowerCase().includes(search)
      );
    });

    const selectedUser = users.find((u) => u.id === state.selectedShuffleUserId) || null;
    const selectedOrderEntry = selectedUser ? userOrders[selectedUser.id] : null;
    const selectedDefaultInput = selectedOrderEntry
      ? (selectedOrderEntry.inputText ||
          selectedOrderEntry.questionIds
            .map((qid) => getQuestionNumberById(questions, qid))
            .filter(Boolean)
            .join(','))
      : '';

    container.innerHTML = `
      <div class="quiz-shuffle-launch-card">
        <div class="quiz-shuffle-launch-info">
          <h3>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>
            Shuffle &amp; Per-User Question Order
          </h3>
          <p>
            Shuffle all sections mixed together, or click any user to set a custom order (e.g. <code>10,11,12,13</code>). Every participant always sees their questions numbered cleanly as <strong>1, 2, 3...</strong> with the section name on top.
          </p>
        </div>
        <button type="button" id="toggle-shuffle-drawer-btn" class="btn btn-shuffle-gold">
          ${state.shuffleDrawerOpen ? 'Hide Shuffle Panel &uarr;' : `Shuffle Questions (${customCount} Custom) &darr;`}
        </button>
      </div>

      <div id="quiz-shuffle-drawer" class="quiz-shuffle-drawer ${state.shuffleDrawerOpen ? 'open' : ''}">
        <div class="quiz-shuffle-panel">
          <div class="quiz-shuffle-actions-row">
            <button type="button" id="shuffle-global-mixed-btn" class="btn btn-primary btn-sm" ${questions.length < 2 ? 'disabled' : ''}>
              Shuffle All Sections Mixed (Default)
            </button>
            <button type="button" id="shuffle-each-user-btn" class="btn btn-success btn-sm" ${questions.length < 2 || users.length === 0 ? 'disabled' : ''}>
              Shuffle Each User Separately (Mixed)
            </button>
            <button type="button" id="shuffle-reset-all-btn" class="btn btn-danger btn-sm" ${!hasGlobalMix && customCount === 0 ? 'disabled' : ''}>
              Reset All Orders
            </button>
          </div>

          ${hasGlobalMix ? `
            <div class="quiz-global-order-banner">
              <strong>Default Mixed Order Active Across All Sections</strong> (used for any user without a personal custom order):
              <div class="quiz-order-chip-row">
                ${renderOrderPreviewChips(
                  fb.resolveOrderedQuestions(questions, state.adminQuizData.quiz.sections, { globalMixedOrder: shuffle.globalMixedOrder, userOrders: {} }, null).map((q) => q.id),
                  questions,
                  false
                )}
              </div>
            </div>
          ` : `
            <div class="quiz-global-order-banner">
              <strong>Default Order:</strong> Section Order (<code>#1, #2, #3, ...</code>). Click <em>"Shuffle All Sections Mixed"</em> to randomize across sections, or click any user below to customize their personal order.
            </div>
          `}

          <div class="quiz-shuffle-users-layout">
            <!-- Total Users List -->
            <div class="quiz-users-list-pane">
              <div class="quiz-users-search-wrap">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                  <strong style="font-size:0.84rem; color:var(--indigo-950);">Total Users (${users.length})</strong>
                  <span class="badge badge-indigo">${customCount} Custom</span>
                </div>
                <input type="text" id="shuffle-user-search-input" placeholder="Search user name, Register ID..." value="${escapeHtml(state.shuffleUserSearch || '')}" />
              </div>
              <div class="quiz-users-scroll" id="shuffle-users-scroll-list">
                ${filteredUsers.length === 0 ? `
                  <p class="muted-text" style="padding:14px; text-align:center; margin:0;">No users found.</p>
                ` : filteredUsers.map((u) => {
                  const ord = userOrders[u.id];
                  const isSel = selectedUser && selectedUser.id === u.id;
                  const attempted = submittedUserIds.has(u.id);
                  return `
                    <button type="button" class="quiz-shuffle-user-item ${isSel ? 'selected' : ''}" data-pick-shuffle-user="${escapeHtml(u.id)}">
                      <div style="min-width:0;">
                        <span class="quiz-shuffle-user-name">${escapeHtml(u.name)}</span>
                        <span class="quiz-shuffle-user-sub">${escapeHtml(u.registerId || 'Unassigned')}${u.place ? ` &bull; ${escapeHtml(u.place)}` : ''}</span>
                      </div>
                      <div style="display:flex; flex-direction:column; align-items:flex-end; gap:4px; flex-shrink:0;">
                        ${ord
                          ? `<span class="badge badge-green">${ord.mode === 'random' ? 'Mixed' : 'Custom'}</span>`
                          : `<span class="badge badge-indigo">Default</span>`}
                        ${attempted ? `<span class="badge badge-amber">Attempted</span>` : ''}
                      </div>
                    </button>
                  `;
                }).join('')}
              </div>
            </div>

            <!-- Per-User Order Editor -->
            <div id="shuffle-user-editor-pane">
              ${!selectedUser ? `
                <div class="quiz-user-order-placeholder">
                  <strong style="display:block; color:var(--indigo-950); font-size:1.02rem; margin-bottom:6px;">Select a user from the list</strong>
                  Click any participant on the left to enter their custom question order (for example: <code>1,2,3,4,5</code> or <code>10,11,12,13</code>) or shuffle all sections mixed just for them.
                </div>
              ` : `
                <div class="quiz-user-order-editor">
                  <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap; margin-bottom:8px;">
                    <div>
                      <h4 style="margin:0; color:var(--indigo-950); font-size:1.08rem;">${escapeHtml(selectedUser.name)}</h4>
                      <span class="muted-text" style="font-size:0.82rem;">Register ID: <strong>${escapeHtml(selectedUser.registerId || 'Unassigned')}</strong> &bull; Total Questions: <strong>${questions.length}</strong></span>
                    </div>
                    ${selectedOrderEntry
                      ? `<span class="badge badge-green">${selectedOrderEntry.mode === 'random' ? 'Random Mixed Active' : 'Custom Order Active'}</span>`
                      : `<span class="badge badge-indigo">Using Default Order</span>`}
                  </div>

                  ${submittedUserIds.has(selectedUser.id) ? `
                    <div class="instructions-box" style="margin:10px 0; border-left-color:var(--amber-600); background:var(--amber-100); color:#78350f; padding:10px 12px; font-size:0.82rem;">
                      Note: This participant has already started/submitted the quiz. Order changes only apply if they haven't started yet.
                    </div>
                  ` : ''}

                  <div style="font-size:0.82rem; font-weight:700; color:var(--slate-700); margin-top:10px;">
                    Question Number Reference (#1 to #${questions.length}):
                  </div>
                  <div class="quiz-q-legend-grid">
                    ${questions.length === 0 ? `<span class="muted-text">No questions added yet.</span>` : questions.map((q, idx) => `
                      <span class="quiz-legend-item" title="${escapeHtml(q.text)}">
                        <strong>#${idx + 1}</strong> [${escapeHtml(q.sectionName || 'General')}] ${escapeHtml(q.text)}
                      </span>
                    `).join('')}
                  </div>

                  <label for="user-order-input" style="display:block; font-size:0.86rem; font-weight:700; color:var(--indigo-950); margin-bottom:6px;">
                    Enter Question Order (comma-separated, e.g. <code>1,2,3,4</code> or <code>10,11,12,13</code>)
                  </label>
                  <input
                    type="text"
                    id="user-order-input"
                    class="quiz-order-input-field"
                    placeholder="e.g. 10,11,12,13,1,2,3,4"
                    value="${escapeHtml(selectedDefaultInput)}"
                  />
                  <div id="user-order-validation" class="quiz-order-validation-msg"></div>

                  <div id="user-order-live-preview" class="quiz-order-chip-row" style="margin-top:10px;"></div>

                  <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:16px;">
                    <button type="button" id="save-user-order-btn" class="btn btn-primary btn-sm" ${questions.length === 0 ? 'disabled' : ''}>
                      Save Order for ${escapeHtml(selectedUser.name)}
                    </button>
                    <button type="button" id="random-user-order-btn" class="btn btn-outline btn-sm" ${questions.length < 2 ? 'disabled' : ''}>
                      Random Mixed (This User)
                    </button>
                    <button type="button" id="reverse-user-order-btn" class="btn btn-outline btn-sm" ${questions.length < 2 ? 'disabled' : ''}>
                      Reverse Order
                    </button>
                    <button type="button" id="reset-user-order-btn" class="btn btn-ghost btn-sm" ${!selectedOrderEntry ? 'disabled' : ''}>
                      Reset to Default
                    </button>
                  </div>
                </div>
              `}
            </div>
          </div>
        </div>
      </div>
    `;

    // Toggle dropdown drawer
    $('toggle-shuffle-drawer-btn').addEventListener('click', () => {
      state.shuffleDrawerOpen = !state.shuffleDrawerOpen;
      renderAdminShuffleSection();
      if (state.shuffleDrawerOpen) {
        setTimeout(() => {
          $('quiz-shuffle-drawer')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 60);
      }
    });

    // Global Shuffle All Sections Mixed
    $('shuffle-global-mixed-btn').addEventListener('click', async () => {
      if (questions.length < 2) return;
      const btn = $('shuffle-global-mixed-btn');
      btn.disabled = true;
      try {
        const mixedIds = fisherYatesShuffle(questions.map((q) => q.id));
        const res = await fb.saveGlobalQuizOrder(mixedIds);
        state.adminQuizData.quiz.shuffle = {
          ...(state.adminQuizData.quiz.shuffle || {}),
          globalMixedOrder: res.globalMixedOrder,
          globalMixedAt: res.globalMixedAt
        };
        renderAdminShuffleSection();
        renderAdminQuizKpis();
        toast('All sections shuffled mixed together for the default quiz order!', 'success');
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
      }
    });

    // Shuffle Each User Separately (Mixed across all sections)
    $('shuffle-each-user-btn').addEventListener('click', async () => {
      if (questions.length < 2 || users.length === 0) return;
      if (!confirm(`Generate a unique random mixed question order across ALL sections for every user (${users.length} users)?`)) return;
      const btn = $('shuffle-each-user-btn');
      btn.disabled = true;
      try {
        const qIds = questions.map((q) => q.id);
        const map = {};
        const nowIso = new Date().toISOString();
        for (const u of users) {
          const mixedIds = fisherYatesShuffle(qIds);
          const numText = mixedIds.map((id) => getQuestionNumberById(questions, id)).filter(Boolean).join(',');
          map[u.id] = {
            questionIds: mixedIds,
            mode: 'random',
            inputText: numText,
            updatedAt: nowIso
          };
        }
        await fb.saveAllUserQuizOrders(map);
        state.adminQuizData.quiz.shuffle = {
          ...(state.adminQuizData.quiz.shuffle || {}),
          userOrders: map
        };
        renderAdminShuffleSection();
        renderAdminQuizKpis();
        toast(`Generated unique mixed orders for all ${users.length} users!`, 'success');
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
      }
    });

    // Reset All Orders
    $('shuffle-reset-all-btn').addEventListener('click', async () => {
      if (!confirm('Reset global mixed order and ALL per-user custom orders back to default section order?')) return;
      try {
        const resetState = await fb.resetAllQuizOrders();
        state.adminQuizData.quiz.shuffle = resetState;
        renderAdminShuffleSection();
        renderAdminQuizKpis();
        toast('All quiz question orders reset to default section order.', 'info');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Search users list (preserve focus cleanly)
    const searchInput = $('shuffle-user-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        state.shuffleUserSearch = searchInput.value;
        const pos = searchInput.selectionStart;
        renderAdminShuffleSection();
        const nextInp = $('shuffle-user-search-input');
        if (nextInp) {
          nextInp.focus();
          if (typeof pos === 'number') nextInp.setSelectionRange(pos, pos);
        }
      });
    }

    // Select a user
    container.querySelectorAll('[data-pick-shuffle-user]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedShuffleUserId = btn.getAttribute('data-pick-shuffle-user');
        renderAdminShuffleSection();
      });
    });

    // Per-user order editor bindings
    if (selectedUser) {
      const inp = $('user-order-input');
      const valMsg = $('user-order-validation');
      const preview = $('user-order-live-preview');

      const refreshPreview = () => {
        const parsed = parseCustomOrderInput(inp.value, questions.length);
        if (!parsed.valid) {
          valMsg.className = `quiz-order-validation-msg ${parsed.empty ? '' : 'err'}`;
          valMsg.textContent = parsed.message;
          preview.innerHTML = '';
          return parsed;
        }
        valMsg.className = `quiz-order-validation-msg ${parsed.autoCompletedCount > 0 ? 'warn' : 'ok'}`;
        valMsg.textContent = parsed.message;
        const previewIds = parsed.fullNumbers.map((n) => questions[n - 1]?.id).filter(Boolean);
        preview.innerHTML = renderOrderPreviewChips(previewIds, questions, true);
        return parsed;
      };

      inp.addEventListener('input', refreshPreview);
      refreshPreview();

      $('save-user-order-btn').addEventListener('click', async () => {
        const parsed = refreshPreview();
        if (!parsed.valid) {
          toast(parsed.message, 'error');
          inp.focus();
          return;
        }
        const orderedIds = parsed.fullNumbers.map((n) => questions[n - 1].id);
        const btn = $('save-user-order-btn');
        btn.disabled = true;
        try {
          const savedEntry = await fb.saveUserQuizOrder(selectedUser.id, {
            questionIds: orderedIds,
            mode: 'custom',
            inputText: inp.value.trim()
          });
          if (!state.adminQuizData.quiz.shuffle.userOrders) {
            state.adminQuizData.quiz.shuffle.userOrders = {};
          }
          state.adminQuizData.quiz.shuffle.userOrders[selectedUser.id] = savedEntry;
          renderAdminShuffleSection();
          renderAdminQuizKpis();
          toast(`Custom question order saved for ${selectedUser.name}!`, 'success');
        } catch (err) {
          toast(err.message, 'error');
          btn.disabled = false;
        }
      });

      $('random-user-order-btn').addEventListener('click', () => {
        const nums = fisherYatesShuffle(questions.map((_, i) => i + 1));
        inp.value = nums.join(',');
        refreshPreview();
      });

      $('reverse-user-order-btn').addEventListener('click', () => {
        const nums = questions.map((_, i) => questions.length - i);
        inp.value = nums.join(',');
        refreshPreview();
      });

      $('reset-user-order-btn').addEventListener('click', async () => {
        try {
          await fb.saveUserQuizOrder(selectedUser.id, null);
          if (state.adminQuizData.quiz.shuffle.userOrders) {
            delete state.adminQuizData.quiz.shuffle.userOrders[selectedUser.id];
          }
          renderAdminShuffleSection();
          renderAdminQuizKpis();
          toast(`${selectedUser.name} reset to default question order.`, 'info');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }
  }

  function renderAdminSubmissionsTable() {
    const container = $('admin-submissions-container');
    if (!container) return;
    const submissions = state.adminQuizData.submissions || [];

    container.innerHTML = `
      <div class="card-header">
        <div>
          <h2 class="card-title">Participant Scores (${submissions.length})</h2>
          <p class="modal-sub">Click a participant's name to view their answers (in the order they attended), grade descriptive questions, publish their score, or remove their submission to let them re-attend during the scheduled time.</p>
        </div>
        ${submissions.length > 0 ? `<button type="button" id="publish-all-btn" class="btn btn-success btn-sm">Publish All Scores</button>` : ''}
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Participant Name</th>
              <th>Register ID</th>
              <th>Score</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${submissions.length === 0 ? `<tr><td colspan="5" class="muted-text">No quiz submissions yet.</td></tr>` : submissions.map((sub) => `
              <tr>
                <td>
                  <button type="button" class="clickable-name" data-grade-sub="${escapeHtml(sub.id)}">
                    ${escapeHtml(sub.userName)}
                  </button>
                </td>
                <td>${escapeHtml(sub.registerId)}</td>
                <td><strong>${sub.totalScore} / ${sub.maxScore}</strong></td>
                <td>
                  ${sub.malpractice ? `<span class="badge badge-red" title="${escapeHtml(sub.malpracticeReason)}">Malpractice Auto-Submit</span> ` : ''}
                  ${sub.status === 'in_progress'
                    ? `<span class="badge badge-amber">In Progress</span>`
                    : (sub.published
                        ? `<span class="badge badge-green">Published</span>`
                        : `<span class="badge badge-amber">Not Published</span>`)}
                </td>
                <td style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button type="button" class="btn btn-outline btn-sm" data-grade-sub="${escapeHtml(sub.id)}">View &amp; Grade</button>
                  <button type="button" class="btn ${sub.published ? 'btn-ghost' : 'btn-success'} btn-sm" data-toggle-pub="${escapeHtml(sub.id)}" data-pub-val="${!sub.published}">
                    ${sub.published ? 'Unpublish' : 'Publish'}
                  </button>
                  <button type="button" class="btn btn-danger btn-sm" data-remove-sub="${escapeHtml(sub.id)}" title="Remove submission so participant can attend again during the scheduled time">
                    Remove
                  </button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

    container.querySelectorAll('[data-grade-sub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sub = submissions.find((s) => s.id === btn.getAttribute('data-grade-sub'));
        if (sub) openGradeModal(sub);
      });
    });

    container.querySelectorAll('[data-toggle-pub]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-toggle-pub');
        const published = btn.getAttribute('data-pub-val') === 'true';
        await fb.updateSubmissionGrade(id, { published });
        const target = submissions.find((s) => s.id === id);
        if (target) target.published = published;
        toast(published ? 'Result published to participant!' : 'Result unpublished.', 'success');
        renderAdminSubmissionsTable();
        renderAdminQuizKpis();
      });
    });

    container.querySelectorAll('[data-remove-sub]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-remove-sub');
        const target = submissions.find((s) => s.id === id);
        if (!target) return;
        await handleRemoveQuizSubmission(target, btn);
      });
    });

    const pubAllBtn = $('publish-all-btn');
    if (pubAllBtn) {
      pubAllBtn.addEventListener('click', async () => {
        await fb.publishAllSubmissions(true);
        submissions.forEach((s) => { if (s.status === 'submitted') s.published = true; });
        toast('All submitted scores published!', 'success');
        renderAdminSubmissionsTable();
        renderAdminQuizKpis();
      });
    }
  }

  async function handleRemoveQuizSubmission(sub, triggerBtn = null, closeGradeAfter = false) {
    const confirmed = confirm(
      `Remove quiz submission for "${sub.userName}" (${sub.registerId})?\n\n` +
      `This will delete their answers and score, giving them a chance to attend the quiz once again during the scheduled time.`
    );
    if (!confirmed) return;

    const prevText = triggerBtn ? triggerBtn.textContent : '';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = 'Removing...';
    }

    try {
      await fb.deleteQuizSubmission(sub.id);
      state.adminQuizData.submissions = (state.adminQuizData.submissions || []).filter((s) => s.id !== sub.id);
      if (closeGradeAfter) closeModal('grade-modal');
      renderAdminSubmissionsTable();
      renderAdminQuizKpis();
      renderAdminShuffleSection();
      toast(`Submission removed for ${sub.userName}. They can attend the quiz again during the scheduled time.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = prevText;
      }
    }
  }

  function openGradeModal(sub) {
    $('grade-modal-title').textContent = `${sub.userName} (${sub.registerId})`;
    $('grade-modal-sub').textContent = `Current Total: ${sub.totalScore} / ${sub.maxScore} pts` +
      (sub.malpractice ? ` — Malpractice Flag: ${sub.malpracticeReason}` : '');

    const body = $('grade-modal-body');
    body.innerHTML = (sub.answers || []).map((ans, idx) => {
      const isRtl = ans.align === 'right';
      const alignCls = isRtl ? 'quiz-text-rtl' : 'quiz-text-ltr';
      const dirAttr = isRtl ? 'rtl' : 'ltr';
      let answerHtml = '';
      if (ans.type === 'optional') {
        const chosen = Number.isInteger(ans.selectedOptionIndex) ? ans.options[ans.selectedOptionIndex] : 'No answer';
        const correct = Number.isInteger(ans.correctOptionIndex) ? ans.options[ans.correctOptionIndex] : 'N/A';
        const isCorrect = ans.selectedOptionIndex === ans.correctOptionIndex;
        answerHtml = `
          <div><strong>Participant Answer:</strong> <span class="${isCorrect ? 'badge badge-green' : 'badge badge-red'}">${escapeHtml(chosen)}</span></div>
          <div style="margin-top:4px;"><strong>Correct Answer:</strong> ${escapeHtml(correct)}</div>
          <div><strong>Participant Answer:</strong> <span class="${isCorrect ? 'badge badge-green' : 'badge badge-red'} ${alignCls}" dir="${dirAttr}">${escapeHtml(chosen)}</span></div>
          <div style="margin-top:4px;"><strong>Correct Answer:</strong> <span class="${alignCls}" dir="${dirAttr}">${escapeHtml(correct)}</span></div>
        `;
      } else {
        answerHtml = `
          <div style="margin-top:6px;">
            <strong>Participant Answer (Descriptive):</strong>
            <div class="instructions-box" style="margin-top:6px; background:#fff;">${escapeHtml(ans.textAnswer || 'No written answer')}</div>
            <div class="instructions-box grade-ans-box ${alignCls}" dir="${dirAttr}" style="margin-top:6px; background:#fff;">${escapeHtml(ans.textAnswer || 'No written answer')}</div>
          </div>
        `;
      }

      return `
        <div class="question-card-admin">
          <div style="display:flex; justify-content:space-between; gap:10px; align-items:center; flex-wrap:wrap;">
            <div style="display:flex; flex-direction:column; gap:5px; flex:1; min-width:200px;">
              <span class="q-sec-tag-badge" style="width:fit-content;">Section: ${escapeHtml(ans.sectionName || 'General')}</span>
              <strong>Q${idx + 1}. ${escapeHtml(ans.questionText)}</strong>
              <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                <span class="q-sec-tag-badge" style="width:fit-content;">Section: ${escapeHtml(ans.sectionName || 'General')}</span>
                <span class="q-align-badge ${isRtl ? 'is-rtl' : 'is-ltr'}">${isRtl ? 'R' : 'L'}</span>
              </div>
              <strong class="grade-q-text ${alignCls}" dir="${dirAttr}">Q${idx + 1}. ${escapeHtml(ans.questionText)}</strong>
            </div>
            <div style="display:flex; align-items:center; gap:6px;">
              <label style="font-size:0.84rem; font-weight:700;">Points:</label>
              <input type="number" class="inline-input grade-point-input" data-qid="${escapeHtml(ans.questionId)}" min="0" max="${ans.maxPoints}" step="0.5" value="${ans.awardedPoints}" style="width:90px;" />
              <span class="muted-text">/ ${ans.maxPoints}</span>
            </div>
          </div>
          <div style="margin-top:8px; font-size:0.9rem;">${answerHtml}</div>
        </div>
      `;
    }).join('');

    const footer = $('grade-modal-footer');
    footer.innerHTML = `
      <button type="button" id="gm-remove-sub-btn" class="btn btn-danger btn-sm" style="margin-right:auto;">Remove Submission (Allow Retake)</button>
      <button type="button" class="btn btn-ghost" data-close-modal="grade-modal">Close</button>
      <button type="button" id="gm-save-btn" class="btn btn-outline">Save Points</button>
      <button type="button" id="gm-publish-btn" class="btn btn-success">Save &amp; Publish Score</button>
    `;

    async function submitGrades(publishFlag) {
      const answers = [...body.querySelectorAll('.grade-point-input')].map((inp) => ({
        questionId: inp.getAttribute('data-qid'),
        awardedPoints: Number(inp.value) || 0
      }));
      const payload = { answers };
      if (typeof publishFlag === 'boolean') payload.published = publishFlag;
      try {
        await fb.updateSubmissionGrade(sub.id, payload);
        for (const upd of answers) {
          const a = (sub.answers || []).find((x) => x.questionId === upd.questionId);
          if (a) a.awardedPoints = Math.min(Math.max(0, upd.awardedPoints), a.maxPoints);
        }
        sub.totalScore = (sub.answers || []).reduce((s, a) => s + (Number(a.awardedPoints) || 0), 0);
        if (typeof publishFlag === 'boolean') sub.published = publishFlag;
        closeModal('grade-modal');
        toast(publishFlag ? 'Points saved & published!' : 'Points saved!', 'success');
        renderAdminSubmissionsTable();
        renderAdminQuizKpis();
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    $('gm-remove-sub-btn').addEventListener('click', () => handleRemoveQuizSubmission(sub, $('gm-remove-sub-btn'), true));
    $('gm-save-btn').addEventListener('click', () => submitGrades(undefined));
    $('gm-publish-btn').addEventListener('click', () => submitGrades(true));
    openModal('grade-modal');
  }

  // ==================== USER: QUIZ PAGE & FULLSCREEN ANTI-MALPRACTICE ====================
  const QR_RING_CIRCUMFERENCE = 2 * Math.PI * 23;

  function formatCountdownParts(ms) {
    const clamped = Math.max(0, Math.floor(ms / 1000));
    const days = Math.floor(clamped / 86400);
    const hrs = Math.floor((clamped % 86400) / 3600);
    const mins = Math.floor((clamped % 3600) / 60);
    const secs = clamped % 60;
    const pad = (n) => String(n).padStart(2, '0');
    if (days > 0) return `${days}d ${pad(hrs)}h ${pad(mins)}m ${pad(secs)}s`;
    return `${pad(hrs)}h ${pad(mins)}m ${pad(secs)}s`;
  }

  function startOverviewCountdown(data) {
    if (state.quizCountdownHandle) {
      clearInterval(state.quizCountdownHandle);
      state.quizCountdownHandle = null;
    }
    if (data.attempted) return;

    const tick = () => {
      const el = $('quiz-hero-countdown-text');
      if (!el) {
        clearInterval(state.quizCountdownHandle);
        state.quizCountdownHandle = null;
        return;
      }
      const now = Date.now();
      const startMs = data.startTime ? new Date(data.startTime).getTime() : 0;
      const endMs = data.endTime ? new Date(data.endTime).getTime() : 0;

      if (data.windowStatus === 'upcoming' && startMs) {
        const diff = startMs - now;
        if (diff <= 0) {
          clearInterval(state.quizCountdownHandle);
          state.quizCountdownHandle = null;
          renderUserQuizPage();
          return;
        }
        el.textContent = `Starts in ${formatCountdownParts(diff)}`;
      } else if (data.canStart && endMs) {
        const diff = endMs - now;
        if (diff <= 0) {
          clearInterval(state.quizCountdownHandle);
          state.quizCountdownHandle = null;
          renderUserQuizPage();
          return;
        }
        el.textContent = `Ends in ${formatCountdownParts(diff)}`;
      }
    };

    tick();
    state.quizCountdownHandle = setInterval(tick, 1000);
  }

  async function renderUserQuizPage() {
    if (state.quizCountdownHandle) {
      clearInterval(state.quizCountdownHandle);
      state.quizCountdownHandle = null;
    }
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading quiz details...</div>`;
    try {
      const data = await fb.getUserQuizOverview(state.user.id);
      const sections = Array.isArray(data.sections) ? data.sections : [];

      let statusLabel = 'Scheduled';
      let statusClass = '';
      if (data.attempted) {
        statusLabel = data.malpractice ? 'Auto-Submitted' : 'Completed';
      } else if (data.canStart) {
        statusLabel = 'Live Now';
        statusClass = 'live';
      } else if (data.windowStatus === 'upcoming') {
        statusLabel = 'Upcoming';
      } else if (data.windowStatus === 'ended') {
        statusLabel = 'Ended';
      } else {
        statusLabel = 'Not Ready';
      }

      const showCountdown = !data.attempted && ((data.windowStatus === 'upcoming' && data.startTime) || (data.canStart && data.endTime));

      let resultOrActionHtml = '';
      if (data.attempted) {
        if (data.published && data.result) {
          const maxScore = Number(data.result.maxScore) || 0;
          const totalScore = Number(data.result.totalScore) || 0;
          const pct = maxScore > 0 ? Math.min(100, Math.round((totalScore / maxScore) * 100)) : 0;
          const ringCirc = 2 * Math.PI * 50;
          const ringOffset = ringCirc * (1 - pct / 100);

          // Build section-wise score summary
          const secScoreMap = new Map();
          for (const a of data.result.answers || []) {
            const sName = a.sectionName || 'General';
            if (!secScoreMap.has(sName)) {
              secScoreMap.set(sName, { name: sName, earned: 0, max: 0, count: 0 });
            }
            const entry = secScoreMap.get(sName);
            entry.earned += Number(a.awardedPoints) || 0;
            entry.max += Number(a.maxPoints) || 0;
            entry.count += 1;
          }
          const secScores = Array.from(secScoreMap.values());

          resultOrActionHtml = `
            <div class="quiz-result-hero">
              <div class="quiz-score-ring-wrap">
                <svg class="quiz-score-ring-svg" viewBox="0 0 118 118">
                  <circle class="quiz-score-ring-track" cx="59" cy="59" r="50" />
                  <circle
                    id="quiz-result-ring-fill"
                    class="quiz-score-ring-fill"
                    cx="59"
                    cy="59"
                    r="50"
                    stroke-dasharray="${ringCirc.toFixed(2)}"
                    stroke-dashoffset="${ringCirc.toFixed(2)}"
                    data-target-offset="${ringOffset.toFixed(2)}"
                  />
                </svg>
                <div class="quiz-score-ring-label">
                  <span class="quiz-score-ring-pct">${pct}%</span>
                  <span class="quiz-score-ring-sub">Score</span>
                </div>
              </div>
              <div style="flex:1; min-width:210px;">
                <span class="badge badge-green" style="margin-bottom:8px;">Official Published Result</span>
                <h3 style="margin:0 0 6px; color:#14532d; font-size:1.55rem;">
                  ${totalScore} / ${maxScore} Marks
                </h3>
                <p style="margin:0; color:#166534; font-size:0.95rem;">
                  Admin has reviewed and published your final quiz marks. Well done for participating!
                </p>
              </div>
            </div>

            ${secScores.length > 1 ? `
              <div class="card" style="margin-bottom:16px;">
                <h3 style="margin:0 0 10px; color:var(--indigo-950);">Section-Wise Score Breakdown</h3>
                <div class="quiz-sections-overview-grid">
                  ${secScores.map((sc, i) => `
                    <div class="quiz-section-preview-card" style="animation-delay:${i * 60}ms;">
                      <span class="quiz-section-preview-index">${i + 1}</span>
                      <div class="quiz-section-preview-name">${escapeHtml(sc.name)}</div>
                      <div class="quiz-section-preview-meta">
                        <span class="badge badge-green">${sc.earned} / ${sc.max} pts</span>
                        <span>${sc.count} Q</span>
                      </div>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}

            <div class="card">
              <h3 style="margin:0 0 12px; color:var(--indigo-950);">Question-Wise Breakdown</h3>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr><th>#</th><th>Section</th><th>Question</th><th>Type</th><th>Points</th></tr>
                  </thead>
                  <tbody>
                    ${(data.result.answers || []).map((a, i) => `
                    ${(data.result.answers || []).map((a, i) => {
                      const isRtl = a.align === 'right';
                      return `
                      <tr>
                        <td><strong>${i + 1}</strong></td>
                        <td><span class="q-sec-tag-badge">${escapeHtml(a.sectionName || 'General')}</span></td>
                        <td>${escapeHtml(a.questionText)}</td>
                        <td class="${isRtl ? 'quiz-text-rtl' : 'quiz-text-ltr'}" dir="${isRtl ? 'rtl' : 'ltr'}">${escapeHtml(a.questionText)}</td>
                        <td>${escapeHtml(a.type)}</td>
                        <td><strong>${a.awardedPoints} / ${a.maxPoints}</strong></td>
                      </tr>
                    `).join('')}
                    `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          `;
        } else {
          resultOrActionHtml = `
            <div class="card">
              <div class="instructions-box" style="border-left-color:${data.malpractice ? 'var(--red-600)' : 'var(--green-600)'}; background:${data.malpractice ? 'var(--red-100)' : 'var(--green-100)'}; color:${data.malpractice ? '#7f1d1d' : '#14532d'};">
                ${data.malpractice
                  ? `<strong>Quiz Auto-Submitted (Malpractice Detected):</strong> ${escapeHtml(data.malpracticeReason || 'Rule violation')}.<br/>`
                  : `<strong>Quiz Submitted Successfully!</strong><br/>`}
                Your answers have been recorded safely. Your score will appear here once the Admin reviews and publishes the results.
              </div>
            </div>
          `;
        }
      } else {
        resultOrActionHtml = `
          ${sections.length > 0 ? `
            <div class="card" style="animation:quizFadeSlideUp 0.45s ease 0.08s both;">
              <div class="card-header" style="margin-bottom:8px;">
                <div>
                  <h3 class="card-title" style="font-size:1.15rem;">Quiz Sections (${sections.length})</h3>
                  <p class="modal-sub">Every question displays its section name clearly at the top.</p>
                </div>
              </div>
              <div class="quiz-sections-overview-grid">
                ${sections.map((sec, i) => `
                  <div class="quiz-section-preview-card" style="animation-delay:${i * 70}ms;">
                    <span class="quiz-section-preview-index">${i + 1}</span>
                    <div class="quiz-section-preview-name">${escapeHtml(sec.name)}</div>
                    <div class="quiz-section-preview-meta">
                      <span>${sec.questionCount} Question${sec.questionCount === 1 ? '' : 's'}</span>
                      <span>&bull;</span>
                      <span>${sec.totalPoints} Marks</span>
                      <span>&bull;</span>
                      <span>${formatDurationCompact(sec.totalTime)}</span>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}

          <div class="card" style="animation:quizFadeSlideUp 0.45s ease 0.14s both;">
            <h3 class="card-title" style="margin:0 0 12px; font-size:1.15rem;">Quiz Instructions &amp; Rules</h3>
            <div class="instructions-box">${escapeHtml(data.instructions || 'Follow all quiz rules.')}</div>

            <div class="quiz-rules-grid">
              <div class="quiz-rule-tile">
                <span class="quiz-rule-icon">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                </span>
                <div><strong>Individual Timer</strong><br/>Each question has its own countdown timer and advances automatically.</div>
              </div>
              <div class="quiz-rule-tile">
                <span class="quiz-rule-icon">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                </span>
                <div><strong>Anti-Malpractice Lock</strong><br/>Fullscreen required. Tab switching or exiting auto-submits immediately.</div>
              </div>
              <div class="quiz-rule-tile">
                <span class="quiz-rule-icon">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 12l2 2 4-4"/></svg>
                </span>
                <div><strong>One Single Attempt</strong><br/>Complete carefully — participants can submit only once during the window.</div>
              </div>
            </div>

            <div class="quiz-start-cta-wrap">
              <div>
                <div style="font-weight:800; color:var(--indigo-950); font-size:1rem;">
                  ${data.canStart ? 'Ready to begin?' : 'Quiz Status'}
                </div>
                <span class="badge ${data.canStart ? 'badge-green' : 'badge-amber'}" style="margin-top:6px;">
                  ${escapeHtml(data.windowMessage)}
                </span>
              </div>
              <button type="button" id="start-quiz-btn" class="btn btn-primary btn-start-quiz-pro" ${data.canStart ? '' : 'disabled'}>
                Start Quiz (Fullscreen) &rarr;
              </button>
            </div>
          </div>
        `;
      }

      main.innerHTML = `
        <section class="quiz-hero-stage">
          <div class="quiz-hero-inner">
            <div class="quiz-hero-top">
              <span class="quiz-status-pill ${statusClass}">
                ${statusClass === 'live' ? '<span class="quiz-live-dot"></span>' : ''}
                ${escapeHtml(statusLabel)}
              </span>
              <span class="badge" style="background:rgba(255,255,255,0.16); color:#fff; border:1px solid rgba(255,255,255,0.2);">
                ${escapeHtml(formatDateTime(data.startTime))} &rarr; ${escapeHtml(formatDateTime(data.endTime))}
              </span>
            </div>

            <h2 class="quiz-hero-title">Al-Bayan Qur'an Quiz</h2>
            <p class="quiz-hero-sub">
              Read carefully, stay focused in fullscreen mode, and answer each timed question cleanly. Your section name appears at the top of every question.
            </p>

            ${showCountdown ? `
              <div class="quiz-hero-countdown">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                <span id="quiz-hero-countdown-text">Calculating time...</span>
              </div>
            ` : ''}

            <div class="quiz-hero-stats-grid">
              <div class="quiz-hero-stat">
                <div class="quiz-hero-stat-label">Questions</div>
                <div class="quiz-hero-stat-val">${data.questionCount}</div>
              </div>
              <div class="quiz-hero-stat">
                <div class="quiz-hero-stat-label">Total Marks</div>
                <div class="quiz-hero-stat-val">${data.totalMaxPoints}</div>
              </div>
              <div class="quiz-hero-stat">
                <div class="quiz-hero-stat-label">Sections</div>
                <div class="quiz-hero-stat-val">${sections.length || 1}</div>
              </div>
              <div class="quiz-hero-stat">
                <div class="quiz-hero-stat-label">Est. Time</div>
                <div class="quiz-hero-stat-val">${formatDurationCompact(data.totalTimeSeconds || 0)}</div>
              </div>
            </div>
          </div>
        </section>

        ${resultOrActionHtml}
      `;

      // Animate result circular ring gauge
      const ringFill = $('quiz-result-ring-fill');
      if (ringFill) {
        requestAnimationFrame(() => {
          setTimeout(() => {
            ringFill.style.strokeDashoffset = ringFill.getAttribute('data-target-offset');
          }, 80);
        });
      }

      if (showCountdown) {
        startOverviewCountdown(data);
      }

      const startBtn = $('start-quiz-btn');
      if (startBtn && data.canStart) {
        startBtn.addEventListener('click', startQuizSession);
      }
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function startQuizSession() {
    if (state.quizCountdownHandle) {
      clearInterval(state.quizCountdownHandle);
      state.quizCountdownHandle = null;
    }

    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      } else if (document.documentElement.webkitRequestFullscreen) {
        await document.documentElement.webkitRequestFullscreen();
      }
    } catch {
      toast('Fullscreen permission is required to start the quiz.', 'error');
      return;
    }

    try {
      const data = await fb.startUserQuiz(state.user);
      state.quizQuestions = data.questions;
      state.quizCurrentIdx = 0;
      state.quizAnswers = {};
      state.quizQuestionTransitioning = false;
      state.submittingQuiz = false;
      quizSessionActive = true;
      state.malpracticeArmed = false;

      $('qr-timeout-banner')?.classList.add('hidden');
      $('qr-submitting-overlay')?.classList.add('hidden');
      $('quiz-runner-overlay').classList.remove('hidden');
      renderActiveQuestion();

      setTimeout(() => {
        if (quizSessionActive) {
          state.malpracticeArmed = true;
        }
      }, 900);
    } catch (err) {
      quizSessionActive = false;
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      toast(err.message, 'error');
      renderUserQuizPage();
    }
  }

  function renderQuizProgressStrip(currentIdx, total) {
    const strip = $('qr-progress-dots');
    if (!strip) return;
    strip.innerHTML = Array.from({ length: total }, (_, i) => {
      const cls = i < currentIdx ? 'done' : (i === currentIdx ? 'active' : '');
      return `<span class="qr-prog-seg ${cls}"></span>`;
    }).join('');
  }

  function captureCurrentQuestionAnswer(q) {
    if (!q) return;
    if (q.type === 'optional') {
      const checked = document.querySelector('#qr-options-wrap input[name="qr-opt"]:checked');
      if (checked) {
        const oi = Number(checked.value);
        if (Number.isInteger(oi)) {
          state.quizAnswers[q.id] = { questionId: q.id, selectedOptionIndex: oi };
        }
      }
    } else {
      const ta = $('qr-desc-input');
      if (ta) {
        state.quizAnswers[q.id] = { questionId: q.id, textAnswer: ta.value };
      }
    }
  }

  function renderActiveQuestion() {
    clearInterval(state.quizTimerHandle);
    state.quizQuestionTransitioning = false;

    const timeoutBanner = $('qr-timeout-banner');
    if (timeoutBanner) {
      timeoutBanner.classList.add('hidden');
      timeoutBanner.textContent = '';
    }

    const questions = state.quizQuestions;
    const idx = state.quizCurrentIdx;
    const q = questions[idx];
    if (!q) {
      finishAndSubmitQuiz(false, '');
      return;
    }

    // ALWAYS show sequential 1, 2, 3... to every participant regardless of shuffle order
    const displayNum = idx + 1;
    const sectionTitle = (q.sectionName && String(q.sectionName).trim()) ? String(q.sectionName).trim() : 'General';
    const isRtl = q.align === 'right';
    const alignCls = isRtl ? 'quiz-text-rtl' : 'quiz-text-ltr';
    const dirAttr = isRtl ? 'rtl' : 'ltr';
    const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

    $('qr-progress-text').textContent = `Question ${displayNum} / ${questions.length}`;
    renderQuizProgressStrip(idx, questions.length);

    const card = $('qr-question-card');
    const saved = state.quizAnswers[q.id] || {};

    card.classList.remove('card-anim-enter', 'card-anim-shake');
    // Force reflow so the slide-in animation replays cleanly on every question
    card.classList.remove('card-anim-enter', 'card-anim-shake', 'is-timing-out');
    // Force reflow so the entrance animation replays cleanly on every question
    void card.offsetWidth;
    card.classList.add('card-anim-enter');

    card.innerHTML = `
      <div class="qr-section-banner">
        <span class="qr-section-label-pill">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
          Section: ${escapeHtml(sectionTitle)}
        </span>
        <span class="badge" style="background:rgba(255,255,255,0.16); color:#fff; border:1px solid rgba(255,255,255,0.24);">
          ${q.type === 'optional' ? 'Multiple Choice' : 'Descriptive'}
        </span>
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
          <span class="badge" style="background:rgba(255,255,255,0.16); color:#fff; border:1px solid rgba(255,255,255,0.24);">
            ${q.type === 'optional' ? 'Multiple Choice' : 'Descriptive'}
          </span>
        </div>
      </div>

      <div class="qr-question-meta-row">
        <span class="qr-qnum-chip">Question ${displayNum} of ${questions.length}</span>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          <span class="badge badge-indigo">${q.points} Mark${Number(q.points) === 1 ? '' : 's'}</span>
          ${q.required ? `<span class="badge badge-red">* Required</span>` : `<span class="badge badge-amber">Optional</span>`}
        </div>
      </div>

      <h2 class="qr-question-text">
      <h2 class="qr-question-text ${alignCls}" dir="${dirAttr}">
        ${displayNum}. ${escapeHtml(q.text)}
      </h2>

      ${q.type === 'optional' ? `
        <div id="qr-options-wrap">
        <div id="qr-options-wrap" class="quiz-options-wrap ${isRtl ? 'is-rtl' : ''}" dir="${dirAttr}">
          ${q.options.map((opt, oi) => {
            const selected = saved.selectedOptionIndex === oi;
            const letter = optionLetters[oi] || String(oi + 1);
            return `
              <div class="quiz-option-choice ${selected ? 'selected' : ''}" data-opt-choice="${oi}" role="button" tabindex="0" aria-pressed="${selected ? 'true' : 'false'}">
              <div class="quiz-option-choice ${selected ? 'selected' : ''}" style="--opt-delay:${oi * 55}ms;" data-opt-choice="${oi}" role="button" tabindex="0" aria-pressed="${selected ? 'true' : 'false'}">
                <input type="radio" name="qr-opt" value="${oi}" ${selected ? 'checked' : ''} style="display:none;" />
                <span class="qr-opt-letter">${letter}</span>
                <span class="qr-opt-text">${escapeHtml(opt)}</span>
                <span class="qr-opt-text ${alignCls}" dir="${dirAttr}">${escapeHtml(opt)}</span>
                <span class="qr-opt-check" aria-hidden="true">&#10003;</span>
              </div>
            `;
          }).join('')}
        </div>
      ` : `
        <div class="form-group" style="margin-bottom:0;">
          <label for="qr-desc-input" style="font-weight:700; color:var(--indigo-950); margin-bottom:8px; display:block;">Write Your Answer</label>
          <textarea id="qr-desc-input" class="qr-desc-textarea" rows="5" placeholder="Type your detailed answer here...">${escapeHtml(saved.textAnswer || '')}</textarea>
          <textarea id="qr-desc-input" class="qr-desc-textarea ${alignCls}" dir="${dirAttr}" rows="5" placeholder="${isRtl ? 'اكتب إجابتك هنا...' : 'Type your detailed answer here...'}">${escapeHtml(saved.textAnswer || '')}</textarea>
          <div id="qr-char-counter" class="qr-char-counter">0 words &bull; 0 characters</div>
        </div>
      `}

      <div class="qr-runner-footer">
        <span class="muted-text" style="font-size:0.82rem; font-weight:600;">
          ${idx === questions.length - 1 ? 'Final question — review before submitting.' : `Next up: Question ${displayNum + 1} of ${questions.length}`}
          ${idx === questions.length - 1 ? 'Final question — auto-submits when time runs out.' : `Next up: Question ${displayNum + 1} of ${questions.length}`}
        </span>
        <button type="button" id="qr-next-btn" class="btn ${idx === questions.length - 1 ? 'btn-success' : 'btn-primary'} qr-next-btn-pro">
          ${idx === questions.length - 1 ? 'Submit Quiz &#10003;' : 'Next Question &rarr;'}
        </button>
      </div>
    `;

    if (q.type === 'optional') {
      const selectOption = (oi) => {
        if (state.quizQuestionTransitioning || state.submittingQuiz) return;
        state.quizAnswers[q.id] = { questionId: q.id, selectedOptionIndex: oi };
        card.querySelectorAll('[data-opt-choice]').forEach((c) => {
          const match = Number(c.getAttribute('data-opt-choice')) === oi;
          c.classList.toggle('selected', match);
          c.setAttribute('aria-pressed', match ? 'true' : 'false');
          const r = c.querySelector('input');
          if (r) r.checked = match;
        });
      };

      card.querySelectorAll('[data-opt-choice]').forEach((el) => {
        el.addEventListener('click', () => {
          selectOption(Number(el.getAttribute('data-opt-choice')));
        });
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectOption(Number(el.getAttribute('data-opt-choice')));
          }
        });
      });
    } else {
      const ta = $('qr-desc-input');
      const counter = $('qr-char-counter');
      const updateCounter = () => {
        const val = ta.value || '';
        const trimmed = val.trim();
        const words = trimmed ? trimmed.split(/\s+/).length : 0;
        if (counter) counter.textContent = `${words} word${words === 1 ? '' : 's'} • ${val.length} character${val.length === 1 ? '' : 's'}`;
      };
      ta.addEventListener('input', () => {
        if (state.quizQuestionTransitioning || state.submittingQuiz) return;
        state.quizAnswers[q.id] = { questionId: q.id, textAnswer: ta.value };
        updateCounter();
      });
      updateCounter();
    }

    $('qr-next-btn').addEventListener('click', () => {
      if (state.quizQuestionTransitioning || state.submittingQuiz) return;
      captureCurrentQuestionAnswer(q);
      if (q.required) {
        const ans = state.quizAnswers[q.id];
        const hasVal = q.type === 'optional'
          ? Number.isInteger(ans?.selectedOptionIndex)
          : Boolean(ans?.textAnswer && ans.textAnswer.trim().length > 0);
        if (!hasVal) {
          card.classList.remove('card-anim-enter', 'card-anim-shake');
          void card.offsetWidth;
          card.classList.add('card-anim-shake');
          toast('This question is required. Please provide an answer before continuing.', 'warning');
          return;
        }
      }
      advanceQuestion();
    });

    const durationMs = (Number(q.timeLimit) || 30) * 1000;
    state.quizQuestionDuration = durationMs;
    state.quizQuestionEndsAt = Date.now() + durationMs;

    const ring = $('qr-timer-ring');
    if (ring) {
      ring.style.strokeDasharray = `${QR_RING_CIRCUMFERENCE.toFixed(2)}`;
    }
    updateQuestionTimerUI();
    state.quizTimerHandle = setInterval(updateQuestionTimerUI, 150);
    state.quizTimerHandle = setInterval(updateQuestionTimerUI, 120);
  }

  function handleQuestionTimeout() {
    if (state.quizQuestionTransitioning || state.submittingQuiz) return;
    state.quizQuestionTransitioning = true;
    clearInterval(state.quizTimerHandle);

    const idx = state.quizCurrentIdx;
    const total = state.quizQuestions.length;
    const q = state.quizQuestions[idx];
    const isLast = idx >= total - 1;

    // Guarantee the very last selection / typed text is captured before advancing
    captureCurrentQuestionAnswer(q);

    const card = $('qr-question-card');
    if (card) card.classList.add('is-timing-out');

    const ans = q ? state.quizAnswers[q.id] : null;
    const hadSelection = q && (
      q.type === 'optional'
        ? Number.isInteger(ans?.selectedOptionIndex)
        : Boolean(ans?.textAnswer && ans.textAnswer.trim().length > 0)
    );

    const banner = $('qr-timeout-banner');
    if (banner) {
      banner.textContent = isLast
        ? (hadSelection
            ? "Time's up on the final question! Saving your last answer & submitting quiz automatically..."
            : "Time's up on the final question! Submitting your quiz automatically...")
        : (hadSelection
            ? `Time's up! Last selection saved — moving to Question ${idx + 2}...`
            : `Time's up! Moving to Question ${idx + 2}...`);
      banner.classList.remove('hidden');
    }

    setTimeout(() => {
      if (state.submittingQuiz) return;
      if (isLast) {
        finishAndSubmitQuiz(false, '');
      } else {
        state.quizCurrentIdx += 1;
        renderActiveQuestion();
      }
    }, isLast ? 650 : 550);
  }

  function updateQuestionTimerUI() {
    const remainingMs = Math.max(0, state.quizQuestionEndsAt - Date.now());
    const secs = Math.ceil(remainingMs / 1000);
    const ratio = state.quizQuestionDuration > 0 ? Math.max(0, Math.min(1, remainingMs / state.quizQuestionDuration)) : 0;
    const pct = ratio * 100;

    const badge = $('qr-timer-badge');
    const bar = $('qr-timer-bar');
    const ring = $('qr-timer-ring');
    const ringWrap = $('qr-timer-ring-wrap');

    const isUrgent = secs <= 5;
    const isWarn = !isUrgent && ratio <= 0.35;

    if (badge) {
      badge.textContent = `${secs}s`;
      badge.classList.toggle('urgent', isUrgent);
    }
    if (ringWrap) {
      ringWrap.classList.toggle('urgent', isUrgent);
    }
    if (ring) {
      ring.style.strokeDashoffset = `${(QR_RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2)}`;
      ring.style.stroke = isUrgent ? '#ef4444' : (isWarn ? '#f97316' : '#facc15');
    }
    if (bar) {
      bar.style.width = `${pct}%`;
      bar.classList.toggle('warning', isWarn);
      bar.classList.toggle('urgent', isUrgent);
    }

    if (remainingMs <= 0) {
      clearInterval(state.quizTimerHandle);
      advanceQuestion();
      handleQuestionTimeout();
    }
  }

  function advanceQuestion() {
    clearInterval(state.quizTimerHandle);
    if (state.quizCurrentIdx < state.quizQuestions.length - 1) {
      state.quizCurrentIdx += 1;
      renderActiveQuestion();
    } else {
      finishAndSubmitQuiz(false, '');
    }
  }

  function triggerMalpractice(reason) {
    if (!quizSessionActive || !state.malpracticeArmed || state.submittingQuiz) return;
    state.malpracticeArmed = false;
    quizSessionActive = false;
    clearInterval(state.quizTimerHandle);

    alert(`MALPRACTICE ALERT!\n\n${reason}.\nYour quiz is now being automatically submitted to the Admin.`);
    finishAndSubmitQuiz(true, reason);
  }

  document.addEventListener('fullscreenchange', () => {
    if (quizSessionActive && state.malpracticeArmed && !document.fullscreenElement) {
      triggerMalpractice('Exited fullscreen mode during quiz');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (quizSessionActive && state.malpracticeArmed && document.hidden) {
      triggerMalpractice('Switched browser tab or minimized window');
    }
  });

  window.addEventListener('blur', () => {
    if (quizSessionActive && state.malpracticeArmed) {
      triggerMalpractice('Window lost focus during quiz');
    }
  });

  async function finishAndSubmitQuiz(malpractice, malpracticeReason) {
    if (state.submittingQuiz) return;
    // Capture live selection/text for the active question before closing
    const activeQ = state.quizQuestions[state.quizCurrentIdx];
    captureCurrentQuestionAnswer(activeQ);

    state.submittingQuiz = true;
    state.quizQuestionTransitioning = false;
    quizSessionActive = false;
    state.malpracticeArmed = false;
    clearInterval(state.quizTimerHandle);

    $('qr-timeout-banner')?.classList.add('hidden');
    $('qr-submitting-overlay')?.classList.remove('hidden');

    const answers = state.quizQuestions.map((q) => ({
      questionId: q.id,
      selectedOptionIndex: state.quizAnswers[q.id]?.selectedOptionIndex ?? null,
      textAnswer: state.quizAnswers[q.id]?.textAnswer ?? ''
    }));

    try {
      await fb.submitUserQuiz(state.user.id, { answers, malpractice, malpracticeReason });
      toast(malpractice ? 'Quiz auto-submitted due to malpractice.' : 'Quiz submitted successfully!', malpractice ? 'error' : 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      $('qr-submitting-overlay')?.classList.add('hidden');
      $('quiz-runner-overlay').classList.add('hidden');
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      renderUserQuizPage();
    }
  }

  // ==================== ADMIN: RESULT PAGE ====================
  async function renderAdminResultPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading participant results...</div>`;
    try {
      const data = await fb.getAdminResultsData();
      const users = data.users || [];
      const statuses = { ...(data.statuses || {}) };

      main.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Selection Round Results</h2>
              <p class="modal-sub">Select each team's next-round status and click Publish below. You can edit and republish anytime.</p>
            </div>
            <span id="admin-res-pub-badge" class="badge ${data.published ? 'badge-green' : 'badge-amber'}">
              ${data.published ? `Published (${formatDateTime(data.updatedAt)})` : 'Not Published Yet'}
            </span>
          </div>

          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Participant</th>
                  <th>Register ID</th>
                  <th>Place / College</th>
                  <th>Next Round Status</th>
                </tr>
              </thead>
              <tbody>
                ${users.length === 0 ? `<tr><td colspan="4" class="muted-text">No registered teams found.</td></tr>` : users.map(u => {
                  const current = statuses[u.id] || '';
                  const tName = u.teammate?.name ? ` & ${u.teammate.name}` : '';
                  return `
                    <tr>
                      <td>
                        <div style="display:flex; align-items:center; gap:10px;">
                          ${u.profilePic
                            ? `<img src="${escapeHtml(u.profilePic)}" class="profile-avatar-circle" style="width:38px;height:38px;border-color:var(--indigo-700);" alt="" />`
                            : `<div class="admin-avatar-badge" style="width:38px;height:38px;font-size:0.9rem;">${escapeHtml((u.name || 'U')[0].toUpperCase())}</div>`}
                          <strong>${escapeHtml(u.name + tName)}</strong>
                        </div>
                      </td>
                      <td><strong>${escapeHtml(u.registerId || 'Unassigned')}</strong></td>
                      <td>${escapeHtml(u.place)}${u.college ? `<br/><span class="muted-text">${escapeHtml(u.college)}</span>` : ''}</td>
                      <td>
                        <select class="inline-input result-status-select" data-result-uid="${escapeHtml(u.id)}" style="min-width:200px;">
                          <option value="" ${current === '' ? 'selected' : ''}>-- Select Status --</option>
                          <option value="selected" ${current === 'selected' ? 'selected' : ''}>Selected to Next Round</option>
                          <option value="not_selected" ${current === 'not_selected' ? 'selected' : ''}>Not Selected</option>
                        </select>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>

          ${users.length > 0 ? `
            <div style="display:flex; justify-content:flex-end; flex-wrap:wrap; gap:12px; margin-top:20px;">
              <button type="button" id="admin-publish-results-btn" class="btn btn-success">
                ${data.published ? 'Republish Results' : 'Publish Results'}
              </button>
            </div>
          ` : ''}
        </div>
      `;

      const pubBtn = $('admin-publish-results-btn');
      if (pubBtn) {
        pubBtn.addEventListener('click', async () => {
          pubBtn.disabled = true;
          pubBtn.textContent = 'Publishing...';
          try {
            const nextStatuses = {};
            main.querySelectorAll('.result-status-select').forEach(sel => {
              const uid = sel.getAttribute('data-result-uid');
              if (sel.value) nextStatuses[uid] = sel.value;
            });
            const res = await fb.saveAndPublishResults(nextStatuses, true);
            const badge = $('admin-res-pub-badge');
            badge.className = 'badge badge-green';
            badge.textContent = `Published (${formatDateTime(res.updatedAt)})`;
            pubBtn.textContent = 'Republish Results';
            toast('Results published successfully!', 'success');
          } catch (err) {
            toast(err.message, 'error');
            pubBtn.textContent = data.published ? 'Republish Results' : 'Publish Results';
          } finally {
            pubBtn.disabled = false;
          }
        });
      }
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ==================== USER: RESULT PAGE ====================
  async function renderUserResultPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading your result...</div>`;
    try {
      const data = await fb.getUserResultStatus(state.user.id);
      const u = data.user;
      const t = u.teammate || {};

      if (!data.published || !data.status) {
        main.innerHTML = `
          <div class="card">
            <div class="card-header">
              <h2 class="card-title">Selection Result</h2>
              <span class="badge badge-amber">Pending</span>
            </div>
            <div class="instructions-box">
              Results have not been published by the Admin yet. Please check back once announced.
            </div>
          </div>
        `;
        return;
      }

      const isSelected = data.status === 'selected';
      main.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Official Selection Result</h2>
            <span class="badge badge-indigo">Published ${escapeHtml(formatDateTime(data.updatedAt))}</span>
          </div>

          <div class="result-status-card ${isSelected ? 'selected' : 'not-selected'}">
            <div class="result-avatar-wrap">
              ${u.profilePic
                ? `<img src="${escapeHtml(u.profilePic)}" alt="${escapeHtml(u.name)}" class="result-avatar-lg" />`
                : `<div class="admin-avatar-badge" style="width:88px;height:88px;font-size:1.8rem;">${escapeHtml((u.name || 'U')[0].toUpperCase())}</div>`}
              ${t.profilePic
                ? `<img src="${escapeHtml(t.profilePic)}" alt="${escapeHtml(t.name)}" class="result-avatar-lg" />`
                : ''}
            </div>

            <h2 style="margin:0 0 6px; color:var(--indigo-950);">
              ${escapeHtml(u.name)}${t.name ? ` &amp; ${escapeHtml(t.name)}` : ''}
            </h2>
            <div class="muted-text" style="font-size:0.96rem;">
              Register ID: <strong>${escapeHtml(u.registerId)}</strong>
            </div>

            <div class="result-badge-big ${isSelected ? 'selected' : 'not-selected'}">
              ${isSelected ? 'Selected to Next Round' : 'Not Selected'}
            </div>
          </div>
        </div>
      `;
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  init();
})();
