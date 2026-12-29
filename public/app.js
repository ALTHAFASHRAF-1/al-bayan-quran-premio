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
  let lastLangSwitchAt = 0;
  let langBlurCheckTimer = null;
  let fullscreenWasActive = false;
  let mobileInputActive = false;
  let lastMobileInputAt = 0;

  function isMobileOrTouch() {
    try {
      return Boolean(
        (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
        /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')
      );
    } catch {
      return false;
    }
  }

  function isLanguageSwitchKeyEvent(e) {
    const key = e.key || '';
    const code = e.code || '';
    const isAltOrShiftKey =
      key === 'Alt' ||
      key === 'AltGraph' ||
      key === 'Shift' ||
      code === 'AltLeft' ||
      code === 'AltRight' ||
      code === 'ShiftLeft' ||
      code === 'ShiftRight';

    // Mobile virtual keyboards, IME composition, and AltGraph (AltGr)
    if (
      key === 'Unidentified' ||
      key === 'AltGraph' ||
      key === 'Process' ||
      key === 'LangChange' ||
      key === 'ModeChange' ||
      key === 'Compose' ||
      e.isComposing
    ) {
      lastLangSwitchAt = Date.now();
      return true;
    }

    // Allow standalone Alt / Shift and Alt+Shift / Shift+Alt combos to change keyboard language
    if (isAltOrShiftKey && !e.metaKey) {
      if (e.altKey && e.shiftKey && !e.ctrlKey) {
        lastLangSwitchAt = Date.now();
        return true;
      }
      if (!e.ctrlKey) {
        return true;
      }
    }

    return false;
  }

  document.addEventListener('keydown', (e) => {
    const key = (e.key || '').toLowerCase();
    const ctrlOrMeta = e.ctrlKey || e.metaKey;

    // Never block or flag Alt+Shift / keyboard language switching or mobile IME during quiz
    if (quizSessionActive && isLanguageSwitchKeyEvent(e)) {
      return;
    }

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
    adminUsersFilter: 'all',
    adminUsers: [],
    whatsappGroupLink: '',
    adminQuizData: null,
    editingQuestionId: null,
    editingSectionId: null,
    questionSectionFilter: 'all',
    quizQuestions: [],
    quizCurrentIdx: 0,
    quizAnswers: {},
    quizTimerHandle: null,
    quizQuestionEndsAt: 0,
    quizQuestionDuration: 0,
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
      ? ['home', 'users', 'video', 'files', 'quiz', 'spin', 'registration', 'thanafus', 'thanafus_r', 'r_quiz', 'quiz_f', 'qirath', 'verse', 'elimination', 'result']
      : ['home', 'video', 'files', 'quiz', 'spin', 'registration', 'thanafus', 'qirath', 'verse', 'elimination'];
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

  function getPlayableVideoSources(url) {
    const raw = String(url || '').trim();
    if (!raw) return [];
    const sources = [];
    // For Cloudinary video URLs (especially iPhone .mov / HEVC), serve H.264/MP4 first for universal browser playback
    const match = raw.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\/)(.+)(\.[^./?#]+)([?#].*)?$/i);
    if (match) {
      const [, prefix, rest, ext, suffix = ''] = match;
      const lowerExt = ext.toLowerCase();
      if (lowerExt !== '.mp4' && !/\/?f_mp4/i.test(rest)) {
        const transcoded = `${prefix}f_mp4,q_auto/${rest}.mp4${suffix}`;
        sources.push({ src: transcoded, type: 'video/mp4' });
      } else if (lowerExt === '.mp4') {
        sources.push({ src: raw, type: 'video/mp4' });
        return sources;
      }
      if (lowerExt === '.mov') {
        sources.push({ src: raw, type: 'video/quicktime' });
      } else {
        sources.push({ src: raw, type: '' });
      }
      return sources;
    }
    if (/\.mov([?#]|$)/i.test(raw)) {
      sources.push({ src: raw, type: 'video/quicktime' });
    } else if (/\.mp4([?#]|$)/i.test(raw)) {
      sources.push({ src: raw, type: 'video/mp4' });
    } else {
      sources.push({ src: raw, type: '' });
    }
    return sources;
  }

  function renderVideoPlayerHtml(url) {
    const sources = getPlayableVideoSources(url);
    const sourceTags = sources
      .map(s => `<source src="${escapeHtml(s.src)}"${s.type ? ` type="${escapeHtml(s.type)}"` : ''} />`)
      .join('');
    return `
      <video class="video-player" controls playsinline preload="metadata" controlsList="nodownload">
        ${sourceTags}
        Your browser does not support video playback.
      </video>
    `;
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

  // ==================== MULTILINGUAL QUIZ FONTS & RTL/LTR HELPERS ====================
  const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
  const MALAYALAM_CHAR_RE = /[\u0D00-\u0D7F]/;

  function resolveTextDir(text, preferredDir = 'auto') {
    if (preferredDir === 'rtl' || preferredDir === 'ltr') return preferredDir;
    return ARABIC_CHAR_RE.test(String(text || '')) ? 'rtl' : 'ltr';
  }

  function getQuizLangClass(text, preferredDir = 'auto') {
    const str = String(text || '');
    const hasAr = ARABIC_CHAR_RE.test(str);
    const hasMl = MALAYALAM_CHAR_RE.test(str);
    const classes = ['quiz-text-official'];
    if (hasAr) classes.push('lang-ar');
    if (hasMl) classes.push('lang-ml');
    if (!hasAr && !hasMl) classes.push('lang-en');
    const dir = resolveTextDir(str, preferredDir);
    classes.push(dir === 'rtl' ? 'dir-rtl' : 'dir-ltr');
    return classes.join(' ');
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

  // ==================== INSTRUCTIONS RENDERING ====================
  // Splits text into point-by-point lines. Lines that already start with
  // a bullet/number marker are used as-is; otherwise "• " is prepended.
  function parseInstructionPoints(text) {
    const raw = String(text || '').trim();
    if (!raw) return [];
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return lines.map((line) => {
      // Already numbered like "1." / "1)" or bulleted like "•" / "-" / "*"
      if (/^(\d+[.)]|[-•*])\s+/.test(line)) {
        return line;
      }
      return `• ${line}`;
    });
  }

  function renderInstructionsSectionHtml(title, text) {
    const points = parseInstructionPoints(text);
    return `
      <div class="instructions-header-row">
        <h3 class="instructions-heading">
          <span class="instructions-heading-icon" aria-hidden="true">&#9432;</span>
          ${escapeHtml(title || 'Instructions')}
        </h3>
      </div>
      ${points.length === 0
        ? `<p class="muted-text" style="margin:0;">No instructions have been added yet.</p>`
        : `<ul class="instructions-point-list">
            ${points.map((p) => `<li>${escapeHtml(p.replace(/^(\d+[.)]|[-•*])\s+/, ''))}</li>`).join('')}
          </ul>`}
    `;
  }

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
    let dragMode = null;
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
          startUserPresenceTracking(initialPage);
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

  // ==================== ONLINE / OFFLINE PRESENCE LIFECYCLE ====================
  let presenceHeartbeatHandle = null;
  let lastPresencePushAt = 0;
  let adminUsersUnsub = null;
  let adminPresenceTickHandle = null;

  function formatPresencePageLabel(page) {
    if (page === 'video') return 'Video';
    if (page === 'files') return 'Files';
    if (page === 'quiz') return 'Quiz';
    if (page === 'spin') return 'Spin';
    if (page === 'registration') return 'Registration';
    if (page === 'thanafus') return 'Thanafus';
    if (page === 'thanafus_r') return 'Thanafus-R';
    if (page === 'r_quiz') return 'R-Quiz';
    if (page === 'quiz_f') return 'Quiz-F';
    if (page === 'qirath') return "Qira'th";
    if (page === 'verse') return 'Verse';
    if (page === 'elimination') return 'Elimination';
    if (page === 'result') return 'Result';
    return 'Home';
  }

  function renderUserPresenceBadgeHtml(u) {
    const online = fb.isUserCurrentlyOnline(u);
    const p = u?.presence;
    if (online) {
      const pageLbl = formatPresencePageLabel(p?.page);
      return `<span class="presence-badge is-online" data-presence-badge="${escapeHtml(u.id)}" title="Active on ${escapeHtml(pageLbl)}"><span class="presence-dot"></span>Online &bull; ${escapeHtml(pageLbl)}</span>`;
    }
    const lastSeenText = p?.lastSeen ? `Last seen ${formatDateTime(p.lastSeen)}` : 'Never active';
    return `<span class="presence-badge is-offline" data-presence-badge="${escapeHtml(u.id)}" title="${escapeHtml(lastSeenText)}"><span class="presence-dot"></span>Offline</span>`;
  }

  function startUserPresenceTracking(page = state.activePage) {
    stopUserPresenceTracking();
    if (!state.authenticated || state.role !== 'user' || !state.user?.id) return;
    lastPresencePushAt = Date.now();
    fb.setUserPresence(state.user.id, true, page || 'home');
    presenceHeartbeatHandle = setInterval(() => {
      if (state.authenticated && state.role === 'user' && state.user?.id && !document.hidden) {
        lastPresencePushAt = Date.now();
        fb.setUserPresence(state.user.id, true, state.activePage || 'home');
      }
    }, 60 * 1000);
  }

  function stopUserPresenceTracking() {
    if (presenceHeartbeatHandle) {
      clearInterval(presenceHeartbeatHandle);
      presenceHeartbeatHandle = null;
    }
  }

  let spinUnsub = null;
  let spinAnimRaf = null;
  let spinConfettiRaf = null;
  let spinPointerTickTimeout = null;
  let spinWinnerPopupTimer = null;
  let regUnsub = null;
  let codeSpinAnimRaf = null;
  let codeSpinTimer = null;
  let thanafusUnsub = null;
  let thanafusSpinRaf = null;
  let thanafusTimerInterval = null;
  let thanafusAutoCloseTimer = null;
  let thDismissedOppSpinId = '';
  let thDismissedAskerSpinId = '';
  let qirathTimerRaf = null;
  let qirathUnsub = null;
  let verseUnsub = null;
  let verseSpinRaf = null;
  let verseTimerRaf = null;
  let thanafusScoresUnsub = null;
  let quizStageScoresUnsub = null;

  function cleanupAdminLiveSubscriptions() {
    if (adminUsersUnsub) {
      adminUsersUnsub();
      adminUsersUnsub = null;
    }
    if (adminPresenceTickHandle) {
      clearInterval(adminPresenceTickHandle);
      adminPresenceTickHandle = null;
    }
    if (spinUnsub) {
      spinUnsub();
      spinUnsub = null;
    }
    if (spinAnimRaf) {
      cancelAnimationFrame(spinAnimRaf);
      spinAnimRaf = null;
    }
    if (spinConfettiRaf) {
      cancelAnimationFrame(spinConfettiRaf);
      spinConfettiRaf = null;
    }
    if (spinPointerTickTimeout) {
      clearTimeout(spinPointerTickTimeout);
      spinPointerTickTimeout = null;
    }
    if (spinWinnerPopupTimer) {
      clearTimeout(spinWinnerPopupTimer);
      spinWinnerPopupTimer = null;
    }
    if (regUnsub) {
      regUnsub();
      regUnsub = null;
    }
    if (codeSpinAnimRaf) {
      cancelAnimationFrame(codeSpinAnimRaf);
      codeSpinAnimRaf = null;
    }
    if (codeSpinTimer) {
      clearTimeout(codeSpinTimer);
      codeSpinTimer = null;
    }
    if (thanafusUnsub) {
      thanafusUnsub();
      thanafusUnsub = null;
    }
    if (thanafusSpinRaf) {
      cancelAnimationFrame(thanafusSpinRaf);
      thanafusSpinRaf = null;
    }
    if (thanafusTimerInterval) {
      clearInterval(thanafusTimerInterval);
      thanafusTimerInterval = null;
    }
    if (thanafusAutoCloseTimer) {
      clearTimeout(thanafusAutoCloseTimer);
      thanafusAutoCloseTimer = null;
    }
    if (qirathTimerRaf) {
      cancelAnimationFrame(qirathTimerRaf);
      qirathTimerRaf = null;
    }
    if (qirathUnsub) {
      qirathUnsub();
      qirathUnsub = null;
    }
    if (verseUnsub) {
      verseUnsub();
      verseUnsub = null;
    }
    if (verseSpinRaf) {
      cancelAnimationFrame(verseSpinRaf);
      verseSpinRaf = null;
    }
    if (verseTimerRaf) {
      cancelAnimationFrame(verseTimerRaf);
      verseTimerRaf = null;
    }
    if (thanafusScoresUnsub) {
      thanafusScoresUnsub();
      thanafusScoresUnsub = null;
    }
    if (quizStageScoresUnsub) {
      quizStageScoresUnsub();
      quizStageScoresUnsub = null;
    }
    const pop = $('spin-winner-popup');
    if (pop) pop.remove();
    const cpop = $('reg-code-spin-popup');
    if (cpop) cpop.remove();
    const rpop = $('reg-reset-modal');
    if (rpop) rpop.remove();
    const fpop = $('final-result-poster-overlay');
    if (fpop) fpop.remove();
    const thAdm = $('th-admin-stage-overlay');
    if (thAdm) thAdm.remove();
    const thAsk = $('th-asker-spin-overlay');
    if (thAsk) thAsk.remove();
    const thOpp = $('th-opponent-popup');
    if (thOpp) thOpp.remove();
    const thAdmAcc = $('th-admin-accept-popup');
    if (thAdmAcc) thAdmAcc.remove();
    const thConf = $('th-confirm-modal');
    if (thConf) thConf.remove();
    const qrOv = $('qr-present-overlay');
    if (qrOv) qrOv.remove();
    const qrUserOv = $('qr-user-live-overlay');
    if (qrUserOv) qrUserOv.remove();
    const qrAccModal = $('qr-access-modal');
    if (qrAccModal) qrAccModal.remove();
    const qfOv = $('qf-present-overlay');
    if (qfOv) qfOv.remove();
    const vrOv = $('verse-present-overlay');
    if (vrOv) vrOv.remove();
    const vrWin = $('verse-win-popup');
    if (vrWin) vrWin.remove();
    const vrReset = $('verse-reset-modal');
    if (vrReset) vrReset.remove();
  }

  document.addEventListener('visibilitychange', () => {
    if (!state.authenticated || state.role !== 'user' || !state.user?.id) return;
    if (document.hidden) {
      if (!quizSessionActive) {
        fb.setUserPresence(state.user.id, false, state.activePage || 'home');
      }
    } else if (Date.now() - lastPresencePushAt > 8000) {
      lastPresencePushAt = Date.now();
      fb.setUserPresence(state.user.id, true, state.activePage || 'home');
    }
  });

  window.addEventListener('pagehide', () => {
    if (state.authenticated && state.role === 'user' && state.user?.id) {
      fb.sendUserOfflineBeacon(state.user.id, state.activePage || 'home');
    }
  });

  function showLoginScreen() {
    stopUserPresenceTracking();
    cleanupAdminLiveSubscriptions();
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
      if (data.role === 'user') {
        startUserPresenceTracking('home');
      }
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

  function getNavIconSvg(id) {
    const base = 'width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
    if (id === 'home') return `<svg ${base}><path d="M3 10.5L12 3l9 7.5"/><path d="M5 10v10a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V10"/></svg>`;
    if (id === 'users') return `<svg ${base}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
    if (id === 'video') return `<svg ${base}><rect x="2" y="6" width="14" height="12" rx="2"/><path d="m22 8-6 4 6 4V8z"/></svg>`;
    if (id === 'files') return `<svg ${base}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/></svg>`;
    if (id === 'quiz') return `<svg ${base}><circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.5 2.5 0 1 1 3.7 2.2c-.8.4-1.2 1-1.2 1.8"/><circle cx="12" cy="17" r="0.6" fill="currentColor"/></svg>`;
    if (id === 'spin') return `<svg ${base}><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.2"/><path d="M12 3v6.8M12 14.2V21M3 12h6.8M14.2 12H21M5.6 5.6l4.8 4.8M13.6 13.6l4.8 4.8M18.4 5.6l-4.8 4.8M10.4 13.6l-4.8 4.8"/></svg>`;
    if (id === 'registration') return `<svg ${base}><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3h6v3H9z"/><path d="m9 13 2 2 4-4"/></svg>`;
    if (id === 'thanafus') return `<svg ${base}><path d="m14.5 17.5-10-10V4h3.5l10 10"/><path d="m13 19 6-6"/><path d="m16 16 4 4"/><path d="m19 21 2-2"/><path d="m14.5 6.5 3-3H21v3.5l-3 3"/><path d="m5 14 4 4"/><path d="m7 17-3 3"/><path d="m3 19 2 2"/></svg>`;
    if (id === 'thanafus_r') return `<svg ${base}><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h3M14 11h2M8 15h3M14 15h2"/></svg>`;
    if (id === 'r_quiz') return `<svg ${base}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h6M7 13h4M15 11l2 2 3-4"/></svg>`;
    if (id === 'quiz_f') return `<svg ${base}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    if (id === 'qirath') return `<svg ${base}><path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H12v17H4.5A2.5 2.5 0 0 1 2 17.5z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H12v17h7.5a2.5 2.5 0 0 0 2.5-2.5z"/><path d="M6 7h3M6 11h3M15 7h3M15 11h3"/></svg>`;
    if (id === 'verse') return `<svg ${base}><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M9 7h7M9 11h7M9 15h4"/></svg>`;
    if (id === 'elimination') return `<svg ${base}><path d="M12 3l8 4v6c0 5-3.5 7.5-8 9-4.5-1.5-8-4-8-9V7l8-4z"/><path d="m9 12 2 2 4-4"/></svg>`;
    if (id === 'result') return `<svg ${base}><path d="M8 21h8M12 17v4"/><path d="M7 4h10v6a5 5 0 0 1-10 0V4z"/><path d="M7 6H4v2a3 3 0 0 0 3 3"/><path d="M17 6h3v2a3 3 0 0 1-3 3"/></svg>`;
    return `<svg ${base}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/></svg>`;
  }

  function renderNavMenu() {
    const items = state.role === 'admin'
      ? [
          { id: 'home', label: 'Home' },
          { id: 'users', label: 'Users' },
          { id: 'video', label: 'Video' },
          { id: 'files', label: 'Files' },
          { id: 'quiz', label: 'Quiz' },
          { id: 'spin', label: 'Spin' },
          { id: 'registration', label: 'Registration' },
          { id: 'thanafus', label: 'Thanafus' },
          { id: 'thanafus_r', label: 'Thanafus-R' },
          { id: 'r_quiz', label: 'R-Quiz' },
          { id: 'quiz_f', label: 'Quiz-F' },
          { id: 'qirath', label: "Qira'th" },
          { id: 'verse', label: 'Verse' },
          { id: 'elimination', label: 'Elimination' },
          { id: 'result', label: 'Result' }
        ]
      : [
          { id: 'home', label: 'Home' },
          { id: 'video', label: 'Video' },
          { id: 'files', label: 'Files' },
          { id: 'quiz', label: 'Quiz' },
          { id: 'spin', label: 'Spin' },
          { id: 'registration', label: 'Registration' },
          { id: 'thanafus', label: 'Thanafus' },
          { id: 'qirath', label: "Qira'th" },
          { id: 'verse', label: 'Verse' },
          { id: 'elimination', label: 'Elimination' }
        ];

    const list = $('nav-menu-list');
    list.innerHTML = items.map(item => `
      <li>
        <button type="button" class="nav-item-btn ${state.activePage === item.id ? 'active' : ''}" data-nav="${item.id}">
          <span class="nav-item-icon">${getNavIconSvg(item.id)}</span>
          <span>${item.label}</span>
        </button>
      </li>
    `).join('') + `
      <li>
        <button type="button" class="nav-item-btn logout-btn" id="nav-logout-btn">
          <span class="nav-item-icon">${getNavIconSvg('logout')}</span>
          <span>Logout</span>
        </button>
      </li>
    `;

    list.querySelectorAll('[data-nav]').forEach(btn => {
      btn.addEventListener('click', () => {
        closeNavDrawer();
        navigateTo(btn.getAttribute('data-nav'));
      });
    });

    $('nav-logout-btn').addEventListener('click', async () => {
      closeNavDrawer();
      if (state.role === 'user' && state.user?.id) {
        await fb.setUserPresence(state.user.id, false, state.activePage || 'home');
      }
      stopUserPresenceTracking();
      cleanupAdminLiveSubscriptions();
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
    cleanupAdminLiveSubscriptions();
    const allowed = getAllowedPages(state.role);
    const target = allowed.includes(page) ? page : 'home';
    state.activePage = target;
    saveLocalSession(state.role, state.user, target);
    window.location.hash = target;
    renderNavMenu();

    if (state.role === 'user' && state.user?.id && !document.hidden) {
      lastPresencePushAt = Date.now();
      fb.setUserPresence(state.user.id, true, target);
    }

    if (target === 'home') renderHomePage();
    else if (target === 'users' && state.role === 'admin') renderAdminUsersPage();
    else if (target === 'video') {
      if (state.role === 'admin') renderAdminVideoPage();
      else renderUserVideoPage();
    } else if (target === 'files') {
      if (state.role === 'admin') renderAdminFilesPage();
      else renderUserFilesPage();
    } else if (target === 'quiz') {
      if (state.role === 'admin') renderAdminQuizPage();
      else renderUserQuizPage();
    } else if (target === 'spin') {
      if (state.role === 'admin') renderAdminSpinPage();
      else renderUserSpinPage();
    } else if (target === 'registration') {
      if (state.role === 'admin') renderAdminRegistrationPage();
      else renderUserRegistrationPage();
    } else if (target === 'thanafus') {
      if (state.role === 'admin') renderAdminThanafusPage();
      else renderUserThanafusPage();
    } else if (target === 'thanafus_r' && state.role === 'admin') {
      renderAdminThanafusResultPage();
    } else if (target === 'r_quiz' && state.role === 'admin') {
      renderAdminRQuizPage();
    } else if (target === 'quiz_f' && state.role === 'admin') {
      renderAdminQuizFPage();
    } else if (target === 'qirath') {
      if (state.role === 'admin') renderAdminQirathPage();
      else renderUserQirathPage();
    } else if (target === 'verse') {
      if (state.role === 'admin') renderAdminVersePage();
      else renderUserVersePage();
    } else if (target === 'elimination') {
      if (state.role === 'admin') renderAdminResultPage();
      else renderUserResultPage();
    } else if (target === 'result' && state.role === 'admin') {
      renderAdminFinalResultPage();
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
              <div class="stat-label">Users Online Now</div>
              <div class="stat-value" id="admin-home-online-count" style="color:var(--green-600);">—</div>
              <div class="stat-sub" id="admin-home-online-sub">Live status updating...</div>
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
                <button type="button" class="btn btn-outline" data-jump="files">Review Files</button>
                <button type="button" class="btn btn-outline" data-jump="quiz">Quiz &amp; Scores</button>
                <button type="button" class="btn btn-outline" data-jump="spin">Spin Wheel</button>
                <button type="button" class="btn btn-outline" data-jump="registration">Registration</button>
                <button type="button" class="btn btn-outline" data-jump="elimination">Elimination</button>
                <button type="button" class="btn btn-outline" data-jump="result">Result</button>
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
                <button type="button" class="btn btn-outline" data-jump="files">Files</button>
                <button type="button" class="btn btn-outline" data-jump="quiz">Quiz</button>
                <button type="button" class="btn btn-outline" data-jump="spin">Live Spin</button>
                <button type="button" class="btn btn-outline" data-jump="registration">Registration</button>
                <button type="button" class="btn btn-outline" data-jump="elimination">Elimination</button>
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

      if (state.role === 'admin') {
        let latestUsers = [];
        const paintOnlineCount = () => {
          const valEl = $('admin-home-online-count');
          const subEl = $('admin-home-online-sub');
          if (!valEl) return;
          const onlineCount = latestUsers.filter(u => fb.isUserCurrentlyOnline(u)).length;
          const offlineCount = Math.max(0, latestUsers.length - onlineCount);
          valEl.textContent = String(onlineCount);
          if (subEl) subEl.textContent = `${offlineCount} offline`;
        };
        adminUsersUnsub = fb.subscribeAllUsers((users) => {
          latestUsers = users;
          paintOnlineCount();
        });
        adminPresenceTickHandle = setInterval(paintOnlineCount, 30 * 1000);
      }
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ==================== ADMIN: USERS PAGE ====================
  function updateAdminUsersPresenceSummary() {
    const users = state.adminUsers || [];
    const onlineCount = users.filter(u => fb.isUserCurrentlyOnline(u)).length;
    const offlineCount = Math.max(0, users.length - onlineCount);
    const onEl = $('users-online-count');
    const offEl = $('users-offline-count');
    const allEl = $('users-count-span');
    if (allEl) allEl.textContent = String(users.length);
    if (onEl) onEl.textContent = String(onlineCount);
    if (offEl) offEl.textContent = String(offlineCount);
    const filterAll = $('presence-filter-all-count');
    const filterOn = $('presence-filter-on-count');
    const filterOff = $('presence-filter-off-count');
    if (filterAll) filterAll.textContent = String(users.length);
    if (filterOn) filterOn.textContent = String(onlineCount);
    if (filterOff) filterOff.textContent = String(offlineCount);
  }

  function patchAdminUsersPresenceInPlace() {
    updateAdminUsersPresenceSummary();
    for (const u of state.adminUsers || []) {
      const badge = document.querySelector(`[data-presence-badge="${u.id}"]`);
      if (badge) {
        const tmp = document.createElement('div');
        tmp.innerHTML = renderUserPresenceBadgeHtml(u);
        if (tmp.firstElementChild) badge.replaceWith(tmp.firstElementChild);
      }
      const lastSeenEl = document.querySelector(`[data-presence-seen="${u.id}"]`);
      if (lastSeenEl) {
        const online = fb.isUserCurrentlyOnline(u);
        const p = u.presence;
        lastSeenEl.textContent = online
          ? `Active now on ${formatPresencePageLabel(p?.page)}`
          : (p?.lastSeen ? `Last seen: ${formatDateTime(p.lastSeen)}` : 'Never logged in yet');
      }
    }
  }

  async function renderAdminUsersPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading registered users...</div>`;
    try {
      const [users, groupLink] = await Promise.all([fb.getAllUsers(), fb.getWhatsappGroupLink()]);
      state.adminUsers = users;
      state.whatsappGroupLink = groupLink;
      state.adminUsersFilter = 'all';
      drawAdminUsersShell('');

      // Live online/offline presence listener
      adminUsersUnsub = fb.subscribeAllUsers((liveUsers) => {
        if (state.activePage !== 'users') return;
        const prevIds = (state.adminUsers || []).map(u => u.id).join(',');
        const nextIds = liveUsers.map(u => u.id).join(',');
        state.adminUsers = liveUsers;

        const container = $('users-list-container');
        const typingInside = container && document.activeElement && container.contains(document.activeElement);
        if (state.adminUsersFilter === 'all' && prevIds === nextIds && typingInside) {
          patchAdminUsersPresenceInPlace();
        } else if (state.adminUsersFilter === 'all' && prevIds === nextIds) {
          patchAdminUsersPresenceInPlace();
        } else {
          renderAdminUsersList($('user-search-input')?.value || '');
        }
      });

      adminPresenceTickHandle = setInterval(() => {
        if (state.activePage === 'users') {
          patchAdminUsersPresenceInPlace();
        }
      }, 30 * 1000);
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

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Registered Teams &amp; Users (<span id="users-count-span">${state.adminUsers.length}</span>)</h2>
            <p class="modal-sub">Inspect Participant 1 &amp; 2 documents, monitor live online/offline status, edit profiles, and share credentials via WhatsApp.</p>
          </div>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <span class="presence-badge is-online"><span class="presence-dot"></span><span id="users-online-count">0</span> Online</span>
            <span class="presence-badge is-offline"><span class="presence-dot"></span><span id="users-offline-count">0</span> Offline</span>
            <button type="button" id="add-user-btn" class="btn btn-primary">+ Add User Manually</button>
          </div>
        </div>

        <div class="toolbar" style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
          <input type="text" id="user-search-input" class="search-input" style="flex:1 1 240px;" placeholder="Search by name, teammate, place, college, WhatsApp, or ID..." value="${escapeHtml(searchQuery)}" />
          <div class="presence-filter-group" role="tablist" aria-label="Filter users by online status">
            <button type="button" class="presence-filter-btn active" data-presence-filter="all">All (<span id="presence-filter-all-count">${state.adminUsers.length}</span>)</button>
            <button type="button" class="presence-filter-btn" data-presence-filter="online">Online (<span id="presence-filter-on-count">0</span>)</button>
            <button type="button" class="presence-filter-btn" data-presence-filter="offline">Offline (<span id="presence-filter-off-count">0</span>)</button>
          </div>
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

    main.querySelectorAll('[data-presence-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.adminUsersFilter = btn.getAttribute('data-presence-filter') || 'all';
        main.querySelectorAll('[data-presence-filter]').forEach(b =>
          b.classList.toggle('active', b === btn)
        );
        renderAdminUsersList($('user-search-input')?.value || '');
      });
    });

    renderAdminUsersList(searchQuery);
  }

  function renderAdminUsersList(searchQuery) {
    const container = $('users-list-container');
    updateAdminUsersPresenceSummary();
    const q = (searchQuery || '').trim().toLowerCase();
    const mode = state.adminUsersFilter || 'all';
    const filtered = state.adminUsers.filter(u => {
      const online = fb.isUserCurrentlyOnline(u);
      if (mode === 'online' && !online) return false;
      if (mode === 'offline' && online) return false;
      return (
        !q ||
        (u.name || '').toLowerCase().includes(q) ||
        (u.place || '').toLowerCase().includes(q) ||
        (u.college || '').toLowerCase().includes(q) ||
        (u.whatsapp || '').toLowerCase().includes(q) ||
        (u.registerId || '').toLowerCase().includes(q) ||
        (u.teammate?.name || '').toLowerCase().includes(q) ||
        (u.teammate?.college || '').toLowerCase().includes(q)
      );
    });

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
              ${renderUserPresenceBadgeHtml(u)}
            </div>
            <div class="muted-text" style="font-size:0.8rem; margin:4px 0 8px;" data-presence-seen="${escapeHtml(u.id)}">
              ${fb.isUserCurrentlyOnline(u)
                ? `Active now on ${escapeHtml(formatPresencePageLabel(u.presence?.page))}`
                : (u.presence?.lastSeen ? `Last seen: ${escapeHtml(formatDateTime(u.presence.lastSeen))}` : 'Never logged in yet')}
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
  function getScheduleStatusMeta(startTime, endTime) {
    const now = Date.now();
    const startMs = startTime ? new Date(startTime).getTime() : null;
    const endMs = endTime ? new Date(endTime).getTime() : null;
    if (startMs && now < startMs) return { cls: 'badge-amber', text: 'Upcoming' };
    if (endMs && now > endMs) return { cls: 'badge-red', text: 'Closed' };
    return { cls: 'badge-green', text: (startMs || endMs) ? 'Open Now' : 'No Limit' };
  }

  function renderUserScheduleRowsHtml({ users, scheduleKey, globalStart, globalEnd, searchQuery, kind }) {
    const q = (searchQuery || '').trim().toLowerCase();
    const filtered = (users || []).filter(u =>
      !q ||
      (u.name || '').toLowerCase().includes(q) ||
      (u.registerId || '').toLowerCase().includes(q) ||
      (u.place || '').toLowerCase().includes(q) ||
      (u.teammate?.name || '').toLowerCase().includes(q)
    );
    if (filtered.length === 0) {
      return `<tr><td colspan="5" class="muted-text">No users found.</td></tr>`;
    }
    return filtered.map(u => {
      const custom = u[scheduleKey] || {};
      const hasCustom = Boolean(custom.startTime || custom.endTime);
      const effStart = custom.startTime || globalStart || '';
      const effEnd = custom.endTime || globalEnd || '';
      const status = getScheduleStatusMeta(effStart, effEnd);
      const teamLabel = u.teammate?.name ? `${u.name} & ${u.teammate.name}` : u.name;
      return `
        <tr data-sched-row="${escapeHtml(u.id)}">
          <td>
            <strong>${escapeHtml(teamLabel)}</strong>
            <div style="margin-top:4px; display:flex; gap:6px; flex-wrap:wrap;">
              <span class="badge ${hasCustom ? 'badge-indigo' : 'badge-amber'}" data-sched-mode="${escapeHtml(u.id)}">${hasCustom ? 'Custom' : 'Default'}</span>
              <span class="badge ${status.cls}" data-sched-status="${escapeHtml(u.id)}">${status.text}</span>
            </div>
          </td>
          <td><strong>${escapeHtml(u.registerId || 'Unassigned')}</strong></td>
          <td>
            <input type="datetime-local" class="inline-input sched-dt-input" data-sched-start="${escapeHtml(u.id)}" value="${escapeHtml(toLocalInputValue(custom.startTime || ''))}" />
          </td>
          <td>
            <input type="datetime-local" class="inline-input sched-dt-input" data-sched-end="${escapeHtml(u.id)}" value="${escapeHtml(toLocalInputValue(custom.endTime || ''))}" />
          </td>
          <td>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" class="btn btn-primary btn-sm" data-save-sched="${escapeHtml(u.id)}" data-sched-kind="${kind}">Save</button>
              <button type="button" class="btn btn-ghost btn-sm" data-reset-sched="${escapeHtml(u.id)}" data-sched-kind="${kind}" ${hasCustom ? '' : 'disabled'}>Reset</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  function bindUserScheduleTableEvents({ tbody, users, scheduleKey, getGlobalTimes, saveFn, label }) {
    tbody.querySelectorAll('[data-save-sched]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uid = btn.getAttribute('data-save-sched');
        const startInp = tbody.querySelector(`[data-sched-start="${uid}"]`);
        const endInp = tbody.querySelector(`[data-sched-end="${uid}"]`);
        const startTime = fromLocalInputValue(startInp?.value || '');
        const endTime = fromLocalInputValue(endInp?.value || '');
        btn.disabled = true;
        btn.textContent = 'Saving...';
        try {
          const saved = await saveFn(uid, { startTime, endTime });
          const target = users.find(u => u.id === uid);
          if (target) target[scheduleKey] = saved;
          const { globalStart, globalEnd } = getGlobalTimes();
          const hasCustom = Boolean(saved?.startTime || saved?.endTime);
          const status = getScheduleStatusMeta(saved?.startTime || globalStart, saved?.endTime || globalEnd);
          const modeEl = tbody.querySelector(`[data-sched-mode="${uid}"]`);
          const statusEl = tbody.querySelector(`[data-sched-status="${uid}"]`);
          const resetBtn = tbody.querySelector(`[data-reset-sched="${uid}"]`);
          if (modeEl) {
            modeEl.className = `badge ${hasCustom ? 'badge-indigo' : 'badge-amber'}`;
            modeEl.textContent = hasCustom ? 'Custom' : 'Default';
          }
          if (statusEl) {
            statusEl.className = `badge ${status.cls}`;
            statusEl.textContent = status.text;
          }
          if (resetBtn) resetBtn.disabled = !hasCustom;
          toast(hasCustom ? `${label} schedule published for user!` : `User reverted to default ${label.toLowerCase()} schedule.`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Save';
        }
      });
    });

    tbody.querySelectorAll('[data-reset-sched]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uid = btn.getAttribute('data-reset-sched');
        btn.disabled = true;
        try {
          await saveFn(uid, { startTime: '', endTime: '' });
          const target = users.find(u => u.id === uid);
          if (target) target[scheduleKey] = null;
          const startInp = tbody.querySelector(`[data-sched-start="${uid}"]`);
          const endInp = tbody.querySelector(`[data-sched-end="${uid}"]`);
          if (startInp) startInp.value = '';
          if (endInp) endInp.value = '';
          const { globalStart, globalEnd } = getGlobalTimes();
          const status = getScheduleStatusMeta(globalStart, globalEnd);
          const modeEl = tbody.querySelector(`[data-sched-mode="${uid}"]`);
          const statusEl = tbody.querySelector(`[data-sched-status="${uid}"]`);
          if (modeEl) {
            modeEl.className = 'badge badge-amber';
            modeEl.textContent = 'Default';
          }
          if (statusEl) {
            statusEl.className = `badge ${status.cls}`;
            statusEl.textContent = status.text;
          }
          toast(`Reset to default ${label.toLowerCase()} schedule.`, 'info');
        } catch (err) {
          btn.disabled = false;
          toast(err.message, 'error');
        }
      });
    });
  }

  async function renderAdminVideoPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading videos...</div>`;
    try {
      const data = await fb.getAdminVideos();
      let globalVideoStart = data.videoStartTime || '';
      let globalVideoEnd = data.videoDeadline || '';
      const startLocal = toLocalInputValue(globalVideoStart);
      const deadlineLocal = toLocalInputValue(globalVideoEnd);
      const statusMeta = getScheduleStatusMeta(globalVideoStart, globalVideoEnd);
      const users = data.users || [];

      main.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Default Video Submission Schedule</h2>
              <p class="modal-sub">Applies to all participants unless a custom open/close time is published for them below.</p>
            </div>
            <span id="admin-vd-badge" class="badge ${statusMeta.cls}">
              ${statusMeta.text}
            </span>
          </div>
          <form id="video-deadline-form">
            <div class="form-grid">
              <div class="form-group">
                <label for="admin-video-start">Default Open Date &amp; Time (Optional)</label>
                <input type="datetime-local" id="admin-video-start" value="${escapeHtml(startLocal)}" />
              </div>
              <div class="form-group">
                <label for="admin-video-deadline">Default Close Date &amp; Time / Deadline</label>
                <input type="datetime-local" id="admin-video-deadline" value="${escapeHtml(deadlineLocal)}" />
              </div>
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
              <button type="submit" class="btn btn-primary">Save Default Schedule</button>
              <button type="button" id="clear-video-deadline-btn" class="btn btn-ghost">Clear</button>
            </div>
          </form>
        </div>

        <!-- Per-User Video Open & Close Times -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Individual User Video Schedules (${users.length})</h2>
              <p class="modal-sub">Publish custom video open and close times for each user separately. Leave blank to use the default schedule above.</p>
            </div>
          </div>
          <div class="toolbar">
            <input type="text" id="video-sched-search" class="search-input" placeholder="Search participant name, teammate, place, or Register ID..." />
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Participant</th>
                  <th>Register ID</th>
                  <th>Custom Open Time</th>
                  <th>Custom Close Time</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody id="video-sched-tbody">
                ${renderUserScheduleRowsHtml({
                  users,
                  scheduleKey: 'videoSchedule',
                  globalStart: globalVideoStart,
                  globalEnd: globalVideoEnd,
                  searchQuery: '',
                  kind: 'video'
                })}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Video Instructions Editor (Admin) -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Video Upload Instructions</h2>
              <p class="modal-sub">These instructions appear as a heading and point-by-point list on the user's Video page. Write one instruction per line.</p>
            </div>
          </div>
          <form id="admin-video-instructions-form">
            <div class="form-group">
              <label for="admin-video-instructions-input">Instructions (one point per line)</label>
              <textarea id="admin-video-instructions-input" rows="6" placeholder="Type each instruction on a new line...">${escapeHtml(data.videoInstructions || '')}</textarea>
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
              <button type="submit" id="admin-video-instructions-save-btn" class="btn btn-primary">Save Instructions</button>
              <button type="button" id="admin-video-instructions-preview-btn" class="btn btn-outline btn-sm">Preview</button>
            </div>
          </form>
          <div id="admin-video-instructions-preview" class="instructions-preview-box hidden" style="margin-top:16px;">
            ${renderInstructionsSectionHtml('Video Upload Instructions', data.videoInstructions || '')}
          </div>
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
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                      <span class="badge badge-indigo">Uploaded: ${escapeHtml(formatDateTime(item.video.uploadedAt))}</span>
                      <button type="button" class="btn btn-danger btn-sm" data-remove-video="${escapeHtml(item.userId)}" data-remove-video-name="${escapeHtml(item.name)}">Remove Video</button>
                    </div>
                  </div>
                  ${renderVideoPlayerHtml(item.video.url)}
                </div>
              `).join('')}
          </div>
        </div>
      `;

      const refreshVideoSchedTable = () => {
        const tbody = $('video-sched-tbody');
        if (!tbody) return;
        tbody.innerHTML = renderUserScheduleRowsHtml({
          users,
          scheduleKey: 'videoSchedule',
          globalStart: globalVideoStart,
          globalEnd: globalVideoEnd,
          searchQuery: $('video-sched-search')?.value || '',
          kind: 'video'
        });
        bindUserScheduleTableEvents({
          tbody,
          users,
          scheduleKey: 'videoSchedule',
          getGlobalTimes: () => ({ globalStart: globalVideoStart, globalEnd: globalVideoEnd }),
          saveFn: fb.saveUserVideoSchedule,
          label: 'Video'
        });
      };

      bindUserScheduleTableEvents({
        tbody: $('video-sched-tbody'),
        users,
        scheduleKey: 'videoSchedule',
        getGlobalTimes: () => ({ globalStart: globalVideoStart, globalEnd: globalVideoEnd }),
        saveFn: fb.saveUserVideoSchedule,
        label: 'Video'
      });

      $('video-sched-search').addEventListener('input', refreshVideoSchedTable);

      $('video-deadline-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const startIso = fromLocalInputValue($('admin-video-start').value);
        const endIso = fromLocalInputValue($('admin-video-deadline').value);
        try {
          await fb.saveVideoScheduleSettings({ videoStartTime: startIso, videoDeadline: endIso });
          globalVideoStart = startIso;
          globalVideoEnd = endIso;
          const meta = getScheduleStatusMeta(startIso, endIso);
          const badge = $('admin-vd-badge');
          badge.className = `badge ${meta.cls}`;
          badge.textContent = meta.text;
          refreshVideoSchedTable();
          toast('Default video schedule saved!', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      $('clear-video-deadline-btn').addEventListener('click', async () => {
        await fb.saveVideoScheduleSettings({ videoStartTime: '', videoDeadline: '' });
        globalVideoStart = '';
        globalVideoEnd = '';
        $('admin-video-start').value = '';
        $('admin-video-deadline').value = '';
        const badge = $('admin-vd-badge');
        badge.className = 'badge badge-green';
        badge.textContent = 'No Limit';
        refreshVideoSchedTable();
        toast('Default video schedule cleared.', 'info');
      });

      main.querySelectorAll('[data-remove-video]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const uid = btn.getAttribute('data-remove-video');
          const name = btn.getAttribute('data-remove-video-name') || 'this user';
          if (!confirm(`Remove the uploaded video for ${name}? They will be able to upload again within their scheduled time.`)) return;
          btn.disabled = true;
          btn.textContent = 'Removing...';
          try {
            await fb.deleteUserVideo(uid);
            toast(`Video removed for ${name}. They can re-upload during their scheduled window.`, 'success');
            renderAdminVideoPage();
          } catch (err) {
            btn.disabled = false;
            btn.textContent = 'Remove Video';
            toast(err.message, 'error');
          }
        });
      });

      // Video Instructions Editor
      $('admin-video-instructions-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('admin-video-instructions-save-btn');
        btn.disabled = true;
        btn.textContent = 'Saving...';
        try {
          const saved = await fb.saveVideoInstructions($('admin-video-instructions-input').value);
          toast('Video instructions saved!', 'success');
          $('admin-video-instructions-preview').innerHTML =
            renderInstructionsSectionHtml('Video Upload Instructions', saved);
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Save Instructions';
        }
      });

      $('admin-video-instructions-preview-btn').addEventListener('click', () => {
        const box = $('admin-video-instructions-preview');
        box.innerHTML = renderInstructionsSectionHtml(
          'Video Upload Instructions',
          $('admin-video-instructions-input').value
        );
        box.classList.toggle('hidden');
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
      const isNotStarted = Boolean(data.isNotStarted);
      const isExpired = Boolean(data.isExpired);
      const canUpload = Boolean(data.canUpload);
      const statusBadgeClass = canUpload ? 'badge-green' : (isNotStarted ? 'badge-amber' : 'badge-red');
      const statusBadgeText = canUpload ? 'Upload Open' : (isNotStarted ? 'Opens Soon' : 'Upload Closed');
      const scheduleLine = data.videoStartTime
        ? `Open: <strong>${escapeHtml(formatDateTime(data.videoStartTime))}</strong> &bull; Close: <strong>${escapeHtml(formatDateTime(data.videoDeadline))}</strong>`
        : `Last Date &amp; Time: <strong>${escapeHtml(formatDateTime(data.videoDeadline))}</strong>`;

      main.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Video Submission</h2>
              <p class="modal-sub">${scheduleLine}</p>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
              ${data.isCustomSchedule ? `<span class="badge badge-indigo">Personal Schedule</span>` : ''}
              <span class="badge ${statusBadgeClass}">${statusBadgeText}</span>
            </div>
          </div>

          <!-- Instructions heading + point-by-point -->
          <div class="instructions-box instructions-section">
            ${renderInstructionsSectionHtml('Video Upload Instructions', data.videoInstructions || '')}
          </div>

          ${canUpload ? `
            <div class="upload-box" style="margin-top:18px;">
              <p style="margin:0 0 14px; font-weight:600; color:var(--indigo-950);">
                ${hasVideo ? 'You can edit / re-upload your video until the deadline (MP4, MOV, WebM).' : 'Select your recitation video file to upload (MP4, MOV, WebM supported).'}
              </p>
              <input type="file" id="user-video-input" accept="video/*,.mov,.mp4,.m4v,.webm,.3gp,video/quicktime,video/mp4" hidden />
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
          ` : isNotStarted ? `
            <div class="instructions-box" style="border-left-color:var(--amber-600); background:var(--amber-100); color:#92400e; margin-top:18px;">
              Video upload has not opened yet. It will open at <strong>${escapeHtml(formatDateTime(data.videoStartTime))}</strong>.
            </div>
          ` : `
            <div class="instructions-box" style="border-left-color:var(--red-600); background:var(--red-100); color:#7f1d1d; margin-top:18px;">
              The upload deadline has passed. Upload and edit options are disabled — you may only play your uploaded video below.
            </div>
          `}

          ${hasVideo ? `
            <div style="margin-top:24px;">
              <h3 style="margin:0 0 10px; color:var(--indigo-950);">Your Uploaded Video</h3>
              <p class="muted-text" style="margin:0 0 12px;">
                File: ${escapeHtml(data.video.originalName)} (${formatBytes(data.video.size)}) &bull; Uploaded ${escapeHtml(formatDateTime(data.video.uploadedAt))}
              </p>
              ${renderVideoPlayerHtml(data.video.url)}
            </div>
          ` : (isExpired ? `<p class="muted-text" style="margin-top:16px;">No video was uploaded before the deadline.</p>` : '')}
        </div>
      `;

      if (canUpload) {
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

  // ==================== ADMIN: QUIZ PAGE ====================
  async function renderAdminQuizPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading quiz setup and scores...</div>`;
    try {
      state.adminQuizData = await fb.getAdminQuizData();
      state.editingQuestionId = null;
      state.editingSectionId = null;
      state.questionSectionFilter = 'all';
      drawAdminQuizPage();
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  function recalcAdminQuizMaxScore() {
    const questions = state.adminQuizData.quiz.questions || [];
    const max = questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
    state.adminQuizData.quiz.maxScore = max;
    const badge = $('admin-quiz-max-badge');
    if (badge) badge.textContent = `Max Score: ${max} pts`;
  }

  function drawAdminQuizPage() {
    const main = $('main-content');
    const { quiz } = state.adminQuizData;
    const users = state.adminQuizData.users || [];

    main.innerHTML = `
      <!-- 1. Quiz Schedule & Instructions -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Quiz Schedule &amp; Instructions</h2>
            <p class="modal-sub">Participants can attend the quiz only once between the starting and ending date &amp; time. Instructions appear as a heading and point-by-point list on the user's Quiz page.</p>
          </div>
          <span id="admin-quiz-max-badge" class="badge badge-indigo">Max Score: ${quiz.maxScore} pts</span>
        </div>
        <form id="quiz-config-form">
          <div class="form-group">
            <label for="qc-instructions">Quiz Instructions (one point per line)</label>
            <textarea id="qc-instructions" rows="5" placeholder="Type each instruction on a new line...">${escapeHtml(quiz.instructions || '')}</textarea>
          </div>
          <div class="form-grid">
            <div class="form-group">
              <label for="qc-start">Default Starting Date &amp; Time</label>
              <input type="datetime-local" id="qc-start" value="${escapeHtml(toLocalInputValue(quiz.startTime))}" />
            </div>
            <div class="form-group">
              <label for="qc-end">Default Ending Date &amp; Time</label>
              <input type="datetime-local" id="qc-end" value="${escapeHtml(toLocalInputValue(quiz.endTime))}" />
            </div>
          </div>
          <div class="shuffle-settings-box">
            <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px;">
              <label style="display:flex; align-items:center; gap:8px; font-weight:700; cursor:pointer; color:var(--indigo-950);">
                <input type="checkbox" id="qc-shuffle" ${quiz.shuffleQuestions ? 'checked' : ''} />
                Shuffle questions order for each user (every user gets all questions numbered 1, 2, 3, 4...)
              </label>
              <span id="qc-shuffle-badge" class="badge ${quiz.shuffleQuestions ? 'badge-green' : 'badge-amber'}">
                ${quiz.shuffleQuestions ? 'Shuffle ON' : 'Shuffle OFF'}
              </span>
            </div>
            <div id="qc-shuffle-mode-wrap" class="${quiz.shuffleQuestions ? '' : 'hidden'}" style="margin-top:10px;">
              <label for="qc-shuffle-mode" style="display:block; font-size:0.84rem; font-weight:600; color:var(--slate-700); margin-bottom:4px;">Shuffle Mode</label>
              <select id="qc-shuffle-mode" style="max-width:460px;">
                <option value="all" ${quiz.shuffleMode !== 'within_sections' ? 'selected' : ''}>Shuffle all MCQs across sections (Descriptive always last)</option>
                <option value="within_sections" ${quiz.shuffleMode === 'within_sections' ? 'selected' : ''}>Keep sections grouped, shuffle inside each (Descriptive always last)</option>
              </select>
            </div>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-top:14px;">
            <button type="submit" id="qc-save-btn" class="btn btn-primary">Save Instructions &amp; Schedule</button>
            <button type="button" id="qc-preview-btn" class="btn btn-outline btn-sm">Preview Instructions</button>
          </div>
        </form>
        <div id="qc-instructions-preview" class="instructions-preview-box hidden" style="margin-top:16px;">
          ${renderInstructionsSectionHtml('Quiz Instructions', quiz.instructions || '')}
        </div>
      </div>

      <!-- 1b. Per-User Quiz Open & Close Times -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Individual User Quiz Schedules (${users.length})</h2>
            <p class="modal-sub">Publish custom quiz open and close times for each user separately. Leave blank to use the default schedule above.</p>
          </div>
        </div>
        <div class="toolbar">
          <input type="text" id="quiz-sched-search" class="search-input" placeholder="Search participant name, teammate, place, or Register ID..." />
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Participant</th>
                <th>Register ID</th>
                <th>Custom Open Time</th>
                <th>Custom Close Time</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="quiz-sched-tbody">
              ${renderUserScheduleRowsHtml({
                users,
                scheduleKey: 'quizSchedule',
                globalStart: quiz.startTime,
                globalEnd: quiz.endTime,
                searchQuery: '',
                kind: 'quiz'
              })}
            </tbody>
          </table>
        </div>
      </div>

      <!-- 1c. Quiz Sections Manager -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Quiz Sections</h2>
            <p class="modal-sub">Organize questions into sections (for example: Addition, Subtraction, Tajweed, Tafseer).</p>
          </div>
          <button type="button" id="sec-cancel-edit" class="btn btn-ghost btn-sm hidden">Cancel Edit</button>
        </div>
        <form id="section-builder-form">
          <div class="form-grid">
            <div class="form-group">
              <label for="sec-name">Section Name *</label>
              <input type="text" id="sec-name" placeholder="e.g. Addition, Subtraction, Tajweed..." required />
            </div>
            <div class="form-group">
              <label for="sec-desc">Short Description (Optional)</label>
              <input type="text" id="sec-desc" placeholder="Optional note about this section" />
            </div>
          </div>
          <button type="submit" id="sec-submit-btn" class="btn btn-primary">+ Add Section</button>
        </form>
        <div id="admin-sections-list-container" style="margin-top:18px;"></div>
      </div>

      <!-- 2. Question Builder -->
      <div class="card">
        <div class="card-header">
          <h2 class="card-title" id="qb-heading">Add Quiz Question</h2>
          <button type="button" id="qb-cancel-edit" class="btn btn-ghost btn-sm hidden">Cancel Edit</button>
        </div>
        <form id="question-builder-form">
          <div class="form-grid">
            <div class="form-group">
              <label for="qb-section">Section</label>
              <select id="qb-section"></select>
            </div>
            <div class="form-group">
              <label for="qb-type">Question Type</label>
              <select id="qb-type">
                <option value="optional">Optional (Multiple Choice)</option>
                <option value="descriptive">Descriptive (Written Answer)</option>
              </select>
            </div>
            <div class="form-group">
              <label for="qb-dir">Text Alignment (RTL / LTR)</label>
              <select id="qb-dir">
                <option value="auto">Auto (Arabic R→L, Others L→R)</option>
                <option value="rtl">Right to Left (R→L / Arabic)</option>
                <option value="ltr">Left to Right (L→R / English, Malayalam)</option>
              </select>
            </div>
            <div class="form-group two-col-mini">
              <div>
                <label for="qb-points">Custom Mark (Points)</label>
                <input type="number" id="qb-points" min="1" step="0.5" value="2" required />
              </div>
              <div>
                <label for="qb-time">Time (Seconds)</label>
                <input type="number" id="qb-time" min="5" value="30" required />
              </div>
            </div>
            <div class="form-group full-span">
              <label for="qb-text">Question *</label>
              <textarea id="qb-text" rows="2" placeholder="Enter your question here..." required></textarea>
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
      </div>

      <!-- 3. Participant Scores & Grading -->
      <div class="card" id="admin-submissions-container"></div>
    `;

    const refreshQuizSchedTable = () => {
      const tbody = $('quiz-sched-tbody');
      if (!tbody) return;
      tbody.innerHTML = renderUserScheduleRowsHtml({
        users,
        scheduleKey: 'quizSchedule',
        globalStart: state.adminQuizData.quiz.startTime,
        globalEnd: state.adminQuizData.quiz.endTime,
        searchQuery: $('quiz-sched-search')?.value || '',
        kind: 'quiz'
      });
      bindUserScheduleTableEvents({
        tbody,
        users,
        scheduleKey: 'quizSchedule',
        getGlobalTimes: () => ({
          globalStart: state.adminQuizData.quiz.startTime,
          globalEnd: state.adminQuizData.quiz.endTime
        }),
        saveFn: fb.saveUserQuizSchedule,
        label: 'Quiz'
      });
    };

    $('qc-shuffle').addEventListener('change', (e) => {
      const on = Boolean(e.target.checked);
      $('qc-shuffle-mode-wrap').classList.toggle('hidden', !on);
      const b = $('qc-shuffle-badge');
      b.className = `badge ${on ? 'badge-green' : 'badge-amber'}`;
      b.textContent = on ? 'Shuffle ON' : 'Shuffle OFF';
    });

    $('quiz-config-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = $('qc-save-btn');
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      try {
        const cfg = {
          instructions: $('qc-instructions').value,
          startTime: fromLocalInputValue($('qc-start').value),
          endTime: fromLocalInputValue($('qc-end').value),
          shuffleQuestions: $('qc-shuffle').checked,
          shuffleMode: $('qc-shuffle-mode').value
        };
        await fb.saveQuizConfig(cfg);
        state.adminQuizData.quiz.instructions = cfg.instructions;
        state.adminQuizData.quiz.startTime = cfg.startTime;
        state.adminQuizData.quiz.endTime = cfg.endTime;
        state.adminQuizData.quiz.shuffleQuestions = cfg.shuffleQuestions;
        state.adminQuizData.quiz.shuffleMode = cfg.shuffleMode;
        $('qc-instructions-preview').innerHTML =
          renderInstructionsSectionHtml('Quiz Instructions', cfg.instructions);
        refreshQuizSchedTable();
        toast('Quiz instructions, schedule & shuffle settings saved!', 'success');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Instructions & Schedule';
      }
    });

    bindUserScheduleTableEvents({
      tbody: $('quiz-sched-tbody'),
      users,
      scheduleKey: 'quizSchedule',
      getGlobalTimes: () => ({
        globalStart: state.adminQuizData.quiz.startTime,
        globalEnd: state.adminQuizData.quiz.endTime
      }),
      saveFn: fb.saveUserQuizSchedule,
      label: 'Quiz'
    });
    $('quiz-sched-search').addEventListener('input', refreshQuizSchedTable);

    $('qc-preview-btn').addEventListener('click', () => {
      const box = $('qc-instructions-preview');
      box.innerHTML = renderInstructionsSectionHtml(
        'Quiz Instructions',
        $('qc-instructions').value
      );
      box.classList.toggle('hidden');
    });

    setupSectionManager();
    setupQuestionBuilderInPlace();
    renderAdminSectionsList();
    syncQuestionSectionSelect();
    renderAdminQuestionsList();
    renderAdminSubmissionsTable();
  }

  function syncQuestionSectionSelect(selectedId = null) {
    const sel = $('qb-section');
    if (!sel) return;
    const prev = selectedId !== null ? selectedId : sel.value;
    const sections = state.adminQuizData?.quiz?.sections || [];
    sel.innerHTML = `<option value="">General (No Section)</option>` +
      sections.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('');
    sel.value = sections.some(s => s.id === prev) ? prev : '';
  }

  function resetSectionBuilderForm() {
    state.editingSectionId = null;
    $('sec-name').value = '';
    $('sec-desc').value = '';
    $('sec-submit-btn').textContent = '+ Add Section';
    $('sec-cancel-edit').classList.add('hidden');
  }

  function setupSectionManager() {
    $('sec-cancel-edit').addEventListener('click', resetSectionBuilderForm);

    $('section-builder-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('sec-submit-btn');
      const name = $('sec-name').value.trim();
      const description = $('sec-desc').value.trim();
      if (!name) {
        toast('Section name is required.', 'warning');
        return;
      }
      btn.disabled = true;
      const sections = [...(state.adminQuizData.quiz.sections || [])];
      try {
        if (state.editingSectionId) {
          const idx = sections.findIndex(s => s.id === state.editingSectionId);
          if (idx > -1) sections[idx] = { ...sections[idx], name, description };
        } else {
          sections.push({
            id: `sec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name,
            description,
            order: sections.length
          });
        }
        const saved = await fb.saveQuizSections(sections);
        state.adminQuizData.quiz.sections = saved;
        toast(state.editingSectionId ? 'Section updated!' : 'Section added!', 'success');
        resetSectionBuilderForm();
        renderAdminSectionsList();
        syncQuestionSectionSelect();
        renderAdminQuestionsList();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  function renderAdminSectionsList() {
    const container = $('admin-sections-list-container');
    if (!container) return;
    const sections = state.adminQuizData.quiz.sections || [];
    const questions = state.adminQuizData.quiz.questions || [];

    if (sections.length === 0) {
      container.innerHTML = `<p class="muted-text" style="margin:0;">No sections added yet. Add sections like <strong>Addition</strong> or <strong>Subtraction</strong> to group your questions.</p>`;
      return;
    }

    container.innerHTML = sections.map((sec, idx) => {
      const count = questions.filter(q => q.sectionId === sec.id).length;
      return `
        <div class="section-row-admin">
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <span class="badge badge-indigo">Section ${idx + 1}</span>
            <strong style="color:var(--indigo-950); font-size:1rem;">${escapeHtml(sec.name)}</strong>
            <span class="badge badge-green">${count} question${count === 1 ? '' : 's'}</span>
            ${sec.description ? `<span class="muted-text">${escapeHtml(sec.description)}</span>` : ''}
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-ghost btn-sm" data-move-sec="${escapeHtml(sec.id)}" data-move-dir="-1" ${idx === 0 ? 'disabled' : ''} title="Move up">&uarr;</button>
            <button type="button" class="btn btn-ghost btn-sm" data-move-sec="${escapeHtml(sec.id)}" data-move-dir="1" ${idx === sections.length - 1 ? 'disabled' : ''} title="Move down">&darr;</button>
            <button type="button" class="btn btn-outline btn-sm" data-edit-sec="${escapeHtml(sec.id)}">Edit</button>
            <button type="button" class="btn btn-danger btn-sm" data-del-sec="${escapeHtml(sec.id)}">Delete</button>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('[data-move-sec]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sid = btn.getAttribute('data-move-sec');
        const dir = Number(btn.getAttribute('data-move-dir'));
        const list = [...(state.adminQuizData.quiz.sections || [])];
        const idx = list.findIndex(s => s.id === sid);
        const swapIdx = idx + dir;
        if (idx < 0 || swapIdx < 0 || swapIdx >= list.length) return;
        [list[idx], list[swapIdx]] = [list[swapIdx], list[idx]];
        try {
          const saved = await fb.saveQuizSections(list);
          state.adminQuizData.quiz.sections = saved;
          renderAdminSectionsList();
          syncQuestionSectionSelect();
          renderAdminQuestionsList();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    container.querySelectorAll('[data-edit-sec]').forEach(btn => {
      btn.addEventListener('click', () => {
        const sec = sections.find(s => s.id === btn.getAttribute('data-edit-sec'));
        if (!sec) return;
        state.editingSectionId = sec.id;
        $('sec-name').value = sec.name;
        $('sec-desc').value = sec.description || '';
        $('sec-submit-btn').textContent = 'Update Section';
        $('sec-cancel-edit').classList.remove('hidden');
        $('section-builder-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });

    container.querySelectorAll('[data-del-sec]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sid = btn.getAttribute('data-del-sec');
        const sec = sections.find(s => s.id === sid);
        if (!confirm(`Delete section "${sec?.name || ''}"? Questions in this section will be kept under "General (No Section)".`)) return;
        try {
          const nextSections = await fb.deleteQuizSection(sid, sections);
          state.adminQuizData.quiz.sections = nextSections;
          state.adminQuizData.quiz.questions = (state.adminQuizData.quiz.questions || []).map(q =>
            q.sectionId === sid ? { ...q, sectionId: '' } : q
          );
          if (state.editingSectionId === sid) resetSectionBuilderForm();
          if (state.questionSectionFilter === sid) state.questionSectionFilter = 'all';
          renderAdminSectionsList();
          syncQuestionSectionSelect();
          renderAdminQuestionsList();
          toast('Section deleted. Its questions moved to General.', 'info');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  let qbOptionsState = ['', '', '', ''];
  let qbCorrectIdxState = 0;

  function renderBuilderOptionsRows() {
    const optList = $('qb-options-list');
    if (!optList) return;
    optList.innerHTML = qbOptionsState.map((val, i) => `
      <div class="option-row-builder">
        <input type="radio" name="qb-correct" value="${i}" ${i === qbCorrectIdxState ? 'checked' : ''} title="Tick as correct answer" />
        <input type="text" class="inline-input" data-opt-idx="${i}" placeholder="Option ${i + 1}" value="${escapeHtml(val)}" />
        ${qbOptionsState.length > 2 ? `<button type="button" class="btn btn-danger btn-sm" data-rm-opt="${i}">&times;</button>` : ''}
      </div>
    `).join('');

    optList.querySelectorAll('input[name="qb-correct"]').forEach(r => {
      r.addEventListener('change', () => { qbCorrectIdxState = Number(r.value); });
    });
    optList.querySelectorAll('[data-opt-idx]').forEach(inp => {
      inp.addEventListener('input', () => {
        qbOptionsState[Number(inp.getAttribute('data-opt-idx'))] = inp.value;
        const pref = $('qb-dir')?.value || 'auto';
        const dir = resolveTextDir(inp.value || $('qb-text')?.value || '', pref);
        inp.setAttribute('dir', dir);
        inp.style.textAlign = dir === 'rtl' ? 'right' : 'left';
      });
    });
    optList.querySelectorAll('[data-rm-opt]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-rm-opt'));
        qbOptionsState.splice(idx, 1);
        if (qbCorrectIdxState >= qbOptionsState.length) qbCorrectIdxState = 0;
        renderBuilderOptionsRows();
      });
    });
    applyBuilderTextDirection();
  }

  function resetQuestionBuilderForm() {
    state.editingQuestionId = null;
    $('qb-heading').textContent = 'Add Quiz Question';
    $('qb-submit-btn').textContent = 'Add Question';
    $('qb-cancel-edit').classList.add('hidden');
    $('qb-type').value = 'optional';
    $('qb-section').value = '';
    $('qb-dir').value = 'auto';
    $('qb-points').value = '2';
    $('qb-time').value = '30';
    $('qb-text').value = '';
    $('qb-required').checked = true;
    qbOptionsState = ['', '', '', ''];
    qbCorrectIdxState = 0;
    $('qb-options-section').classList.remove('hidden');
    $('qb-descriptive-note').classList.add('hidden');
    applyBuilderTextDirection();
    renderBuilderOptionsRows();
  }

  function applyBuilderTextDirection() {
    const pref = $('qb-dir')?.value || 'auto';
    const textEl = $('qb-text');
    if (textEl) {
      const dir = resolveTextDir(textEl.value, pref);
      textEl.setAttribute('dir', dir);
      textEl.className = getQuizLangClass(textEl.value, pref);
    }
    const optList = $('qb-options-list');
    if (optList) {
      optList.querySelectorAll('[data-opt-idx]').forEach(inp => {
        const dir = resolveTextDir(inp.value || textEl?.value || '', pref);
        inp.setAttribute('dir', dir);
        inp.style.textAlign = dir === 'rtl' ? 'right' : 'left';
      });
    }
  }

  function loadQuestionIntoBuilder(q) {
    state.editingQuestionId = q.id;
    $('qb-heading').textContent = 'Edit Question';
    $('qb-submit-btn').textContent = 'Update Question';
    $('qb-cancel-edit').classList.remove('hidden');
    $('qb-type').value = q.type;
    syncQuestionSectionSelect(q.sectionId || '');
    $('qb-dir').value = (q.textDir === 'rtl' || q.textDir === 'ltr') ? q.textDir : 'auto';
    $('qb-points').value = q.points;
    $('qb-time').value = q.timeLimit;
    $('qb-text').value = q.text;
    $('qb-required').checked = Boolean(q.required);

    const isOpt = q.type === 'optional';
    $('qb-options-section').classList.toggle('hidden', !isOpt);
    $('qb-descriptive-note').classList.toggle('hidden', isOpt);
    qbOptionsState = isOpt && Array.isArray(q.options) && q.options.length >= 2 ? [...q.options] : ['', '', '', ''];
    qbCorrectIdxState = isOpt && Number.isInteger(q.correctOptionIndex) ? q.correctOptionIndex : 0;
    renderBuilderOptionsRows();
    applyBuilderTextDirection();
    $('question-builder-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function setupQuestionBuilderInPlace() {
    const typeSel = $('qb-type');
    const dirSel = $('qb-dir');
    qbOptionsState = ['', '', '', ''];
    qbCorrectIdxState = 0;

    typeSel.addEventListener('change', () => {
      const isOpt = typeSel.value === 'optional';
      $('qb-options-section').classList.toggle('hidden', !isOpt);
      $('qb-descriptive-note').classList.toggle('hidden', isOpt);
    });

    dirSel.addEventListener('change', applyBuilderTextDirection);
    $('qb-text').addEventListener('input', applyBuilderTextDirection);

    $('qb-add-option-btn').addEventListener('click', () => {
      qbOptionsState.push('');
      renderBuilderOptionsRows();
      applyBuilderTextDirection();
    });

    $('qb-cancel-edit').addEventListener('click', resetQuestionBuilderForm);

    renderBuilderOptionsRows();
    applyBuilderTextDirection();

    $('question-builder-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = $('qb-submit-btn');
      const wasEditing = Boolean(state.editingQuestionId);
      submitBtn.disabled = true;
      submitBtn.textContent = wasEditing ? 'Updating...' : 'Adding...';

      const payload = {
        type: typeSel.value,
        sectionId: $('qb-section').value || '',
        textDir: dirSel.value || 'auto',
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
          const idx = state.adminQuizData.quiz.questions.findIndex(x => x.id === savedQ.id);
          if (idx > -1) state.adminQuizData.quiz.questions[idx] = { ...state.adminQuizData.quiz.questions[idx], ...savedQ };
          toast('Question updated!', 'success');
        } else {
          state.adminQuizData.quiz.questions.push(savedQ);
          toast('Question added!', 'success');
        }
        recalcAdminQuizMaxScore();
        resetQuestionBuilderForm();
        renderAdminSectionsList();
        renderAdminQuestionsList();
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
    const questions = state.adminQuizData.quiz.questions || [];
    const sections = state.adminQuizData.quiz.sections || [];
    const sectionMap = new Map(sections.map(s => [s.id, s.name]));
    const filter = state.questionSectionFilter || 'all';

    const renderQuestionCard = (q, displayNum) => {
      const secName = q.sectionId ? (sectionMap.get(q.sectionId) || '') : '';
      const qDir = resolveTextDir(q.text, q.textDir || 'auto');
      const qLangCls = getQuizLangClass(q.text, q.textDir || 'auto');
      const dirBadge = qDir === 'rtl' ? 'R→L' : 'L→R';
      return `
        <div class="question-card-admin">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap;">
            <div style="flex:1; min-width:0;">
              <span class="badge badge-indigo">Q${displayNum}</span>
              ${secName ? `<span class="badge badge-indigo">${escapeHtml(secName)}</span>` : `<span class="badge badge-amber">General</span>`}
              <span class="badge ${q.type === 'optional' ? 'badge-green' : 'badge-amber'}">${q.type === 'optional' ? 'Optional' : 'Descriptive'}</span>
              <span class="badge badge-indigo">${dirBadge}</span>
              <span class="badge badge-indigo">${q.points} Mark(s) &bull; ${q.timeLimit}s</span>
              ${q.required ? `<span class="badge badge-red">Required</span>` : ''}
              <p class="${qLangCls}" dir="${qDir}" style="margin:10px 0 4px; font-weight:700; color:var(--slate-900);">${escapeHtml(q.text)}</p>
            </div>
            <div style="display:flex; gap:8px;">
              <button type="button" class="btn btn-outline btn-sm" data-edit-q="${escapeHtml(q.id)}">Edit</button>
              <button type="button" class="btn btn-danger btn-sm" data-del-q="${escapeHtml(q.id)}">Delete</button>
            </div>
          </div>
          ${q.type === 'optional' ? `
            <ul class="option-list-preview" dir="${qDir}">
              ${(q.options || []).map((opt, oi) => `
                <li class="${oi === q.correctOptionIndex ? 'correct-opt' : ''} ${getQuizLangClass(opt, q.textDir || 'auto')}" dir="${resolveTextDir(opt, q.textDir || 'auto')}">
                  ${oi === q.correctOptionIndex ? '&#10003; ' : ''}${escapeHtml(opt)}
                </li>
              `).join('')}
            </ul>
          ` : ''}
        </div>
      `;
    };

    let bodyHtml = '';
    if (questions.length === 0) {
      bodyHtml = `<p class="muted-text">No questions added yet.</p>`;
    } else if (sections.length === 0 || filter !== 'all') {
      const filtered = filter === 'all'
        ? questions
        : (filter === '__none__'
            ? questions.filter(q => !q.sectionId || !sectionMap.has(q.sectionId))
            : questions.filter(q => q.sectionId === filter));
      bodyHtml = filtered.length === 0
        ? `<p class="muted-text">No questions in this section yet.</p>`
        : filtered.map((q, idx) => renderQuestionCard(q, idx + 1)).join('');
    } else {
      let counter = 0;
      const groups = sections.map(sec => ({
        title: sec.name,
        desc: sec.description || '',
        items: questions.filter(q => q.sectionId === sec.id)
      }));
      const uncategorized = questions.filter(q => !q.sectionId || !sectionMap.has(q.sectionId));
      if (uncategorized.length > 0) {
        groups.push({ title: 'General (No Section)', desc: '', items: uncategorized });
      }
      bodyHtml = groups
        .filter(g => g.items.length > 0)
        .map(g => `
          <div class="question-section-group">
            <div class="question-section-group-head">
              <strong>${escapeHtml(g.title)}</strong>
              <span class="badge badge-indigo">${g.items.length} question${g.items.length === 1 ? '' : 's'}</span>
            </div>
            ${g.desc ? `<p class="muted-text" style="margin:0 0 10px;">${escapeHtml(g.desc)}</p>` : ''}
            ${g.items.map(q => renderQuestionCard(q, ++counter)).join('')}
          </div>
        `).join('');
    }

    container.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
        <h3 style="margin:0; color:var(--indigo-950);">Questions List (${questions.length})</h3>
        ${sections.length > 0 ? `
          <select id="ql-section-filter" class="inline-input" style="max-width:260px;">
            <option value="all" ${filter === 'all' ? 'selected' : ''}>All Sections</option>
            ${sections.map(s => `<option value="${escapeHtml(s.id)}" ${filter === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            <option value="__none__" ${filter === '__none__' ? 'selected' : ''}>General (No Section)</option>
          </select>
        ` : ''}
      </div>
      ${bodyHtml}
    `;

    const filterSel = $('ql-section-filter');
    if (filterSel) {
      filterSel.addEventListener('change', (e) => {
        state.questionSectionFilter = e.target.value;
        renderAdminQuestionsList();
      });
    }

    container.querySelectorAll('[data-edit-q]').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = questions.find(x => x.id === btn.getAttribute('data-edit-q'));
        if (q) loadQuestionIntoBuilder(q);
      });
    });

    container.querySelectorAll('[data-del-q]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const qid = btn.getAttribute('data-del-q');
        if (!confirm('Delete this question?')) return;
        await fb.deleteQuizQuestion(qid);
        state.adminQuizData.quiz.questions = state.adminQuizData.quiz.questions.filter(x => x.id !== qid);
        if (state.editingQuestionId === qid) resetQuestionBuilderForm();
        recalcAdminQuizMaxScore();
        renderAdminSectionsList();
        renderAdminQuestionsList();
        toast('Question deleted.', 'info');
      });
    });
  }

  function renderAdminSubmissionsTable() {
    const container = $('admin-submissions-container');
    if (!container) return;
    const submissions = state.adminQuizData.submissions || [];

    container.innerHTML = `
      <div class="card-header">
        <div>
          <h2 class="card-title">Participant Scores (${submissions.length})</h2>
          <p class="modal-sub">Sorted by earliest submission first. Click a participant's name to view their answers, grade descriptive questions, and publish their total score.</p>
        </div>
        ${submissions.length > 0 ? `<button type="button" id="publish-all-btn" class="btn btn-success btn-sm">Publish All Scores</button>` : ''}
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Participant Name</th>
              <th>Register ID</th>
              <th>Submitted At</th>
              <th>Score</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${submissions.length === 0 ? `<tr><td colspan="7" class="muted-text">No quiz submissions yet.</td></tr>` : submissions.map((sub, idx) => `
              <tr>
                <td><strong>${sub.status === 'submitted' ? idx + 1 : '—'}</strong></td>
                <td>
                  <button type="button" class="clickable-name" data-grade-sub="${escapeHtml(sub.id)}">
                    ${escapeHtml(sub.userName)}
                  </button>
                </td>
                <td>${escapeHtml(sub.registerId)}</td>
                <td style="white-space:nowrap;">${sub.submittedAt ? escapeHtml(formatDateTime(sub.submittedAt)) : `<span class="muted-text">In progress</span>`}</td>
                <td><strong>${sub.totalScore} / ${sub.maxScore}</strong></td>
                <td>
                  ${sub.shuffled ? `<span class="badge badge-indigo">Shuffled Order</span> ` : ''}
                  ${sub.malpractice ? `<span class="badge badge-red" title="${escapeHtml(sub.malpracticeReason)}">Malpractice Auto-Submit</span> ` : ''}
                  ${sub.autoSubmittedBySchedule ? `<span class="badge badge-amber">Time Up Auto-Submit</span> ` : ''}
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
                  <button type="button" class="btn btn-danger btn-sm" data-delete-sub="${escapeHtml(sub.id)}" data-delete-sub-name="${escapeHtml(sub.userName)}">
                    Remove
                  </button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

    container.querySelectorAll('[data-grade-sub]').forEach(btn => {
      btn.addEventListener('click', () => {
        const sub = submissions.find(s => s.id === btn.getAttribute('data-grade-sub'));
        if (sub) openGradeModal(sub);
      });
    });

    container.querySelectorAll('[data-toggle-pub]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-toggle-pub');
        const published = btn.getAttribute('data-pub-val') === 'true';
        await fb.updateSubmissionGrade(id, { published });
        const target = submissions.find(s => s.id === id);
        if (target) target.published = published;
        toast(published ? 'Result published to participant!' : 'Result unpublished.', 'success');
        renderAdminSubmissionsTable();
      });
    });

    container.querySelectorAll('[data-delete-sub]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-delete-sub');
        const name = btn.getAttribute('data-delete-sub-name') || 'this participant';
        if (!confirm(`Remove quiz submission for ${name}? They will be able to attempt and submit the quiz again during their scheduled time.`)) return;
        btn.disabled = true;
        btn.textContent = 'Removing...';
        try {
          await fb.deleteQuizSubmission(id);
          state.adminQuizData.submissions = submissions.filter(s => s.id !== id);
          toast(`Quiz submission removed for ${name}. They can re-attempt during their scheduled window.`, 'success');
          renderAdminSubmissionsTable();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Remove';
          toast(err.message, 'error');
        }
      });
    });

    const pubAllBtn = $('publish-all-btn');
    if (pubAllBtn) {
      pubAllBtn.addEventListener('click', async () => {
        await fb.publishAllSubmissions(true);
        submissions.forEach(s => { if (s.status === 'submitted') s.published = true; });
        toast('All submitted scores published!', 'success');
        renderAdminSubmissionsTable();
      });
    }
  }

  function openGradeModal(sub) {
    $('grade-modal-title').textContent = `${sub.userName} (${sub.registerId})`;
    $('grade-modal-sub').textContent = `Current Total: ${sub.totalScore} / ${sub.maxScore} pts` +
      (sub.malpractice ? ` — Malpractice Flag: ${sub.malpracticeReason}` : '');

    const body = $('grade-modal-body');
    body.innerHTML = (sub.answers || []).map((ans, idx) => {
      const qDir = resolveTextDir(ans.questionText, ans.textDir || 'auto');
      const qCls = getQuizLangClass(ans.questionText, ans.textDir || 'auto');
      let answerHtml = '';
      if (ans.type === 'optional') {
        const chosen = Number.isInteger(ans.selectedOptionIndex) ? ans.options[ans.selectedOptionIndex] : 'No answer';
        const correct = Number.isInteger(ans.correctOptionIndex) ? ans.options[ans.correctOptionIndex] : 'N/A';
        const isCorrect = ans.selectedOptionIndex === ans.correctOptionIndex;
        answerHtml = `
          <div><strong>Participant Answer:</strong> <span class="${isCorrect ? 'badge badge-green' : 'badge badge-red'} ${getQuizLangClass(chosen, ans.textDir || 'auto')}" dir="${resolveTextDir(chosen, ans.textDir || 'auto')}">${escapeHtml(chosen)}</span></div>
          <div style="margin-top:4px;"><strong>Correct Answer:</strong> <span class="${getQuizLangClass(correct, ans.textDir || 'auto')}" dir="${resolveTextDir(correct, ans.textDir || 'auto')}">${escapeHtml(correct)}</span></div>
        `;
      } else {
        const aDir = resolveTextDir(ans.textAnswer || '', ans.textDir || 'auto');
        answerHtml = `
          <div style="margin-top:6px;">
            <strong>Participant Answer (Descriptive):</strong>
            <div class="instructions-box ${getQuizLangClass(ans.textAnswer || '', ans.textDir || 'auto')}" dir="${aDir}" style="margin-top:6px; background:#fff;">${escapeHtml(ans.textAnswer || 'No written answer')}</div>
          </div>
        `;
      }

      return `
        <div class="question-card-admin">
          ${ans.sectionName ? `<div class="quiz-section-banner quiz-section-banner-sm"><span>Section:</span> ${escapeHtml(ans.sectionName)}</div>` : ''}
          <div style="display:flex; justify-content:space-between; gap:10px; align-items:center; flex-wrap:wrap;">
            <strong class="${qCls}" dir="${qDir}" style="flex:1; min-width:220px;">Q${idx + 1}. ${escapeHtml(ans.questionText)}</strong>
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
      <button type="button" id="gm-remove-btn" class="btn btn-danger" style="margin-right:auto;">Remove Submission</button>
      <button type="button" class="btn btn-ghost" data-close-modal="grade-modal">Close</button>
      <button type="button" id="gm-save-btn" class="btn btn-outline">Save Points</button>
      <button type="button" id="gm-publish-btn" class="btn btn-success">Save &amp; Publish Score</button>
    `;

    async function submitGrades(publishFlag) {
      const answers = [...body.querySelectorAll('.grade-point-input')].map(inp => ({
        questionId: inp.getAttribute('data-qid'),
        awardedPoints: Number(inp.value) || 0
      }));
      const payload = { answers };
      if (typeof publishFlag === 'boolean') payload.published = publishFlag;
      try {
        await fb.updateSubmissionGrade(sub.id, payload);
        for (const upd of answers) {
          const a = (sub.answers || []).find(x => x.questionId === upd.questionId);
          if (a) a.awardedPoints = Math.min(Math.max(0, upd.awardedPoints), a.maxPoints);
        }
        sub.totalScore = (sub.answers || []).reduce((s, a) => s + (Number(a.awardedPoints) || 0), 0);
        if (typeof publishFlag === 'boolean') sub.published = publishFlag;
        closeModal('grade-modal');
        toast(publishFlag ? 'Points saved & published!' : 'Points saved!', 'success');
        renderAdminSubmissionsTable();
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    $('gm-remove-btn').addEventListener('click', async () => {
      if (!confirm(`Remove quiz submission for ${sub.userName}? They will be able to attempt and submit the quiz again during their scheduled time.`)) return;
      try {
        await fb.deleteQuizSubmission(sub.id);
        state.adminQuizData.submissions = (state.adminQuizData.submissions || []).filter(s => s.id !== sub.id);
        closeModal('grade-modal');
        toast(`Quiz submission removed for ${sub.userName}. They can re-attempt during their scheduled window.`, 'success');
        renderAdminSubmissionsTable();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    $('gm-save-btn').addEventListener('click', () => submitGrades(undefined));
    $('gm-publish-btn').addEventListener('click', () => submitGrades(true));
    openModal('grade-modal');
  }

  // ==================== USER: QUIZ PAGE ====================
  async function renderUserQuizPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading quiz details...</div>`;
    try {
      const data = await fb.getUserQuizOverview(state.user.id);

      let actionSection = '';
      if (data.attempted) {
        if (data.published && data.result) {
          actionSection = `
            <div class="card" style="background:linear-gradient(135deg, #ecfdf5, #dcfce7); border-color:#86efac;">
              <h3 style="margin:0 0 6px; color:#14532d; font-size:1.35rem;">
                Your Published Score: ${data.result.totalScore} / ${data.result.maxScore}
              </h3>
              <p style="margin:0 0 14px; color:#166534;">Admin has published your final quiz marks.</p>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr><th>#</th><th>Question</th><th>Type</th><th>Points</th></tr>
                  </thead>
                  <tbody>
                    ${data.result.answers.map((a, i) => `
                      <tr>
                        <td>${i + 1}</td>
                        <td class="${getQuizLangClass(a.questionText, a.textDir || 'auto')}" dir="${resolveTextDir(a.questionText, a.textDir || 'auto')}">${a.sectionName ? `<span class="badge badge-indigo" style="margin-inline-end:6px;">${escapeHtml(a.sectionName)}</span>` : ''}${escapeHtml(a.questionText)}</td>
                        <td>${escapeHtml(a.type)}</td>
                        <td><strong>${a.awardedPoints} / ${a.maxPoints}</strong></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          `;
        } else {
          actionSection = `
            <div class="instructions-box" style="border-left-color:${data.malpractice ? 'var(--red-600)' : (data.autoSubmittedBySchedule ? 'var(--amber-600)' : 'var(--green-600)')}; background:${data.malpractice ? 'var(--red-100)' : (data.autoSubmittedBySchedule ? 'var(--amber-100)' : 'var(--green-100)')}; color:${data.malpractice ? '#7f1d1d' : (data.autoSubmittedBySchedule ? '#92400e' : '#14532d')};">
              ${data.malpractice
                ? `<strong>Quiz Auto-Submitted (Malpractice Detected):</strong> ${escapeHtml(data.malpracticeReason || 'Rule violation')}.<br/>`
                : (data.autoSubmittedBySchedule
                    ? `<strong>Quiz Auto-Submitted (Scheduled Time Ended):</strong> Your answers were automatically submitted when the quiz window closed.<br/>`
                    : `<strong>Quiz Submitted Successfully!</strong><br/>`)}
              Your score will be displayed here once the Admin reviews and publishes the results.
            </div>
          `;
        }
      } else {
        actionSection = `
          <div style="margin-top:20px; display:flex; align-items:center; gap:14px; flex-wrap:wrap;">
            <button type="button" id="start-quiz-btn" class="btn btn-primary" ${data.canStart ? '' : 'disabled'}>
              Start Quiz (Fullscreen)
            </button>
            <span class="badge ${data.canStart ? 'badge-green' : 'badge-amber'}">
              ${escapeHtml(data.windowMessage)}
            </span>
          </div>
        `;
      }

      main.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Al-Bayan Qur'an Quiz</h2>
              <p class="modal-sub">
                Schedule: <strong>${escapeHtml(formatDateTime(data.startTime))}</strong> to <strong>${escapeHtml(formatDateTime(data.endTime))}</strong>
              </p>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
              ${data.isCustomSchedule ? `<span class="badge badge-indigo">Personal Schedule</span>` : ''}
              <span class="badge badge-indigo">${data.questionCount} Questions &bull; ${data.totalMaxPoints} Marks</span>
            </div>
          </div>

          <!-- Instructions heading + point-by-point -->
          <div class="instructions-box instructions-section instructions-malayalam">
            ${renderInstructionsSectionHtml('ക്വിസ് നിർദ്ദേശങ്ങൾ (Quiz Instructions)', data.instructions || '')}
          </div>

          <div style="margin-top:18px;">
            ${actionSection}
          </div>
        </div>
      `;

      const startBtn = $('start-quiz-btn');
      if (startBtn && data.canStart) {
        startBtn.addEventListener('click', startQuizSession);
      }
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function startQuizSession() {
    const mobile = isMobileOrTouch();
    fullscreenWasActive = false;
    if (document.documentElement.requestFullscreen) {
      try {
        await document.documentElement.requestFullscreen();
        fullscreenWasActive = Boolean(document.fullscreenElement);
      } catch {
        // Mobile browsers (e.g. iOS Safari) may block programmatic fullscreen
        if (!mobile) {
          toast('Fullscreen permission is required to start the quiz.', 'error');
          return;
        }
      }
    } else if (!mobile) {
      toast('Fullscreen permission is required to start the quiz.', 'error');
      return;
    }

    try {
      const data = await fb.startUserQuiz(state.user);
      state.quizQuestions = data.questions;
      state.quizCurrentIdx = 0;
      state.quizAnswers = {};
      state.submittingQuiz = false;
      state.quizWindowEndsAtMs = data.endTime ? new Date(data.endTime).getTime() : 0;
      clearInterval(state.quizWindowTimerHandle);
      quizSessionActive = true;
      state.malpracticeArmed = false;
      lastLangSwitchAt = 0;
      mobileInputActive = false;
      lastMobileInputAt = 0;
      clearTimeout(langBlurCheckTimer);

      if (state.quizWindowEndsAtMs && Number.isFinite(state.quizWindowEndsAtMs)) {
        state.quizWindowTimerHandle = setInterval(() => {
          if (!quizSessionActive || state.submittingQuiz) return;
          if (Date.now() >= state.quizWindowEndsAtMs) {
            triggerScheduledEndAutoSubmit();
          }
        }, 500);
      }

      $('quiz-runner-overlay').classList.remove('hidden');
      renderActiveQuestion();

      setTimeout(() => {
        if (quizSessionActive) {
          state.malpracticeArmed = true;
        }
      }, 900);
    } catch (err) {
      quizSessionActive = false;
      fullscreenWasActive = false;
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      toast(err.message, 'error');
      renderUserQuizPage();
    }
  }

  function renderActiveQuestion() {
    clearInterval(state.quizTimerHandle);
    const questions = state.quizQuestions;
    const idx = state.quizCurrentIdx;
    const q = questions[idx];
    if (!q) {
      finishAndSubmitQuiz(false, '');
      return;
    }

    $('qr-progress-text').textContent = `Question ${idx + 1} / ${questions.length}`;
    const dotsWrap = $('qr-progress-dots');
    if (dotsWrap) {
      if (questions.length <= 40) {
        dotsWrap.innerHTML = questions.map((_, i) =>
          `<span class="qr-prog-seg ${i < idx ? 'done' : (i === idx ? 'active' : '')}"></span>`
        ).join('');
      } else {
        const pctOverall = Math.round(((idx + 1) / questions.length) * 100);
        dotsWrap.innerHTML = `<div class="qr-overall-track"><div class="qr-overall-fill" style="width:${pctOverall}%"></div></div>`;
      }
    }
    const card = $('qr-question-card');
    card.classList.remove('card-anim-enter');
    void card.offsetWidth;
    card.classList.add('card-anim-enter');
    const saved = state.quizAnswers[q.id] || {};
    mobileInputActive = false;

    const qDir = resolveTextDir(q.text, q.textDir || 'auto');
    const qLangCls = getQuizLangClass(q.text, q.textDir || 'auto');
    const answerInitDir = resolveTextDir(saved.textAnswer || q.text, q.textDir || 'auto');
    const isDescriptive = q.type === 'descriptive';

    card.innerHTML = `
      ${q.sectionName ? `
        <div class="qr-section-banner">
          <span class="qr-section-label-pill">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
            SECTION
          </span>
          <strong class="qr-section-name ${getQuizLangClass(q.sectionName, 'auto')}" dir="${resolveTextDir(q.sectionName, 'auto')}">${escapeHtml(q.sectionName)}</strong>
        </div>
      ` : ''}
      <div class="qr-question-meta-row">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <span class="badge badge-indigo">${q.points} Mark(s)</span>
          <span class="badge ${isDescriptive ? 'badge-amber' : 'badge-green'}">${isDescriptive ? 'Descriptive' : 'MCQ'}</span>
        </div>
        ${q.required ? `<span class="badge badge-red">* Required</span>` : `<span class="badge badge-amber">Optional</span>`}
      </div>
      <h2 class="qr-question-text quiz-question-heading ${qLangCls}" dir="${qDir}">
        <span class="quiz-q-num">${idx + 1}.</span> ${escapeHtml(q.text)}
      </h2>

      ${q.type === 'optional' ? `
        <div id="qr-options-wrap" class="quiz-options-wrap ${qDir === 'rtl' ? 'is-rtl' : 'is-ltr'}" dir="${qDir}">
          ${q.options.map((opt, oi) => {
            const optDir = resolveTextDir(opt, q.textDir || 'auto');
            const optCls = getQuizLangClass(opt, q.textDir || 'auto');
            return `
              <div class="quiz-option-choice ${saved.selectedOptionIndex === oi ? 'selected' : ''} ${optDir === 'rtl' ? 'opt-rtl' : 'opt-ltr'}" data-opt-choice="${oi}" dir="${optDir}" style="--opt-delay:${oi * 45}ms;">
                <input type="radio" name="qr-opt" value="${oi}" ${saved.selectedOptionIndex === oi ? 'checked' : ''} style="pointer-events:none;" />
                <span class="qr-opt-text ${optCls}" dir="${optDir}">${escapeHtml(opt)}</span>
              </div>
            `;
          }).join('')}
        </div>
      ` : `
        <div class="form-group">
          <label for="qr-desc-input" class="qr-desc-label">നിങ്ങളുടെ ഉത്തരം എഴുതുക (Write Your Answer)</label>
          <textarea id="qr-desc-input" class="qr-desc-textarea ${getQuizLangClass(saved.textAnswer || q.text, q.textDir || 'auto')}" dir="${answerInitDir}" rows="5" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Type your answer here...">${escapeHtml(saved.textAnswer || '')}</textarea>
          <p class="qr-kb-hint">💻 Computer: switch language with <strong>Alt + Shift</strong> &bull; 📱 Mobile: on-screen keyboard is allowed</p>
        </div>
      `}

      <div class="qr-action-bar">
        <button type="button" id="qr-next-btn" class="btn btn-primary qr-next-btn">
          ${idx === questions.length - 1 ? 'Submit Quiz' : 'Next Question &rarr;'}
        </button>
      </div>
    `;

    if (q.type === 'optional') {
      card.querySelectorAll('[data-opt-choice]').forEach(el => {
        el.addEventListener('click', () => {
          const oi = Number(el.getAttribute('data-opt-choice'));
          state.quizAnswers[q.id] = { questionId: q.id, selectedOptionIndex: oi };
          card.querySelectorAll('[data-opt-choice]').forEach(c => {
            const match = Number(c.getAttribute('data-opt-choice')) === oi;
            c.classList.toggle('selected', match);
            c.querySelector('input').checked = match;
          });
        });
      });
    } else {
      const ta = $('qr-desc-input');
      const markMobileTyping = () => {
        mobileInputActive = true;
        lastMobileInputAt = Date.now();
      };
      ta.addEventListener('touchstart', markMobileTyping, { passive: true });
      ta.addEventListener('focus', markMobileTyping);
      ta.addEventListener('compositionstart', markMobileTyping);
      ta.addEventListener('compositionend', () => { lastMobileInputAt = Date.now(); });
      ta.addEventListener('blur', () => {
        lastMobileInputAt = Date.now();
        mobileInputActive = false;
      });
      ta.addEventListener('input', () => {
        markMobileTyping();
        state.quizAnswers[q.id] = { questionId: q.id, textAnswer: ta.value };
        const liveDir = resolveTextDir(ta.value || q.text, q.textDir || 'auto');
        ta.setAttribute('dir', liveDir);
        ta.className = `qr-desc-textarea ${getQuizLangClass(ta.value || q.text, q.textDir || 'auto')}`;
      });
    }

    $('qr-next-btn').addEventListener('click', () => {
      if (q.required) {
        const ans = state.quizAnswers[q.id];
        const hasVal = q.type === 'optional'
          ? Number.isInteger(ans?.selectedOptionIndex)
          : Boolean(ans?.textAnswer && ans.textAnswer.trim().length > 0);
        if (!hasVal) {
          toast('This question is required. Please provide an answer before continuing.', 'warning');
          return;
        }
      }
      advanceQuestion();
    });

    const durationMs = (Number(q.timeLimit) || 30) * 1000;
    state.quizQuestionDuration = durationMs;
    state.quizQuestionEndsAt = Date.now() + durationMs;
    updateQuestionTimerUI();
    state.quizTimerHandle = setInterval(updateQuestionTimerUI, 200);
  }

  function triggerScheduledEndAutoSubmit() {
    if (!quizSessionActive || state.submittingQuiz) return;
    clearInterval(state.quizWindowTimerHandle);
    clearInterval(state.quizTimerHandle);
    toast('Scheduled quiz end time reached. Submitting your answers automatically...', 'warning', 5000);
    finishAndSubmitQuiz(false, '', true);
  }

  function updateQuestionTimerUI() {
    if (state.quizWindowEndsAtMs && Date.now() >= state.quizWindowEndsAtMs) {
      triggerScheduledEndAutoSubmit();
      return;
    }
    const remainingMs = Math.max(0, state.quizQuestionEndsAt - Date.now());
    const secs = Math.ceil(remainingMs / 1000);
    const ratio = state.quizQuestionDuration > 0 ? Math.max(0, Math.min(1, remainingMs / state.quizQuestionDuration)) : 0;
    const pct = ratio * 100;
    const isUrgent = secs <= 5 || ratio <= 0.25;
    const isWarning = !isUrgent && ratio <= 0.5;

    const badge = $('qr-timer-badge');
    const bar = $('qr-timer-bar');
    const ring = $('qr-timer-ring');
    const ringWrap = $('qr-timer-ring-wrap');

    badge.textContent = `${secs}s`;
    badge.classList.toggle('urgent', isUrgent);
    if (ringWrap) ringWrap.classList.toggle('urgent', isUrgent);
    if (ring) {
      const circumference = 2 * Math.PI * 23;
      ring.style.strokeDasharray = `${circumference}`;
      ring.style.strokeDashoffset = `${circumference * (1 - ratio)}`;
    }
    bar.style.width = `${pct}%`;
    bar.classList.toggle('urgent', isUrgent);
    bar.classList.toggle('warning', isWarning);

    if (remainingMs <= 0) {
      clearInterval(state.quizTimerHandle);
      advanceQuestion();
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
    clearTimeout(langBlurCheckTimer);
    clearInterval(state.quizTimerHandle);
    clearInterval(state.quizWindowTimerHandle);

    alert(`MALPRACTICE ALERT!\n\n${reason}.\nYour quiz is now being automatically submitted to the Admin.`);
    finishAndSubmitQuiz(true, reason, false);
  }

  document.addEventListener('fullscreenchange', () => {
    if (!quizSessionActive || !state.malpracticeArmed || document.fullscreenElement) return;
    if (!fullscreenWasActive) return;
    // Allow mobile soft keyboard to momentarily exit fullscreen without false malpractice
    if (isMobileOrTouch() && (mobileInputActive || Date.now() - lastMobileInputAt < 2000)) {
      clearTimeout(langBlurCheckTimer);
      langBlurCheckTimer = setTimeout(() => {
        if (quizSessionActive && state.malpracticeArmed && document.hidden) {
          triggerMalpractice('Exited quiz app during quiz');
        }
      }, 400);
      return;
    }
    triggerMalpractice('Exited fullscreen mode during quiz');
  });

  document.addEventListener('visibilitychange', () => {
    if (quizSessionActive && state.malpracticeArmed && document.hidden) {
      triggerMalpractice('Switched browser tab or minimized window');
    }
  });

  window.addEventListener('blur', () => {
    if (!quizSessionActive || !state.malpracticeArmed) return;

    // On mobile: allow using the on-screen keyboard and switching mobile keyboard languages safely
    if (isMobileOrTouch() && (mobileInputActive || Date.now() - lastMobileInputAt < 2200)) {
      clearTimeout(langBlurCheckTimer);
      langBlurCheckTimer = setTimeout(() => {
        if (quizSessionActive && state.malpracticeArmed && document.hidden) {
          triggerMalpractice('Switched app or browser tab during quiz');
        }
      }, 450);
      return;
    }

    // On desktop: allow brief focus flicker caused by Alt+Shift keyboard language switcher
    if (Date.now() - lastLangSwitchAt < 1800) {
      clearTimeout(langBlurCheckTimer);
      langBlurCheckTimer = setTimeout(() => {
        if (
          quizSessionActive &&
          state.malpracticeArmed &&
          (!document.hasFocus() || document.hidden || (fullscreenWasActive && !document.fullscreenElement))
        ) {
          triggerMalpractice('Window lost focus during quiz');
        }
      }, 350);
      return;
    }

    triggerMalpractice('Window lost focus during quiz');
  });

  async function finishAndSubmitQuiz(malpractice, malpracticeReason, autoSubmittedBySchedule = false) {
    if (state.submittingQuiz) return;
    state.submittingQuiz = true;
    quizSessionActive = false;
    state.malpracticeArmed = false;
    state.quizWindowEndsAtMs = 0;
    clearTimeout(langBlurCheckTimer);
    clearInterval(state.quizTimerHandle);
    clearInterval(state.quizWindowTimerHandle);

    const answers = state.quizQuestions.map(q => ({
      questionId: q.id,
      selectedOptionIndex: state.quizAnswers[q.id]?.selectedOptionIndex ?? null,
      textAnswer: state.quizAnswers[q.id]?.textAnswer ?? ''
    }));

    try {
      await fb.submitUserQuiz(state.user.id, {
        answers,
        malpractice,
        malpracticeReason,
        autoSubmittedBySchedule
      });
      toast(
        malpractice
          ? 'Quiz auto-submitted due to malpractice.'
          : (autoSubmittedBySchedule
              ? 'Quiz auto-submitted as the scheduled time ended.'
              : 'Quiz submitted successfully!'),
        malpractice ? 'error' : (autoSubmittedBySchedule ? 'warning' : 'success')
      );
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      $('quiz-runner-overlay').classList.add('hidden');
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      renderUserQuizPage();
    }
  }

  // ==================== ADMIN: FILES PAGE ====================
  function getFilesWindowBadgeMeta(status) {
    if (status === 'open') return { cls: 'badge-green', text: 'Upload Open' };
    if (status === 'upcoming') return { cls: 'badge-amber', text: 'Opens Soon' };
    if (status === 'closed') return { cls: 'badge-red', text: 'Upload Closed' };
    return { cls: 'badge-amber', text: 'Not Scheduled' };
  }

  function getDocTypeLabel(fileObj) {
    const ext = String(fileObj?.extension || fileObj?.originalName || '').toLowerCase();
    if (ext.endsWith('.pdf') || fileObj?.mimeType === 'application/pdf') return { label: 'PDF', cls: 'badge-red' };
    if (ext.endsWith('.doc') || ext.endsWith('.docx')) return { label: 'WORD', cls: 'badge-indigo' };
    return { label: 'FILE', cls: 'badge-amber' };
  }

  function getDocDownloadUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    // fl_attachment is supported on Cloudinary /image/upload/ assets; keep /raw/upload/ URLs untouched
    const match = raw.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/i);
    if (match && !/^fl_attachment/i.test(match[2])) {
      return `${match[1]}fl_attachment/${match[2]}`;
    }
    return raw;
  }

  async function downloadDocumentFile(url, originalName, btn) {
    if (!url) return;
    const prevText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Downloading...';
    }
    try {
      const resp = await fetch(getDocDownloadUrl(url));
      if (!resp.ok) {
        if (resp.status === 401 || resp.status === 403) {
          throw new Error('Download blocked by Cloudinary (HTTP ' + resp.status + ' — deny or ACL failure). Enable "Allow delivery of PDF and ZIP files" in Cloudinary Settings → Security.');
        }
        throw new Error(`Download failed (HTTP ${resp.status}).`);
      }
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = originalName || 'document';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
    } catch (err) {
      toast(err.message, 'error', 7000);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevText || 'Download';
      }
    }
  }

  async function renderAdminFilesPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading files...</div>`;
    try {
      const data = await fb.getAdminFiles();
      const startLocal = toLocalInputValue(data.filesStartTime);
      const endLocal = toLocalInputValue(data.filesEndTime);
      const meta = getFilesWindowBadgeMeta(data.window?.status);

      main.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Files Submission Schedule</h2>
              <p class="modal-sub">Users can upload PDF or Word files (.pdf, .doc, .docx) strictly under 50 MB, only after Start Date &amp; Time and before End Date &amp; Time.</p>
            </div>
            <span id="admin-files-badge" class="badge ${meta.cls}">${meta.text}</span>
          </div>
          <form id="files-schedule-form">
            <div class="form-grid">
              <div class="form-group">
                <label for="admin-files-start">Start Date &amp; Time *</label>
                <input type="datetime-local" id="admin-files-start" value="${escapeHtml(startLocal)}" required />
              </div>
              <div class="form-group">
                <label for="admin-files-end">End Date &amp; Time *</label>
                <input type="datetime-local" id="admin-files-end" value="${escapeHtml(endLocal)}" required />
              </div>
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
              <button type="submit" id="admin-files-save-btn" class="btn btn-primary">Save Schedule</button>
              <button type="button" id="clear-files-schedule-btn" class="btn btn-ghost">Clear</button>
            </div>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">File Upload Instructions</h2>
              <p class="modal-sub">Displayed as a point-by-point list on the user's Files page. Write one instruction per line.</p>
            </div>
          </div>
          <form id="admin-files-instructions-form">
            <div class="form-group">
              <label for="admin-files-instructions-input">Instructions (one point per line)</label>
              <textarea id="admin-files-instructions-input" rows="5" placeholder="Type each instruction on a new line...">${escapeHtml(data.filesInstructions || '')}</textarea>
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
              <button type="submit" id="admin-files-instructions-save-btn" class="btn btn-primary">Save Instructions</button>
              <button type="button" id="admin-files-instructions-preview-btn" class="btn btn-outline btn-sm">Preview</button>
            </div>
          </form>
          <div id="admin-files-instructions-preview" class="instructions-preview-box hidden" style="margin-top:16px;">
            ${renderInstructionsSectionHtml('File Upload Instructions', data.filesInstructions || '')}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">All Uploaded Files (${data.files.length})</h2>
          </div>
          <div class="files-stack">
            ${data.files.length === 0
              ? `<p class="muted-text">No participants have uploaded PDF or Word files yet.</p>`
              : data.files.map(item => {
                  const typeMeta = getDocTypeLabel(item.file);
                  return `
                    <div class="file-item-card">
                      <div class="file-item-head">
                        <div style="display:flex; align-items:center; gap:12px;">
                          ${item.profilePic
                            ? `<img src="${escapeHtml(item.profilePic)}" class="profile-avatar-circle" style="border-color:var(--indigo-700);" alt="" />`
                            : `<div class="admin-avatar-badge">${escapeHtml((item.name || 'U')[0].toUpperCase())}</div>`}
                          <div>
                            <strong style="font-size:1.02rem; color:var(--indigo-950);">${escapeHtml(item.name)}</strong>
                            <div class="muted-text">Register ID: <strong>${escapeHtml(item.registerId)}</strong> &bull; ${escapeHtml(item.place)}</div>
                          </div>
                        </div>
                        <span class="badge badge-indigo">Uploaded: ${escapeHtml(formatDateTime(item.file.uploadedAt))}</span>
                      </div>
                      <div class="file-item-body">
                        <div class="file-meta-info">
                          <span class="badge ${typeMeta.cls}">${typeMeta.label}</span>
                          <strong class="file-name-text">${escapeHtml(item.file.originalName)}</strong>
                          <span class="muted-text">(${formatBytes(item.file.size)})</span>
                        </div>
                        <div style="display:flex; gap:8px; flex-wrap:wrap;">
                          <a href="${escapeHtml(item.file.url)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Open</a>
                          <button type="button" class="btn btn-primary btn-sm" data-download-file="${escapeHtml(item.file.url)}" data-download-name="${escapeHtml(item.file.originalName)}">Download</button>
                          <button type="button" class="btn btn-danger btn-sm" data-remove-file="${escapeHtml(item.userId)}" data-remove-file-name="${escapeHtml(item.name)}">Remove File</button>
                        </div>
                      </div>
                    </div>
                  `;
                }).join('')}
          </div>
        </div>
      `;

      $('files-schedule-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const startIso = fromLocalInputValue($('admin-files-start').value);
        const endIso = fromLocalInputValue($('admin-files-end').value);
        if (!startIso || !endIso) {
          toast('Please set both Start Date & Time and End Date & Time.', 'warning');
          return;
        }
        const btn = $('admin-files-save-btn');
        btn.disabled = true;
        btn.textContent = 'Saving...';
        try {
          await fb.saveFilesScheduleSettings({ filesStartTime: startIso, filesEndTime: endIso });
          toast('Files schedule saved!', 'success');
          renderAdminFilesPage();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Save Schedule';
          toast(err.message, 'error');
        }
      });

      $('clear-files-schedule-btn').addEventListener('click', async () => {
        try {
          await fb.saveFilesScheduleSettings({ filesStartTime: '', filesEndTime: '' });
          toast('Files schedule cleared.', 'info');
          renderAdminFilesPage();
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      $('admin-files-instructions-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('admin-files-instructions-save-btn');
        btn.disabled = true;
        btn.textContent = 'Saving...';
        try {
          const saved = await fb.saveFilesInstructions($('admin-files-instructions-input').value);
          $('admin-files-instructions-preview').innerHTML =
            renderInstructionsSectionHtml('File Upload Instructions', saved);
          toast('File instructions saved!', 'success');
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Save Instructions';
        }
      });

      $('admin-files-instructions-preview-btn').addEventListener('click', () => {
        const box = $('admin-files-instructions-preview');
        box.innerHTML = renderInstructionsSectionHtml(
          'File Upload Instructions',
          $('admin-files-instructions-input').value
        );
        box.classList.toggle('hidden');
      });

      main.querySelectorAll('[data-download-file]').forEach(btn => {
        btn.addEventListener('click', () => {
          downloadDocumentFile(
            btn.getAttribute('data-download-file'),
            btn.getAttribute('data-download-name'),
            btn
          );
        });
      });

      main.querySelectorAll('[data-remove-file]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const uid = btn.getAttribute('data-remove-file');
          const name = btn.getAttribute('data-remove-file-name') || 'this user';
          if (!confirm(`Remove the uploaded file for ${name}? They will be able to upload again within the scheduled time.`)) return;
          btn.disabled = true;
          btn.textContent = 'Removing...';
          try {
            await fb.deleteUserFile(uid);
            toast(`File removed for ${name}.`, 'success');
            renderAdminFilesPage();
          } catch (err) {
            btn.disabled = false;
            btn.textContent = 'Remove File';
            toast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ==================== USER: FILES PAGE ====================
  async function renderUserFilesPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading file submission status...</div>`;
    try {
      const data = await fb.getUserFilesStatus(state.user.id);
      const hasFile = Boolean(data.file);
      const canUpload = Boolean(data.canUpload);
      const meta = getFilesWindowBadgeMeta(data.windowStatus);
      const typeMeta = hasFile ? getDocTypeLabel(data.file) : null;

      main.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Files Submission (PDF / Word)</h2>
              <p class="modal-sub">
                Start: <strong>${escapeHtml(formatDateTime(data.filesStartTime))}</strong> &bull;
                End: <strong>${escapeHtml(formatDateTime(data.filesEndTime))}</strong>
              </p>
            </div>
            <span class="badge ${meta.cls}">${meta.text}</span>
          </div>

          <div class="instructions-box instructions-section">
            ${renderInstructionsSectionHtml('File Upload Instructions', data.filesInstructions || '')}
          </div>

          ${canUpload ? `
            <div class="upload-box" style="margin-top:18px;">
              <p style="margin:0 0 14px; font-weight:600; color:var(--indigo-950);">
                ${hasFile ? 'You can replace your PDF or Word file until the end time (under 50 MB).' : 'Select a PDF (.pdf) or Word (.doc, .docx) file under 50 MB to upload.'}
              </p>
              <input type="file" id="user-file-input" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden />
              <button type="button" id="user-file-pick-btn" class="btn btn-primary">
                ${hasFile ? 'Replace File' : 'Upload PDF / Word File'}
              </button>

              <div id="user-file-progress-wrap" class="upload-progress-card hidden">
                <div style="display:flex; justify-content:space-between; font-weight:700; font-size:0.9rem;">
                  <span id="file-upload-status-text">Uploading file...</span>
                  <span id="file-upload-percent-text">0%</span>
                </div>
                <div class="progress-track">
                  <div id="file-upload-progress-fill" class="progress-fill"></div>
                </div>
                <div id="file-upload-size-text" class="muted-text"></div>
              </div>

              <div id="file-upload-complete-banner" class="upload-complete-banner hidden">
                <span class="tick-circle">&#10003;</span>
                <span>File Upload Completed!</span>
              </div>
            </div>
          ` : `
            <div class="instructions-box" style="margin-top:18px; border-left-color:${data.windowStatus === 'closed' ? 'var(--red-600)' : 'var(--amber-600)'}; background:${data.windowStatus === 'closed' ? 'var(--red-100)' : 'var(--amber-100)'}; color:${data.windowStatus === 'closed' ? '#7f1d1d' : '#92400e'};">
              ${escapeHtml(data.windowMessage)}
            </div>
          `}

          ${hasFile ? `
            <div class="file-item-card" style="margin-top:22px;">
              <div class="file-item-head">
                <h3 style="margin:0; color:var(--indigo-950);">Your Uploaded File</h3>
                <span class="badge badge-green">Uploaded ${escapeHtml(formatDateTime(data.file.uploadedAt))}</span>
              </div>
              <div class="file-item-body">
                <div class="file-meta-info">
                  <span class="badge ${typeMeta.cls}">${typeMeta.label}</span>
                  <strong class="file-name-text">${escapeHtml(data.file.originalName)}</strong>
                  <span class="muted-text">(${formatBytes(data.file.size)})</span>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <a href="${escapeHtml(data.file.url)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Open</a>
                  <button type="button" class="btn btn-primary btn-sm" data-download-file="${escapeHtml(data.file.url)}" data-download-name="${escapeHtml(data.file.originalName)}">Download</button>
                </div>
              </div>
            </div>
          ` : ''}
        </div>
      `;

      main.querySelectorAll('[data-download-file]').forEach(btn => {
        btn.addEventListener('click', () => {
          downloadDocumentFile(
            btn.getAttribute('data-download-file'),
            btn.getAttribute('data-download-name'),
            btn
          );
        });
      });

      if (canUpload) {
        const fileInput = $('user-file-input');
        const pickBtn = $('user-file-pick-btn');
        pickBtn.addEventListener('click', () => fileInput.click());

        fileInput.addEventListener('change', async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          if (!fb.isDocumentFile(file)) {
            toast('Only PDF (.pdf) and Word (.doc, .docx) files are allowed.', 'error');
            fileInput.value = '';
            return;
          }
          if (file.size >= 50 * 1024 * 1024) {
            toast('File size must be under 50 MB.', 'error');
            fileInput.value = '';
            return;
          }

          const wrap = $('user-file-progress-wrap');
          const fill = $('file-upload-progress-fill');
          const pctText = $('file-upload-percent-text');
          const statusText = $('file-upload-status-text');
          const sizeText = $('file-upload-size-text');
          const completeBanner = $('file-upload-complete-banner');

          wrap.classList.remove('hidden');
          completeBanner.classList.add('hidden');
          pickBtn.disabled = true;
          fill.style.width = '0%';
          pctText.textContent = '0%';
          statusText.textContent = `Uploading ${file.name}...`;

          try {
            await fb.uploadUserFile(state.user.id, file, (pct, transferred, total) => {
              fill.style.width = `${pct}%`;
              pctText.textContent = `${pct}%`;
              sizeText.textContent = `${formatBytes(transferred)} / ${formatBytes(total)}`;
              if (pct === 100) statusText.textContent = 'Finalizing upload...';
            });
            fill.style.width = '100%';
            pctText.textContent = '100%';
            statusText.textContent = 'Done!';
            completeBanner.classList.remove('hidden');
            toast('File uploaded successfully!', 'success');
            setTimeout(() => renderUserFilesPage(), 1000);
          } catch (err) {
            wrap.classList.add('hidden');
            toast(err.message, 'error', 5500);
          } finally {
            pickBtn.disabled = false;
            fileInput.value = '';
          }
        });
      }
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ==================== LIVE SPIN WHEEL (ADMIN & USER) ====================
  const spinRuntime = {
    data: null,
    selectedUserIds: new Set(),
    activeSpinId: '',
    currentRotationDeg: 0,
    animationOnly: false,
    lastTickSliceIdx: -1
  };

  // C1-continuous 2-phase easing: fast constant speed for 5s, seamless smooth slowdown for 3s (8s total)
  function evalSpinProgress(elapsedMs, fastMs = 5000, slowMs = 3000) {
    const tSec = Math.max(0, Math.min((fastMs + slowMs) / 1000, elapsedMs / 1000));
    const f = fastMs / 1000;
    const s = slowMs / 1000;
    const totalEff = f + 0.5 * s; // 6.5s effective distance factor
    if (tSec <= f) {
      return tSec / totalEff;
    }
    const u = Math.min(1, (tSec - f) / s);
    return (f + s * (u - 0.5 * u * u)) / totalEff;
  }

  function truncateSpinLabel(text, maxLen) {
    const clean = String(text || '').trim();
    if (clean.length <= maxLen) return clean;
    return clean.slice(0, Math.max(1, maxLen - 1)) + '…';
  }

  const SPIN_ICON_WHEEL = `<svg class="spin-btn-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M12 2.5v7.3M12 14.2v7.3M2.5 12h7.3M14.2 12h7.3M5.3 5.3l5.1 5.1M13.6 13.6l5.1 5.1M18.7 5.3l-5.1 5.1M10.4 13.6l-5.1 5.1"/></svg>`;
  const SPIN_ICON_EXPAND = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>`;
  const SPIN_ICON_COMPRESS = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>`;
  const SPIN_ICON_TROPHY = `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" aria-hidden="true"><defs><linearGradient id="trophyG" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fef08a"/><stop offset="50%" stop-color="#f59e0b"/><stop offset="100%" stop-color="#b45309"/></linearGradient></defs><path d="M7 4h10v6.2a5 5 0 0 1-10 0V4z" fill="url(#trophyG)" stroke="#78350f" stroke-width="1.2"/><path d="M7 6H4v1.8A3.2 3.2 0 0 0 7.2 11M17 6h3v1.8A3.2 3.2 0 0 1 16.8 11" stroke="#b45309" stroke-width="1.8" stroke-linecap="round"/><path d="M12 15.2V19M8.5 21h7M9.5 19h5v2h-5z" stroke="#92400e" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="#f59e0b"/><path d="M12 6.6l.85 1.7 1.9.28-1.38 1.34.33 1.88L12 10.9l-1.7.9.33-1.88L9.25 8.58l1.9-.28L12 6.6z" fill="#fffbeb"/></svg>`;
  const SPIN_ICON_ID = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="11" r="2"/><path d="M6.5 16c.6-1.4 1.5-2 2.5-2s1.9.6 2.5 2M14 10h4M14 14h3"/></svg>`;
  const SPIN_ICON_COLLEGE = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 10L12 5 2 10l10 5 10-5z"/><path d="M6 12.5V17c0 1.4 2.7 2.8 6 2.8s6-1.4 6-2.8v-4.5"/><path d="M22 10v5"/></svg>`;
  const SPIN_ICON_PLUS = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
  const SPIN_ICON_TRASH = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/></svg>`;

  const SPIN_RICH_GRADIENTS = [
    ['#4f46e5', '#1e1b4b'],
    ['#f59e0b', '#92400e'],
    ['#14b8a6', '#115e59'],
    ['#9333ea', '#3b0764'],
    ['#f43f5e', '#881337'],
    ['#3b82f6', '#1e3a8a'],
    ['#10b981', '#064e3b'],
    ['#d946ef', '#701a75'],
    ['#fb923c', '#9a3412'],
    ['#0ea5e9', '#0c4a6e'],
    ['#6366f1', '#312e81'],
    ['#22c55e', '#14532d']
  ];

  function drawEightPointStar(ctx, cx, cy, outerR, innerR) {
    ctx.beginPath();
    const pts = 16;
    for (let i = 0; i < pts; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = -Math.PI / 2 + (i * Math.PI) / 8;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function drawSpinWheelCanvas(canvas, items, rotationDeg = 0, opts = {}) {
    if (!canvas) return;
    const { isSpinning = false, winnerIndex = -1 } = opts;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssSize = Math.max(220, Math.round(canvas.parentElement?.clientWidth || canvas.clientWidth || 340));
    const targetW = Math.round(cssSize * dpr);
    if (canvas.width !== targetW || canvas.height !== targetW) {
      canvas.width = targetW;
      canvas.height = targetW;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssSize, cssSize);

    const cx = cssSize / 2;
    const cy = cssSize / 2;
    const outerRim = cssSize / 2 - 4;
    const rimThickness = Math.max(14, cssSize * 0.048);
    const wheelR = outerRim - rimThickness;

    // 3D beveled metallic gold outer bezel
    const rimGrad = ctx.createLinearGradient(0, 0, cssSize, cssSize);
    rimGrad.addColorStop(0, '#92400e');
    rimGrad.addColorStop(0.22, '#fef08a');
    rimGrad.addColorStop(0.45, '#f59e0b');
    rimGrad.addColorStop(0.68, '#fef9c3');
    rimGrad.addColorStop(0.88, '#d97706');
    rimGrad.addColorStop(1, '#78350f');
    ctx.beginPath();
    ctx.arc(cx, cy, outerRim, 0, Math.PI * 2);
    ctx.fillStyle = rimGrad;
    ctx.fill();

    // Inner dark recessed bezel ring
    ctx.beginPath();
    ctx.arc(cx, cy, wheelR + 4, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(254, 240, 138, 0.7)';
    ctx.stroke();

    const list = Array.isArray(items) && items.length > 0 ? items : [];
    const n = list.length;

    if (n === 0) {
      const emptyGrad = ctx.createRadialGradient(cx, cy, wheelR * 0.1, cx, cy, wheelR);
      emptyGrad.addColorStop(0, '#312e81');
      emptyGrad.addColorStop(1, '#0f172a');
      ctx.beginPath();
      ctx.arc(cx, cy, wheelR, 0, Math.PI * 2);
      ctx.fillStyle = emptyGrad;
      ctx.fill();

      drawEightPointStar(ctx, cx, cy, wheelR * 0.42, wheelR * 0.28);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.12)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.35)';
      ctx.stroke();

      ctx.fillStyle = '#fef9c3';
      ctx.font = `700 ${Math.round(cssSize * 0.044)}px "Plus Jakarta Sans", Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Select Teams to Spin', cx, cy);
      ctx.restore();
      return;
    }

    const sliceRad = (Math.PI * 2) / n;
    const rotRad = (rotationDeg * Math.PI) / 180;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rotRad);

    for (let i = 0; i < n; i++) {
      const item = list[i];
      const startAngle = -Math.PI / 2 + i * sliceRad;
      const endAngle = startAngle + sliceRad;
      const midAngle = startAngle + sliceRad / 2;
      const isWinnerSlice = !isSpinning && winnerIndex === i;
      const pair = SPIN_RICH_GRADIENTS[i % SPIN_RICH_GRADIENTS.length];

      // Rich radial jewel gradient per slice
      const gx = Math.cos(midAngle) * wheelR * 0.45;
      const gy = Math.sin(midAngle) * wheelR * 0.45;
      const sliceGrad = ctx.createRadialGradient(0, 0, wheelR * 0.08, gx, gy, wheelR * 0.95);
      if (isWinnerSlice) {
        sliceGrad.addColorStop(0, '#fef9c3');
        sliceGrad.addColorStop(0.55, '#facc15');
        sliceGrad.addColorStop(1, '#b45309');
      } else {
        sliceGrad.addColorStop(0, pair[0]);
        sliceGrad.addColorStop(1, pair[1]);
      }

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, wheelR, startAngle, endAngle);
      ctx.closePath();
      ctx.fillStyle = sliceGrad;
      ctx.fill();

      // Subtle glossy arc sheen near outer third
      ctx.save();
      ctx.clip();
      const glossGrad = ctx.createRadialGradient(0, 0, wheelR * 0.55, 0, 0, wheelR);
      glossGrad.addColorStop(0, 'rgba(255,255,255,0)');
      glossGrad.addColorStop(0.65, isWinnerSlice ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.1)');
      glossGrad.addColorStop(1, 'rgba(0,0,0,0.18)');
      ctx.fillStyle = glossGrad;
      ctx.fillRect(-wheelR, -wheelR, wheelR * 2, wheelR * 2);
      ctx.restore();

      // Crisp golden-white slice divider
      ctx.lineWidth = isWinnerSlice ? Math.max(2.6, cssSize * 0.009) : Math.max(1.2, cssSize * 0.004);
      ctx.strokeStyle = isWinnerSlice ? '#fef08a' : 'rgba(255, 255, 255, 0.72)';
      ctx.stroke();

      // Slice text
      ctx.save();
      ctx.rotate(midAngle);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      const baseFont = n > 24 ? 0.02 : (n > 14 ? 0.024 : (n > 8 ? 0.029 : 0.034));
      const fontPx = Math.max(7, Math.round(cssSize * baseFont));
      const regText = item.registerId && item.registerId !== 'Unassigned' ? item.registerId : '';
      const nameMax = n > 20 ? 9 : (n > 12 ? 12 : 16);
      const teamLabel = truncateSpinLabel(item.name, nameMax);
      const labelX = wheelR - Math.max(9, cssSize * 0.034);

      ctx.fillStyle = isWinnerSlice ? '#1e1b4b' : '#ffffff';
      ctx.shadowColor = isWinnerSlice ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = isWinnerSlice ? 1.5 : 3;

      if (regText && n <= 20) {
        const idPx = Math.max(7, Math.round(fontPx * 0.88));
        const namePx = Math.max(6, Math.round(fontPx * 0.66));
        ctx.font = `800 ${idPx}px "Plus Jakarta Sans", Inter, sans-serif`;
        ctx.fillText(regText, labelX, -idPx * 0.48);
        ctx.font = `600 ${namePx}px "Plus Jakarta Sans", "Noto Sans Malayalam", "Amiri", sans-serif`;
        ctx.fillText(teamLabel, labelX, namePx * 0.68);
      } else {
        const singlePx = regText ? Math.max(7, Math.round(fontPx * 0.88)) : Math.max(6, Math.round(fontPx * 0.68));
        ctx.font = `700 ${singlePx}px "Plus Jakarta Sans", "Noto Sans Malayalam", "Amiri", sans-serif`;
        ctx.fillText(regText || teamLabel, labelX, 0);
      }
      ctx.restore();
    }

    ctx.restore();

    // Illuminated chasing marquee bulbs on the outer gold rim
    const bulbCount = Math.min(36, Math.max(16, n * 2));
    const bulbStep = (Math.PI * 2) / bulbCount;
    const bulbRadiusTrack = outerRim - rimThickness / 2;
    const bulbR = Math.max(2.6, rimThickness * 0.25);
    const chasePhase = Math.floor(Date.now() / (isSpinning ? 85 : 320)) % 2;

    for (let p = 0; p < bulbCount; p++) {
      const a = -Math.PI / 2 + p * bulbStep;
      const px = cx + Math.cos(a) * bulbRadiusTrack;
      const py = cy + Math.sin(a) * bulbRadiusTrack;
      const lit = (p % 2 === chasePhase) || (!isSpinning && winnerIndex >= 0);

      if (lit) {
        const glow = ctx.createRadialGradient(px, py, bulbR * 0.1, px, py, bulbR * 2.4);
        glow.addColorStop(0, 'rgba(255, 251, 235, 0.95)');
        glow.addColorStop(0.5, 'rgba(250, 204, 21, 0.55)');
        glow.addColorStop(1, 'rgba(250, 204, 21, 0)');
        ctx.beginPath();
        ctx.arc(px, py, bulbR * 2.4, 0, Math.PI * 2);
        ctx.fillStyle = glow;
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(px, py, bulbR, 0, Math.PI * 2);
      ctx.fillStyle = lit ? '#fffbeb' : '#92400e';
      ctx.fill();
    }

    // Small clean blank round center hub (no text)
    const hubR = Math.max(14, cssSize * 0.068);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 10;
    const hubGrad = ctx.createRadialGradient(cx - hubR * 0.3, cy - hubR * 0.3, 1, cx, cy, hubR);
    hubGrad.addColorStop(0, '#fef9c3');
    hubGrad.addColorStop(0.5, '#f59e0b');
    hubGrad.addColorStop(1, '#92400e');
    ctx.beginPath();
    ctx.arc(cx, cy, hubR, 0, Math.PI * 2);
    ctx.fillStyle = hubGrad;
    ctx.fill();
    ctx.restore();

    ctx.lineWidth = Math.max(1.8, cssSize * 0.006);
    ctx.strokeStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, hubR, 0, Math.PI * 2);
    ctx.stroke();

    const innerHubGrad = ctx.createRadialGradient(cx - hubR * 0.25, cy - hubR * 0.25, 1, cx, cy, hubR * 0.7);
    innerHubGrad.addColorStop(0, '#4338ca');
    innerHubGrad.addColorStop(1, '#0f172a');
    ctx.beginPath();
    ctx.arc(cx, cy, hubR * 0.68, 0, Math.PI * 2);
    ctx.fillStyle = innerHubGrad;
    ctx.fill();

    ctx.restore();
  }

  function launchSpinConfetti(canvas) {
    if (!canvas) return;
    if (spinConfettiRaf) {
      cancelAnimationFrame(spinConfettiRaf);
      spinConfettiRaf = null;
    }
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const colors = ['#facc15', '#4f46e5', '#10b981', '#f43f5e', '#38bdf8', '#fde047', '#ffffff'];
    const particleCount = w <= 640 ? 70 : 115;
    const particles = Array.from({ length: particleCount }, () => ({
      x: w * 0.5 + (Math.random() - 0.5) * w * 0.25,
      y: h * 0.32 + (Math.random() - 0.5) * 40,
      vx: (Math.random() - 0.5) * 9,
      vy: -Math.random() * 8 - 3,
      size: Math.random() * 7 + 4,
      color: colors[Math.floor(Math.random() * colors.length)],
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.25,
      life: 1
    }));

    const start = performance.now();
    const duration = 3400;

    function tick(now) {
      const elapsed = now - start;
      ctx.clearRect(0, 0, w, h);
      let alive = false;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.22;
        p.vx *= 0.992;
        p.rot += p.vrot;
        p.life = Math.max(0, 1 - elapsed / duration);
        if (p.life > 0.02 && p.y < h + 20) {
          alive = true;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = p.life;
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
          ctx.restore();
        }
      }
      if (alive && elapsed < duration) {
        spinConfettiRaf = requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, w, h);
        spinConfettiRaf = null;
      }
    }
    spinConfettiRaf = requestAnimationFrame(tick);
  }

  function showFullscreenSpinWinnerPopup(winner) {
    if (!winner) return;
    if (spinWinnerPopupTimer) {
      clearTimeout(spinWinnerPopupTimer);
      spinWinnerPopupTimer = null;
    }
    const prev = $('spin-winner-popup');
    if (prev) prev.remove();

    const mountRoot = document.fullscreenElement || document.body;
    const teammate = winner.teammateName ? winner.teammateName : '';

    const popup = document.createElement('div');
    popup.id = 'spin-winner-popup';
    popup.className = 'spin-winner-popup';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-modal', 'true');
    popup.innerHTML = `
      <div class="spin-popup-rays" aria-hidden="true"></div>
      <canvas id="spin-popup-confetti" class="spin-popup-confetti" aria-hidden="true"></canvas>
      <div class="spin-popup-card">
        <div class="spin-popup-ring" aria-hidden="true"></div>
        <div class="spin-popup-trophy-wrap">
          ${SPIN_ICON_TROPHY}
        </div>
        <div class="spin-popup-ribbon">Selected Team</div>
        <h2 class="spin-popup-name">${escapeHtml(winner.name || 'Participant')}</h2>
        ${teammate ? `<div class="spin-popup-teammate">&amp; ${escapeHtml(teammate)}</div>` : ''}
        <div class="spin-popup-pills">
          <div class="spin-popup-pill">
            <span class="spin-detail-label">${SPIN_ICON_ID} Register ID</span>
            <strong>${escapeHtml(winner.registerId || 'Unassigned')}</strong>
          </div>
          ${winner.college ? `
            <div class="spin-popup-pill">
              <span class="spin-detail-label">${SPIN_ICON_COLLEGE} College</span>
              <strong>${escapeHtml(winner.college)}</strong>
            </div>
          ` : ''}
        </div>
        <div class="spin-popup-timer-track" aria-hidden="true">
          <div class="spin-popup-timer-fill"></div>
        </div>
      </div>
    `;

    const dismiss = () => {
      if (spinWinnerPopupTimer) {
        clearTimeout(spinWinnerPopupTimer);
        spinWinnerPopupTimer = null;
      }
      if (!popup.isConnected) return;
      popup.classList.add('is-closing');
      setTimeout(() => {
        if (popup.isConnected) popup.remove();
      }, 320);
    };

    popup.addEventListener('click', dismiss);
    mountRoot.appendChild(popup);
    launchSpinConfetti(popup.querySelector('#spin-popup-confetti'));

    // Auto-hide after 6 seconds and return cleanly to the spin wheel
    spinWinnerPopupTimer = setTimeout(dismiss, 6000);
  }

  function renderSpinWinnerCardHtml(winner, isAdmin) {
    if (!winner) return '';
    const teammate = winner.teammateName ? winner.teammateName : '';
    return `
      <div class="spin-winner-card is-revealed">
        <div class="spin-winner-crown-halo">
          ${SPIN_ICON_TROPHY}
        </div>
        <div class="spin-winner-kicker">Selected Team</div>
        <div class="spin-winner-names">
          <div class="spin-winner-name-main">${escapeHtml(winner.name || 'Participant')}</div>
          ${teammate ? `<div class="spin-winner-teammate">&amp; ${escapeHtml(teammate)}</div>` : ''}
        </div>
        <div class="spin-winner-details">
          <div class="spin-winner-detail-pill">
            <span class="spin-detail-label">${SPIN_ICON_ID} Register ID</span>
            <strong class="spin-detail-val">${escapeHtml(winner.registerId || 'Unassigned')}</strong>
          </div>
          ${winner.college ? `
            <div class="spin-winner-detail-pill">
              <span class="spin-detail-label">${SPIN_ICON_COLLEGE} College</span>
              <strong class="spin-detail-val">${escapeHtml(winner.college)}</strong>
            </div>
          ` : ''}
        </div>
        ${isAdmin ? `
          <div class="spin-winner-admin-actions">
            <button type="button" id="spin-remove-winner-btn" class="btn btn-outline btn-sm spin-icon-btn">
              ${SPIN_ICON_TRASH}<span>Remove Winner from Wheel</span>
            </button>
          </div>
        ` : ''}
      </div>
    `;
  }

  function pulseSpinPointer() {
    const ptr = $('spin-pointer');
    if (!ptr) return;
    ptr.classList.remove('is-ticking');
    void ptr.offsetWidth;
    ptr.classList.add('is-ticking');
    clearTimeout(spinPointerTickTimeout);
    spinPointerTickTimeout = setTimeout(() => ptr.classList.remove('is-ticking'), 110);
  }

  function renderSpinStageShellHtml({ isAdmin }) {
    return `
      <div id="spin-live-stage" class="spin-live-stage ${spinRuntime.animationOnly ? 'is-animation-only' : ''}">
        <div class="spin-aurora-orb orb-a" aria-hidden="true"></div>
        <div class="spin-aurora-orb orb-b" aria-hidden="true"></div>
        <div class="spin-geo-pattern" aria-hidden="true"></div>
        <canvas id="spin-confetti-canvas" class="spin-confetti-canvas" aria-hidden="true"></canvas>

        <div class="spin-stage-topbar">
          <div class="spin-stage-title-wrap">
            <span class="spin-live-chip" id="spin-live-status-chip">
              <span class="spin-live-dot"></span>
              <span id="spin-status-text">Waiting</span>
            </span>
            <h2 id="spin-wheel-title" class="spin-wheel-title">Al-Bayan Live Spin</h2>
          </div>
          <div class="spin-stage-topbar-btns">
            <button
              type="button"
              id="spin-toggle-anim-only-btn"
              class="spin-fs-icon-btn"
              title="${spinRuntime.animationOnly ? 'Exit Fullscreen' : 'Fullscreen'}"
              aria-label="${spinRuntime.animationOnly ? 'Exit Fullscreen' : 'Fullscreen'}"
            >
              ${spinRuntime.animationOnly ? SPIN_ICON_COMPRESS : SPIN_ICON_EXPAND}
            </button>
          </div>
        </div>

        <div id="spin-phase-indicator" class="spin-phase-indicator hidden">
          <span id="spin-phase-label">Spinning...</span>
          <span id="spin-countdown-sec" class="spin-countdown-sec">8.0s</span>
        </div>

        <div class="spin-wheel-arena">
          <div id="spin-pointer" class="spin-pointer" aria-hidden="true">
            <svg viewBox="0 0 54 62" width="54" height="62">
              <defs>
                <linearGradient id="spinPtrGold" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#fef9c3"/>
                  <stop offset="45%" stop-color="#f59e0b"/>
                  <stop offset="100%" stop-color="#92400e"/>
                </linearGradient>
                <linearGradient id="spinPtrRuby" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#fb7185"/>
                  <stop offset="55%" stop-color="#e11d48"/>
                  <stop offset="100%" stop-color="#881337"/>
                </linearGradient>
              </defs>
              <path d="M27 59 L6 16 Q27 -1 48 16 Z" fill="url(#spinPtrGold)" stroke="#fffbeb" stroke-width="2.6" stroke-linejoin="round"/>
              <path d="M27 50 L12 19 Q27 7 42 19 Z" fill="url(#spinPtrRuby)"/>
              <circle cx="27" cy="18" r="8" fill="#1e1b4b" stroke="#fde047" stroke-width="2.5"/>
              <circle cx="27" cy="18" r="3.4" fill="#fef08a"/>
            </svg>
          </div>
          <div class="spin-wheel-frame">
            <canvas id="spin-wheel-canvas" class="spin-wheel-canvas"></canvas>
          </div>
        </div>

        ${isAdmin ? `
          <div class="spin-stage-controls">
            <button type="button" id="spin-go-btn" class="btn spin-go-btn spin-icon-btn" disabled>
              ${SPIN_ICON_WHEEL}<span>SPIN WHEEL</span>
            </button>
          </div>
        ` : `
          <p id="spin-user-hint" class="spin-user-hint">Watch live — when Admin spins, this wheel spins automatically on your screen.</p>
        `}

        <div id="spin-winner-slot" class="spin-winner-slot"></div>
      </div>
    `;
  }

  function bindSpinStageCommonEvents(isAdmin) {
    const toggleBtn = $('spin-toggle-anim-only-btn');
    const syncFsIconBtn = () => {
      const btn = $('spin-toggle-anim-only-btn');
      const stage = $('spin-live-stage');
      if (stage) stage.classList.toggle('is-animation-only', spinRuntime.animationOnly);
      if (btn) {
        btn.innerHTML = spinRuntime.animationOnly ? SPIN_ICON_COMPRESS : SPIN_ICON_EXPAND;
        btn.title = spinRuntime.animationOnly ? 'Exit Fullscreen' : 'Fullscreen';
        btn.setAttribute('aria-label', btn.title);
      }
      setTimeout(() => {
        drawSpinWheelCanvas($('spin-wheel-canvas'), spinRuntime.data?.items || [], spinRuntime.currentRotationDeg, {
          isSpinning: Boolean(spinAnimRaf),
          winnerIndex: spinRuntime.data?.winner ? (spinRuntime.data.winnerIndex ?? -1) : -1
        });
      }, 60);
    };

    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        const next = !spinRuntime.animationOnly;
        spinRuntime.animationOnly = next;
        const stage = $('spin-live-stage');
        if (next) {
          if (stage && stage.requestFullscreen) {
            stage.requestFullscreen().catch(() => {});
          }
        } else if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
        syncFsIconBtn();
      });
    }

    if (!spinRuntime.fsListenerBound) {
      spinRuntime.fsListenerBound = true;
      document.addEventListener('fullscreenchange', () => {
        if (state.activePage !== 'spin') return;
        if (!document.fullscreenElement && spinRuntime.animationOnly) {
          spinRuntime.animationOnly = false;
          syncFsIconBtn();
        }
      });
    }

    if (isAdmin) {
      const goBtn = $('spin-go-btn');
      if (goBtn) {
        goBtn.addEventListener('click', async () => {
          if (!spinRuntime.data || (spinRuntime.data.items || []).length < 2) {
            toast('Please create a spin wheel with at least 2 teams first.', 'warning');
            return;
          }
          goBtn.disabled = true;
          goBtn.textContent = 'Starting Spin...';
          try {
            await fb.triggerSpinWheel(spinRuntime.data);
          } catch (err) {
            toast(err.message, 'error');
            goBtn.disabled = false;
            goBtn.innerHTML = `${SPIN_ICON_WHEEL}<span>SPIN WHEEL</span>`;
          }
        });
      }
    }
  }

  function syncSpinStageWithData(spinData, isAdmin) {
    spinRuntime.data = spinData;
    const canvas = $('spin-wheel-canvas');
    const titleEl = $('spin-wheel-title');
    const statusTextEl = $('spin-status-text');
    const chipEl = $('spin-live-status-chip');
    const phaseEl = $('spin-phase-indicator');
    const phaseLbl = $('spin-phase-label');
    const countdownEl = $('spin-countdown-sec');
    const winnerSlot = $('spin-winner-slot');
    const goBtn = $('spin-go-btn');
    const userHint = $('spin-user-hint');

    if (!canvas) return;

    const bindRemoveWinner = () => {
      const rmBtn = $('spin-remove-winner-btn');
      if (rmBtn && spinData?.winner?.userId) {
        rmBtn.addEventListener('click', async () => {
          const nm = spinData.winner.name || 'this winner';
          if (!confirm(`Remove ${nm} from the spin wheel for the next round?`)) return;
          rmBtn.disabled = true;
          try {
            await fb.removeItemFromSpinWheel(spinRuntime.data, spinData.winner.userId);
            spinRuntime.selectedUserIds.delete(spinData.winner.userId);
            toast(`${nm} removed from the wheel.`, 'info');
            const chk = document.querySelector(`[data-spin-user-chk="${spinData.winner.userId}"]`);
            if (chk) chk.checked = false;
            const cnt = $('spin-selected-count');
            if (cnt) cnt.textContent = `${spinRuntime.selectedUserIds.size} selected`;
          } catch (err) {
            rmBtn.disabled = false;
            toast(err.message, 'error');
          }
        });
      }
    };

    if (!spinData || !Array.isArray(spinData.items) || spinData.items.length === 0) {
      if (spinAnimRaf) {
        cancelAnimationFrame(spinAnimRaf);
        spinAnimRaf = null;
      }
      spinRuntime.activeSpinId = '';
      spinRuntime.currentRotationDeg = 0;
      if (titleEl) titleEl.textContent = 'Al-Bayan Live Spin';
      if (statusTextEl) statusTextEl.textContent = 'Waiting';
      if (chipEl) chipEl.className = 'spin-live-chip is-idle';
      if (phaseEl) phaseEl.classList.add('hidden');
      if (winnerSlot) winnerSlot.innerHTML = '';
      if (goBtn) {
        goBtn.disabled = true;
        goBtn.innerHTML = `${SPIN_ICON_WHEEL}<span>SPIN WHEEL</span>`;
      }
      if (userHint) {
        userHint.textContent = 'No spin wheel has been created by Admin yet. Stay here to watch live when created!';
      }
      drawSpinWheelCanvas(canvas, [], 0, { isSpinning: false, winnerIndex: -1 });
      return;
    }

    if (titleEl) titleEl.textContent = spinData.title || 'Al-Bayan Live Spin';
    const items = spinData.items;
    const n = items.length;
    const fastMs = Number(spinData.fastDurationMs) || 5000;
    const slowMs = Number(spinData.slowDurationMs) || 3000;
    const totalMs = Number(spinData.durationMs) || (fastMs + slowMs);

    if (spinData.status === 'spinning' && spinData.spinId) {
      const elapsed = Date.now() - (Number(spinData.startedAt) || Date.now());
      if (elapsed < totalMs) {
        if (spinRuntime.activeSpinId === spinData.spinId && spinAnimRaf) {
          return;
        }
        if (spinAnimRaf) cancelAnimationFrame(spinAnimRaf);
        spinRuntime.activeSpinId = spinData.spinId;
        spinRuntime.lastTickSliceIdx = -1;

        if (winnerSlot) winnerSlot.innerHTML = '';
        if (statusTextEl) statusTextEl.textContent = 'LIVE SPINNING';
        if (chipEl) chipEl.className = 'spin-live-chip is-spinning';
        if (phaseEl) phaseEl.classList.remove('hidden');
        if (goBtn) {
          goBtn.disabled = true;
          goBtn.classList.add('is-spinning');
          goBtn.innerHTML = `${SPIN_ICON_WHEEL}<span>Spinning...</span>`;
        }
        if (userHint) {
          userHint.textContent = 'Live spin in progress! Watch the pointer!';
        }

        const startDeg = Number(spinData.startRotationDeg) || 0;
        const targetDeg = Number(spinData.targetRotationDeg) || startDeg + 3600;
        const deltaDeg = targetDeg - startDeg;
        const startedAtMs = Number(spinData.startedAt) || Date.now();
        const sliceDeg = 360 / n;

        const frame = () => {
          const curCanvas = $('spin-wheel-canvas');
          if (!curCanvas || state.activePage !== 'spin') {
            spinAnimRaf = null;
            return;
          }
          const nowElapsed = Math.max(0, Date.now() - startedAtMs);
          if (nowElapsed >= totalMs) {
            spinRuntime.currentRotationDeg = targetDeg;
            drawSpinWheelCanvas(curCanvas, items, targetDeg, {
              isSpinning: false,
              winnerIndex: Number.isInteger(spinData.winnerIndex) ? spinData.winnerIndex : -1
            });
            spinAnimRaf = null;

            if (statusTextEl) statusTextEl.textContent = 'Winner Selected';
            if (chipEl) chipEl.className = 'spin-live-chip is-stopped';
            if (phaseEl) phaseEl.classList.add('hidden');
            if (winnerSlot && spinData.winner) {
              winnerSlot.innerHTML = renderSpinWinnerCardHtml(spinData.winner, isAdmin);
              bindRemoveWinner();
              showFullscreenSpinWinnerPopup(spinData.winner);
            }
            if (goBtn) {
              goBtn.disabled = n < 2;
              goBtn.classList.remove('is-spinning');
              goBtn.innerHTML = `${SPIN_ICON_WHEEL}<span>SPIN AGAIN</span>`;
            }
            if (userHint) {
              userHint.textContent = 'Spin complete! Stay on this page for the next live spin.';
            }
            if (isAdmin) {
              fb.markSpinWheelStopped(spinData.spinId);
            }
            return;
          }

          const progress = evalSpinProgress(nowElapsed, fastMs, slowMs);
          const curDeg = startDeg + deltaDeg * progress;
          spinRuntime.currentRotationDeg = curDeg;
          drawSpinWheelCanvas(curCanvas, items, curDeg, { isSpinning: true, winnerIndex: -1 });

          // Tick pointer when a slice boundary passes the top selector
          const ptrAngle = ((360 - (curDeg % 360)) % 360 + 360) % 360;
          const idxUnder = Math.floor(ptrAngle / sliceDeg) % n;
          if (idxUnder !== spinRuntime.lastTickSliceIdx) {
            spinRuntime.lastTickSliceIdx = idxUnder;
            pulseSpinPointer();
          }

          if (phaseLbl) {
            phaseLbl.textContent = nowElapsed < fastMs ? 'Fast Spinning...' : 'Slowing Down...';
          }
          if (countdownEl) {
            countdownEl.textContent = `${Math.max(0, (totalMs - nowElapsed) / 1000).toFixed(1)}s`;
          }

          spinAnimRaf = requestAnimationFrame(frame);
        };

        spinAnimRaf = requestAnimationFrame(frame);
        return;
      } else {
        if (isAdmin) fb.markSpinWheelStopped(spinData.spinId);
      }
    }

    // Idle or Stopped state
    if (spinAnimRaf) {
      cancelAnimationFrame(spinAnimRaf);
      spinAnimRaf = null;
    }
    const finalDeg = Number(spinData.targetRotationDeg) || 0;
    spinRuntime.currentRotationDeg = finalDeg;
    spinRuntime.activeSpinId = spinData.spinId || '';
    drawSpinWheelCanvas(canvas, items, finalDeg, {
      isSpinning: false,
      winnerIndex: spinData.winner && Number.isInteger(spinData.winnerIndex) ? spinData.winnerIndex : -1
    });
    if (phaseEl) phaseEl.classList.add('hidden');

    if (spinData.winner) {
      if (statusTextEl) statusTextEl.textContent = 'Winner Selected';
      if (chipEl) chipEl.className = 'spin-live-chip is-stopped';
      if (winnerSlot) {
        winnerSlot.innerHTML = renderSpinWinnerCardHtml(spinData.winner, isAdmin);
        bindRemoveWinner();
      }
      if (goBtn) {
        goBtn.disabled = n < 2;
        goBtn.classList.remove('is-spinning');
        goBtn.innerHTML = `${SPIN_ICON_WHEEL}<span>SPIN AGAIN</span>`;
      }
      if (userHint) {
        userHint.textContent = 'Latest spin result shown below. Stay here to watch the next live spin!';
      }
    } else {
      if (statusTextEl) statusTextEl.textContent = 'Ready';
      if (chipEl) chipEl.className = 'spin-live-chip is-ready';
      if (winnerSlot) winnerSlot.innerHTML = '';
      if (goBtn) {
        goBtn.disabled = n < 2;
        goBtn.classList.remove('is-spinning');
        goBtn.innerHTML = `${SPIN_ICON_WHEEL}<span>SPIN WHEEL</span>`;
      }
      if (userHint) {
        userHint.textContent = `${n} teams loaded. Watch live — the wheel will spin automatically when Admin starts!`;
      }
    }
  }

  async function renderAdminSpinPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading live spin wheel...</div>`;
    try {
      const [users, existingSpin] = await Promise.all([
        fb.getAllUsers(),
        fb.getSpinWheelState()
      ]);
      spinRuntime.animationOnly = false;
      spinRuntime.data = existingSpin;
      if (existingSpin && Array.isArray(existingSpin.items) && existingSpin.items.length > 0) {
        spinRuntime.selectedUserIds = new Set(existingSpin.items.map(i => i.userId));
      } else {
        spinRuntime.selectedUserIds = new Set();
      }

      const drawUserPickerList = (searchQuery = '') => {
        const listEl = $('spin-users-picker-list');
        if (!listEl) return;
        const q = searchQuery.trim().toLowerCase();
        const filtered = users.filter(u =>
          !q ||
          (u.name || '').toLowerCase().includes(q) ||
          (u.teammate?.name || '').toLowerCase().includes(q) ||
          (u.registerId || '').toLowerCase().includes(q) ||
          (u.college || '').toLowerCase().includes(q)
        );
        if (filtered.length === 0) {
          listEl.innerHTML = `<p class="muted-text" style="margin:8px 0;">No matching users found.</p>`;
          return;
        }
        listEl.innerHTML = filtered.map(u => {
          const checked = spinRuntime.selectedUserIds.has(u.id);
          const team = u.teammate?.name ? `${u.name} & ${u.teammate.name}` : u.name;
          const college = u.college || u.teammate?.college || '';
          return `
            <label class="spin-user-pick-row ${checked ? 'is-checked' : ''}">
              <input type="checkbox" data-spin-user-chk="${escapeHtml(u.id)}" ${checked ? 'checked' : ''} />
              <div class="spin-pick-meta">
                <strong>${escapeHtml(team)}</strong>
                <div class="muted-text">
                  ID: <strong>${escapeHtml(u.registerId || 'Unassigned')}</strong>${college ? ` &bull; ${escapeHtml(college)}` : ''}
                </div>
              </div>
            </label>
          `;
        }).join('');

        listEl.querySelectorAll('[data-spin-user-chk]').forEach(chk => {
          chk.addEventListener('change', () => {
            const uid = chk.getAttribute('data-spin-user-chk');
            if (chk.checked) spinRuntime.selectedUserIds.add(uid);
            else spinRuntime.selectedUserIds.delete(uid);
            chk.closest('.spin-user-pick-row')?.classList.toggle('is-checked', chk.checked);
            const cnt = $('spin-selected-count');
            if (cnt) cnt.textContent = `${spinRuntime.selectedUserIds.size} selected`;
          });
        });
      };

      main.innerHTML = `
        <div class="card spin-admin-card">
          ${renderSpinStageShellHtml({ isAdmin: true })}
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Create / Manage Spin Wheel</h2>
              <p class="modal-sub">Select custom teams/users and create the wheel. All users on the Spin page see your wheel and watch live spinning (5s fast + 3s slowdown).</p>
            </div>
            <span id="spin-selected-count" class="badge badge-indigo">${spinRuntime.selectedUserIds.size} selected</span>
          </div>

          <div class="form-group">
            <label for="spin-title-input">Spin Wheel Title</label>
            <input type="text" id="spin-title-input" value="${escapeHtml(existingSpin?.title || 'Al-Bayan Live Spin')}" placeholder="e.g. Final Round Draw" />
          </div>

          <div class="toolbar" style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
            <input type="text" id="spin-user-search" class="search-input" style="flex:1 1 220px;" placeholder="Search name, teammate, Register ID, or college..." />
            <button type="button" id="spin-select-all-btn" class="btn btn-outline btn-sm">Select All</button>
            <button type="button" id="spin-deselect-all-btn" class="btn btn-ghost btn-sm">Deselect All</button>
          </div>

          <div id="spin-users-picker-list" class="spin-users-picker-list"></div>

          <div style="display:flex; flex-wrap:wrap; gap:10px; margin-top:16px; align-items:center;">
            <button type="button" id="spin-create-btn" class="btn btn-primary spin-icon-btn">${SPIN_ICON_PLUS}<span>Create / Update Spin Wheel</span></button>
            <button type="button" id="spin-clear-btn" class="btn btn-danger btn-sm spin-icon-btn">${SPIN_ICON_TRASH}<span>Clear Wheel</span></button>
          </div>
        </div>
      `;

      drawUserPickerList('');
      bindSpinStageCommonEvents(true);

      $('spin-user-search').addEventListener('input', (e) => {
        drawUserPickerList(e.target.value);
      });

      $('spin-select-all-btn').addEventListener('click', () => {
        users.forEach(u => spinRuntime.selectedUserIds.add(u.id));
        const cnt = $('spin-selected-count');
        if (cnt) cnt.textContent = `${spinRuntime.selectedUserIds.size} selected`;
        drawUserPickerList($('spin-user-search')?.value || '');
      });

      $('spin-deselect-all-btn').addEventListener('click', () => {
        spinRuntime.selectedUserIds.clear();
        const cnt = $('spin-selected-count');
        if (cnt) cnt.textContent = `0 selected`;
        drawUserPickerList($('spin-user-search')?.value || '');
      });

      $('spin-create-btn').addEventListener('click', async () => {
        const chosen = users.filter(u => spinRuntime.selectedUserIds.has(u.id));
        if (chosen.length < 2) {
          toast('Please select at least 2 users/teams to create the spin wheel.', 'warning');
          return;
        }
        const btn = $('spin-create-btn');
        btn.disabled = true;
        btn.textContent = 'Creating...';
        try {
          await fb.createOrUpdateSpinWheel({
            title: $('spin-title-input').value.trim() || 'Al-Bayan Live Spin',
            selectedUsers: chosen
          });
          toast(`Spin wheel published with ${chosen.length} teams! Users can watch live on the Spin page.`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
          btn.innerHTML = `${SPIN_ICON_PLUS}<span>Create / Update Spin Wheel</span>`;
        }
      });

      $('spin-clear-btn').addEventListener('click', async () => {
        if (!confirm('Clear the current spin wheel for all users?')) return;
        try {
          await fb.clearSpinWheel();
          toast('Spin wheel cleared.', 'info');
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      syncSpinStageWithData(existingSpin, true);

      spinUnsub = fb.subscribeSpinWheel((liveData) => {
        if (state.activePage !== 'spin') return;
        syncSpinStageWithData(liveData, true);
      });
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function renderUserSpinPage() {
    const main = $('main-content');
    spinRuntime.animationOnly = false;
    main.innerHTML = `
      <div class="card spin-user-card">
        ${renderSpinStageShellHtml({ isAdmin: false })}
      </div>
    `;
    bindSpinStageCommonEvents(false);

    spinUnsub = fb.subscribeSpinWheel((liveData) => {
      if (state.activePage !== 'spin') return;
      syncSpinStageWithData(liveData, false);
    }, (err) => {
      toast(err.message, 'error');
    });
  }

  // ==================== FINAL ROUND REGISTRATION (ADMIN & USER) ====================
  const REG_ICON_CHECK = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="m8 12.2 2.8 2.8L16.5 9"/></svg>`;
  const REG_ICON_CLOCK = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 7v5l3.5 2"/></svg>`;
  const REG_ICON_RESET = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`;

  const CODE_LETTER_GRADIENTS = {
    A: ['#4f46e5', '#1e1b4b'],
    B: ['#f59e0b', '#92400e'],
    C: ['#14b8a6', '#115e59'],
    D: ['#9333ea', '#3b0764'],
    E: ['#f43f5e', '#881337'],
    F: ['#0ea5e9', '#0c4a6e']
  };

  function drawCodeLetterWheelCanvas(canvas, letters, rotationDeg = 0, winnerLetter = '') {
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssSize = Math.max(240, Math.round(canvas.parentElement?.clientWidth || canvas.clientWidth || 320));
    const targetW = Math.round(cssSize * dpr);
    if (canvas.width !== targetW || canvas.height !== targetW) {
      canvas.width = targetW;
      canvas.height = targetW;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssSize, cssSize);

    const cx = cssSize / 2;
    const cy = cssSize / 2;
    const outerRim = cssSize / 2 - 6;
    const rimThickness = Math.max(16, cssSize * 0.056);
    const wheelR = outerRim - rimThickness;

    // Outer ambient stage glow
    const halo = ctx.createRadialGradient(cx, cy, outerRim * 0.72, cx, cy, outerRim + 6);
    halo.addColorStop(0, winnerLetter ? 'rgba(250, 204, 21, 0.55)' : 'rgba(245, 158, 11, 0.35)');
    halo.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.beginPath();
    ctx.arc(cx, cy, outerRim + 5, 0, Math.PI * 2);
    ctx.fillStyle = halo;
    ctx.fill();

    // Brushed antique-gold beveled outer rim
    const rimGrad = ctx.createLinearGradient(0, 0, cssSize, cssSize);
    rimGrad.addColorStop(0, '#78350f');
    rimGrad.addColorStop(0.18, '#fef08a');
    rimGrad.addColorStop(0.42, '#d97706');
    rimGrad.addColorStop(0.62, '#fffbeb');
    rimGrad.addColorStop(0.84, '#b45309');
    rimGrad.addColorStop(1, '#451a03');
    ctx.beginPath();
    ctx.arc(cx, cy, outerRim, 0, Math.PI * 2);
    ctx.fillStyle = rimGrad;
    ctx.fill();

    // Recessed dark bezel ring
    ctx.beginPath();
    ctx.arc(cx, cy, wheelR + 4, 0, Math.PI * 2);
    ctx.fillStyle = '#070b1a';
    ctx.fill();

    // Thin inner champagne-gold pinstripe
    ctx.beginPath();
    ctx.arc(cx, cy, wheelR + 1.5, 0, Math.PI * 2);
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const n = letters.length;
    const sliceRad = (Math.PI * 2) / n;
    const rotRad = (rotationDeg * Math.PI) / 180;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rotRad);

    for (let i = 0; i < n; i++) {
      const letter = letters[i];
      const startAngle = -Math.PI / 2 + i * sliceRad;
      const endAngle = startAngle + sliceRad;
      const midAngle = startAngle + sliceRad / 2;
      const isWinner = winnerLetter && letter === winnerLetter;
      const pair = CODE_LETTER_GRADIENTS[letter] || SPIN_RICH_GRADIENTS[i % SPIN_RICH_GRADIENTS.length];

      const gx = Math.cos(midAngle) * wheelR * 0.45;
      const gy = Math.sin(midAngle) * wheelR * 0.45;
      const sliceGrad = ctx.createRadialGradient(0, 0, wheelR * 0.08, gx, gy, wheelR * 0.95);
      if (isWinner) {
        sliceGrad.addColorStop(0, '#fef9c3');
        sliceGrad.addColorStop(0.55, '#facc15');
        sliceGrad.addColorStop(1, '#b45309');
      } else {
        sliceGrad.addColorStop(0, pair[0]);
        sliceGrad.addColorStop(1, pair[1]);
      }

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, wheelR, startAngle, endAngle);
      ctx.closePath();
      ctx.fillStyle = sliceGrad;
      ctx.fill();
      ctx.lineWidth = isWinner ? 3 : 1.6;
      ctx.strokeStyle = isWinner ? '#fffbeb' : 'rgba(255,255,255,0.82)';
      ctx.stroke();

      // Big centered crisp letter inside each slice
      const rText = n === 1 ? wheelR * 0.56 : wheelR * 0.6;
      const tx = Math.cos(midAngle) * rText;
      const ty = Math.sin(midAngle) * rText;
      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(midAngle + Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isWinner ? '#1e1b4b' : '#ffffff';
      ctx.shadowColor = isWinner ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 4;
      const fontSz = Math.round(cssSize * (n <= 2 ? 0.17 : (n <= 4 ? 0.13 : 0.105)));
      ctx.font = `900 ${fontSz}px "Unbounded", "Righteous", "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(letter, 0, 2);
      ctx.restore();
    }

    ctx.restore();

    // Subtle stage glossy sheen overlay on top half
    const gloss = ctx.createLinearGradient(cx, cy - wheelR, cx, cy + wheelR * 0.25);
    gloss.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    gloss.addColorStop(0.48, 'rgba(255, 255, 255, 0.04)');
    gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.beginPath();
    ctx.arc(cx, cy, wheelR, 0, Math.PI * 2);
    ctx.fillStyle = gloss;
    ctx.fill();

    // 32 Luminous Chasing Marquee Stage Bulbs
    const bulbCount = 32;
    const chasePhase = Math.floor(Date.now() / (winnerLetter ? 200 : 85)) % 2;
    for (let p = 0; p < bulbCount; p++) {
      const a = -Math.PI / 2 + (p * Math.PI * 2) / bulbCount;
      const bx = cx + Math.cos(a) * (outerRim - rimThickness * 0.48);
      const by = cy + Math.sin(a) * (outerRim - rimThickness * 0.48);
      const lit = winnerLetter ? true : (p % 2 === chasePhase);
      const bR = Math.max(2.6, rimThickness * 0.24);
      if (lit) {
        const bGlow = ctx.createRadialGradient(bx, by, 0, bx, by, bR * 2.2);
        bGlow.addColorStop(0, 'rgba(255, 251, 235, 0.95)');
        bGlow.addColorStop(0.5, 'rgba(253, 224, 71, 0.45)');
        bGlow.addColorStop(1, 'rgba(253, 224, 71, 0)');
        ctx.beginPath();
        ctx.arc(bx, by, bR * 2.2, 0, Math.PI * 2);
        ctx.fillStyle = bGlow;
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(bx, by, bR, 0, Math.PI * 2);
      ctx.fillStyle = lit ? '#fffdf2' : '#78350f';
      ctx.fill();
    }

    // Small blank double-beveled center round hub (no text)
    const hubR = Math.max(15, cssSize * 0.072);
    ctx.beginPath();
    ctx.arc(cx, cy, hubR + 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fill();

    const hubGrad = ctx.createLinearGradient(cx - hubR, cy - hubR, cx + hubR, cy + hubR);
    hubGrad.addColorStop(0, '#fffbeb');
    hubGrad.addColorStop(0.45, '#f59e0b');
    hubGrad.addColorStop(1, '#78350f');
    ctx.beginPath();
    ctx.arc(cx, cy, hubR, 0, Math.PI * 2);
    ctx.fillStyle = hubGrad;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, hubR * 0.62, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = '#fde047';
    ctx.stroke();

    ctx.restore();
  }

  function openCodeLetterSpinPopup(user, availableLetters, onAssigned) {
    if (!availableLetters || availableLetters.length === 0) {
      toast('All code letters (A–F) are already assigned! Reset an assigned letter to free it.', 'warning');
      return;
    }
    if (codeSpinAnimRaf) {
      cancelAnimationFrame(codeSpinAnimRaf);
      codeSpinAnimRaf = null;
    }
    if (codeSpinTimer) {
      clearTimeout(codeSpinTimer);
      codeSpinTimer = null;
    }
    const existing = $('reg-code-spin-popup');
    if (existing) existing.remove();

    const teamLabel = user.teammate?.name ? `${user.name} & ${user.teammate.name}` : user.name;
    const popup = document.createElement('div');
    popup.id = 'reg-code-spin-popup';
    popup.className = 'reg-spin-popup';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-modal', 'true');
    popup.innerHTML = `
      <canvas id="reg-spin-confetti" class="spin-popup-confetti" aria-hidden="true"></canvas>
      <div class="reg-spin-dialog">
        <div class="reg-spin-head">
          <div class="spin-winner-kicker" style="color:#fde047; margin-bottom:2px;">Code Letter Spin</div>
          <h3 class="reg-spin-team-name">${escapeHtml(teamLabel)}</h3>
          <div class="reg-spin-regid">Register ID: <strong>${escapeHtml(user.registerId || 'Unassigned')}</strong></div>
        </div>

        <div id="reg-spin-wheel-wrap" class="reg-spin-wheel-wrap">
          <div id="reg-spin-pointer" class="spin-pointer" aria-hidden="true">
            <svg viewBox="0 0 54 62" width="46" height="52">
              <defs>
                <linearGradient id="regPtrGold" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#fef9c3"/><stop offset="45%" stop-color="#f59e0b"/><stop offset="100%" stop-color="#92400e"/>
                </linearGradient>
                <linearGradient id="regPtrRuby" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#fb7185"/><stop offset="55%" stop-color="#e11d48"/><stop offset="100%" stop-color="#881337"/>
                </linearGradient>
              </defs>
              <path d="M27 59 L6 16 Q27 -1 48 16 Z" fill="url(#regPtrGold)" stroke="#fffbeb" stroke-width="2.6" stroke-linejoin="round"/>
              <path d="M27 50 L12 19 Q27 7 42 19 Z" fill="url(#regPtrRuby)"/>
              <circle cx="27" cy="18" r="8" fill="#1e1b4b" stroke="#fde047" stroke-width="2.5"/>
              <circle cx="27" cy="18" r="3.4" fill="#fef08a"/>
            </svg>
          </div>
          <div class="reg-spin-frame">
            <canvas id="reg-code-wheel-canvas" class="spin-wheel-canvas"></canvas>
          </div>
        </div>

        <div id="reg-spin-status" class="reg-spin-status">Spinning available letters (${escapeHtml(availableLetters.join(', '))})...</div>

        <div id="reg-spin-result-box" class="reg-spin-result-box hidden"></div>
      </div>
    `;

    document.body.appendChild(popup);
    if (document.fonts && document.fonts.load) {
      document.fonts.load('900 48px "Unbounded"').catch(() => {});
    }
    const canvas = popup.querySelector('#reg-code-wheel-canvas');
    const statusEl = popup.querySelector('#reg-spin-status');
    const resultBox = popup.querySelector('#reg-spin-result-box');
    const wheelWrap = popup.querySelector('#reg-spin-wheel-wrap');
    const ptrEl = popup.querySelector('#reg-spin-pointer');

    const n = availableLetters.length;
    let winnerIdx = 0;
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const arr = new Uint32Array(1);
      crypto.getRandomValues(arr);
      winnerIdx = arr[0] % n;
    } else {
      winnerIdx = Math.floor(Math.random() * n);
    }
    const chosenLetter = availableLetters[winnerIdx];
    const sliceDeg = 360 / n;
    const sliceCenter = (winnerIdx + 0.5) * sliceDeg;
    const desiredMod = ((360 - sliceCenter) % 360 + 360) % 360;
    const isSingleReg = n === 1;
    const targetDeg = (isSingleReg ? 3 : 7) * 360 + desiredMod;

    const fastMs = isSingleReg ? 1200 : 3000;
    const slowMs = isSingleReg ? 800 : 2000;
    const totalMs = fastMs + slowMs;
    const startedAt = Date.now();
    let lastSliceIdx = -1;

    const frame = () => {
      if (!popup.isConnected) {
        codeSpinAnimRaf = null;
        return;
      }
      const elapsed = Math.max(0, Date.now() - startedAt);
      if (elapsed >= totalMs) {
        drawCodeLetterWheelCanvas(canvas, availableLetters, targetDeg, chosenLetter);
        codeSpinAnimRaf = null;

        // Save to Firestore the EXACT moment the pointer stops on the winning code letter
        // (not before the spin finishes, and without waiting for the celebration popup to close).
        fb.assignUserCodeLetter(user.id, chosenLetter)
          .then(() => {
            if (typeof onAssigned === 'function') onAssigned(chosenLetter);
            toast(`Code letter ${chosenLetter} assigned to ${user.name}!`, 'success');
          })
          .catch((err) => {
            toast(err.message, 'error');
          });

        statusEl.classList.add('hidden');
        wheelWrap.classList.add('is-faded');
        resultBox.innerHTML = `
          <div class="reg-result-kicker">Selected Code Letter</div>
          <div class="reg-result-letter-orb">${escapeHtml(chosenLetter)}</div>
          <div class="reg-result-sub">${escapeHtml(teamLabel)} &bull; ${escapeHtml(user.registerId || 'Unassigned')}</div>
          <div class="spin-popup-timer-track" style="position:relative; margin-top:14px; border-radius:999px;">
            <div class="spin-popup-timer-fill" style="animation-duration:2.6s;"></div>
          </div>
        `;
        resultBox.classList.remove('hidden');
        launchSpinConfetti(popup.querySelector('#reg-spin-confetti'));

        codeSpinTimer = setTimeout(() => {
          if (popup.isConnected) {
            popup.classList.add('is-closing');
            setTimeout(() => {
              if (popup.isConnected) popup.remove();
            }, 280);
          }
        }, 2600);
        return;
      }

      const progress = evalSpinProgress(elapsed, fastMs, slowMs);
      const curDeg = targetDeg * progress;
      drawCodeLetterWheelCanvas(canvas, availableLetters, curDeg, '');

      const ptrAngle = ((360 - (curDeg % 360)) % 360 + 360) % 360;
      const idxUnder = Math.floor(ptrAngle / sliceDeg) % n;
      if (idxUnder !== lastSliceIdx) {
        lastSliceIdx = idxUnder;
        if (ptrEl) {
          ptrEl.classList.remove('is-ticking');
          void ptrEl.offsetWidth;
          ptrEl.classList.add('is-ticking');
        }
      }

      if (statusEl) {
        statusEl.textContent = elapsed < fastMs
          ? `Spinning fast... (${((totalMs - elapsed) / 1000).toFixed(1)}s)`
          : `Slowing down... (${((totalMs - elapsed) / 1000).toFixed(1)}s)`;
      }
      codeSpinAnimRaf = requestAnimationFrame(frame);
    };

    codeSpinAnimRaf = requestAnimationFrame(frame);
  }

  function openCodeLetterResetModal(user, currentLetter, onConfirm) {
    const prev = $('reg-reset-modal');
    if (prev) prev.remove();

    const modal = document.createElement('div');
    modal.id = 'reg-reset-modal';
    modal.className = 'modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    const teamLabel = user.teammate?.name ? `${user.name} & ${user.teammate.name}` : user.name;
    modal.innerHTML = `
      <div class="modal-backdrop" data-reg-reset-cancel></div>
      <div class="modal-dialog reg-reset-dialog">
        <div class="reg-reset-icon-wrap">${REG_ICON_RESET}</div>
        <h2 style="margin:0 0 6px; color:var(--indigo-950); font-size:1.22rem;">Are you ready for reset?</h2>
        <p class="modal-sub" style="margin:0 0 18px;">
          Reset code letter <strong>${escapeHtml(currentLetter)}</strong> for <strong>${escapeHtml(teamLabel)}</strong> (${escapeHtml(user.registerId || 'Unassigned')})?
          <br/>The spin button will appear again for this user and letter <strong>${escapeHtml(currentLetter)}</strong> will return to the wheel.
        </p>
        <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost" data-reg-reset-cancel>Cancel</button>
          <button type="button" id="reg-reset-confirm-btn" class="btn btn-danger">Confirm Reset</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const close = () => {
      if (modal.isConnected) modal.remove();
    };
    modal.querySelectorAll('[data-reg-reset-cancel]').forEach(el => el.addEventListener('click', close));
    modal.querySelector('#reg-reset-confirm-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Resetting...';
      try {
        await onConfirm();
        close();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Confirm Reset';
        toast(err.message, 'error');
      }
    });
  }

  async function renderAdminRegistrationPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading final round registration...</div>`;
    try {
      const [users, regDataInitial] = await Promise.all([
        fb.getAllUsers(),
        fb.getRegistrationData()
      ]);

      let regData = regDataInitial;
      let searchQuery = '';
      let statusFilter = 'all';

      const getActiveUsers = () => {
        const removedSet = new Set(regData.removedUserIds || []);
        return users.filter(u => !removedSet.has(u.id));
      };

      const getAssignedLetterMap = () => {
        const map = new Map(); // letter -> user
        const activeIds = new Set(getActiveUsers().map(u => u.id));
        for (const [uid, entry] of Object.entries(regData.entries || {})) {
          if (!activeIds.has(uid)) continue;
          const letter = String(entry?.codeLetter || '').trim().toUpperCase();
          if (letter) {
            const u = users.find(x => x.id === uid);
            if (u) map.set(letter, u);
          }
        }
        return map;
      };

      const getAvailableLetters = () => {
        const assigned = getAssignedLetterMap();
        return fb.REG_CODE_LETTERS.filter(l => !assigned.has(l));
      };

      const drawTable = () => {
        const activeUsers = getActiveUsers();
        const assignedMap = getAssignedLetterMap();
        const entries = regData.entries || {};

        const presentCount = activeUsers.filter(u => Boolean(entries[u.id]?.present)).length;
        const absentCount = activeUsers.length - presentCount;
        const removedCount = (regData.removedUserIds || []).filter(id => users.some(u => u.id === id)).length;

        const sumTotal = $('reg-total-count');
        const sumPresent = $('reg-present-count');
        const sumAbsent = $('reg-absent-count');
        const lettersBar = $('reg-letters-bar');
        const restoreBtn = $('reg-restore-btn');
        if (sumTotal) sumTotal.textContent = String(activeUsers.length);
        if (sumPresent) sumPresent.textContent = String(presentCount);
        if (sumAbsent) sumAbsent.textContent = String(absentCount);
        if (restoreBtn) {
          restoreBtn.classList.toggle('hidden', removedCount === 0);
          restoreBtn.textContent = `Restore Removed (${removedCount})`;
        }
        if (lettersBar) {
          lettersBar.innerHTML = fb.REG_CODE_LETTERS.map(l => {
            const owner = assignedMap.get(l);
            return `
              <span class="reg-letter-pool-chip ${owner ? 'is-used' : 'is-free'}" title="${owner ? `Assigned to ${escapeHtml(owner.name)} (${escapeHtml(owner.registerId || 'Unassigned')})` : `Letter ${l} is available`}">
                <strong>${l}</strong>
                <span>${owner ? escapeHtml(owner.registerId || owner.name) : 'Open'}</span>
              </span>
            `;
          }).join('');
        }

        const q = searchQuery.trim().toLowerCase();
        const filtered = activeUsers.filter(u => {
          const isPresent = Boolean(entries[u.id]?.present);
          if (statusFilter === 'present' && !isPresent) return false;
          if (statusFilter === 'absent' && isPresent) return false;
          return (
            !q ||
            (u.registerId || '').toLowerCase().includes(q) ||
            (u.name || '').toLowerCase().includes(q) ||
            (u.teammate?.name || '').toLowerCase().includes(q) ||
            (u.college || '').toLowerCase().includes(q) ||
            (entries[u.id]?.codeLetter || '').toLowerCase().includes(q)
          );
        });

        const tbody = $('reg-admin-tbody');
        if (!tbody) return;
        if (filtered.length === 0) {
          tbody.innerHTML = `<tr><td colspan="7" class="muted-text" style="text-align:center;">No participants found in registration form.</td></tr>`;
          return;
        }

        tbody.innerHTML = filtered.map(u => {
          const entry = entries[u.id] || {};
          const isPresent = Boolean(entry.present);
          const codeLetter = String(entry.codeLetter || '').trim().toUpperCase();
          const college = u.college || u.teammate?.college || '—';

          return `
            <tr data-reg-row="${escapeHtml(u.id)}">
              <td><strong>${escapeHtml(u.registerId || 'Unassigned')}</strong></td>
              <td><strong>${escapeHtml(u.name || '—')}</strong></td>
              <td>${escapeHtml(u.teammate?.name || '—')}</td>
              <td>${escapeHtml(college)}</td>
              <td>
                <div class="reg-att-cell">
                  <label class="reg-tick-label ${isPresent ? 'is-present' : 'is-absent'}">
                    <input type="checkbox" data-reg-present="${escapeHtml(u.id)}" ${isPresent ? 'checked' : ''} />
                    <span data-reg-att-text="${escapeHtml(u.id)}">${isPresent ? 'Present' : 'Absent'}</span>
                  </label>
                  <button type="button" class="btn btn-success btn-sm" data-reg-save="${escapeHtml(u.id)}">Save</button>
                </div>
              </td>
              <td>
                <div class="reg-code-cell">
                  ${codeLetter
                    ? `<button type="button" class="reg-code-letter-badge" data-reg-reset-letter="${escapeHtml(u.id)}" data-reg-cur-letter="${escapeHtml(codeLetter)}" title="Click to reset code letter ${escapeHtml(codeLetter)}">${escapeHtml(codeLetter)}</button>`
                    : `<button type="button" class="btn btn-primary btn-sm spin-icon-btn" data-reg-spin-btn="${escapeHtml(u.id)}">${SPIN_ICON_WHEEL}<span>Spin</span></button>`}
                </div>
              </td>
              <td>
                <button type="button" class="btn btn-danger btn-sm spin-icon-btn" data-reg-del="${escapeHtml(u.id)}" data-reg-del-name="${escapeHtml(u.name)}" title="Remove from registration form">
                  ${SPIN_ICON_TRASH}<span>Delete</span>
                </button>
              </td>
            </tr>
          `;
        }).join('');

        tbody.querySelectorAll('[data-reg-present]').forEach(chk => {
          chk.addEventListener('change', () => {
            const uid = chk.getAttribute('data-reg-present');
            const lbl = chk.closest('.reg-tick-label');
            const txt = tbody.querySelector(`[data-reg-att-text="${uid}"]`);
            if (lbl) {
              lbl.classList.toggle('is-present', chk.checked);
              lbl.classList.toggle('is-absent', !chk.checked);
            }
            if (txt) txt.textContent = chk.checked ? 'Present' : 'Absent';
          });
        });

        tbody.querySelectorAll('[data-reg-save]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const uid = btn.getAttribute('data-reg-save');
            const chk = tbody.querySelector(`[data-reg-present="${uid}"]`);
            const isPresent = Boolean(chk?.checked);
            btn.disabled = true;
            btn.textContent = 'Saving...';
            try {
              await fb.saveUserRegistrationAttendance(uid, isPresent);
              toast(isPresent ? 'Saved as Present — user status is now Completed!' : 'Saved as Absent — user status is Pending.', 'success');
            } catch (err) {
              toast(err.message, 'error');
            } finally {
              btn.disabled = false;
              btn.textContent = 'Save';
            }
          });
        });

        tbody.querySelectorAll('[data-reg-spin-btn]').forEach(btn => {
          btn.addEventListener('click', () => {
            const uid = btn.getAttribute('data-reg-spin-btn');
            const u = users.find(x => x.id === uid);
            if (!u) return;
            const avail = getAvailableLetters();
            openCodeLetterSpinPopup(u, avail, () => {
              // Live onSnapshot refreshes the row automatically
            });
          });
        });

        tbody.querySelectorAll('[data-reg-reset-letter]').forEach(btn => {
          btn.addEventListener('click', () => {
            const uid = btn.getAttribute('data-reg-reset-letter');
            const curLetter = btn.getAttribute('data-reg-cur-letter');
            const u = users.find(x => x.id === uid);
            if (!u) return;
            openCodeLetterResetModal(u, curLetter, async () => {
              await fb.resetUserCodeLetter(uid);
              toast(`Code letter ${curLetter} reset! Spin button restored for ${u.name}.`, 'info');
            });
          });
        });

        tbody.querySelectorAll('[data-reg-del]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const uid = btn.getAttribute('data-reg-del');
            const nm = btn.getAttribute('data-reg-del-name') || 'this user';
            if (!confirm(`Delete ${nm} from the Final Round Registration form? (Their main team account will stay safe, and any assigned code letter will be freed.)`)) return;
            btn.disabled = true;
            try {
              await fb.removeUserFromRegistration(uid);
              toast(`${nm} removed from the registration form.`, 'info');
            } catch (err) {
              btn.disabled = false;
              toast(err.message, 'error');
            }
          });
        });
      };

      main.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Final Round Registration</h2>
              <p class="modal-sub">Mark offline attendance (Present / Absent) and spin unique code letters (A–F). Click any assigned code letter to reset it.</p>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
              <span class="badge badge-indigo"><span id="reg-total-count">0</span> Teams</span>
              <span class="badge badge-green"><span id="reg-present-count">0</span> Present</span>
              <span class="badge badge-red"><span id="reg-absent-count">0</span> Absent</span>
            </div>
          </div>

          <div class="reg-letters-pool-wrap">
            <span class="reg-pool-title">Code Letters (A–F)</span>
            <div id="reg-letters-bar" class="reg-letters-bar"></div>
          </div>

          <div class="toolbar" style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
            <input type="text" id="reg-search-input" class="search-input" style="flex:1 1 220px;" placeholder="Search User ID, name, teammate, college, or code letter..." />
            <div class="presence-filter-group">
              <button type="button" class="presence-filter-btn active" data-reg-filter="all">All</button>
              <button type="button" class="presence-filter-btn" data-reg-filter="present">Present</button>
              <button type="button" class="presence-filter-btn" data-reg-filter="absent">Absent</button>
            </div>
            <button type="button" id="reg-restore-btn" class="btn btn-outline btn-sm hidden">Restore Removed</button>
          </div>

          <div class="table-wrap">
            <table class="data-table reg-data-table">
              <thead>
                <tr>
                  <th>User ID</th>
                  <th>Name</th>
                  <th>Teammate Name</th>
                  <th>College</th>
                  <th>Attendance</th>
                  <th>Code Letter</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody id="reg-admin-tbody"></tbody>
            </table>
          </div>
        </div>
      `;

      $('reg-search-input').addEventListener('input', (e) => {
        searchQuery = e.target.value;
        drawTable();
      });

      main.querySelectorAll('[data-reg-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
          statusFilter = btn.getAttribute('data-reg-filter') || 'all';
          main.querySelectorAll('[data-reg-filter]').forEach(b => b.classList.toggle('active', b === btn));
          drawTable();
        });
      });

      $('reg-restore-btn').addEventListener('click', async () => {
        if (!confirm('Restore all previously removed users back into the Final Round Registration form?')) return;
        try {
          await fb.restoreRemovedRegistrationUsers();
          toast('Removed users restored to registration form.', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      drawTable();

      regUnsub = fb.subscribeRegistrationData((liveData) => {
        if (state.activePage !== 'registration') return;
        regData = liveData;
        drawTable();
      });
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function renderUserRegistrationPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading your registration status...</div>`;

    const drawUserReg = (user, regData) => {
      const entry = regData?.entries?.[user.id] || {};
      const isCompleted = Boolean(entry.present);
      const codeLetter = String(entry.codeLetter || '').trim().toUpperCase();
      const teamLabel = user.teammate?.name ? `${user.name} & ${user.teammate.name}` : user.name;
      const college = user.college || user.teammate?.college || '';

      main.innerHTML = `
        <div class="card reg-user-card">
          <div class="reg-user-team-head">
            <h2 class="card-title" style="margin:0;">Final Round Registration</h2>
            <p class="modal-sub" style="margin:6px 0 0;">
              <strong>${escapeHtml(teamLabel)}</strong> &bull; ID: <strong>${escapeHtml(user.registerId || 'Unassigned')}</strong>${college ? ` &bull; ${escapeHtml(college)}` : ''}
            </p>
          </div>

          <div class="reg-user-status-section">
            <h3 class="reg-user-section-heading">Registration Status</h3>
            <div class="reg-user-status-pill ${isCompleted ? 'is-completed' : 'is-pending'}">
              ${isCompleted ? REG_ICON_CHECK : REG_ICON_CLOCK}
              <span>${isCompleted ? 'Completed' : 'Pending'}</span>
            </div>
            <p class="muted-text" style="margin:10px 0 0;">
              ${isCompleted
                ? 'Your offline attendance has been verified and saved by Admin.'
                : 'Waiting for Admin to mark your attendance as Present at the venue.'}
            </p>
          </div>

          <div class="reg-user-divider"></div>

          <div class="reg-user-code-section">
            <h3 class="reg-user-section-heading">Code Letter</h3>
            ${codeLetter
              ? `<div class="reg-user-code-orb" aria-label="Code letter ${escapeHtml(codeLetter)}">${escapeHtml(codeLetter)}</div>
                 <p class="muted-text" style="margin:10px 0 0;">Your official final-round code letter assigned by Admin.</p>`
              : `<div class="reg-user-code-empty">&mdash;</div>
                 <p class="muted-text" style="margin:10px 0 0;">Not assigned yet. Admin will spin your code letter here during registration.</p>`}
          </div>
        </div>
      `;
    };

    try {
      const [freshUser, initialReg] = await Promise.all([
        fb.fetchUserProfile(state.user.id),
        fb.getRegistrationData()
      ]);
      const activeUser = freshUser || state.user;
      drawUserReg(activeUser, initialReg);

      regUnsub = fb.subscribeRegistrationData((liveData) => {
        if (state.activePage !== 'registration') return;
        drawUserReg(activeUser, liveData);
      });
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ==================== THANAFUS (LIVE QUESTION SPIN & CHALLENGE) ====================
  const TH_ICON_SPIN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M12 3v7M12 14v7M3 12h7M14 12h7"/></svg>`;
  const TH_ICON_LOCK = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
  const TH_ICON_SEND = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>`;
  const TH_ICON_RESET = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`;
  const TH_ICON_CLOCK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;

  function detectThanafusDir(text, explicitDir) {
    if (explicitDir === 'rtl' || explicitDir === 'ltr') return explicitDir;
    const s = String(text || '');
    if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(s)) return 'rtl';
    return 'ltr';
  }

  function detectThanafusLangClass(text) {
    const s = String(text || '');
    if (/[\u0600-\u06FF]/.test(s)) return 'lang-ar';
    if (/[\u0D00-\u0D7F]/.test(s)) return 'lang-ml';
    return 'lang-en';
  }

  function formatCountdownMmSs(sec) {
    const s = Math.max(0, Math.ceil(Number(sec) || 0));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function buildThanafusCodeTeamMap(users, regData) {
    const map = {};
    const entries = regData?.entries || {};
    const userById = new Map((users || []).map(u => [u.id, u]));
    for (const letter of fb.REG_CODE_LETTERS) {
      map[letter] = {
        codeLetter: letter,
        userId: '',
        name: `Team ${letter}`,
        registerId: '',
        college: '',
        assigned: false
      };
    }
    for (const [uid, entry] of Object.entries(entries)) {
      const code = String(entry?.codeLetter || '').trim().toUpperCase();
      if (!fb.REG_CODE_LETTERS.includes(code)) continue;
      const u = userById.get(uid);
      if (!u) continue;
      const teamLabel = u.teammate?.name ? `${u.name} & ${u.teammate.name}` : u.name;
      map[code] = {
        codeLetter: code,
        userId: u.id,
        name: teamLabel,
        registerId: u.registerId || '',
        college: u.college || u.teammate?.college || '',
        assigned: true
      };
    }
    return map;
  }

  function getThanafusTurnStatusLabel(turn) {
    if (!turn) return { text: 'Idle — Ready', cls: 'badge-indigo' };
    if (turn.status === 'waiting_spin') return { text: `Waiting for ${turn.askerCode} to Spin`, cls: 'badge-amber' };
    if (turn.status === 'spinning') return { text: `${turn.askerCode} Spinning Opponent...`, cls: 'badge-amber' };
    if (turn.status === 'awaiting_accept') return { text: `Waiting for ${turn.opponentCode} to Accept`, cls: 'badge-amber' };
    if (turn.status === 'accepted') return { text: `LIVE: ${turn.askerCode} → ${turn.opponentCode}`, cls: 'badge-green' };
    return { text: 'Idle — Ready', cls: 'badge-indigo' };
  }

  function openThanafusConfirmModal({ title, message, confirmLabel = 'Confirm', onConfirm }) {
    const prev = $('th-confirm-modal');
    if (prev) prev.remove();
    const modal = document.createElement('div');
    modal.id = 'th-confirm-modal';
    modal.className = 'modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <div class="modal-backdrop" data-th-conf-cancel></div>
      <div class="modal-dialog reg-reset-dialog">
        <div class="reg-reset-icon-wrap">${TH_ICON_RESET}</div>
        <h2 style="margin:0 0 6px; color:var(--indigo-950); font-size:1.18rem;">${escapeHtml(title)}</h2>
        <p class="modal-sub" style="margin:0 0 18px;">${message}</p>
        <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost" data-th-conf-cancel>Cancel</button>
          <button type="button" id="th-conf-ok-btn" class="btn btn-danger">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    const close = () => { if (modal.isConnected) modal.remove(); };
    modal.querySelectorAll('[data-th-conf-cancel]').forEach(el => el.addEventListener('click', close));
    modal.querySelector('#th-conf-ok-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Working...';
      try {
        await onConfirm();
        close();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = confirmLabel;
        toast(err.message, 'error');
      }
    });
  }

  function startThanafusCountdown(el, statusBadgeEl, turn) {
    if (thanafusTimerInterval) {
      clearInterval(thanafusTimerInterval);
      thanafusTimerInterval = null;
    }
    if (!el || !turn) return;
    const totalSec = Number(turn.timerSeconds) || 30;
    const update = () => {
      if (!el.isConnected) {
        clearInterval(thanafusTimerInterval);
        thanafusTimerInterval = null;
        return;
      }
      if (turn.status !== 'accepted' || !turn.acceptedAt) {
        el.textContent = formatCountdownMmSs(totalSec);
        el.classList.remove('is-warn', 'is-ended');
        return;
      }
      const elapsedSec = (Date.now() - Number(turn.acceptedAt)) / 1000;
      const remain = Math.max(0, totalSec - elapsedSec);
      el.textContent = formatCountdownMmSs(remain);
      el.classList.toggle('is-warn', remain > 0 && remain <= 10);
      el.classList.toggle('is-ended', remain <= 0);
      if (statusBadgeEl && remain <= 0) {
        statusBadgeEl.textContent = "Time's Up";
        statusBadgeEl.className = 'th-live-pill is-ended';
      }
      if (remain <= 0) {
        clearInterval(thanafusTimerInterval);
        thanafusTimerInterval = null;
      }
    };
    update();
    if (turn.status === 'accepted' && turn.acceptedAt) {
      thanafusTimerInterval = setInterval(update, 200);
    }
  }

  function runSyncedThanafusWheel(canvas, ptrEl, statusEl, turn, onDone) {
    if (thanafusSpinRaf) {
      cancelAnimationFrame(thanafusSpinRaf);
      thanafusSpinRaf = null;
    }
    const letters = Array.isArray(turn.wheelLetters) && turn.wheelLetters.length > 0
      ? turn.wheelLetters
      : fb.REG_CODE_LETTERS.filter(c => c !== turn.askerCode);
    const n = letters.length;
    const sliceDeg = 360 / n;
    const isSingleSpin = letters.length === 1;
    const fastMs = Number(turn.spinFastMs) || (isSingleSpin ? 1200 : 3000);
    const slowMs = Number(turn.spinSlowMs) || (isSingleSpin ? 800 : 2000);
    const totalMs = fastMs + slowMs;
    const targetDeg = Number(turn.targetDeg) || ((isSingleSpin ? 3 : 7) * 360);
    const startedAt = Number(turn.spinStartMs) || Date.now();
    let lastSliceIdx = -1;

    const frame = () => {
      if (!canvas.isConnected) {
        thanafusSpinRaf = null;
        return;
      }
      const elapsed = Math.max(0, Date.now() - startedAt);
      if (elapsed >= totalMs) {
        drawCodeLetterWheelCanvas(canvas, letters, targetDeg, turn.opponentCode);
        thanafusSpinRaf = null;
        if (typeof onDone === 'function') onDone();
        return;
      }
      const progress = evalSpinProgress(elapsed, fastMs, slowMs);
      const curDeg = targetDeg * progress;
      drawCodeLetterWheelCanvas(canvas, letters, curDeg, '');

      const ptrAngle = ((360 - (curDeg % 360)) % 360 + 360) % 360;
      const idxUnder = Math.floor(ptrAngle / sliceDeg) % n;
      if (idxUnder !== lastSliceIdx) {
        lastSliceIdx = idxUnder;
        if (ptrEl) {
          ptrEl.classList.remove('is-ticking');
          void ptrEl.offsetWidth;
          ptrEl.classList.add('is-ticking');
        }
      }
      if (statusEl) {
        statusEl.textContent = elapsed < fastMs
          ? `Spinning opponent... (${((totalMs - elapsed) / 1000).toFixed(1)}s)`
          : `Slowing down... (${((totalMs - elapsed) / 1000).toFixed(1)}s)`;
      }
      thanafusSpinRaf = requestAnimationFrame(frame);
    };
    thanafusSpinRaf = requestAnimationFrame(frame);
  }

  function renderAdminThanafusStageOverlay(turn, codeTeamMap, { forceShow = false } = {}) {
    if (!turn || turn.status === 'waiting_spin') {
      const prev = $('th-admin-stage-overlay');
      if (prev) prev.remove();
      const prevAcc = $('th-admin-accept-popup');
      if (prevAcc) prevAcc.remove();
      if (thanafusTimerInterval) {
        clearInterval(thanafusTimerInterval);
        thanafusTimerInterval = null;
      }
      if (thanafusSpinRaf) {
        cancelAnimationFrame(thanafusSpinRaf);
        thanafusSpinRaf = null;
      }
      return;
    }

    let overlay = $('th-admin-stage-overlay');
    const stateKey = `${turn.spinId || turn.turnId}:${turn.status}`;
    if (overlay && overlay.getAttribute('data-state-key') === stateKey && !forceShow) {
      return;
    }
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'th-admin-stage-overlay';
      overlay.className = 'th-stage-overlay';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      document.body.appendChild(overlay);
    }
    overlay.setAttribute('data-state-key', stateKey);

    const asker = codeTeamMap[turn.askerCode] || { codeLetter: turn.askerCode, name: turn.askerName || `Team ${turn.askerCode}`, registerId: turn.askerRegId || '' };
    const opponent = codeTeamMap[turn.opponentCode] || { codeLetter: turn.opponentCode, name: turn.opponentName || `Team ${turn.opponentCode}`, registerId: turn.opponentRegId || '' };
    const qDir = detectThanafusDir(turn.questionText, turn.questionDir);
    const qLangCls = detectThanafusLangClass(turn.questionText);

    const bindCommonControls = () => {
      const closeBtn = overlay.querySelector('#th-stage-close-btn');
      if (closeBtn) {
        closeBtn.addEventListener('click', async () => {
          closeBtn.disabled = true;
          closeBtn.textContent = 'Closing...';
          try {
            await fb.closeThanafusTurn();
            toast('Question closed. Ready for next team!', 'info');
          } catch (err) {
            closeBtn.disabled = false;
            closeBtn.textContent = 'Close';
            toast(err.message, 'error');
          }
        });
      }
      const fsBtn = overlay.querySelector('#th-stage-fs-btn');
      if (fsBtn) {
        fsBtn.innerHTML = document.fullscreenElement === overlay ? SPIN_ICON_COMPRESS : SPIN_ICON_EXPAND;
        fsBtn.addEventListener('click', () => {
          if (!document.fullscreenElement) {
            overlay.requestFullscreen?.().catch(() => {});
            fsBtn.innerHTML = SPIN_ICON_COMPRESS;
          } else {
            document.exitFullscreen?.().catch(() => {});
            fsBtn.innerHTML = SPIN_ICON_EXPAND;
          }
        });
      }
    };

    if (turn.status === 'spinning') {
      const spinEnded = Date.now() - (Number(turn.spinStartMs) || 0) >= ((Number(turn.spinFastMs) || 3600) + (Number(turn.spinSlowMs) || 2400));
      if (spinEnded && turn.spinId) {
        fb.markThanafusSpinFinished(turn.spinId).catch(() => {});
      }
      overlay.innerHTML = `
        <canvas id="th-stage-confetti" class="spin-popup-confetti" aria-hidden="true"></canvas>
        <div class="th-stage-toolbar">
          <span class="th-live-pill is-spin">Live Opponent Spin</span>
          <div style="display:flex; gap:8px; align-items:center;">
            <button type="button" id="th-stage-fs-btn" class="spin-fs-icon-btn" title="Fullscreen" aria-label="Fullscreen">${SPIN_ICON_EXPAND}</button>
            <button type="button" id="th-stage-close-btn" class="btn btn-danger btn-sm">&times; Close</button>
          </div>
        </div>
        <div class="th-stage-spin-card">
          <div class="th-stage-asker-strip">
            <span class="th-code-pill is-asker">${escapeHtml(turn.askerCode)}</span>
            <div>
              <div class="th-stage-mini-lbl">Asking Team</div>
              <div class="th-stage-mini-name">${escapeHtml(asker.name)}</div>
            </div>
          </div>
          <div id="th-stage-spin-status" class="reg-spin-status">Spinning opponent code letter...</div>
          <div class="reg-spin-wheel-wrap">
            <div id="th-stage-spin-ptr" class="spin-pointer" aria-hidden="true">
              <svg viewBox="0 0 54 62" width="46" height="52">
                <defs>
                  <linearGradient id="thPtrGold" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#fef9c3"/><stop offset="45%" stop-color="#f59e0b"/><stop offset="100%" stop-color="#92400e"/>
                  </linearGradient>
                  <linearGradient id="thPtrRuby" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#fb7185"/><stop offset="55%" stop-color="#e11d48"/><stop offset="100%" stop-color="#881337"/>
                  </linearGradient>
                </defs>
                <path d="M27 59 L6 16 Q27 -1 48 16 Z" fill="url(#thPtrGold)" stroke="#fffbeb" stroke-width="2.6" stroke-linejoin="round"/>
                <path d="M27 50 L12 19 Q27 7 42 19 Z" fill="url(#thPtrRuby)"/>
                <circle cx="27" cy="18" r="8" fill="#1e1b4b" stroke="#fde047" stroke-width="2.5"/>
                <circle cx="27" cy="18" r="3.4" fill="#fef08a"/>
              </svg>
            </div>
            <div class="reg-spin-frame">
              <canvas id="th-stage-wheel-canvas" class="spin-wheel-canvas"></canvas>
            </div>
          </div>
        </div>
      `;
      bindCommonControls();
      const canvas = overlay.querySelector('#th-stage-wheel-canvas');
      const ptrEl = overlay.querySelector('#th-stage-spin-ptr');
      const statusEl = overlay.querySelector('#th-stage-spin-status');
      runSyncedThanafusWheel(canvas, ptrEl, statusEl, turn, () => {
        if (statusEl) statusEl.textContent = `Selected Opponent: ${turn.opponentCode}!`;
        launchSpinConfetti(overlay.querySelector('#th-stage-confetti'));
        setTimeout(() => {
          fb.markThanafusSpinFinished(turn.spinId).catch(() => {});
        }, 1200);
      });
      return;
    }

    const isAccepted = turn.status === 'accepted';
    overlay.innerHTML = `
      <div class="th-stage-toolbar">
        <span id="th-stage-live-badge" class="th-live-pill ${isAccepted ? 'is-live' : 'is-wait'}">
          ${isAccepted ? 'LIVE — Question Active' : `Waiting for Team ${escapeHtml(turn.opponentCode)} to Accept...`}
        </span>
        <div style="display:flex; gap:8px; align-items:center;">
          <button type="button" id="th-stage-fs-btn" class="spin-fs-icon-btn" title="Fullscreen" aria-label="Fullscreen">${SPIN_ICON_EXPAND}</button>
          <button type="button" id="th-stage-close-btn" class="btn btn-danger btn-sm">&times; Close Question</button>
        </div>
      </div>

      <div class="th-stage-board">
        <div class="th-stage-matchup">
          <div class="th-team-box is-asker">
            <div class="th-team-box-role">Asking Code</div>
            <div class="th-team-box-code">${escapeHtml(turn.askerCode)}</div>
            <div class="th-team-box-name">${escapeHtml(asker.name)}</div>
            ${asker.registerId ? `<div class="th-team-box-id">${escapeHtml(asker.registerId)}</div>` : ''}
          </div>

          <div class="th-matchup-center">
            <div class="th-vs-arrow">&rarr;</div>
            <div class="th-timer-card">
              <div class="th-timer-label">${TH_ICON_CLOCK}<span>Timer</span></div>
              <div id="th-stage-timer-val" class="th-timer-val">${formatCountdownMmSs(turn.timerSeconds)}</div>
              <div class="th-timer-sub">${isAccepted ? 'Counting down' : 'Starts on Accept'}</div>
            </div>
          </div>

          <div class="th-team-box is-opponent">
            <div class="th-team-box-role">Opponent Code</div>
            <div class="th-team-box-code">${escapeHtml(turn.opponentCode)}</div>
            <div class="th-team-box-name">${escapeHtml(opponent.name)}</div>
            ${opponent.registerId ? `<div class="th-team-box-id">${escapeHtml(opponent.registerId)}</div>` : ''}
          </div>
        </div>

        <div class="th-stage-question-card">
          <div class="th-stage-q-head">
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
              <span class="badge badge-indigo">Question #${Number(turn.questionNumber) || 1}</span>
              ${turn.questionSection ? `<span class="badge ${turn.questionSection === 'Descriptive' ? 'badge-amber' : 'badge-green'}">${escapeHtml(turn.questionSection)}</span>` : ''}
            </div>
            <span class="badge badge-amber">From Team ${escapeHtml(turn.askerCode)} &rarr; Team ${escapeHtml(turn.opponentCode)}</span>
          </div>
          <div class="th-stage-q-text ${qLangCls}" dir="${qDir}">${escapeHtml(turn.questionText)}</div>
        </div>
      </div>
    `;
    bindCommonControls();
    startThanafusCountdown(
      overlay.querySelector('#th-stage-timer-val'),
      overlay.querySelector('#th-stage-live-badge'),
      turn
    );

    // Synced Accept Popup for Admin (hides instantly if either Admin or Opponent clicks Accept)
    const prevAdminAcc = $('th-admin-accept-popup');
    if (turn.status === 'awaiting_accept') {
      if (prevAdminAcc) prevAdminAcc.remove();
      const accPopup = document.createElement('div');
      accPopup.id = 'th-admin-accept-popup';
      accPopup.className = 'th-opponent-popup th-admin-accept-popup';
      accPopup.setAttribute('role', 'dialog');
      accPopup.setAttribute('aria-modal', 'true');
      accPopup.innerHTML = `
        <div class="th-opp-dialog th-broadcast-reveal-card">
          <div class="th-stage-show-kicker">Thanafus Challenge</div>
          <div class="th-opp-match-row">
            <span class="th-code-pill is-asker">${escapeHtml(turn.askerCode)}</span>
            <span class="th-opp-arrow">&rarr;</span>
            <span class="th-code-pill is-opponent">${escapeHtml(turn.opponentCode)}</span>
          </div>
          <h2 class="th-opp-title">Question for Team ${escapeHtml(turn.opponentCode)}!</h2>
          <p class="th-opp-sub">Waiting for <strong>Team ${escapeHtml(turn.opponentCode)}</strong> to accept — or click <strong>Accept</strong> below to start the timer and show the question on their device now.</p>
          <button type="button" id="th-admin-accept-btn" class="btn th-accept-btn">Accept</button>
        </div>
      `;
      document.body.appendChild(accPopup);
      accPopup.querySelector('#th-admin-accept-btn').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Starting...';
        try {
          await fb.acceptThanafusQuestion(turn.spinId, 'admin');
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Accept';
          toast(err.message, 'error');
        }
      });
    } else if (prevAdminAcc) {
      prevAdminAcc.remove();
    }
  }

  function renderAskerThanafusSpinOverlay(turn, myCode) {
    const prev = $('th-asker-spin-overlay');
    if (!turn || turn.askerCode !== myCode || (turn.status !== 'spinning' && turn.status !== 'awaiting_accept')) {
      if (prev) prev.remove();
      if (thanafusAutoCloseTimer) {
        clearTimeout(thanafusAutoCloseTimer);
        thanafusAutoCloseTimer = null;
      }
      return;
    }
    if (turn.status === 'awaiting_accept' && turn.spinId && thDismissedAskerSpinId === turn.spinId) {
      if (prev) prev.remove();
      return;
    }
    const stateKey = `${turn.spinId}:${turn.status}`;
    if (prev && prev.getAttribute('data-state-key') === stateKey) return;

    let overlay = prev;
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'th-asker-spin-overlay';
      overlay.className = 'reg-spin-popup';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      document.body.appendChild(overlay);
    }
    overlay.setAttribute('data-state-key', stateKey);

    if (turn.status === 'spinning') {
      overlay.innerHTML = `
        <canvas id="th-asker-confetti" class="spin-popup-confetti" aria-hidden="true"></canvas>
        <div class="reg-spin-dialog th-broadcast-spin-card">
          <div class="reg-spin-head">
            <div class="th-stage-show-kicker">Al-Bayan Stage Draw</div>
            <h3 class="reg-spin-team-name">Team ${escapeHtml(myCode)} &bull; Question #${Number(turn.questionNumber) || 1}</h3>
          </div>
          <div class="reg-spin-wheel-wrap">
            <div id="th-asker-spin-ptr" class="spin-pointer" aria-hidden="true">
              <svg viewBox="0 0 54 62" width="48" height="54">
                <defs>
                  <linearGradient id="thAskerGold" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#fef9c3"/><stop offset="45%" stop-color="#f59e0b"/><stop offset="100%" stop-color="#92400e"/>
                  </linearGradient>
                  <linearGradient id="thAskerRuby" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#fb7185"/><stop offset="55%" stop-color="#e11d48"/><stop offset="100%" stop-color="#881337"/>
                  </linearGradient>
                </defs>
                <path d="M27 59 L6 16 Q27 -1 48 16 Z" fill="url(#thAskerGold)" stroke="#fffbeb" stroke-width="2.6" stroke-linejoin="round"/>
                <path d="M27 50 L12 19 Q27 7 42 19 Z" fill="url(#thAskerRuby)"/>
                <circle cx="27" cy="18" r="8" fill="#1e1b4b" stroke="#fde047" stroke-width="2.5"/>
                <circle cx="27" cy="18" r="3.4" fill="#fef08a"/>
              </svg>
            </div>
            <div class="reg-spin-frame">
              <canvas id="th-asker-wheel-canvas" class="spin-wheel-canvas"></canvas>
            </div>
          </div>
          <div id="th-asker-spin-status" class="reg-spin-status">Spinning opponent code letter...</div>
        </div>
      `;
      runSyncedThanafusWheel(
        overlay.querySelector('#th-asker-wheel-canvas'),
        overlay.querySelector('#th-asker-spin-ptr'),
        overlay.querySelector('#th-asker-spin-status'),
        turn,
        () => {
          const st = overlay.querySelector('#th-asker-spin-status');
          if (st) st.textContent = `Opponent Selected: ${turn.opponentCode}!`;
          launchSpinConfetti(overlay.querySelector('#th-asker-confetti'));
          if (thanafusAutoCloseTimer) clearTimeout(thanafusAutoCloseTimer);
          thanafusAutoCloseTimer = setTimeout(() => {
            fb.markThanafusSpinFinished(turn.spinId).catch(() => {});
          }, 900);
        }
      );
      return;
    }

    // Auto-close reveal after 2.2s and return directly to the asking user's questions (NO Dismiss button!)
    overlay.innerHTML = `
      <canvas id="th-asker-confetti" class="spin-popup-confetti" aria-hidden="true"></canvas>
      <div class="reg-spin-dialog th-broadcast-reveal-card">
        <div class="th-stage-show-kicker">Opponent Selected</div>
        <div class="reg-result-letter-orb th-reveal-orb-glow">${escapeHtml(turn.opponentCode)}</div>
        <div class="reg-result-sub">Sending Question #${Number(turn.questionNumber) || 1} to Team <strong>${escapeHtml(turn.opponentCode)}</strong>...</div>
        <div class="spin-popup-timer-track" style="position:relative; margin-top:16px; border-radius:999px;">
          <div class="spin-popup-timer-fill" style="animation-duration:2.2s;"></div>
        </div>
      </div>
    `;
    launchSpinConfetti(overlay.querySelector('#th-asker-confetti'));
    if (thanafusAutoCloseTimer) clearTimeout(thanafusAutoCloseTimer);
    thanafusAutoCloseTimer = setTimeout(() => {
      if (turn.spinId) thDismissedAskerSpinId = turn.spinId;
      if (overlay.isConnected) {
        overlay.classList.add('is-closing');
        setTimeout(() => {
          if (overlay.isConnected) overlay.remove();
        }, 260);
      }
      thanafusAutoCloseTimer = null;
    }, 2200);
  }

  function renderOpponentThanafusPopup(turn, myCode) {
    const prev = $('th-opponent-popup');
    if (!turn || turn.opponentCode !== myCode || (turn.status !== 'awaiting_accept' && turn.status !== 'accepted')) {
      if (prev) prev.remove();
      return;
    }
    if (turn.status === 'accepted' && turn.spinId && thDismissedOppSpinId === turn.spinId) {
      if (prev) prev.remove();
      return;
    }
    const stateKey = `${turn.spinId}:${turn.status}`;
    if (prev && prev.getAttribute('data-state-key') === stateKey) return;

    let popup = prev;
    if (!popup) {
      popup = document.createElement('div');
      popup.id = 'th-opponent-popup';
      popup.className = 'th-opponent-popup';
      popup.setAttribute('role', 'dialog');
      popup.setAttribute('aria-modal', 'true');
      document.body.appendChild(popup);
    }
    popup.setAttribute('data-state-key', stateKey);

    if (turn.status === 'awaiting_accept') {
      // ONLY Accept button — no close/cancel/dismiss button!
      popup.innerHTML = `
        <div class="th-opp-dialog">
          <div class="th-opp-kicker">Thanafus Challenge</div>
          <div class="th-opp-match-row">
            <span class="th-code-pill is-asker">${escapeHtml(turn.askerCode)}</span>
            <span class="th-opp-arrow">&rarr;</span>
            <span class="th-code-pill is-opponent">${escapeHtml(myCode)}</span>
          </div>
          <h2 class="th-opp-title">Question for Team ${escapeHtml(myCode)}!</h2>
          <p class="th-opp-sub">Team <strong>${escapeHtml(turn.askerCode)}</strong> has selected your team. Tap <strong>Accept</strong> to reveal your question and start the timer.</p>
          <button type="button" id="th-opp-accept-btn" class="btn th-accept-btn">Accept</button>
        </div>
      `;
      popup.querySelector('#th-opp-accept-btn').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Opening...';
        try {
          await fb.acceptThanafusQuestion(turn.spinId, 'opponent');
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Accept';
          toast(err.message, 'error');
        }
      });
      return;
    }

    const qDir = detectThanafusDir(turn.questionText, turn.questionDir);
    const qLangCls = detectThanafusLangClass(turn.questionText);
    popup.innerHTML = `
      <div class="th-opp-dialog is-question">
        <div class="th-opp-q-top">
          <span id="th-opp-live-badge" class="th-live-pill is-live">Active Question</span>
          <div class="th-opp-timer-wrap">
            ${TH_ICON_CLOCK}
            <span id="th-opp-timer-val" class="th-opp-timer-val">${formatCountdownMmSs(turn.timerSeconds)}</span>
          </div>
        </div>
        <div class="th-opp-from">
          From Team <strong>${escapeHtml(turn.askerCode)}</strong> &bull; Question #${Number(turn.questionNumber) || 1}
          ${turn.questionSection ? `<span class="badge ${turn.questionSection === 'Descriptive' ? 'badge-amber' : 'badge-green'}" style="margin-left:6px; font-size:0.68rem;">${escapeHtml(turn.questionSection)}</span>` : ''}
        </div>
        <div class="th-opp-question-box ${qLangCls}" dir="${qDir}">${escapeHtml(turn.questionText)}</div>
        <div style="display:flex; justify-content:center; margin-top:16px;">
          <button type="button" id="th-opp-close-btn" class="btn btn-danger btn-sm" style="min-width:130px;">&times; Close</button>
        </div>
      </div>
    `;
    popup.querySelector('#th-opp-close-btn').addEventListener('click', () => {
      if (turn.spinId) thDismissedOppSpinId = turn.spinId;
      if (thanafusTimerInterval) {
        clearInterval(thanafusTimerInterval);
        thanafusTimerInterval = null;
      }
      if (popup.isConnected) popup.remove();
    });
    startThanafusCountdown(
      popup.querySelector('#th-opp-timer-val'),
      popup.querySelector('#th-opp-live-badge'),
      turn
    );
  }

  async function renderAdminThanafusPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading Thanafus stage controller...</div>`;
    try {
      const [users, regDataInitial, thInitial] = await Promise.all([
        fb.getAllUsers(),
        fb.getRegistrationData(),
        fb.getThanafusData()
      ]);

      let regData = regDataInitial;
      let thData = thInitial;
      let selectedCode = fb.REG_CODE_LETTERS[0];
      let showQManager = false;
      const mgrUserIds = Object.keys(thInitial.questionsByUser || {});
      let qManagerTarget = mgrUserIds[0] || fb.REG_CODE_LETTERS[0];

      const render = () => {
        if (state.activePage !== 'thanafus') return;
        const codeTeamMap = buildThanafusCodeTeamMap(users, regData);
        const turn = thData.activeTurn;
        const stInfo = getThanafusTurnStatusLabel(turn);
        const receivedSet = new Set(thData.receivedOpponents || []);
        const remainingCount = fb.REG_CODE_LETTERS.filter(c => !receivedSet.has(c)).length;

        const userById = new Map(users.map(u => [u.id, u]));
        const qMgrUsers = Object.keys(thData.questionsByUser || {})
          .map(uid => userById.get(uid))
          .filter(Boolean)
          .sort((a, b) => String(a.registerId || a.name).localeCompare(String(b.registerId || b.name)));
        const useUserTabs = qMgrUsers.length > 0;
        if (useUserTabs && !qMgrUsers.some(u => u.id === qManagerTarget)) {
          qManagerTarget = qMgrUsers[0].id;
        }
        const activeMgrUser = useUserTabs ? userById.get(qManagerTarget) : null;
        const qListForMgr = useUserTabs
          ? (thData.questionsByUser[qManagerTarget] || [])
          : (thData.questionsByCode[qManagerTarget] || []);
        const usedForMgr = useUserTabs
          ? fb.getThanafusUsedIdsForTeam(thData, '', qManagerTarget)
          : new Set(thData.usedQuestionIds[qManagerTarget] || []);

        main.innerHTML = `
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Thanafus — Live Stage Control</h2>
                <p class="modal-sub">Select a team's code letter, click <strong>Ask</strong> to enable their spin icons, and watch live opponent selection &amp; timer on screen.</p>
              </div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <span class="badge ${stInfo.cls}">${escapeHtml(stInfo.text)}</span>
                ${turn && turn.status !== 'waiting_spin' ? `
                  <button type="button" id="th-reopen-stage-btn" class="btn btn-primary btn-sm spin-icon-btn">
                    ${FR_ICON_PRESENT}<span>Open Live Screen</span>
                  </button>
                ` : ''}
              </div>
            </div>

            <div class="th-admin-grid">
              <div class="th-ask-panel">
                <label for="th-asker-select" class="th-ask-label">Select Asking Code Letter</label>
                <select id="th-asker-select" class="inline-input th-asker-select">
                  ${fb.REG_CODE_LETTERS.map(letter => {
                    const t = codeTeamMap[letter];
                    const qList = fb.getThanafusQuestionsForTeam(thData, letter, t.userId);
                    const qUsedSet = fb.getThanafusUsedIdsForTeam(thData, letter, t.userId);
                    const qTotal = qList.length;
                    const qUsed = qUsedSet.size;
                    const qRem = Math.max(0, qTotal - qUsed);
                    const label = `${letter} — ${t.assigned ? `${t.name} (${t.registerId || 'No ID'})` : 'Not assigned'} [${qRem}/${qTotal} left]`;
                    return `<option value="${letter}" ${selectedCode === letter ? 'selected' : ''}>${escapeHtml(label)}</option>`;
                  }).join('')}
                </select>
                <div class="th-ask-actions">
                  <button type="button" id="th-ask-btn" class="btn btn-primary th-ask-btn">
                    ${TH_ICON_SEND}<span>Ask</span>
                  </button>
                  ${turn ? `
                    <button type="button" id="th-cancel-turn-btn" class="btn btn-danger btn-sm">
                      Close Active Turn
                    </button>
                  ` : ''}
                </div>
                <div class="th-ask-hint">
                  When you click <strong>Ask</strong>, the <strong>Spin</strong> icon appears beside each question for only the selected code letter (hidden for all other teams).
                </div>
              </div>

              <div class="th-timer-settings-panel">
                <label for="th-timer-input" class="th-ask-label">Question Timer (Seconds)</label>
                <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                  <input type="number" id="th-timer-input" class="inline-input" min="5" max="600" value="${thData.timerSeconds}" style="width:110px;" />
                  <button type="button" id="th-save-timer-btn" class="btn btn-success btn-sm">Save Timer</button>
                </div>
                <div class="th-cycle-summary">
                  <strong>Per-Team Opponent Pool (5 each):</strong>
                  <div class="muted-text" style="font-size:0.78rem; margin-top:4px;">
                    Every team (e.g. <strong>A</strong>) can spin all 5 other opponents (<strong>B, C, D, E, F</strong>). Once a team finishes asking all 5 opponents, all 5 automatically reappear in their spinner.
                  </div>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
                  <button type="button" id="th-reset-cycle-btn" class="btn btn-outline btn-sm spin-icon-btn">${TH_ICON_RESET}<span>Reset All Pools</span></button>
                  <button type="button" id="th-reset-used-btn" class="btn btn-outline btn-sm spin-icon-btn">${TH_ICON_RESET}<span>Reset All Questions</span></button>
                </div>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Code Letters Status (A–F)</h2>
                <p class="modal-sub">Live overview of prepared questions and opponent cycle status.</p>
              </div>
            </div>
            <div class="th-code-cards-grid">
              ${fb.REG_CODE_LETTERS.map(letter => {
                const t = codeTeamMap[letter];
                const qList = fb.getThanafusQuestionsForTeam(thData, letter, t.userId);
                const qUsedSet = fb.getThanafusUsedIdsForTeam(thData, letter, t.userId);
                const qTotal = qList.length;
                const qUsed = qUsedSet.size;
                const otherCodes = fb.REG_CODE_LETTERS.filter(c => c !== letter);
                const askedByThis = new Set(thData.askedOpponentsByAsker?.[letter] || []);
                const leftForThis = otherCodes.filter(c => !askedByThis.has(c));
                const isAsking = turn && turn.askerCode === letter;
                const isOpp = turn && turn.opponentCode === letter;
                return `
                  <div class="th-code-card ${isAsking ? 'is-asking' : ''} ${isOpp ? 'is-opp' : ''}">
                    <div class="th-code-card-top">
                      <span class="th-code-pill ${isOpp ? 'is-opponent' : 'is-asker'}">${letter}</span>
                      <span class="badge ${leftForThis.length === 5 ? 'badge-green' : 'badge-indigo'}">
                        ${leftForThis.length} / 5 Opponents
                      </span>
                    </div>
                    <div class="th-code-card-name">${escapeHtml(t.name)}</div>
                    <div class="th-code-card-meta">
                      ${t.assigned ? `ID: <strong>${escapeHtml(t.registerId || 'Unassigned')}</strong>` : 'Not assigned in Registration'}
                    </div>
                    <div class="th-code-card-qstat">
                      Questions: <strong>${qUsed} / ${qTotal}</strong> asked
                    </div>
                    <div class="muted-text" style="font-size:0.74rem; margin-top:4px;">
                      Next wheel: <strong>${leftForThis.length > 0 ? leftForThis.join(', ') : otherCodes.join(', ')}</strong>
                    </div>
                    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:9px;">
                      <button type="button" class="btn btn-outline btn-sm"
                        data-th-reset-team-q="${letter}"
                        data-th-reset-team-uid="${escapeHtml(t.userId || '')}"
                        ${qUsed === 0 ? 'disabled' : ''}>
                        Reset Qs
                      </button>
                      <button type="button" class="btn btn-outline btn-sm"
                        data-th-reset-team-pool="${letter}"
                        ${askedByThis.size === 0 ? 'disabled' : ''}>
                        Reset Pool
                      </button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Prepared Questions Manager</h2>
                <p class="modal-sub">Preview, add, or remove each code letter's prepared questions.</p>
              </div>
              <button type="button" id="th-toggle-qmgr-btn" class="btn btn-outline btn-sm">
                ${showQManager ? 'Hide Questions' : 'View / Edit Questions'}
              </button>
            </div>
            ${showQManager ? `
              <div class="th-qmgr-tabs">
                ${useUserTabs ? qMgrUsers.map(u => {
                  const codeForU = String(regData.entries?.[u.id]?.codeLetter || '').toUpperCase();
                  return `
                    <button type="button" class="btn btn-sm ${qManagerTarget === u.id ? 'btn-primary' : 'btn-outline'}" data-th-qtab="${escapeHtml(u.id)}">
                      ${escapeHtml(u.registerId || u.name)}${codeForU ? ` (${codeForU})` : ''} • ${(thData.questionsByUser[u.id] || []).length}
                    </button>
                  `;
                }).join('') : fb.REG_CODE_LETTERS.map(l => `
                  <button type="button" class="btn btn-sm ${qManagerTarget === l ? 'btn-primary' : 'btn-outline'}" data-th-qtab="${l}">
                    ${l} (${(thData.questionsByCode[l] || []).length})
                  </button>
                `).join('')}
              </div>
              <div class="th-qmgr-list">
                ${qListForMgr.length === 0 ? `<div class="instructions-box">No questions uploaded yet.</div>` : qListForMgr.map((q, idx) => {
                  const qDir = detectThanafusDir(q.text, q.dir);
                  const qLang = detectThanafusLangClass(q.text);
                  const locked = usedForMgr.has(q.id);
                  return `
                    <div class="th-qmgr-item ${locked ? 'is-locked' : ''}">
                      <div style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">
                        <span class="badge ${locked ? 'badge-amber' : 'badge-indigo'}">Q${idx + 1}${locked ? ' • Asked' : ''}</span>
                        ${q.section ? `<span class="badge ${q.section === 'Descriptive' ? 'badge-amber' : 'badge-green'}">${escapeHtml(q.section)}</span>` : ''}
                      </div>
                      <div class="th-qmgr-text ${qLang}" dir="${qDir}">${escapeHtml(q.text)}</div>
                      <button type="button" class="btn btn-danger btn-sm" data-th-qdel="${escapeHtml(q.id)}">Remove</button>
                    </div>
                  `;
                }).join('')}
              </div>
              <form id="th-add-q-form" class="th-add-q-form">
                <textarea id="th-add-q-text" class="inline-input" rows="2" placeholder="Add a question for ${escapeHtml(activeMgrUser ? (activeMgrUser.registerId || activeMgrUser.name) : `Team ${qManagerTarget}`)}..." required></textarea>
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-top:8px;">
                  <select id="th-add-q-sec" class="inline-input" style="width:140px;">
                    <option value="One-word">One-word</option>
                    <option value="Descriptive">Descriptive</option>
                  </select>
                  <select id="th-add-q-dir" class="inline-input" style="width:155px;">
                    <option value="auto">Auto Align</option>
                    <option value="rtl">Right to Left (Arabic)</option>
                    <option value="ltr">Left to Right</option>
                  </select>
                  <button type="submit" class="btn btn-primary btn-sm">Add Question</button>
                </div>
              </form>
            ` : ''}
          </div>
        `;

        // Event bindings
        const sel = $('th-asker-select');
        if (sel) {
          sel.addEventListener('change', () => { selectedCode = sel.value; });
        }

        const askBtn = $('th-ask-btn');
        if (askBtn) {
          askBtn.addEventListener('click', async () => {
            const code = $('th-asker-select')?.value || selectedCode;
            const team = codeTeamMap[code];
            const qList = fb.getThanafusQuestionsForTeam(thData, code, team?.userId);
            const usedSet = fb.getThanafusUsedIdsForTeam(thData, code, team?.userId);
            if (qList.length === 0) {
              toast(`Code letter ${code} has no questions yet!`, 'warning');
              return;
            }
            if (qList.every(q => usedSet.has(q.id))) {
              toast(`All questions for ${code} have already been asked!`, 'warning');
              return;
            }
            askBtn.disabled = true;
            askBtn.textContent = 'Starting...';
            try {
              await fb.startThanafusAskTurn({
                codeLetter: code,
                userId: team?.userId || '',
                name: team?.name || `Team ${code}`,
                registerId: team?.registerId || '',
                college: team?.college || '',
                timerSeconds: thData.timerSeconds
              });
              toast(`Turn started for Team ${code}! Their spin buttons are now active.`, 'success');
            } catch (err) {
              toast(err.message, 'error');
              askBtn.disabled = false;
              askBtn.innerHTML = `${TH_ICON_SEND}<span>Ask</span>`;
            }
          });
        }

        const cancelBtn = $('th-cancel-turn-btn');
        if (cancelBtn) {
          cancelBtn.addEventListener('click', async () => {
            try {
              await fb.closeThanafusTurn();
              toast('Active turn closed.', 'info');
            } catch (err) {
              toast(err.message, 'error');
            }
          });
        }

        const reopenBtn = $('th-reopen-stage-btn');
        if (reopenBtn) {
          reopenBtn.addEventListener('click', () => {
            renderAdminThanafusStageOverlay(thData.activeTurn, codeTeamMap, { forceShow: true });
          });
        }

        const saveTimerBtn = $('th-save-timer-btn');
        if (saveTimerBtn) {
          saveTimerBtn.addEventListener('click', async () => {
            const val = $('th-timer-input')?.value;
            try {
              const saved = await fb.saveThanafusTimer(val);
              toast(`Timer updated to ${saved}s!`, 'success');
            } catch (err) {
              toast(err.message, 'error');
            }
          });
        }

        const resetCycleBtn = $('th-reset-cycle-btn');
        if (resetCycleBtn) {
          resetCycleBtn.addEventListener('click', () => {
            openThanafusConfirmModal({
              title: 'Reset Opponent Cycle?',
              message: 'All 6 code letters (A–F) will be restored to the opponent spinner again.',
              confirmLabel: 'Reset Cycle',
              onConfirm: async () => {
                await fb.resetThanafusOpponentCycle();
                toast('Opponent spinner cycle reset!', 'success');
              }
            });
          });
        }

        const resetUsedBtn = $('th-reset-used-btn');
        if (resetUsedBtn) {
          resetUsedBtn.addEventListener('click', () => {
            openThanafusConfirmModal({
              title: 'Reset All Asked Questions?',
              message: 'All previously locked questions for teams A–F will become unlocked and spin-ready again.',
              confirmLabel: 'Unlock All',
              onConfirm: async () => {
                await fb.resetThanafusUsedQuestions();
                toast('All questions unlocked!', 'success');
              }
            });
          });
        }

        main.querySelectorAll('[data-th-reset-team-q]').forEach(btn => {
          btn.addEventListener('click', () => {
            const code = btn.getAttribute('data-th-reset-team-q');
            const uid = btn.getAttribute('data-th-reset-team-uid') || '';
            const team = codeTeamMap[code];
            openThanafusConfirmModal({
              title: `Reset Asked Questions for Team ${code}?`,
              message: `All previously asked questions for <strong>${escapeHtml(team?.name || `Team ${code}`)}</strong> will be unlocked and spin-ready again. Other teams are not affected.`,
              confirmLabel: `Reset Team ${code} Qs`,
              onConfirm: async () => {
                await fb.resetThanafusUsedQuestionsForTeam(code, uid);
                toast(`Team ${code}'s asked questions have been reset!`, 'success');
              }
            });
          });
        });

        main.querySelectorAll('[data-th-reset-team-pool]').forEach(btn => {
          btn.addEventListener('click', () => {
            const code = btn.getAttribute('data-th-reset-team-pool');
            const others = fb.REG_CODE_LETTERS.filter(c => c !== code).join(', ');
            openThanafusConfirmModal({
              title: `Reset Opponent Pool for Team ${code}?`,
              message: `All 5 opponent code letters (<strong>${others}</strong>) will reappear in Team <strong>${code}</strong>'s spinner.`,
              confirmLabel: 'Reset Pool',
              onConfirm: async () => {
                await fb.resetThanafusOpponentPoolForTeam(code);
                toast(`Team ${code}'s opponent pool reset!`, 'success');
              }
            });
          });
        });

        const toggleQBtn = $('th-toggle-qmgr-btn');
        if (toggleQBtn) {
          toggleQBtn.addEventListener('click', () => {
            showQManager = !showQManager;
            render();
          });
        }

        main.querySelectorAll('[data-th-qtab]').forEach(btn => {
          btn.addEventListener('click', () => {
            qManagerTarget = btn.getAttribute('data-th-qtab');
            render();
          });
        });

        main.querySelectorAll('[data-th-qdel]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const qid = btn.getAttribute('data-th-qdel');
            try {
              if (useUserTabs) {
                const next = (thData.questionsByUser[qManagerTarget] || []).filter(q => q.id !== qid);
                await fb.saveThanafusQuestionsForUser(qManagerTarget, next);
              } else {
                const next = (thData.questionsByCode[qManagerTarget] || []).filter(q => q.id !== qid);
                await fb.saveThanafusQuestionsForCode(qManagerTarget, next);
              }
              toast('Question removed.', 'info');
            } catch (err) {
              toast(err.message, 'error');
            }
          });
        });

        const addForm = $('th-add-q-form');
        if (addForm) {
          addForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const txt = $('th-add-q-text')?.value.trim();
            const dir = $('th-add-q-dir')?.value || 'auto';
            const section = $('th-add-q-sec')?.value || 'One-word';
            if (!txt) return;
            try {
              if (useUserTabs) {
                const list = [...(thData.questionsByUser[qManagerTarget] || [])];
                list.push({ id: `th_u_${qManagerTarget}_${Date.now()}`, text: txt, section, dir });
                await fb.saveThanafusQuestionsForUser(qManagerTarget, list);
              } else {
                const list = [...(thData.questionsByCode[qManagerTarget] || [])];
                list.push({ id: `th_${qManagerTarget}_${Date.now()}`, text: txt, section, dir });
                await fb.saveThanafusQuestionsForCode(qManagerTarget, list);
              }
              toast('Question added.', 'success');
            } catch (err) {
              toast(err.message, 'error');
            }
          });
        }

        // Sync live fullscreen stage overlay
        renderAdminThanafusStageOverlay(thData.activeTurn, codeTeamMap);
      };

      render();

      thanafusUnsub = fb.subscribeThanafusData((live) => {
        if (state.activePage !== 'thanafus') return;
        thData = live;
        render();
      });
      regUnsub = fb.subscribeRegistrationData((liveReg) => {
        if (state.activePage !== 'thanafus') return;
        regData = liveReg;
        render();
      });
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function renderUserThanafusPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading Thanafus...</div>`;
    try {
      const [users, regDataInitial, thInitial] = await Promise.all([
        fb.getAllUsers(),
        fb.getRegistrationData(),
        fb.getThanafusData()
      ]);

      let regData = regDataInitial;
      let thData = thInitial;

      const render = () => {
        if (state.activePage !== 'thanafus') return;
        const myEntry = regData.entries?.[state.user.id];
        const myCode = String(myEntry?.codeLetter || '').trim().toUpperCase();
        const codeTeamMap = buildThanafusCodeTeamMap(users, regData);

        if (!myCode || !fb.REG_CODE_LETTERS.includes(myCode)) {
          main.innerHTML = `
            <div class="card">
              <div class="card-header">
                <h2 class="card-title">Thanafus</h2>
                <span class="badge badge-amber">Waiting for Code Letter</span>
              </div>
              <div class="instructions-box">
                Your team does not have a final-round <strong>Code Letter</strong> assigned yet. Please complete attendance and code letter spin in <strong>Registration</strong> with the Admin first.
              </div>
            </div>
          `;
          return;
        }

        const turn = thData.activeTurn;
        const isMyTurnToSpin = Boolean(turn && turn.status === 'waiting_spin' && turn.askerCode === myCode);
        const myQuestions = fb.getThanafusQuestionsForTeam(thData, myCode, state.user.id);
        const usedSet = fb.getThanafusUsedIdsForTeam(thData, myCode, state.user.id);
        const myAskedOpponents = new Set(thData.askedOpponentsByAsker?.[myCode] || []);
        const allOthers = fb.REG_CODE_LETTERS.filter(c => c !== myCode);
        const remainingPool = allOthers.filter(c => !myAskedOpponents.has(c));
        const displayPool = remainingPool.length > 0 ? remainingPool : allOthers;

        const teamLabel = state.user.teammate?.name
          ? `${state.user.name} & ${state.user.teammate.name}`
          : state.user.name;

        let turnBannerText = 'Waiting for Admin to select a team and click Ask...';
        let turnBannerCls = 'badge-indigo';
        if (isMyTurnToSpin) {
          turnBannerText = 'Your Turn! Pick a question and click Spin!';
          turnBannerCls = 'badge-green';
        } else if (turn && turn.status === 'waiting_spin') {
          turnBannerText = `Team ${turn.askerCode}'s turn to spin`;
          turnBannerCls = 'badge-amber';
        } else if (turn && turn.status === 'spinning') {
          turnBannerText = `Team ${turn.askerCode} is spinning opponent...`;
          turnBannerCls = 'badge-amber';
        } else if (turn && turn.status === 'awaiting_accept') {
          turnBannerText = turn.opponentCode === myCode
            ? 'You were selected! Tap Accept!'
            : `Waiting for Team ${turn.opponentCode} to accept...`;
          turnBannerCls = 'badge-amber';
        } else if (turn && turn.status === 'accepted') {
          turnBannerText = `LIVE: Team ${turn.askerCode} → Team ${turn.opponentCode}`;
          turnBannerCls = 'badge-green';
        }

        main.innerHTML = `
          <div class="card th-user-hero-card">
            <div class="th-user-hero-top">
              <div class="th-user-id-group">
                <div class="th-user-code-orb">${escapeHtml(myCode)}</div>
                <div>
                  <div class="muted-text" style="font-size:0.75rem; font-weight:700; text-transform:uppercase; letter-spacing:0.08em;">Your Team Code Letter</div>
                  <h2 style="margin:2px 0 0; font-size:1.15rem; color:var(--indigo-950);">${escapeHtml(teamLabel)}</h2>
                  <div class="muted-text" style="font-size:0.82rem;">ID: <strong>${escapeHtml(state.user.registerId || 'Unassigned')}</strong></div>
                </div>
              </div>
              <span class="badge ${turnBannerCls} th-turn-badge ${isMyTurnToSpin ? 'is-pulse' : ''}">${escapeHtml(turnBannerText)}</span>
            </div>

            <div class="th-pool-bar">
              <span class="th-pool-label">Available Opponents in Spinner:</span>
              <div class="th-pool-chips">
                ${displayPool.map(c => `<span class="th-pool-chip">${c}</span>`).join('')}
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Your Prepared Questions</h2>
                <p class="modal-sub">Only your team can see this list. When Admin activates your turn, click <strong>Spin</strong> beside a question to select your opponent.</p>
              </div>
              <span class="badge badge-indigo">${usedSet.size} / ${myQuestions.length} Asked</span>
            </div>

            ${myQuestions.length === 0 ? `
              <div class="instructions-box">
                No questions have been added for Team <strong>${escapeHtml(myCode)}</strong> yet. They will appear here automatically once Admin uploads them.
              </div>
            ` : `
              <div class="th-user-q-list">
                ${myQuestions.map((q, idx) => {
                  const isUsed = usedSet.has(q.id);
                  const canSpin = isMyTurnToSpin && !isUsed;
                  const qDir = detectThanafusDir(q.text, q.dir);
                  const qLangCls = detectThanafusLangClass(q.text);
                  return `
                    <div class="th-user-q-card ${isUsed ? 'is-used' : ''} ${canSpin ? 'is-ready' : ''}">
                      <div class="th-user-q-body">
                        <div class="th-user-q-num-col">
                          <div class="th-user-q-num">Q${idx + 1}</div>
                          ${q.section ? `<span class="th-user-q-sec ${q.section === 'Descriptive' ? 'is-desc' : ''}">${escapeHtml(q.section)}</span>` : ''}
                        </div>
                        <div class="th-user-q-text ${qLangCls}" dir="${qDir}">${escapeHtml(q.text)}</div>
                      </div>
                      ${isUsed ? `
                        <div class="th-user-q-action">
                          <button type="button" class="btn btn-sm th-q-locked-btn" disabled>
                            ${TH_ICON_LOCK}<span>Asked</span>
                          </button>
                        </div>
                      ` : (canSpin ? `
                        <div class="th-user-q-action">
                          <button type="button" class="btn btn-sm th-q-spin-btn is-active"
                            data-th-spin-qid="${escapeHtml(q.id)}"
                            data-th-spin-qnum="${idx + 1}"
                            title="Spin to select opponent">
                            ${TH_ICON_SPIN}<span>Spin</span>
                          </button>
                        </div>
                      ` : '')}
                    </div>
                  `;
                }).join('')}
              </div>
            `}
          </div>
        `;

        main.querySelectorAll('[data-th-spin-qid]').forEach(btn => {
          btn.addEventListener('click', async () => {
            if (!isMyTurnToSpin) return;
            const qid = btn.getAttribute('data-th-spin-qid');
            const qnum = Number(btn.getAttribute('data-th-spin-qnum')) || 1;
            const qObj = myQuestions.find(x => x.id === qid);
            if (!qObj) return;
            main.querySelectorAll('[data-th-spin-qid]').forEach(b => { b.disabled = true; });
            btn.textContent = 'Spinning...';
            try {
              await fb.triggerThanafusSpin({
                askerCode: myCode,
                askerUserId: state.user.id,
                questionId: qObj.id,
                questionText: qObj.text,
                questionDir: qObj.dir || 'auto',
                questionSection: qObj.section || '',
                questionNumber: qnum,
                codeTeamMap
              });
            } catch (err) {
              toast(err.message, 'error');
              render();
            }
          });
        });

        // Live popups for Asker & Opponent
        renderAskerThanafusSpinOverlay(thData.activeTurn, myCode);
        renderOpponentThanafusPopup(thData.activeTurn, myCode);
      };

      render();

      thanafusUnsub = fb.subscribeThanafusData((live) => {
        if (state.activePage !== 'thanafus') return;
        thData = live;
        render();
      });
      regUnsub = fb.subscribeRegistrationData((liveReg) => {
        if (state.activePage !== 'thanafus') return;
        regData = liveReg;
        render();
      });
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ==================== ADMIN: QUIZ-F (3-ROUND FINAL QUIZ STAGE, ADMIN ONLY) ====================
  function openQuizFPresentationOverlay(qfData, startRound = 1) {
    const prev = $('qf-present-overlay');
    if (prev) prev.remove();
    if (qirathTimerRaf) {
      cancelAnimationFrame(qirathTimerRaf);
      qirathTimerRaf = null;
    }

    // Build sequential slide deck across rounds 1 -> 2 -> 3 with transition interstitials
    const deck = [];
    const r1 = qfData.round1 || [];
    const r2 = qfData.round2 || [];
    const r3 = qfData.round3 || [];

    const addRound1 = () => {
      r1.forEach((q, idx) => {
        deck.push({ kind: 'r1_q', round: 1, num: idx + 1, total: r1.length, item: q, timer: Number(q.timer) || 30 });
        deck.push({ kind: 'r1_a', round: 1, num: idx + 1, total: r1.length, item: q, isLastInRound: idx === r1.length - 1 });
      });
    };
    const addRound2 = () => {
      r2.forEach((set, idx) => {
        const clues = Array.isArray(set.clues) ? set.clues : [];
        const steps = Math.max(1, clues.length);
        for (let step = 1; step <= steps; step++) {
          deck.push({
            kind: 'r2_clue',
            round: 2,
            setNum: idx + 1,
            setTotal: r2.length,
            clueStep: step,
            clueTotal: steps,
            item: set,
            timer: Number(set.timer) || 20,
            isLastSet: idx === r2.length - 1
          });
        }
      });
    };
    const addRound3 = () => {
      r3.forEach((sl, idx) => {
        deck.push({
          kind: sl.type === 'define' ? 'r3_define' : 'r3_text',
          round: 3,
          num: idx + 1,
          total: r3.length,
          item: sl,
          timer: Number(sl.timer) || (sl.type === 'define' ? 120 : 60),
          isLast: idx === r3.length - 1
        });
      });
    };

    if (startRound === 1) {
      if (r1.length) addRound1();
      if (r2.length) {
        deck.push({ kind: 'transition', nextRound: 2, heading: 'Next Round', title: `Round 2 — ${qfData.round2Title || 'Who am I? / من أنا؟'}`, sub: `${r2.length} Clue Sets • Progressive Clues` });
        addRound2();
      }
      if (r3.length) {
        deck.push({ kind: 'transition', nextRound: 3, heading: 'Next Round', title: `Round 3 — ${qfData.round3Title || 'المناسبات'}`, sub: `${r3.length} Slides` });
        addRound3();
      }
    } else if (startRound === 2) {
      if (r2.length) addRound2();
      if (r3.length) {
        deck.push({ kind: 'transition', nextRound: 3, heading: 'Next Round', title: `Round 3 — ${qfData.round3Title || 'المناسبات'}`, sub: `${r3.length} Slides` });
        addRound3();
      }
    } else if (startRound === 3) {
      if (r3.length) addRound3();
    }

    if (deck.length === 0) {
      toast('No slides configured in this round yet.', 'warning');
      return;
    }

    let pos = 0;
    let r2AnswerShown = false;

    const overlay = document.createElement('div');
    overlay.id = 'qf-present-overlay';
    overlay.className = 'qr-present-overlay qf-present-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    document.body.appendChild(overlay);

    const stopTimer = () => {
      if (qirathTimerRaf) {
        cancelAnimationFrame(qirathTimerRaf);
        qirathTimerRaf = null;
      }
    };

    const closeAll = () => {
      stopTimer();
      if (document.fullscreenElement === overlay) document.exitFullscreen?.().catch(() => {});
      if (overlay.isConnected) overlay.remove();
      document.removeEventListener('keydown', onEsc);
    };

    const onEsc = (e) => {
      if (e.key === 'Escape') closeAll();
    };
    document.addEventListener('keydown', onEsc);

    const runRingTimer = (seconds, valEl, ringEl, wrapEl) => {
      stopTimer();
      const totalMs = Math.max(1000, (Number(seconds) || 30) * 1000);
      const startMs = Date.now();
      const circum = 2 * Math.PI * 28;
      const tick = () => {
        if (!valEl || !valEl.isConnected) {
          qirathTimerRaf = null;
          return;
        }
        const remainMs = Math.max(0, totalMs - (Date.now() - startMs));
        const pct = Math.max(0, Math.min(1, remainMs / totalMs));
        valEl.textContent = formatCountdownMmSs(remainMs / 1000);
        if (ringEl) ringEl.style.strokeDashoffset = (circum * (1 - pct)).toFixed(2);
        const isWarn = remainMs > 0 && remainMs <= 10000;
        const isEnd = remainMs <= 0;
        if (wrapEl) {
          wrapEl.classList.toggle('is-warn', isWarn);
          wrapEl.classList.toggle('is-ended', isEnd);
        }
        valEl.classList.toggle('is-warn', isWarn);
        valEl.classList.toggle('is-ended', isEnd);
        if (remainMs <= 0) {
          qirathTimerRaf = null;
          return;
        }
        qirathTimerRaf = requestAnimationFrame(tick);
      };
      qirathTimerRaf = requestAnimationFrame(tick);
    };

    const bindTopbar = () => {
      const c = overlay.querySelector('#qf-ov-close');
      if (c) c.addEventListener('click', closeAll);
      const fs = overlay.querySelector('#qf-ov-fs');
      if (fs) {
        fs.innerHTML = document.fullscreenElement === overlay ? SPIN_ICON_COMPRESS : SPIN_ICON_EXPAND;
        fs.addEventListener('click', () => {
          if (!document.fullscreenElement) {
            overlay.requestFullscreen?.().catch(() => {});
            fs.innerHTML = SPIN_ICON_COMPRESS;
          } else {
            document.exitFullscreen?.().catch(() => {});
            fs.innerHTML = SPIN_ICON_EXPAND;
          }
        });
      }
    };

    const ringCircum = (2 * Math.PI * 28).toFixed(2);
    const buildHeaderHtml = (badgeLabel, titleText, subText, timerSec) => `
      <div class="qr-ov-topbar is-slide">
        <div class="qr-ov-slide-meta">
          <span class="qr-ov-num-chip qf-round-chip">${escapeHtml(badgeLabel)}</span>
          <div>
            <div class="qr-ov-slide-label">${escapeHtml(titleText)}</div>
            <div class="qr-ov-step-sub">${escapeHtml(subText)}</div>
          </div>
        </div>
        <div class="qr-ov-right-group">
          ${timerSec ? `
            <div id="qf-ring-wrap" class="qr-round-timer" aria-label="Timer">
              <svg class="qr-ring-svg" viewBox="0 0 68 68" width="64" height="64" aria-hidden="true">
                <circle class="qr-ring-track" cx="34" cy="34" r="28" fill="none" stroke-width="5.5"/>
                <circle id="qf-timer-ring" class="qr-ring-progress" cx="34" cy="34" r="28" fill="none" stroke-width="5.5" stroke-dasharray="${ringCircum}" stroke-dashoffset="0"/>
              </svg>
              <span id="qf-timer-val" class="qr-ring-digits">${formatCountdownMmSs(timerSec)}</span>
            </div>
          ` : ''}
          <button type="button" id="qf-ov-fs" class="spin-fs-icon-btn" title="Fullscreen" aria-label="Fullscreen">${SPIN_ICON_EXPAND}</button>
          <button type="button" id="qf-ov-close" class="qr-ov-close-icon" title="Close" aria-label="Close">&times;</button>
        </div>
      </div>
    `;

    const render = () => {
      stopTimer();
      r2AnswerShown = false;

      if (pos >= deck.length) {
        overlay.classList.remove('is-slide-view');
        overlay.innerHTML = `
          <div class="qr-ov-topbar">
            <div class="qr-ov-brand">
              <span class="qr-ov-eyebrow">Al-Bayan Qur'an Premio</span>
              <h1 class="qr-ov-title">Final Quiz Completed</h1>
            </div>
            <div class="qr-ov-controls">
              <button type="button" id="qf-ov-fs" class="spin-fs-icon-btn" title="Fullscreen">${SPIN_ICON_EXPAND}</button>
              <button type="button" id="qf-ov-close" class="qr-ov-close-icon" title="Close">&times;</button>
            </div>
          </div>
          <div class="qr-exit-center">
            <div class="qr-exit-card">
              <div class="qr-exit-num-badge">&#10003;</div>
              <h2 class="qr-exit-heading">All Rounds Completed!</h2>
              <p class="qr-exit-sub">Al-Bayan Final Quiz Presentation Finished.</p>
              <button type="button" id="qf-final-exit-btn" class="btn qr-exit-main-btn">Exit</button>
            </div>
          </div>
        `;
        bindTopbar();
        overlay.querySelector('#qf-final-exit-btn').addEventListener('click', closeAll);
        return;
      }

      const sl = deck[pos];

      // Interstitial Round Transition Slide
      if (sl.kind === 'transition') {
        overlay.classList.remove('is-slide-view');
        overlay.innerHTML = `
          <div class="qr-ov-topbar">
            <div class="qr-ov-brand">
              <span class="qr-ov-eyebrow">Al-Bayan Qur'an Premio &bull; Quiz-F</span>
              <h1 class="qr-ov-title">Round Completed</h1>
            </div>
            <div class="qr-ov-controls">
              <button type="button" id="qf-ov-fs" class="spin-fs-icon-btn" title="Fullscreen">${SPIN_ICON_EXPAND}</button>
              <button type="button" id="qf-ov-close" class="qr-ov-close-icon" title="Close">&times;</button>
            </div>
          </div>
          <div class="qr-exit-center">
            <div class="qf-transition-card">
              <div class="th-stage-show-kicker">${escapeHtml(sl.heading)}</div>
              <h2 class="qf-transition-title">${escapeHtml(sl.title)}</h2>
              <p class="qf-transition-sub">${escapeHtml(sl.sub)}</p>
              <div style="display:flex; gap:12px; justify-content:center; flex-wrap:wrap;">
                ${pos > 0 ? `<button type="button" id="qf-prev-btn" class="btn qr-prev-btn">&larr; Previous</button>` : ''}
                <button type="button" id="qf-enter-round-btn" class="btn qr-exit-main-btn">Enter</button>
              </div>
            </div>
          </div>
        `;
        bindTopbar();
        const prevBtn = overlay.querySelector('#qf-prev-btn');
        if (prevBtn) prevBtn.addEventListener('click', () => { pos = Math.max(0, pos - 1); render(); });
        overlay.querySelector('#qf-enter-round-btn').addEventListener('click', () => { pos += 1; render(); });
        return;
      }

      overlay.classList.add('is-slide-view');

      // ROUND 1: QUESTION
      if (sl.kind === 'r1_q') {
        const opts = Array.isArray(sl.item.options) ? sl.item.options : [];
        overlay.innerHTML = `
          ${buildHeaderHtml(`Q${sl.num}`, `Round 1 • ${qfData.round1Title}`, `Question ${sl.num} of ${sl.total}`, sl.timer)}
          <div class="qr-slide-stage">
            <div class="qf-stage-card">
              <div class="qf-q-badge">السؤال ${sl.num} / ${sl.total}</div>
              <div class="qf-q-text" dir="${sl.item.dir || 'rtl'}">${escapeHtml(sl.item.question).replace(/\n/g, '<br/>')}</div>
              ${opts.length > 0 ? `
                <div class="qf-options-grid" dir="rtl">
                  ${opts.map(o => `<div class="qf-option-chip">${escapeHtml(o)}</div>`).join('')}
                </div>
              ` : ''}
            </div>
          </div>
          <div class="qr-ov-bottom-bar is-slim">
            ${pos > 0 ? `<button type="button" id="qf-prev-btn" class="btn qr-prev-btn">&larr; Previous</button>` : `<span></span>`}
            <button type="button" id="qf-next-btn" class="btn qr-next-btn"><span>Answer</span><span aria-hidden="true">&rarr;</span></button>
          </div>
        `;
        bindTopbar();
        runRingTimer(sl.timer, overlay.querySelector('#qf-timer-val'), overlay.querySelector('#qf-timer-ring'), overlay.querySelector('#qf-ring-wrap'));
        const pBtn = overlay.querySelector('#qf-prev-btn');
        if (pBtn) pBtn.addEventListener('click', () => { pos = Math.max(0, pos - 1); render(); });
        overlay.querySelector('#qf-next-btn').addEventListener('click', () => { pos += 1; render(); });
        return;
      }

      // ROUND 1: ANIMATED ANSWER REVEAL
      if (sl.kind === 'r1_a') {
        overlay.innerHTML = `
          ${buildHeaderHtml(`A${sl.num}`, `Round 1 • Answer`, `Question ${sl.num} of ${sl.total}`, 0)}
          <div class="qr-slide-stage">
            <div class="qf-answer-stage-card">
              <div class="qf-ans-q-ref" dir="${sl.item.dir || 'rtl'}">${escapeHtml(sl.item.question).replace(/\n/g, '<br/>')}</div>
              <div class="qf-ans-reveal-box">
                <div class="qf-ans-kicker">الإجابة الصحيحة &bull; Answer</div>
                <div class="qf-ans-text" dir="${sl.item.dir || 'rtl'}">${escapeHtml(sl.item.answer).replace(/\n/g, '<br/>')}</div>
              </div>
            </div>
          </div>
          <div class="qr-ov-bottom-bar is-slim">
            <button type="button" id="qf-prev-btn" class="btn qr-prev-btn">&larr; Previous</button>
            <button type="button" id="qf-next-btn" class="btn qr-next-btn">
              <span>${sl.isLastInRound ? 'Finish Round 1' : 'Next Question'}</span><span aria-hidden="true">&rarr;</span>
            </button>
          </div>
        `;
        bindTopbar();
        overlay.querySelector('#qf-prev-btn').addEventListener('click', () => { pos = Math.max(0, pos - 1); render(); });
        overlay.querySelector('#qf-next-btn').addEventListener('click', () => { pos += 1; render(); });
        return;
      }

      // ROUND 2: PROGRESSIVE CLUES (ANSWER REVEAL ON FINAL CLUE SLIDE!)
      if (sl.kind === 'r2_clue') {
        const visibleClues = (sl.item.clues || []).slice(0, sl.clueStep);
        const isFinalClue = sl.clueStep >= sl.clueTotal;
        const setDir = sl.item.dir === 'ltr' || sl.item.dir === 'rtl'
          ? sl.item.dir
          : detectThanafusDir(visibleClues[0]?.text || sl.item.answer || '', 'auto');
        const setLangCls = setDir === 'ltr' ? 'is-ltr' : 'is-rtl';
        overlay.innerHTML = `
          ${buildHeaderHtml(`R2-${sl.setNum}`, `Round 2 • ${qfData.round2Title || 'Who am I? / من أنا؟'}`, `Set ${sl.setNum} of ${sl.setTotal} • Clue ${sl.clueStep} of ${sl.clueTotal}`, sl.timer)}
          <div class="qr-slide-stage">
            <div class="qf-clues-stage-card">
              <div class="qf-clues-list ${setLangCls}" dir="${setDir}">
                ${visibleClues.map((c, idx) => `
                  <div class="qf-clue-row ${setLangCls} ${idx === visibleClues.length - 1 ? 'is-new' : ''}">
                    <span class="qf-clue-label">${escapeHtml(c.label || String(idx + 1))}</span>
                    <div class="qf-clue-text ${setLangCls}">${escapeHtml(c.text).replace(/\n/g, '<br/>')}</div>
                  </div>
                `).join('')}
              </div>
              <div id="qf-r2-ans-slot" class="hidden"></div>
            </div>
          </div>
          <div class="qr-ov-bottom-bar is-slim">
            ${pos > 0 ? `<button type="button" id="qf-prev-btn" class="btn qr-prev-btn">&larr; Previous</button>` : `<span></span>`}
            <button type="button" id="qf-r2-action-btn" class="btn qr-next-btn">
              <span>${isFinalClue ? 'Answer' : 'Next Clue'}</span><span aria-hidden="true">&rarr;</span>
            </button>
          </div>
        `;
        bindTopbar();
        runRingTimer(sl.timer, overlay.querySelector('#qf-timer-val'), overlay.querySelector('#qf-timer-ring'), overlay.querySelector('#qf-ring-wrap'));
        const pBtn = overlay.querySelector('#qf-prev-btn');
        if (pBtn) pBtn.addEventListener('click', () => { pos = Math.max(0, pos - 1); render(); });
        const actBtn = overlay.querySelector('#qf-r2-action-btn');
        actBtn.addEventListener('click', () => {
          if (!isFinalClue || r2AnswerShown) {
            pos += 1;
            render();
            return;
          }
          // Reveal answer RIGHT ON this final clue slide with animation!
          r2AnswerShown = true;
          stopTimer();
          const ansSlot = overlay.querySelector('#qf-r2-ans-slot');
          if (ansSlot) {
            const ansDir = detectThanafusDir(sl.item.answer || '', setDir);
            ansSlot.innerHTML = `
              <div class="qf-ans-reveal-box is-inline-clue">
                <div class="qf-ans-kicker">${ansDir === 'rtl' ? 'الإجابة الصحيحة &bull; Answer' : 'Answer'}</div>
                <div class="qf-ans-text ${ansDir === 'ltr' ? 'is-ltr' : ''}" dir="${ansDir}">${escapeHtml(sl.item.answer)}</div>
              </div>
            `;
            ansSlot.classList.remove('hidden');
          }
          actBtn.innerHTML = `<span>${sl.isLastSet ? 'Finish Round 2' : 'Next Clues'}</span><span aria-hidden="true">&rarr;</span>`;
        });
        return;
      }

      // ROUND 3: TEXT QUESTION SLIDE (NO ANSWER)
      if (sl.kind === 'r3_text') {
        overlay.innerHTML = `
          ${buildHeaderHtml(`R3-${sl.num}`, `Round 3 • ${qfData.round3Title || 'المناسبات'}`, `Slide ${sl.num} of ${sl.total}`, sl.timer)}
          <div class="qr-slide-stage">
            <div class="qf-stage-card is-r3">
              ${sl.item.heading ? `<div class="qf-q-badge">${escapeHtml(sl.item.heading)}</div>` : ''}
              <div class="qf-r3-text" dir="${sl.item.dir || 'rtl'}">${escapeHtml(sl.item.text).replace(/\n/g, '<br/>')}</div>
            </div>
          </div>
          <div class="qr-ov-bottom-bar is-slim">
            ${pos > 0 ? `<button type="button" id="qf-prev-btn" class="btn qr-prev-btn">&larr; Previous</button>` : `<span></span>`}
            <button type="button" id="qf-next-btn" class="btn qr-next-btn"><span>${sl.isLast ? 'Finish' : 'Next'}</span><span aria-hidden="true">&rarr;</span></button>
          </div>
        `;
        bindTopbar();
        runRingTimer(sl.timer, overlay.querySelector('#qf-timer-val'), overlay.querySelector('#qf-timer-ring'), overlay.querySelector('#qf-ring-wrap'));
        const pBtn = overlay.querySelector('#qf-prev-btn');
        if (pBtn) pBtn.addEventListener('click', () => { pos = Math.max(0, pos - 1); render(); });
        overlay.querySelector('#qf-next-btn').addEventListener('click', () => { pos += 1; render(); });
        return;
      }

      // ROUND 3: DEFINING / EXPLANATION SLIDE (4 items aligned in one gorgeous slide!)
      const items = Array.isArray(sl.item.items) ? sl.item.items : [];
      overlay.innerHTML = `
        ${buildHeaderHtml(`R3-${sl.num}`, `Round 3 • ${qfData.round3Title || 'المناسبات'}`, `Slide ${sl.num} of ${sl.total}`, sl.timer)}
        <div class="qr-slide-stage">
          <div class="qf-define-stage-card">
            <h2 class="qf-define-heading" dir="rtl">${escapeHtml(sl.item.heading || sl.item.text || 'اِشْرَحْ مَعَ الأَمْثِلَةِ')}</h2>
            <div class="qf-define-grid">
              ${items.map((it, idx) => `
                <div class="qf-define-item">
                  <span class="qf-define-num">${idx + 1}</span>
                  <div class="qf-define-ar" dir="rtl">${escapeHtml(it.ar)}</div>
                  ${it.en ? `<div class="qf-define-en">${escapeHtml(it.en)}</div>` : ''}
                </div>
              `).join('')}
            </div>
          </div>
        </div>
        <div class="qr-ov-bottom-bar is-slim">
          ${pos > 0 ? `<button type="button" id="qf-prev-btn" class="btn qr-prev-btn">&larr; Previous</button>` : `<span></span>`}
          <button type="button" id="qf-next-btn" class="btn qr-next-btn"><span>${sl.isLast ? 'Finish' : 'Next'}</span><span aria-hidden="true">&rarr;</span></button>
        </div>
      `;
      bindTopbar();
      runRingTimer(sl.timer, overlay.querySelector('#qf-timer-val'), overlay.querySelector('#qf-timer-ring'), overlay.querySelector('#qf-ring-wrap'));
      const pBtn = overlay.querySelector('#qf-prev-btn');
      if (pBtn) pBtn.addEventListener('click', () => { pos = Math.max(0, pos - 1); render(); });
      overlay.querySelector('#qf-next-btn').addEventListener('click', () => { pos += 1; render(); });
    };

    render();
    overlay.requestFullscreen?.().catch(() => {});
  }

  async function renderAdminQuizFPage() {
    if (state.role !== 'admin') {
      navigateTo('home');
      return;
    }
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading Quiz-F final quiz manager...</div>`;
    try {
      const qfData = await fb.getQuizFData();
      let activeTab = 'r1';

      const render = () => {
        main.innerHTML = `
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span>Quiz-F &mdash; Final Quiz Stage Manager</span>
                  <span class="badge badge-indigo">Admin Only</span>
                </h2>
                <p class="modal-sub">Manage all 3 rounds (Questions &amp; Answers, Clues with custom names, and Explanation slides). Launch any round individually or run the full show with transition slides.</p>
              </div>
              <button type="button" id="qf-present-all-btn" class="btn btn-primary spin-icon-btn" style="background:linear-gradient(135deg,#1e1b4b,#4338ca); border:2px solid #f59e0b;">
                ${FR_ICON_PRESENT}<span>Start Full Quiz (R1 &rarr; R2 &rarr; R3)</span>
              </button>
            </div>

            <div class="qf-round-summary-grid">
              <div class="qf-round-stat-card ${activeTab === 'r1' ? 'is-active' : ''}" data-qf-tab="r1">
                <div class="qf-rs-kicker">Round 1</div>
                <div class="qf-rs-title">${escapeHtml(qfData.round1Title)}</div>
                <div class="qf-rs-meta">${qfData.round1.length} Questions &bull; Animated Answer Reveal</div>
                <button type="button" class="btn btn-primary btn-sm spin-icon-btn" data-qf-present="1">${FR_ICON_PRESENT}<span>Present R1</span></button>
              </div>
              <div class="qf-round-stat-card ${activeTab === 'r2' ? 'is-active' : ''}" data-qf-tab="r2">
                <div class="qf-rs-kicker">Round 2</div>
                <div class="qf-rs-title">${escapeHtml(qfData.round2Title)}</div>
                <div class="qf-rs-meta">${qfData.round2.length} Clue Sets &bull; Editable Clue Names</div>
                <button type="button" class="btn btn-primary btn-sm spin-icon-btn" data-qf-present="2">${FR_ICON_PRESENT}<span>Present R2</span></button>
              </div>
              <div class="qf-round-stat-card ${activeTab === 'r3' ? 'is-active' : ''}" data-qf-tab="r3">
                <div class="qf-rs-kicker">Round 3</div>
                <div class="qf-rs-title">${escapeHtml(qfData.round3Title)}</div>
                <div class="qf-rs-meta">${qfData.round3.length} Slides &bull; Questions &amp; Explain</div>
                <button type="button" class="btn btn-primary btn-sm spin-icon-btn" data-qf-present="3">${FR_ICON_PRESENT}<span>Present R3</span></button>
              </div>
            </div>
          </div>

          ${activeTab === 'r1' ? `
            <section class="card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Round 1 &mdash; Questions &amp; Answers (${qfData.round1.length})</h2>
                  <p class="modal-sub">Each question shows with timer and an Answer button that reveals the answer with animation on the next slide.</p>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button type="button" id="qf-r1-add-btn" class="btn btn-outline btn-sm">+ Add Question</button>
                  <button type="button" id="qf-r1-save-btn" class="btn btn-success btn-sm spin-icon-btn">${FR_ICON_SAVE}<span>Save Round 1</span></button>
                  <button type="button" class="btn btn-primary btn-sm spin-icon-btn" data-qf-present="1">${FR_ICON_PRESENT}<span>Present</span></button>
                </div>
              </div>
              <div style="margin-bottom:12px;">
                <label class="th-ask-label">Round 1 Heading</label>
                <input type="text" id="qf-r1-title" class="inline-input" dir="rtl" value="${escapeHtml(qfData.round1Title)}" style="width:100%;" />
              </div>
              <div class="qf-editor-list">
                ${qfData.round1.map((q, idx) => `
                  <div class="qf-editor-card" data-qf-r1-row="${idx}">
                    <div class="qr-q-editor-top">
                      <span class="badge badge-indigo">Question ${idx + 1}</span>
                      <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                        <label class="qr-timer-inline"><span>Timer</span><input type="number" class="inline-input" data-qf-r1-timer="${idx}" min="5" max="600" value="${q.timer || 30}" style="width:74px;" /></label>
                        <button type="button" class="btn btn-danger btn-sm" data-qf-r1-del="${idx}">Remove</button>
                      </div>
                    </div>
                    <textarea class="inline-input qf-rtl-inp" data-qf-r1-q="${idx}" rows="2" dir="rtl" placeholder="Question text...">${escapeHtml(q.question)}</textarea>
                    <input type="text" class="inline-input qf-rtl-inp" data-qf-r1-opts="${idx}" dir="rtl" placeholder="Optional MCQ options separated by | (e.g. أ. ... | ب. ...)" value="${escapeHtml((q.options || []).join(' | '))}" style="margin-top:6px; width:100%;" />
                    <textarea class="inline-input qf-rtl-inp" data-qf-r1-a="${idx}" rows="2" dir="rtl" placeholder="Answer..." style="margin-top:6px; border-color:#86efac; background:#f0fdf4;">${escapeHtml(q.answer)}</textarea>
                  </div>
                `).join('')}
              </div>
            </section>
          ` : ''}

          ${activeTab === 'r2' ? `
            <section class="card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Round 2 &mdash; Clues (${qfData.round2.length} Sets)</h2>
                  <p class="modal-sub">Set any custom <strong>clue name/label</strong> (e.g. ١, ١, ٢, ١ or anything you like). On the final clue slide, clicking Answer reveals the answer on the same slide.</p>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button type="button" id="qf-r2-add-btn" class="btn btn-outline btn-sm">+ Add Clue Set</button>
                  <button type="button" id="qf-r2-save-btn" class="btn btn-success btn-sm spin-icon-btn">${FR_ICON_SAVE}<span>Save Round 2</span></button>
                  <button type="button" class="btn btn-primary btn-sm spin-icon-btn" data-qf-present="2">${FR_ICON_PRESENT}<span>Present</span></button>
                </div>
              </div>
              <div class="qf-editor-list">
                ${qfData.round2.map((s, sIdx) => `
                  <div class="qf-editor-card">
                    <div class="qr-q-editor-top">
                      <span class="badge badge-amber">Clue Set ${sIdx + 1}</span>
                      <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                        <label class="qr-timer-inline"><span>Timer / Clue</span><input type="number" class="inline-input" data-qf-r2-timer="${sIdx}" min="5" max="600" value="${s.timer || 20}" style="width:74px;" /></label>
                        <button type="button" class="btn btn-outline btn-sm" data-qf-r2-addclue="${sIdx}">+ Clue</button>
                        <button type="button" class="btn btn-danger btn-sm" data-qf-r2-del="${sIdx}">Remove Set</button>
                      </div>
                    </div>
                    <div style="display:flex; flex-direction:column; gap:6px; margin-bottom:8px;">
                      ${(s.clues || []).map((c, cIdx) => `
                        <div style="display:grid; grid-template-columns:82px 1fr auto; gap:6px; align-items:start;">
                          <input type="text" class="inline-input" data-qf-r2-clabel="${sIdx}:${cIdx}" value="${escapeHtml(c.label)}" placeholder="Label" style="text-align:center; font-weight:800;" />
                          <textarea class="inline-input qf-rtl-inp" data-qf-r2-ctext="${sIdx}:${cIdx}" rows="1" dir="rtl" placeholder="Clue text...">${escapeHtml(c.text)}</textarea>
                          <button type="button" class="btn btn-danger btn-sm" data-qf-r2-delclue="${sIdx}:${cIdx}">&times;</button>
                        </div>
                      `).join('')}
                    </div>
                    <input type="text" class="inline-input qf-rtl-inp" data-qf-r2-ans="${sIdx}" dir="rtl" value="${escapeHtml(s.answer)}" placeholder="Answer..." style="width:100%; border-color:#86efac; background:#f0fdf4;" />
                  </div>
                `).join('')}
              </div>
            </section>
          ` : ''}

          ${activeTab === 'r3' ? `
            <section class="card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Round 3 &mdash; Text / Defining Slides (${qfData.round3.length})</h2>
                  <p class="modal-sub">No answer revealed on screen. Each slide displays its own timer.</p>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button type="button" id="qf-r3-add-btn" class="btn btn-outline btn-sm">+ Add Slide</button>
                  <button type="button" id="qf-r3-save-btn" class="btn btn-success btn-sm spin-icon-btn">${FR_ICON_SAVE}<span>Save Round 3</span></button>
                  <button type="button" class="btn btn-primary btn-sm spin-icon-btn" data-qf-present="3">${FR_ICON_PRESENT}<span>Present</span></button>
                </div>
              </div>
              <div class="qf-editor-list">
                ${qfData.round3.map((sl, idx) => `
                  <div class="qf-editor-card">
                    <div class="qr-q-editor-top">
                      <span class="badge badge-indigo">Slide ${idx + 1} (${sl.type === 'define' ? 'Defining Slide' : 'Text Question'})</span>
                      <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                        <label class="qr-timer-inline"><span>Timer</span><input type="number" class="inline-input" data-qf-r3-timer="${idx}" min="5" max="600" value="${sl.timer || 60}" style="width:74px;" /></label>
                        <button type="button" class="btn btn-danger btn-sm" data-qf-r3-del="${idx}">Remove</button>
                      </div>
                    </div>
                    <input type="text" class="inline-input qf-rtl-inp" data-qf-r3-head="${idx}" dir="rtl" value="${escapeHtml(sl.heading || '')}" placeholder="Slide heading..." style="width:100%; margin-bottom:6px;" />
                    ${sl.type === 'define' ? `
                      <div style="display:flex; flex-direction:column; gap:6px;">
                        ${(sl.items || []).map((it, iIdx) => `
                          <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
                            <input type="text" class="inline-input qf-rtl-inp" data-qf-r3-itar="${idx}:${iIdx}" dir="rtl" value="${escapeHtml(it.ar)}" placeholder="Arabic term" />
                            <input type="text" class="inline-input" data-qf-r3-iten="${idx}:${iIdx}" value="${escapeHtml(it.en)}" placeholder="English term" />
                          </div>
                        `).join('')}
                      </div>
                    ` : `
                      <textarea class="inline-input qf-rtl-inp" data-qf-r3-text="${idx}" rows="2" dir="rtl" placeholder="Slide text...">${escapeHtml(sl.text)}</textarea>
                    `}
                  </div>
                `).join('')}
              </div>
            </section>
          ` : ''}
        `;

        // Tab & present handlers
        main.querySelectorAll('[data-qf-tab]').forEach(el => {
          el.addEventListener('click', (e) => {
            if (e.target.closest('[data-qf-present]')) return;
            activeTab = el.getAttribute('data-qf-tab');
            render();
          });
        });
        main.querySelectorAll('[data-qf-present]').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const r = Number(btn.getAttribute('data-qf-present')) || 1;
            openQuizFPresentationOverlay(qfData, r);
          });
        });
        $('qf-present-all-btn').addEventListener('click', () => openQuizFPresentationOverlay(qfData, 1));

        // Round 1 handlers
        const syncR1 = () => {
          const tEl = $('qf-r1-title');
          if (tEl) qfData.round1Title = tEl.value.trim() || qfData.round1Title;
          qfData.round1.forEach((q, idx) => {
            const qe = main.querySelector(`[data-qf-r1-q="${idx}"]`);
            const ae = main.querySelector(`[data-qf-r1-a="${idx}"]`);
            const oe = main.querySelector(`[data-qf-r1-opts="${idx}"]`);
            const te = main.querySelector(`[data-qf-r1-timer="${idx}"]`);
            if (qe) q.question = qe.value;
            if (ae) q.answer = ae.value;
            if (oe) q.options = oe.value.split('|').map(x => x.trim()).filter(Boolean);
            if (te) q.timer = Number(te.value) || 30;
          });
        };
        const r1Add = $('qf-r1-add-btn');
        if (r1Add) r1Add.addEventListener('click', () => { syncR1(); qfData.round1.push({ id: `qf_r1_${Date.now()}`, question: '', options: [], answer: '', timer: 30, dir: 'rtl' }); render(); });
        main.querySelectorAll('[data-qf-r1-del]').forEach(btn => btn.addEventListener('click', () => { syncR1(); qfData.round1.splice(Number(btn.getAttribute('data-qf-r1-del')), 1); render(); }));
        const r1Save = $('qf-r1-save-btn');
        if (r1Save) r1Save.addEventListener('click', async () => {
          syncR1();
          r1Save.disabled = true; r1Save.textContent = 'Saving...';
          try {
            const fresh = await fb.saveQuizFRound('round1', qfData.round1, qfData.round1Title);
            qfData.round1 = fresh.round1; qfData.round1Title = fresh.round1Title;
            toast('Round 1 saved!', 'success');
            render();
          } catch (err) { toast(err.message, 'error'); r1Save.disabled = false; }
        });

        // Round 2 handlers
        const syncR2 = () => {
          qfData.round2.forEach((s, sIdx) => {
            const te = main.querySelector(`[data-qf-r2-timer="${sIdx}"]`);
            const ae = main.querySelector(`[data-qf-r2-ans="${sIdx}"]`);
            if (te) s.timer = Number(te.value) || 20;
            if (ae) s.answer = ae.value;
            (s.clues || []).forEach((c, cIdx) => {
              const le = main.querySelector(`[data-qf-r2-clabel="${sIdx}:${cIdx}"]`);
              const xe = main.querySelector(`[data-qf-r2-ctext="${sIdx}:${cIdx}"]`);
              if (le) c.label = le.value;
              if (xe) c.text = xe.value;
            });
          });
        };
        const r2Add = $('qf-r2-add-btn');
        if (r2Add) r2Add.addEventListener('click', () => {
          syncR2();
          qfData.round2.push({
            id: `qf_r2_${Date.now()}`, answer: '', timer: 20,
            clues: [{ label: '١', text: '' }, { label: '٢', text: '' }, { label: '٣', text: '' }, { label: '٤', text: '' }]
          });
          render();
        });
        main.querySelectorAll('[data-qf-r2-del]').forEach(btn => btn.addEventListener('click', () => { syncR2(); qfData.round2.splice(Number(btn.getAttribute('data-qf-r2-del')), 1); render(); }));
        main.querySelectorAll('[data-qf-r2-addclue]').forEach(btn => btn.addEventListener('click', () => {
          syncR2();
          const si = Number(btn.getAttribute('data-qf-r2-addclue'));
          qfData.round2[si].clues.push({ label: '١', text: '' });
          render();
        }));
        main.querySelectorAll('[data-qf-r2-delclue]').forEach(btn => btn.addEventListener('click', () => {
          syncR2();
          const [si, ci] = btn.getAttribute('data-qf-r2-delclue').split(':').map(Number);
          qfData.round2[si].clues.splice(ci, 1);
          render();
        }));
        const r2Save = $('qf-r2-save-btn');
        if (r2Save) r2Save.addEventListener('click', async () => {
          syncR2();
          r2Save.disabled = true; r2Save.textContent = 'Saving...';
          try {
            const fresh = await fb.saveQuizFRound('round2', qfData.round2, qfData.round2Title);
            qfData.round2 = fresh.round2;
            toast('Round 2 clues saved!', 'success');
            render();
          } catch (err) { toast(err.message, 'error'); r2Save.disabled = false; }
        });

        // Round 3 handlers
        const syncR3 = () => {
          qfData.round3.forEach((sl, idx) => {
            const he = main.querySelector(`[data-qf-r3-head="${idx}"]`);
            const te = main.querySelector(`[data-qf-r3-timer="${idx}"]`);
            const xe = main.querySelector(`[data-qf-r3-text="${idx}"]`);
            if (he) sl.heading = he.value;
            if (te) sl.timer = Number(te.value) || 60;
            if (xe) sl.text = xe.value;
            (sl.items || []).forEach((it, ii) => {
              const ar = main.querySelector(`[data-qf-r3-itar="${idx}:${ii}"]`);
              const en = main.querySelector(`[data-qf-r3-iten="${idx}:${ii}"]`);
              if (ar) it.ar = ar.value;
              if (en) it.en = en.value;
            });
          });
        };
        const r3Add = $('qf-r3-add-btn');
        if (r3Add) r3Add.addEventListener('click', () => {
          syncR3();
          qfData.round3.push({ id: `qf_r3_${Date.now()}`, type: 'text', heading: `السؤال ${qfData.round3.length + 1}`, text: '', items: [], timer: 60, dir: 'rtl' });
          render();
        });
        main.querySelectorAll('[data-qf-r3-del]').forEach(btn => btn.addEventListener('click', () => { syncR3(); qfData.round3.splice(Number(btn.getAttribute('data-qf-r3-del')), 1); render(); }));
        const r3Save = $('qf-r3-save-btn');
        if (r3Save) r3Save.addEventListener('click', async () => {
          syncR3();
          r3Save.disabled = true; r3Save.textContent = 'Saving...';
          try {
            const fresh = await fb.saveQuizFRound('round3', qfData.round3, qfData.round3Title);
            qfData.round3 = fresh.round3;
            toast('Round 3 saved!', 'success');
            render();
          } catch (err) { toast(err.message, 'error'); r3Save.disabled = false; }
        });
      };

      render();
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ==================== ADMIN: QIRA'TH STAGE PRESENTATION (ADMIN ONLY) ====================
  // Safe inline Bold formatting (**word**) for Qira'th question highlights — escapes HTML first (XSS-safe)
  function formatQirathRichText(raw) {
    return escapeHtml(raw || '')
      .replace(/\*\*([\s\S]+?)\*\*/g, '<strong class="qr-q-highlight">$1</strong>')
      .replace(/\n/g, '<br/>');
  }

  function toggleTextareaBoldSelection(ta) {
    if (!ta) return;
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? 0;
    if (start === end) {
      toast('Select some words first, then click B to bold/highlight them.', 'info');
      ta.focus();
      return;
    }
    const val = ta.value;
    const selected = val.slice(start, end);
    const before2 = val.slice(Math.max(0, start - 2), start);
    const after2 = val.slice(end, end + 2);

    if (selected.startsWith('**') && selected.endsWith('**') && selected.length >= 4) {
      const inner = selected.slice(2, -2);
      ta.value = val.slice(0, start) + inner + val.slice(end);
      ta.setSelectionRange(start, start + inner.length);
    } else if (before2 === '**' && after2 === '**') {
      ta.value = val.slice(0, start - 2) + selected + val.slice(end + 2);
      ta.setSelectionRange(start - 2, end - 2);
    } else {
      ta.value = val.slice(0, start) + '**' + selected + '**' + val.slice(end);
      ta.setSelectionRange(start, end + 4);
    }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
  }

  function qirathSlotHasContent(slot) {
    if (!slot) return false;
    return Boolean(slot.imageUrl || slot.imageUrl2 || (slot.text && slot.text.trim()) || (Array.isArray(slot.questions) && slot.questions.some(q => q && q.text && q.text.trim())));
  }

  function buildQirathSlides(slot) {
    const slides = [];
    const imgs = [slot.imageUrl, slot.imageUrl2].filter(Boolean);
    if (imgs.length > 0) {
      slides.push({
        type: 'image',
        label: imgs.length === 2 ? "Qur'an Pages (2 Images)" : "Qur'an Image",
        imageUrl: slot.imageUrl || '',
        imageUrl2: slot.imageUrl2 || '',
        timer: Number(slot.imageTimer) || 180
      });
    }
    if (slot.text && slot.text.trim()) {
      slides.push({
        type: 'text',
        label: "Qur'an Text (Without Harakath)",
        text: slot.text.trim(),
        timer: Number(slot.textTimer) || 180
      });
    }
    const qs = Array.isArray(slot.questions) ? slot.questions.filter(q => q && q.text && q.text.trim()) : [];
    qs.forEach((q, idx) => {
      slides.push({
        type: 'question',
        label: qs.length > 1 ? `Question ${idx + 1} of ${qs.length}` : 'Question',
        qIndex: idx + 1,
        qTotal: qs.length,
        text: q.text.trim(),
        dir: q.dir || 'auto',
        timer: Number(q.timer) || 180
      });
    });
    return slides;
  }

  function openQirathPresentationOverlay(qirathData, onUsedChanged) {
    const prev = $('qr-present-overlay');
    if (prev) prev.remove();
    if (qirathTimerRaf) {
      cancelAnimationFrame(qirathTimerRaf);
      qirathTimerRaf = null;
    }
    if (qirathUnsub) {
      qirathUnsub();
      qirathUnsub = null;
    }
    if (verseUnsub) {
      verseUnsub();
      verseUnsub = null;
    }
    if (verseSpinRaf) {
      cancelAnimationFrame(verseSpinRaf);
      verseSpinRaf = null;
    }
    if (verseTimerRaf) {
      cancelAnimationFrame(verseTimerRaf);
      verseTimerRaf = null;
    }
    if (thanafusScoresUnsub) {
      thanafusScoresUnsub();
      thanafusScoresUnsub = null;
    }
    if (quizStageScoresUnsub) {
      quizStageScoresUnsub();
      quizStageScoresUnsub = null;
    }

    const usedSet = new Set(qirathData.usedNumbers || []);
    let activeNum = null;
    let slides = [];
    let slideIdx = 0; // slides.length === Exit screen

    const pushLiveState = (nextState) => {
      fb.updateQirathLiveState(nextState).catch(() => {});
    };

    const getAccessChipHtml = () => {
      const code = qirathData.access?.codeLetter || '';
      const uid = qirathData.access?.userId || '';
      if (!code || !uid) return '';
      return `<span class="qr-live-sync-pill" title="Live mirrored to Code ${escapeHtml(code)}">Live: Code ${escapeHtml(code)}</span>`;
    };

    const overlay = document.createElement('div');
    overlay.id = 'qr-present-overlay';
    overlay.className = 'qr-present-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    document.body.appendChild(overlay);

    const stopTimer = () => {
      if (qirathTimerRaf) {
        cancelAnimationFrame(qirathTimerRaf);
        qirathTimerRaf = null;
      }
    };

    const closeAll = () => {
      stopTimer();
      pushLiveState({
        active: false,
        mode: 'board',
        slotNumber: null,
        slideIndex: 0,
        timerSeconds: 0,
        timerStartedAt: 0
      });
      if (document.fullscreenElement === overlay) {
        document.exitFullscreen?.().catch(() => {});
      }
      if (overlay.isConnected) overlay.remove();
      document.removeEventListener('keydown', onEsc);
    };

    const onEsc = (e) => {
      if (e.key === 'Escape') closeAll();
    };
    document.addEventListener('keydown', onEsc);

    const runSlideTimer = (seconds, valEl, ringEl, wrapEl) => {
      stopTimer();
      const totalMs = Math.max(1000, (Number(seconds) || 180) * 1000);
      const startMs = Date.now();
      const circum = 2 * Math.PI * 28; // r = 28
      const tick = () => {
        if (!valEl || !valEl.isConnected) {
          qirathTimerRaf = null;
          return;
        }
        const elapsed = Date.now() - startMs;
        const remainMs = Math.max(0, totalMs - elapsed);
        const pct = Math.max(0, Math.min(1, remainMs / totalMs));
        valEl.textContent = formatCountdownMmSs(remainMs / 1000);
        if (ringEl) {
          ringEl.style.strokeDashoffset = (circum * (1 - pct)).toFixed(2);
        }

        const isWarn = remainMs > 0 && remainMs <= 10000;
        const isEnd = remainMs <= 0;
        if (wrapEl) {
          wrapEl.classList.toggle('is-warn', isWarn);
          wrapEl.classList.toggle('is-ended', isEnd);
        }
        valEl.classList.toggle('is-warn', isWarn);
        valEl.classList.toggle('is-ended', isEnd);
        if (remainMs <= 0) {
          qirathTimerRaf = null;
          return;
        }
        qirathTimerRaf = requestAnimationFrame(tick);
      };
      qirathTimerRaf = requestAnimationFrame(tick);
    };

    const bindTopbarButtons = () => {
      const closeBtn = overlay.querySelector('#qr-ov-close-btn');
      if (closeBtn) closeBtn.addEventListener('click', closeAll);
      const fsBtn = overlay.querySelector('#qr-ov-fs-btn');
      if (fsBtn) {
        fsBtn.innerHTML = document.fullscreenElement === overlay ? SPIN_ICON_COMPRESS : SPIN_ICON_EXPAND;
        fsBtn.addEventListener('click', () => {
          if (!document.fullscreenElement) {
            overlay.requestFullscreen?.().catch(() => {});
            fsBtn.innerHTML = SPIN_ICON_COMPRESS;
          } else {
            document.exitFullscreen?.().catch(() => {});
            fsBtn.innerHTML = SPIN_ICON_EXPAND;
          }
        });
      }
    };

    const renderBoard = () => {
      stopTimer();
      activeNum = null;
      slides = [];
      slideIdx = 0;
      overlay.classList.remove('is-slide-view');
      pushLiveState({
        active: true,
        mode: 'board',
        slotNumber: null,
        slideIndex: 0,
        timerSeconds: 0,
        timerStartedAt: 0
      });

      overlay.innerHTML = `
        <div class="qr-ov-topbar">
          <div class="qr-ov-brand">
            <span class="qr-ov-eyebrow">Al-Bayan Qur'an Premio</span>
            <h1 class="qr-ov-title">Qira'th &mdash; Select a Number</h1>
          </div>
          <div class="qr-ov-controls">
            ${getAccessChipHtml()}
            ${usedSet.size > 0 ? `<button type="button" id="qr-ov-reset-btn" class="btn btn-outline btn-sm qr-ov-ctrl-btn">Reset Done Marks (${usedSet.size})</button>` : ''}
            <button type="button" id="qr-ov-fs-btn" class="spin-fs-icon-btn" title="Fullscreen" aria-label="Fullscreen">${SPIN_ICON_EXPAND}</button>
            <button type="button" id="qr-ov-close-btn" class="qr-ov-close-icon" title="Close" aria-label="Close">&times;</button>
          </div>
        </div>

        <div class="qr-board-wrap">
          <div class="qr-board-grid">
            ${Array.from({ length: fb.QIRATH_SLOT_COUNT }, (_, idx) => {
              const num = idx + 1;
              const slot = qirathData.slots[String(num)];
              const ready = qirathSlotHasContent(slot);
              const done = usedSet.has(num);
              return `
                <button type="button"
                  class="qr-num-tile ${ready ? 'is-ready' : 'is-empty'} ${done ? 'is-done' : ''}"
                  data-qr-open-num="${num}"
                  ${ready ? '' : 'title="No content configured yet"'}>
                  <span class="qr-num-tile-digit">${num}</span>
                  ${done ? `<span class="qr-num-tile-tag is-done">Done &#10003;</span>` : (ready ? `<span class="qr-num-tile-tag">Ready</span>` : `<span class="qr-num-tile-tag is-empty">Empty</span>`)}
                </button>
              `;
            }).join('')}
          </div>
        </div>
      `;

      bindTopbarButtons();
      const resetBtn = overlay.querySelector('#qr-ov-reset-btn');
      if (resetBtn) {
        resetBtn.addEventListener('click', async () => {
          usedSet.clear();
          try {
            await fb.setQirathUsedNumbers([]);
            if (typeof onUsedChanged === 'function') onUsedChanged([]);
          } catch {}
          renderBoard();
        });
      }

      overlay.querySelectorAll('[data-qr-open-num]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const num = Number(btn.getAttribute('data-qr-open-num'));
          const slot = qirathData.slots[String(num)];
          const built = buildQirathSlides(slot);
          if (built.length === 0) {
            toast(`Number ${num} has no image, text, or questions set yet.`, 'warning');
            return;
          }
          activeNum = num;
          slides = built;
          slideIdx = 0;
          try {
            if (document.fullscreenElement === overlay) {
              screen.orientation?.lock?.('landscape').catch(() => {});
            } else {
              const req = overlay.requestFullscreen?.();
              if (req && typeof req.then === 'function') {
                req.then(() => {
                  screen.orientation?.lock?.('landscape').catch(() => {});
                }).catch(() => {});
              }
            }
          } catch {}
          if (!usedSet.has(num)) {
            usedSet.add(num);
            const arr = Array.from(usedSet);
            fb.setQirathUsedNumbers(arr).then(() => {
              if (typeof onUsedChanged === 'function') onUsedChanged(arr);
            }).catch(() => {});
          }
          renderSlide();
        });
      });
    };

    const renderSlide = () => {
      stopTimer();
      // Final Exit screen after all slides
      if (slideIdx >= slides.length) {
        overlay.classList.remove('is-slide-view');
        pushLiveState({
          active: true,
          mode: 'slide',
          slotNumber: activeNum,
          slideIndex: slideIdx,
          timerSeconds: 0,
          timerStartedAt: 0
        });
        overlay.innerHTML = `
          <div class="qr-ov-topbar">
            <div class="qr-ov-brand">
              <span class="qr-ov-eyebrow">Qira'th &bull; Number ${activeNum}</span>
              <h1 class="qr-ov-title">Completed</h1>
            </div>
            <div class="qr-ov-controls">
              ${getAccessChipHtml()}
              <button type="button" id="qr-ov-fs-btn" class="spin-fs-icon-btn" title="Fullscreen" aria-label="Fullscreen">${SPIN_ICON_EXPAND}</button>
              <button type="button" id="qr-ov-close-btn" class="qr-ov-close-icon" title="Close" aria-label="Close">&times;</button>
            </div>
          </div>

          <div class="qr-exit-center">
            <div class="qr-exit-card">
              <div class="qr-exit-num-badge">${activeNum}</div>
              <h2 class="qr-exit-heading">All Slides Completed</h2>
              <p class="qr-exit-sub">Click Exit to return to the 10-number board.</p>
              <button type="button" id="qr-slide-exit-btn" class="btn qr-exit-main-btn">Exit</button>
            </div>
          </div>
        `;
        bindTopbarButtons();
        overlay.querySelector('#qr-slide-exit-btn').addEventListener('click', renderBoard);
        return;
      }

      const slide = slides[slideIdx];
      const slideStartedAt = Date.now();
      pushLiveState({
        active: true,
        mode: 'slide',
        slotNumber: activeNum,
        slideIndex: slideIdx,
        timerSeconds: Number(slide.timer) || 180,
        timerStartedAt: slideStartedAt
      });
      // White background on ALL presentation slides (image, text, question)
      overlay.classList.add('is-slide-view');
      let bodyHtml = '';
      if (slide.type === 'image') {
        const hasRight = Boolean(slide.imageUrl);
        const hasLeft = Boolean(slide.imageUrl2);
        if (hasRight && hasLeft) {
          // Qur'an reading order: Image 2 on Left, Image 1 on Right — full projector height, zero cropping
          bodyHtml = `
            <div class="qr-dual-image-grid">
              <div class="qr-dual-img-slot">
                <img src="${escapeHtml(slide.imageUrl2)}" alt="Qur'an page left #${activeNum}" class="qr-slide-dual-img" draggable="false" />
              </div>
              <div class="qr-dual-img-slot">
                <img src="${escapeHtml(slide.imageUrl)}" alt="Qur'an page right #${activeNum}" class="qr-slide-dual-img" draggable="false" />
              </div>
            </div>
          `;
        } else {
          const singleUrl = slide.imageUrl || slide.imageUrl2;
          bodyHtml = `
            <div class="qr-slide-image-wrap">
              <img src="${escapeHtml(singleUrl)}" alt="Qur'an passage #${activeNum}" class="qr-slide-img" draggable="false" />
            </div>
          `;
        }
      } else if (slide.type === 'text') {
        bodyHtml = `
          <div class="qr-slide-text-card">
            <div class="qr-slide-arabic-text" dir="rtl">${escapeHtml(slide.text)}</div>
          </div>
        `;
      } else {
        const qDir = detectThanafusDir(slide.text, slide.dir);
        const qLang = detectThanafusLangClass(slide.text);
        bodyHtml = `
          <div class="qr-slide-question-card">
            <div class="qr-slide-q-kicker">${escapeHtml(slide.label)}</div>
            <div class="qr-slide-q-text ${qLang}" dir="${qDir}">${formatQirathRichText(slide.text)}</div>
          </div>
        `;
      }

      const ringCircum = (2 * Math.PI * 28).toFixed(2);
      overlay.innerHTML = `
        <div class="qr-ov-topbar is-slide">
          <div class="qr-ov-slide-meta">
            <span class="qr-ov-num-chip">#${activeNum}</span>
            <div>
              <div class="qr-ov-slide-label">${escapeHtml(slide.label)}</div>
              <div class="qr-ov-step-sub">Slide ${slideIdx + 1} of ${slides.length}</div>
            </div>
          </div>

          <div class="qr-ov-right-group">
            ${getAccessChipHtml()}
            <div id="qr-ring-wrap" class="qr-round-timer" aria-label="Timer">
              <svg class="qr-ring-svg" viewBox="0 0 68 68" width="64" height="64" aria-hidden="true">
                <circle class="qr-ring-track" cx="34" cy="34" r="28" fill="none" stroke-width="5.5"/>
                <circle id="qr-timer-ring" class="qr-ring-progress" cx="34" cy="34" r="28" fill="none" stroke-width="5.5" stroke-dasharray="${ringCircum}" stroke-dashoffset="0"/>
              </svg>
              <span id="qr-timer-val" class="qr-ring-digits">${formatCountdownMmSs(slide.timer)}</span>
            </div>
            <button type="button" id="qr-ov-fs-btn" class="spin-fs-icon-btn" title="Fullscreen" aria-label="Fullscreen">${SPIN_ICON_EXPAND}</button>
            <button type="button" id="qr-ov-close-btn" class="qr-ov-close-icon" title="Close" aria-label="Close">&times;</button>
          </div>
        </div>

        <div class="qr-slide-stage ${slide.type === 'image' ? 'is-image-stage' : ''}">
          ${bodyHtml}
        </div>

        <div class="qr-ov-bottom-bar is-slim">
          ${slideIdx > 0 ? `
            <button type="button" id="qr-slide-prev-btn" class="btn qr-prev-btn">
              <span aria-hidden="true">&larr;</span><span>Previous</span>
            </button>
          ` : `<span></span>`}
          <button type="button" id="qr-slide-next-btn" class="btn qr-next-btn">
            <span>Next</span><span aria-hidden="true">&rarr;</span>
          </button>
        </div>
      `;

      bindTopbarButtons();
      const prevBtn = overlay.querySelector('#qr-slide-prev-btn');
      if (prevBtn) {
        prevBtn.addEventListener('click', () => {
          if (slideIdx > 0) {
            slideIdx -= 1;
            renderSlide();
          }
        });
      }
      overlay.querySelector('#qr-slide-next-btn').addEventListener('click', () => {
        slideIdx += 1;
        renderSlide();
      });

      runSlideTimer(
        slide.timer,
        overlay.querySelector('#qr-timer-val'),
        overlay.querySelector('#qr-timer-ring'),
        overlay.querySelector('#qr-ring-wrap')
      );

      // Auto-fit Qur'an text so the ENTIRE passage fits cleanly in ONE landscape screen without scrolling
      if (slide.type === 'text') {
        requestAnimationFrame(() => {
          const stageEl = overlay.querySelector('.qr-slide-stage');
          const textEl = overlay.querySelector('.qr-slide-arabic-text');
          const cardEl = overlay.querySelector('.qr-slide-text-card');
          if (!stageEl || !textEl || !cardEl) return;
          const maxH = stageEl.clientHeight - 8;
          if (maxH <= 40) return;
          const stageW = stageEl.clientWidth || window.innerWidth;
          let fs = Math.min(34, Math.max(16, Math.round(stageW * 0.025)));
          textEl.style.fontSize = `${fs}px`;
          textEl.style.lineHeight = '1.85';
          let guard = 0;
          while (cardEl.scrollHeight > maxH && fs > 13 && guard < 40) {
            fs -= 1;
            textEl.style.fontSize = `${fs}px`;
            if (fs <= 20) textEl.style.lineHeight = '1.68';
            guard++;
          }
        });
      }
    };

    renderBoard();

    // Auto-attempt native fullscreen on projector click
    overlay.requestFullscreen?.().catch(() => {});
  }

  // Opens Admin Access Modal to pick which registered code letter (A-F) gets live Qira'th access
  async function openQirathAccessModal(qirathData, onAccessSaved, onLaunchPresent) {
    const prev = $('qr-access-modal');
    if (prev) prev.remove();

    const modal = document.createElement('div');
    modal.id = 'qr-access-modal';
    modal.className = 'qr-access-modal-overlay';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <div class="qr-access-modal-card">
        <div class="qr-acc-modal-head">
          <h3 class="qr-acc-modal-title">Qira'th User Access</h3>
          <button type="button" id="qr-acc-close-x" class="qr-acc-close-x" aria-label="Close">&times;</button>
        </div>
        <p class="modal-sub" style="margin-bottom:14px;">Loading registered code letters...</p>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => {
      if (modal.isConnected) modal.remove();
    };
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    modal.querySelector('#qr-acc-close-x')?.addEventListener('click', closeModal);

    try {
      const [users, regData] = await Promise.all([
        fb.getAllUsers(),
        fb.getRegistrationData()
      ]);

      const removedSet = new Set(regData.removedUserIds || []);
      const letterMap = new Map();
      for (const [uid, entry] of Object.entries(regData.entries || {})) {
        if (removedSet.has(uid)) continue;
        const letter = String(entry?.codeLetter || '').trim().toUpperCase();
        if (!fb.REG_CODE_LETTERS.includes(letter)) continue;
        const u = users.find((x) => x.id === uid);
        if (u) letterMap.set(letter, u);
      }

      let selectedCode = qirathData.access?.codeLetter || '';
      let selectedUserId = qirathData.access?.userId || '';
      if (selectedCode && !letterMap.has(selectedCode)) {
        selectedCode = '';
        selectedUserId = '';
      } else if (selectedCode && letterMap.has(selectedCode)) {
        selectedUserId = letterMap.get(selectedCode).id;
      }

      const drawModal = () => {
        const curUser = selectedCode ? letterMap.get(selectedCode) : null;
        const curSavedCode = qirathData.access?.codeLetter || '';
        modal.innerHTML = `
          <div class="qr-access-modal-card">
            <div class="qr-acc-modal-head">
              <div>
                <h3 class="qr-acc-modal-title">Qira'th User Access</h3>
                <p class="modal-sub" style="margin-top:4px;">Select a code letter and click <strong>Save</strong>. That user will see the <strong>Present</strong> button, and when you launch Present below, their screen will display the live landscape fullscreen presentation under your full control (Next, Previous, Exit).</p>
              </div>
              <button type="button" id="qr-acc-close-x" class="qr-acc-close-x" aria-label="Close">&times;</button>
            </div>

            <div class="qr-acc-status-bar">
              <span>Currently Saved Access:</span>
              ${curSavedCode
                ? `<span class="badge badge-green">Code ${escapeHtml(curSavedCode)} Active</span>`
                : `<span class="badge badge-slate">None</span>`}
            </div>

            <div class="qr-acc-grid">
              ${fb.REG_CODE_LETTERS.map((letter) => {
                const u = letterMap.get(letter);
                const isSelected = selectedCode === letter;
                const isSaved = curSavedCode === letter;
                const teamLabel = u
                  ? (u.teammate?.name ? `${u.name} & ${u.teammate.name}` : u.name)
                  : 'Not assigned in Registration';
                const college = u ? (u.college || u.teammate?.college || '') : '';
                return `
                  <button type="button"
                    class="qr-acc-card ${isSelected ? 'is-selected' : ''} ${u ? '' : 'is-unassigned'}"
                    data-qr-acc-letter="${letter}"
                    ${u ? '' : 'disabled'}>
                    <div class="qr-acc-card-top">
                      <span class="qr-acc-letter-badge">${letter}</span>
                      ${isSaved ? `<span class="qr-acc-live-tag">Saved</span>` : (isSelected ? `<span class="qr-acc-live-tag is-pick">Selected</span>` : '')}
                    </div>
                    <div class="qr-acc-team">${escapeHtml(teamLabel)}</div>
                    ${u?.registerId ? `<div class="qr-acc-meta">${escapeHtml(u.registerId)}${college ? ` &bull; ${escapeHtml(college)}` : ''}</div>` : ''}
                  </button>
                `;
              }).join('')}
            </div>

            <div class="qr-acc-actions">
              <button type="button" id="qr-acc-revoke-btn" class="btn btn-outline btn-sm" ${curSavedCode || selectedCode ? '' : 'disabled'}>
                Clear / Revoke
              </button>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" id="qr-acc-save-btn" class="btn btn-success btn-sm spin-icon-btn">
                  ${FR_ICON_SAVE}<span>Save</span>
                </button>
                <button type="button" id="qr-acc-present-btn" class="btn btn-primary btn-sm spin-icon-btn" ${curUser ? '' : 'disabled'}>
                  ${FR_ICON_PRESENT}<span>${curUser ? `Present for Code ${escapeHtml(selectedCode)}` : 'Present User Screen'}</span>
                </button>
              </div>
            </div>
          </div>
        `;

        modal.querySelector('#qr-acc-close-x')?.addEventListener('click', closeModal);
        modal.querySelectorAll('[data-qr-acc-letter]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const letter = btn.getAttribute('data-qr-acc-letter');
            const u = letterMap.get(letter);
            if (!u) return;
            selectedCode = letter;
            selectedUserId = u.id;
            drawModal();
          });
        });

        modal.querySelector('#qr-acc-revoke-btn')?.addEventListener('click', async () => {
          const btn = modal.querySelector('#qr-acc-revoke-btn');
          if (btn) btn.disabled = true;
          try {
            const saved = await fb.saveQirathAccess('', '');
            qirathData.access = saved;
            selectedCode = '';
            selectedUserId = '';
            toast("Qira'th user access cleared.", 'info');
            if (typeof onAccessSaved === 'function') onAccessSaved(saved);
            drawModal();
          } catch (err) {
            toast(err.message, 'error');
            if (btn) btn.disabled = false;
          }
        });

        modal.querySelector('#qr-acc-save-btn')?.addEventListener('click', async () => {
          const btn = modal.querySelector('#qr-acc-save-btn');
          if (btn) btn.disabled = true;
          try {
            const saved = await fb.saveQirathAccess(selectedCode, selectedUserId);
            qirathData.access = saved;
            toast(
              saved.codeLetter
                ? `Qira'th access saved for Code ${saved.codeLetter}! They can now see the Present button.`
                : "Qira'th user access cleared.",
              'success'
            );
            if (typeof onAccessSaved === 'function') onAccessSaved(saved);
            drawModal();
          } catch (err) {
            toast(err.message, 'error');
            if (btn) btn.disabled = false;
          }
        });

        modal.querySelector('#qr-acc-present-btn')?.addEventListener('click', async () => {
          if (!selectedCode || !selectedUserId) {
            toast('Select a code letter first.', 'warning');
            return;
          }
          const btn = modal.querySelector('#qr-acc-present-btn');
          if (btn) btn.disabled = true;
          try {
            const saved = await fb.saveQirathAccess(selectedCode, selectedUserId);
            qirathData.access = saved;
            if (typeof onAccessSaved === 'function') onAccessSaved(saved);
            closeModal();
            if (typeof onLaunchPresent === 'function') onLaunchPresent();
          } catch (err) {
            toast(err.message, 'error');
            if (btn) btn.disabled = false;
          }
        });
      };

      drawModal();
    } catch (err) {
      toast(err.message || 'Failed to load registered code letters.', 'error');
      closeModal();
    }
  }

  // ==================== USER: QIRA'TH LIVE STAGE VIEWER (ADMIN CONTROLLED) ====================
  async function renderUserQirathPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading Qira'th...</div>`;

    let latestDoc = null;
    let lastRenderedKey = '';
    const myUserId = state.user?.id || '';

    const closeUserOverlay = () => {
      if (qirathTimerRaf) {
        cancelAnimationFrame(qirathTimerRaf);
        qirathTimerRaf = null;
      }
      const ov = $('qr-user-live-overlay');
      if (ov) {
        if (document.fullscreenElement === ov) {
          document.exitFullscreen?.().catch(() => {});
        }
        ov.remove();
      }
      lastRenderedKey = '';
    };

    const runSyncedUserTimer = (totalSeconds, startedAtMs, valEl, ringEl, wrapEl) => {
      if (qirathTimerRaf) {
        cancelAnimationFrame(qirathTimerRaf);
        qirathTimerRaf = null;
      }
      const totalMs = Math.max(1000, (Number(totalSeconds) || 180) * 1000);
      const startMs = Number(startedAtMs) > 0 ? Number(startedAtMs) : Date.now();
      const circum = 2 * Math.PI * 28;
      const tick = () => {
        if (!valEl || !valEl.isConnected) {
          qirathTimerRaf = null;
          return;
        }
        const elapsed = Math.max(0, Date.now() - startMs);
        const remainMs = Math.max(0, totalMs - elapsed);
        const pct = Math.max(0, Math.min(1, remainMs / totalMs));
        valEl.textContent = formatCountdownMmSs(remainMs / 1000);
        if (ringEl) {
          ringEl.style.strokeDashoffset = (circum * (1 - pct)).toFixed(2);
        }
        const isWarn = remainMs > 0 && remainMs <= 10000;
        const isEnd = remainMs <= 0;
        if (wrapEl) {
          wrapEl.classList.toggle('is-warn', isWarn);
          wrapEl.classList.toggle('is-ended', isEnd);
        }
        valEl.classList.toggle('is-warn', isWarn);
        valEl.classList.toggle('is-ended', isEnd);
        if (remainMs <= 0) {
          qirathTimerRaf = null;
          return;
        }
        qirathTimerRaf = requestAnimationFrame(tick);
      };
      qirathTimerRaf = requestAnimationFrame(tick);
    };

    const enterUserLandscapeFullscreen = (el) => {
      try {
        const req = el?.requestFullscreen?.();
        if (req && typeof req.then === 'function') {
          req.then(() => {
            screen.orientation?.lock?.('landscape').catch(() => {});
          }).catch(() => {});
        }
      } catch {}
    };

    const syncUserLiveOverlay = (docData) => {
      const hasAccess = Boolean(myUserId && docData.access?.userId === myUserId && docData.access?.codeLetter);
      const live = docData.liveState || {};
      if (!hasAccess || !live.active) {
        closeUserOverlay();
        return;
      }

      const renderKey = [
        live.mode,
        live.slotNumber || '',
        live.slideIndex || 0,
        live.timerSeconds || 0,
        live.timerStartedAt || 0,
        (docData.usedNumbers || []).join(',')
      ].join('|');

      let overlay = $('qr-user-live-overlay');
      if (overlay && renderKey === lastRenderedKey) return;
      lastRenderedKey = renderKey;

      if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'qr-user-live-overlay';
        overlay.className = 'qr-present-overlay qr-user-live-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        document.body.appendChild(overlay);
        enterUserLandscapeFullscreen(overlay);
      }

      if (qirathTimerRaf) {
        cancelAnimationFrame(qirathTimerRaf);
        qirathTimerRaf = null;
      }

      const bindFsOnly = () => {
        const fsBtn = overlay.querySelector('#qr-user-ov-fs-btn');
        if (!fsBtn) return;
        fsBtn.innerHTML = document.fullscreenElement === overlay ? SPIN_ICON_COMPRESS : SPIN_ICON_EXPAND;
        fsBtn.addEventListener('click', () => {
          if (!document.fullscreenElement) {
            enterUserLandscapeFullscreen(overlay);
            fsBtn.innerHTML = SPIN_ICON_COMPRESS;
          } else {
            document.exitFullscreen?.().catch(() => {});
            fsBtn.innerHTML = SPIN_ICON_EXPAND;
          }
        });
      };

      const usedSet = new Set(docData.usedNumbers || []);

      if (live.mode !== 'slide' || !live.slotNumber) {
        overlay.classList.remove('is-slide-view');
        overlay.innerHTML = `
          <div class="qr-ov-topbar">
            <div class="qr-ov-brand">
              <span class="qr-ov-eyebrow">Al-Bayan Qur'an Premio &bull; Code ${escapeHtml(docData.access.codeLetter)}</span>
              <h1 class="qr-ov-title">Qira'th &mdash; Live Stage Board</h1>
            </div>
            <div class="qr-ov-controls">
              <span class="qr-live-sync-pill is-readonly">Controlled by Admin</span>
              <button type="button" id="qr-user-ov-fs-btn" class="spin-fs-icon-btn" title="Fullscreen" aria-label="Fullscreen">${SPIN_ICON_EXPAND}</button>
            </div>
          </div>

          <div class="qr-board-wrap">
            <div class="qr-board-grid">
              ${Array.from({ length: fb.QIRATH_SLOT_COUNT }, (_, idx) => {
                const num = idx + 1;
                const slot = docData.slots[String(num)];
                const ready = qirathSlotHasContent(slot);
                const done = usedSet.has(num);
                return `
                  <div class="qr-num-tile is-user-readonly ${ready ? 'is-ready' : 'is-empty'} ${done ? 'is-done' : ''}">
                    <span class="qr-num-tile-digit">${num}</span>
                    ${done ? `<span class="qr-num-tile-tag is-done">Done &#10003;</span>` : (ready ? `<span class="qr-num-tile-tag">Ready</span>` : `<span class="qr-num-tile-tag is-empty">Empty</span>`)}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
        bindFsOnly();
        return;
      }

      const slot = docData.slots[String(live.slotNumber)];
      const slides = buildQirathSlides(slot || {});
      const slideIdx = Number(live.slideIndex) || 0;

      if (slideIdx >= slides.length) {
        overlay.classList.remove('is-slide-view');
        overlay.innerHTML = `
          <div class="qr-ov-topbar">
            <div class="qr-ov-brand">
              <span class="qr-ov-eyebrow">Qira'th &bull; Number ${live.slotNumber} &bull; Code ${escapeHtml(docData.access.codeLetter)}</span>
              <h1 class="qr-ov-title">Completed</h1>
            </div>
            <div class="qr-ov-controls">
              <span class="qr-live-sync-pill is-readonly">Controlled by Admin</span>
              <button type="button" id="qr-user-ov-fs-btn" class="spin-fs-icon-btn" title="Fullscreen" aria-label="Fullscreen">${SPIN_ICON_EXPAND}</button>
            </div>
          </div>

          <div class="qr-exit-center">
            <div class="qr-exit-card">
              <div class="qr-exit-num-badge">${live.slotNumber}</div>
              <h2 class="qr-exit-heading">All Slides Completed</h2>
              <p class="qr-exit-sub">Waiting for Admin to continue.</p>
            </div>
          </div>
        `;
        bindFsOnly();
        return;
      }

      const slide = slides[slideIdx];
      overlay.classList.add('is-slide-view');
      let bodyHtml = '';
      if (slide.type === 'image') {
        const hasRight = Boolean(slide.imageUrl);
        const hasLeft = Boolean(slide.imageUrl2);
        if (hasRight && hasLeft) {
          bodyHtml = `
            <div class="qr-dual-image-grid">
              <div class="qr-dual-img-slot">
                <img src="${escapeHtml(slide.imageUrl2)}" alt="Qur'an page left #${live.slotNumber}" class="qr-slide-dual-img" draggable="false" />
              </div>
              <div class="qr-dual-img-slot">
                <img src="${escapeHtml(slide.imageUrl)}" alt="Qur'an page right #${live.slotNumber}" class="qr-slide-dual-img" draggable="false" />
              </div>
            </div>
          `;
        } else {
          const singleUrl = slide.imageUrl || slide.imageUrl2;
          bodyHtml = `
            <div class="qr-slide-image-wrap">
              <img src="${escapeHtml(singleUrl)}" alt="Qur'an passage #${live.slotNumber}" class="qr-slide-img" draggable="false" />
            </div>
          `;
        }
      } else if (slide.type === 'text') {
        bodyHtml = `
          <div class="qr-slide-text-card">
            <div class="qr-slide-arabic-text" dir="rtl">${escapeHtml(slide.text)}</div>
          </div>
        `;
      } else {
        const qDir = detectThanafusDir(slide.text, slide.dir);
        const qLang = detectThanafusLangClass(slide.text);
        bodyHtml = `
          <div class="qr-slide-question-card">
            <div class="qr-slide-q-kicker">${escapeHtml(slide.label)}</div>
            <div class="qr-slide-q-text ${qLang}" dir="${qDir}">${formatQirathRichText(slide.text)}</div>
          </div>
        `;
      }

      const ringCircum = (2 * Math.PI * 28).toFixed(2);
      const timerSecs = Number(live.timerSeconds) || Number(slide.timer) || 180;
      overlay.innerHTML = `
        <div class="qr-ov-topbar is-slide">
          <div class="qr-ov-slide-meta">
            <span class="qr-ov-num-chip">#${live.slotNumber}</span>
            <div>
              <div class="qr-ov-slide-label">${escapeHtml(slide.label)}</div>
              <div class="qr-ov-step-sub">Slide ${slideIdx + 1} of ${slides.length} &bull; Code ${escapeHtml(docData.access.codeLetter)}</div>
            </div>
          </div>

          <div class="qr-ov-right-group">
            <div id="qr-user-ring-wrap" class="qr-round-timer" aria-label="Timer">
              <svg class="qr-ring-svg" viewBox="0 0 68 68" width="64" height="64" aria-hidden="true">
                <circle class="qr-ring-track" cx="34" cy="34" r="28" fill="none" stroke-width="5.5"/>
                <circle id="qr-user-timer-ring" class="qr-ring-progress" cx="34" cy="34" r="28" fill="none" stroke-width="5.5" stroke-dasharray="${ringCircum}" stroke-dashoffset="0"/>
              </svg>
              <span id="qr-user-timer-val" class="qr-ring-digits">${formatCountdownMmSs(timerSecs)}</span>
            </div>
            <button type="button" id="qr-user-ov-fs-btn" class="spin-fs-icon-btn" title="Fullscreen" aria-label="Fullscreen">${SPIN_ICON_EXPAND}</button>
          </div>
        </div>

        <div class="qr-slide-stage ${slide.type === 'image' ? 'is-image-stage' : ''}">
          ${bodyHtml}
        </div>
      `;

      bindFsOnly();
      runSyncedUserTimer(
        timerSecs,
        live.timerStartedAt,
        overlay.querySelector('#qr-user-timer-val'),
        overlay.querySelector('#qr-user-timer-ring'),
        overlay.querySelector('#qr-user-ring-wrap')
      );

      if (slide.type === 'text') {
        requestAnimationFrame(() => {
          const stageEl = overlay.querySelector('.qr-slide-stage');
          const textEl = overlay.querySelector('.qr-slide-arabic-text');
          const cardEl = overlay.querySelector('.qr-slide-text-card');
          if (!stageEl || !textEl || !cardEl) return;
          const maxH = stageEl.clientHeight - 8;
          if (maxH <= 40) return;
          const stageW = stageEl.clientWidth || window.innerWidth;
          let fs = Math.min(34, Math.max(16, Math.round(stageW * 0.025)));
          textEl.style.fontSize = `${fs}px`;
          textEl.style.lineHeight = '1.85';
          let guard = 0;
          while (cardEl.scrollHeight > maxH && fs > 13 && guard < 40) {
            fs -= 1;
            textEl.style.fontSize = `${fs}px`;
            if (fs <= 20) textEl.style.lineHeight = '1.68';
            guard++;
          }
        });
      }
    };

    const renderPageCard = (docData) => {
      const hasAccess = Boolean(myUserId && docData.access?.userId === myUserId && docData.access?.codeLetter);
      const isLive = hasAccess && Boolean(docData.liveState?.active);
      if (!hasAccess) {
        main.innerHTML = `
          <div class="card qr-user-wait-card">
            <div class="qr-user-status-chip is-waiting">Waiting for Admin Access</div>
            <h2 class="card-title" style="margin-top:12px;">Qira'th Stage Presentation</h2>
            <p class="modal-sub" style="max-width:520px; margin:8px auto 0;">
              When the Admin grants Qira'th access to your team's code letter, your live presentation button and stage display will appear here automatically.
            </p>
          </div>
        `;
        return;
      }

      main.innerHTML = `
        <div class="card qr-user-wait-card is-granted">
          <div class="qr-user-code-badge">${escapeHtml(docData.access.codeLetter)}</div>
          <div class="qr-user-status-chip is-ready">${isLive ? 'Live Presentation Active' : 'Access Granted by Admin'}</div>
          <h2 class="card-title" style="margin-top:12px;">Qira'th Stage Presentation</h2>
          <p class="modal-sub" style="max-width:520px; margin:8px auto 20px;">
            ${isLive
              ? 'The Admin has started the live presentation. Click <strong>Present</strong> below to view in landscape fullscreen.'
              : 'Your code letter has been authorized. The Admin controls starting the presentation, moving Previous/Next, and exiting.'}
          </p>
          <button type="button" id="qr-user-present-btn" class="btn btn-primary qr-present-launch-btn">
            ${FR_ICON_PRESENT}<span>Present</span>
          </button>
          <div class="muted-text" style="font-size:0.78rem; margin-top:10px;">
            ${isLive ? 'Live view is controlled by Admin.' : 'Admin will launch your presentation screen.'}
          </div>
        </div>
      `;

      const pBtn = $('qr-user-present-btn');
      if (pBtn) {
        pBtn.addEventListener('click', () => {
          if (!latestDoc || !latestDoc.liveState?.active) {
            toast('Waiting for Admin to start the presentation.', 'info');
            return;
          }
          syncUserLiveOverlay(latestDoc);
          const ov = $('qr-user-live-overlay');
          if (ov) enterUserLandscapeFullscreen(ov);
        });
      }
    };

    qirathUnsub = fb.subscribeQirathData(
      (docData) => {
        latestDoc = docData;
        renderPageCard(docData);
        syncUserLiveOverlay(docData);
      },
      (err) => {
        main.innerHTML = `<div class="card"><p class="muted-text">${escapeHtml(err?.message || 'Unable to load Qira\'th live feed.')}</p></div>`;
      }
    );
  }

  async function renderAdminQirathPage() {
    if (state.role !== 'admin') {
      navigateTo('home');
      return;
    }
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading Qira'th manager...</div>`;
    try {
      const data = await fb.getQirathData();
      let activeSlotNum = 1;

      const cloneSlot = (num) => {
        const s = data.slots[String(num)];
        return {
          number: num,
          imageUrl: s.imageUrl || '',
          imageUrl2: s.imageUrl2 || '',
          imageTimer: s.imageTimer || data.defaults.imageTimer,
          text: s.text || '',
          textTimer: s.textTimer || data.defaults.textTimer,
          questions: Array.isArray(s.questions) ? s.questions.map(q => ({ ...q })) : []
        };
      };
      let draft = cloneSlot(activeSlotNum);

      const render = () => {
        const configuredCount = Array.from({ length: fb.QIRATH_SLOT_COUNT }, (_, i) => qirathSlotHasContent(data.slots[String(i + 1)])).filter(Boolean).length;

        main.innerHTML = `
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span>Qira'th — Stage Manager</span>
                  <span class="badge badge-indigo">Admin Control</span>
                  ${data.access?.codeLetter ? `<span class="badge badge-green">Access: Code ${escapeHtml(data.access.codeLetter)}</span>` : ''}
                </h2>
                <p class="modal-sub">Click any number (1–10) to configure slides and timers. Use <strong>Access</strong> to select a code letter so that user receives the live landscape presentation controlled only by you.</p>
              </div>
              <span class="badge ${configuredCount === 10 ? 'badge-green' : 'badge-amber'}">${configuredCount} / 10 Ready</span>
            </div>

            <div class="qr-setup-grid">
              ${Array.from({ length: fb.QIRATH_SLOT_COUNT }, (_, i) => {
                const num = i + 1;
                const s = data.slots[String(num)];
                const ready = qirathSlotHasContent(s);
                const selected = num === activeSlotNum;
                const parts = [];
                const imgCount = (s.imageUrl ? 1 : 0) + (s.imageUrl2 ? 1 : 0);
                if (imgCount > 0) parts.push(imgCount === 2 ? '2 Img' : 'Img');
                if (s.text) parts.push('Text');
                if (s.questions.length > 0) parts.push(`${s.questions.length}Q`);
                return `
                  <button type="button" class="qr-setup-num-btn ${selected ? 'is-selected' : ''} ${ready ? 'is-ready' : ''}" data-qr-pick="${num}">
                    <span class="qr-setup-num">${num}</span>
                    <span class="qr-setup-status">${ready ? escapeHtml(parts.join(' • ')) : 'Empty'}</span>
                  </button>
                `;
              }).join('')}
            </div>

            <div class="qr-present-cta-row" style="gap:10px; flex-wrap:wrap;">
              <button type="button" id="qr-present-btn" class="btn btn-primary qr-present-launch-btn">
                ${FR_ICON_PRESENT}<span>Present Fullscreen (1–10)</span>
              </button>
              <button type="button" id="qr-access-btn" class="btn btn-outline qr-access-launch-btn spin-icon-btn">
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                <span>${data.access?.codeLetter ? `Access (Code ${escapeHtml(data.access.codeLetter)})` : 'Access'}</span>
              </button>
              ${(data.usedNumbers || []).length > 0 ? `
                <button type="button" id="qr-page-reset-done-btn" class="btn btn-outline spin-icon-btn">
                  ${TH_ICON_RESET}<span>Reset Done Marks (${data.usedNumbers.length})</span>
                </button>
              ` : ''}
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Configure Number <span class="badge badge-indigo" style="font-size:0.95rem; margin-left:4px;">#${activeSlotNum}</span></h2>
                <p class="modal-sub">All sections are optional. Only sections with content will appear as slides during presentation.</p>
              </div>
              <button type="button" id="qr-save-slot-top-btn" class="btn btn-success btn-sm spin-icon-btn">
                ${FR_ICON_SAVE}<span>Save #${activeSlotNum}</span>
              </button>
            </div>

            <div class="qr-editor-stack">
              <!-- Slide 1: Qur'an Images (1 or 2 side-by-side) -->
              <section class="qr-editor-box">
                <div class="qr-editor-box-head">
                  <div>
                    <h3 class="qr-editor-box-title">1. Qur'an Image(s) — Slide 1</h3>
                    <p class="muted-text" style="font-size:0.8rem; margin:2px 0 0;">Upload 1 image, or upload <strong>both Right &amp; Left images</strong> to show two full-size Mushaf pages side-by-side on one slide.</p>
                  </div>
                  <label class="qr-timer-inline">
                    <span>Timer (sec)</span>
                    <input type="number" id="qr-img-timer" class="inline-input" min="5" max="600" value="${draft.imageTimer}" />
                  </label>
                </div>

                <div class="qr-dual-upload-grid">
                  <div class="qr-upload-slot-card">
                    <div class="qr-upload-slot-lbl">Right Image (Page 1)</div>
                    <div class="qr-img-preview-box">
                      ${draft.imageUrl
                        ? `<img src="${escapeHtml(draft.imageUrl)}" alt="Slot ${activeSlotNum} Right" class="qr-img-thumb" />`
                        : `<div class="qr-img-empty">No right image</div>`}
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                      <label class="btn btn-outline btn-sm" style="cursor:pointer;">
                        <input type="file" id="qr-img-file-input" accept="image/*" hidden />
                        <span>${draft.imageUrl ? 'Replace' : 'Upload Right'}</span>
                      </label>
                      ${draft.imageUrl ? `<button type="button" id="qr-img-remove-btn" class="btn btn-danger btn-sm">Remove</button>` : ''}
                    </div>
                    <span id="qr-img-upload-status" class="muted-text" style="font-size:0.78rem;"></span>
                  </div>

                  <div class="qr-upload-slot-card">
                    <div class="qr-upload-slot-lbl">Left Image (Page 2 — Optional)</div>
                    <div class="qr-img-preview-box">
                      ${draft.imageUrl2
                        ? `<img src="${escapeHtml(draft.imageUrl2)}" alt="Slot ${activeSlotNum} Left" class="qr-img-thumb" />`
                        : `<div class="qr-img-empty">Optional second image</div>`}
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                      <label class="btn btn-outline btn-sm" style="cursor:pointer;">
                        <input type="file" id="qr-img2-file-input" accept="image/*" hidden />
                        <span>${draft.imageUrl2 ? 'Replace' : 'Upload Left'}</span>
                      </label>
                      ${draft.imageUrl2 ? `<button type="button" id="qr-img2-remove-btn" class="btn btn-danger btn-sm">Remove</button>` : ''}
                    </div>
                    <span id="qr-img2-upload-status" class="muted-text" style="font-size:0.78rem;"></span>
                  </div>
                </div>
              </section>

              <!-- Slide 2: Qur'an Text without Harakath -->
              <section class="qr-editor-box">
                <div class="qr-editor-box-head">
                  <div>
                    <h3 class="qr-editor-box-title">2. Qur'an Text (Without Harakath)</h3>
                    <p class="muted-text" style="font-size:0.8rem; margin:2px 0 0;">Type the Arabic text without harakath for Slide 2 (rendered in Amiri font).</p>
                  </div>
                  <label class="qr-timer-inline">
                    <span>Timer (sec)</span>
                    <input type="number" id="qr-txt-timer" class="inline-input" min="5" max="600" value="${draft.textTimer}" />
                  </label>
                </div>
                <textarea id="qr-arabic-textarea" class="inline-input qr-arabic-input" dir="rtl" rows="4" placeholder="اكتب النص القرآني بدون حركات هنا...">${escapeHtml(draft.text)}</textarea>
              </section>

              <!-- Slide 3+: Optional Questions -->
              <section class="qr-editor-box">
                <div class="qr-editor-box-head">
                  <div>
                    <h3 class="qr-editor-box-title">3. Questions (Optional — One by One)</h3>
                    <p class="muted-text" style="font-size:0.8rem; margin:2px 0 0;">Add 0, 1, or more questions. Select any words and click <strong>B</strong> (or <strong>Ctrl+B</strong>) to bold/highlight them on the slide.</p>
                  </div>
                  <button type="button" id="qr-add-q-btn" class="btn btn-outline btn-sm">+ Add Question</button>
                </div>

                <div id="qr-q-editor-list" class="qr-q-editor-list">
                  ${draft.questions.length === 0 ? `
                    <div class="muted-text" style="font-size:0.85rem; padding:10px 12px; background:#f8fafc; border-radius:10px; border:1px dashed #cbd5e1;">
                      No questions added yet. Click <strong>+ Add Question</strong> if you want to include question slides after the text.
                    </div>
                  ` : draft.questions.map((q, idx) => `
                    <div class="qr-q-editor-row" data-qr-qidx="${idx}">
                      <div class="qr-q-editor-top">
                        <span class="badge badge-indigo">Question ${idx + 1}</span>
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                          <button type="button" class="btn btn-outline btn-sm qr-bold-btn" data-qr-qbold="${idx}" title="Select text and click to Bold / Highlight (Ctrl+B)" aria-label="Bold selected text">B</button>
                          <select class="inline-input qr-q-dir-sel" data-qr-qdir="${idx}" style="width:130px; padding:5px 8px; font-size:0.8rem;">
                            <option value="auto" ${q.dir === 'auto' ? 'selected' : ''}>Auto Align</option>
                            <option value="rtl" ${q.dir === 'rtl' ? 'selected' : ''}>RTL (Arabic)</option>
                            <option value="ltr" ${q.dir === 'ltr' ? 'selected' : ''}>LTR</option>
                          </select>
                          <label class="qr-timer-inline">
                            <span>Timer</span>
                            <input type="number" class="inline-input qr-q-timer-inp" data-qr-qtimer="${idx}" min="5" max="600" value="${q.timer || 180}" style="width:76px; padding:5px 8px;" />
                          </label>
                          <button type="button" class="btn btn-danger btn-sm" data-qr-qdel="${idx}">Remove</button>
                        </div>
                      </div>
                      <textarea class="inline-input qr-q-text-inp" data-qr-qtext="${idx}" rows="2" dir="${detectThanafusDir(q.text, q.dir)}" placeholder="Type question ${idx + 1}...">${escapeHtml(q.text)}</textarea>
                      <div class="qr-q-live-preview ${detectThanafusLangClass(q.text)} ${/\*\*[\s\S]+?\*\*/.test(q.text || '') ? '' : 'hidden'}" data-qr-qprev="${idx}" dir="${detectThanafusDir(q.text, q.dir)}">${formatQirathRichText(q.text)}</div>
                    </div>
                  `).join('')}
                </div>
              </section>
            </div>

            <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:18px; flex-wrap:wrap;">
              <button type="button" id="qr-save-slot-btn" class="btn btn-success spin-icon-btn" style="min-width:160px; justify-content:center;">
                ${FR_ICON_SAVE}<span>Save Number #${activeSlotNum}</span>
              </button>
            </div>
          </div>
        `;

        // Sync inputs into draft so adding/removing questions doesn't lose edits
        const syncDraftFromDom = () => {
          const it = $('qr-img-timer');
          if (it) draft.imageTimer = Number(it.value) || 180;
          const tt = $('qr-txt-timer');
          if (tt) draft.textTimer = Number(tt.value) || 180;
          const ta = $('qr-arabic-textarea');
          if (ta) draft.text = ta.value;
          main.querySelectorAll('[data-qr-qtext]').forEach(el => {
            const i = Number(el.getAttribute('data-qr-qtext'));
            if (draft.questions[i]) draft.questions[i].text = el.value;
          });
          main.querySelectorAll('[data-qr-qdir]').forEach(el => {
            const i = Number(el.getAttribute('data-qr-qdir'));
            if (draft.questions[i]) draft.questions[i].dir = el.value;
          });
          main.querySelectorAll('[data-qr-qtimer]').forEach(el => {
            const i = Number(el.getAttribute('data-qr-qtimer'));
            if (draft.questions[i]) draft.questions[i].timer = Number(el.value) || 180;
          });
        };

        // Pick number 1–10
        main.querySelectorAll('[data-qr-pick]').forEach(btn => {
          btn.addEventListener('click', () => {
            activeSlotNum = Number(btn.getAttribute('data-qr-pick'));
            draft = cloneSlot(activeSlotNum);
            render();
          });
        });

        // Present button
        $('qr-present-btn').addEventListener('click', () => {
          openQirathPresentationOverlay(data, (nextUsed) => {
            data.usedNumbers = nextUsed;
            render();
          });
        });

        // Access button (choose code letter A-F for live user presentation mirror)
        const accessBtn = $('qr-access-btn');
        if (accessBtn) {
          accessBtn.addEventListener('click', () => {
            openQirathAccessModal(
              data,
              (nextAccess) => {
                data.access = nextAccess;
                render();
              },
              () => {
                openQirathPresentationOverlay(data, (nextUsed) => {
                  data.usedNumbers = nextUsed;
                  render();
                });
              }
            );
          });
        }

        const pageResetDoneBtn = $('qr-page-reset-done-btn');
        if (pageResetDoneBtn) {
          pageResetDoneBtn.addEventListener('click', async () => {
            pageResetDoneBtn.disabled = true;
            try {
              await fb.setQirathUsedNumbers([]);
              data.usedNumbers = [];
              toast("All 'Done' marks cleared!", 'success');
              render();
            } catch (err) {
              pageResetDoneBtn.disabled = false;
              toast(err.message, 'error');
            }
          });
        }

        // Image 1 (Right) & Image 2 (Left) uploads
        const bindImgUpload = (inputId, statusId, fieldKey, labelName) => {
          const inp = $(inputId);
          if (!inp) return;
          inp.addEventListener('change', async () => {
            const file = inp.files?.[0];
            if (!file) return;
            syncDraftFromDom();
            const statusEl = $(statusId);
            if (statusEl) statusEl.textContent = 'Uploading image...';
            try {
              const url = await fb.uploadQirathImage(activeSlotNum, file, (pct) => {
                if (statusEl) statusEl.textContent = `Uploading... ${Math.round(pct)}%`;
              });
              draft[fieldKey] = url;
              toast(`${labelName} uploaded for #${activeSlotNum}. Click Save to persist!`, 'success');
              render();
            } catch (err) {
              if (statusEl) statusEl.textContent = '';
              toast(err.message, 'error');
            }
          });
        };
        bindImgUpload('qr-img-file-input', 'qr-img-upload-status', 'imageUrl', 'Right image');
        bindImgUpload('qr-img2-file-input', 'qr-img2-upload-status', 'imageUrl2', 'Left image');

        const rmImgBtn = $('qr-img-remove-btn');
        if (rmImgBtn) {
          rmImgBtn.addEventListener('click', () => {
            syncDraftFromDom();
            draft.imageUrl = '';
            render();
          });
        }
        const rmImg2Btn = $('qr-img2-remove-btn');
        if (rmImg2Btn) {
          rmImg2Btn.addEventListener('click', () => {
            syncDraftFromDom();
            draft.imageUrl2 = '';
            render();
          });
        }

        // Add question
        $('qr-add-q-btn').addEventListener('click', () => {
          syncDraftFromDom();
          draft.questions.push({
            id: `qr_${activeSlotNum}_q_${Date.now()}`,
            text: '',
            dir: 'auto',
            timer: data.defaults.questionTimer || 180
          });
          render();
        });

        // Remove question
        main.querySelectorAll('[data-qr-qdel]').forEach(btn => {
          btn.addEventListener('click', () => {
            syncDraftFromDom();
            const idx = Number(btn.getAttribute('data-qr-qdel'));
            draft.questions.splice(idx, 1);
            render();
          });
        });

        // Auto-switch direction when typing question text & live Bold preview + Ctrl+B
        const refreshQPreview = (idx) => {
          const ta = main.querySelector(`[data-qr-qtext="${idx}"]`);
          const pv = main.querySelector(`[data-qr-qprev="${idx}"]`);
          const sel = main.querySelector(`[data-qr-qdir="${idx}"]`);
          if (!ta || !pv) return;
          const val = ta.value || '';
          const hasBold = /\*\*[\s\S]+?\*\*/.test(val);
          pv.classList.toggle('hidden', !hasBold);
          if (hasBold) {
            pv.innerHTML = formatQirathRichText(val);
            pv.setAttribute('dir', detectThanafusDir(val, sel?.value || 'auto'));
            pv.className = `qr-q-live-preview ${detectThanafusLangClass(val)}`;
          }
        };

        main.querySelectorAll('[data-qr-qbold]').forEach(btn => {
          btn.addEventListener('mousedown', (e) => e.preventDefault()); // keep textarea selection active!
          btn.addEventListener('click', () => {
            const i = Number(btn.getAttribute('data-qr-qbold'));
            const ta = main.querySelector(`[data-qr-qtext="${i}"]`);
            toggleTextareaBoldSelection(ta);
            refreshQPreview(i);
          });
        });

        main.querySelectorAll('[data-qr-qtext]').forEach(ta => {
          const i = Number(ta.getAttribute('data-qr-qtext'));
          ta.addEventListener('input', () => refreshQPreview(i));
          ta.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
              e.preventDefault();
              toggleTextareaBoldSelection(ta);
              refreshQPreview(i);
            }
          });
        });

        main.querySelectorAll('[data-qr-qdir]').forEach(sel => {
          sel.addEventListener('change', () => {
            const i = Number(sel.getAttribute('data-qr-qdir'));
            const ta = main.querySelector(`[data-qr-qtext="${i}"]`);
            if (ta) ta.setAttribute('dir', detectThanafusDir(ta.value, sel.value));
            refreshQPreview(i);
          });
        });

        // Save slot
        const doSave = async (btn) => {
          syncDraftFromDom();
          const prevHtml = btn.innerHTML;
          btn.disabled = true;
          btn.textContent = 'Saving...';
          try {
            const saved = await fb.saveQirathSlot(activeSlotNum, draft);
            data.slots = saved.slots;
            draft = cloneSlot(activeSlotNum);
            toast(`Qira'th #${activeSlotNum} saved!`, 'success');
            render();
          } catch (err) {
            btn.disabled = false;
            btn.innerHTML = prevHtml;
            toast(err.message, 'error');
          }
        };
        $('qr-save-slot-btn').addEventListener('click', (e) => doSave(e.currentTarget));
        $('qr-save-slot-top-btn').addEventListener('click', (e) => doSave(e.currentTarget));
      };

      render();
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ==================== ADMIN: QUESTION-WISE SCORING (THANAFUS-R & R-QUIZ) ====================
  async function renderQuestionWiseScoringPage({
    pageId,
    title,
    subtitle,
    resultLabel,
    unlimited,
    fixedCount,
    getSectionBadge,
    loadData,
    subscribeData,
    saveQuestionMarks,
    setQuestionCount,
    removeLastQuestion
  }) {
    if (state.role !== 'admin') {
      navigateTo('home');
      return;
    }
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading ${escapeHtml(title)}...</div>`;
    try {
      const [finalData, initialScores] = await Promise.all([
        fb.getAdminFinalResultsData(),
        loadData()
      ]);

      const selectedUsers = finalData.selectedUsers || [];
      if (selectedUsers.length === 0) {
        main.innerHTML = `
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">${escapeHtml(title)}</h2>
                <p class="modal-sub">${subtitle}</p>
              </div>
              <span class="badge badge-indigo">Admin Only</span>
            </div>
            <div class="instructions-box">
              No finalist teams are currently marked as <strong>Selected to Next Round</strong> in the <strong>Elimination</strong> menu.
            </div>
            <div style="margin-top:14px;">
              <button type="button" id="qw-go-elim-btn" class="btn btn-primary">Open Elimination Menu</button>
            </div>
          </div>
        `;
        $('qw-go-elim-btn').addEventListener('click', () => navigateTo('elimination'));
        return;
      }

      let qCount = unlimited ? Math.max(1, initialScores.questionCount || 1) : fixedCount;
      let questionsMap = {};
      for (let i = 1; i <= qCount; i++) {
        questionsMap[String(i)] = { ...(initialScores.questions?.[String(i)] || {}) };
      }
      const dirtyQuestions = new Set();

      const calcTotalsFromMap = () => {
        const totals = {};
        for (const u of selectedUsers) totals[u.id] = 0;
        for (let i = 1; i <= qCount; i++) {
          const m = questionsMap[String(i)] || {};
          for (const u of selectedUsers) {
            const v = Number(m[u.id]);
            if (Number.isFinite(v) && v > 0) totals[u.id] += v;
          }
        }
        for (const u of selectedUsers) {
          totals[u.id] = Math.round(totals[u.id] * 100) / 100;
        }
        return totals;
      };

      const renderTotalsStripHtml = () => {
        const totals = calcTotalsFromMap();
        return selectedUsers.map(u => {
          const tName = u.teammate?.name ? `${u.name} & ${u.teammate.name}` : u.name;
          return `
            <div class="qw-total-chip">
              <div class="qw-total-chip-top">
                ${u.codeLetter ? `<span class="qw-mini-code">${escapeHtml(u.codeLetter)}</span>` : ''}
                <span class="qw-total-chip-name">${escapeHtml(tName)}</span>
              </div>
              <div class="qw-total-chip-score" data-qw-sum="${escapeHtml(u.id)}">${formatScoreNum(totals[u.id] || 0)}</div>
            </div>
          `;
        }).join('');
      };

      const renderQuestionCardHtml = (qNum) => {
        const qKey = String(qNum);
        const marksMap = questionsMap[qKey] || {};
        const isDirty = dirtyQuestions.has(qNum);
        const sec = typeof getSectionBadge === 'function' ? getSectionBadge(qNum) : null;
        const canRemove = unlimited && qNum === qCount && qCount > 1;
        return `
          <section class="card qw-q-card ${isDirty ? 'is-dirty' : ''}" data-qw-qcard="${qNum}">
            <div class="qw-q-head">
              <div class="qw-q-title-wrap">
                <h3 class="qw-q-heading">Question-${qNum}</h3>
                ${sec ? `<span class="badge ${sec.cls}">${escapeHtml(sec.label)}</span>` : ''}
                <span class="badge badge-amber ${isDirty ? '' : 'hidden'}" data-qw-dirty="${qNum}">Unsaved</span>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                ${canRemove ? `<button type="button" class="btn btn-danger btn-sm" data-qw-rm-last="${qNum}">Remove</button>` : ''}
                <button type="button" class="btn btn-success btn-sm spin-icon-btn" data-qw-save-q="${qNum}">
                  ${FR_ICON_SAVE}<span>Save Question-${qNum}</span>
                </button>
              </div>
            </div>

            <div class="qw-teams-list">
              ${selectedUsers.map(u => {
                const tName = u.teammate?.name ? `${u.name} & ${u.teammate.name}` : u.name;
                const val = marksMap[u.id];
                const disp = val === undefined || val === null || Number(val) === 0 ? '' : String(val);
                return `
                  <div class="qw-team-row">
                    <div class="qw-team-left">
                      ${u.codeLetter ? `<span class="th-code-pill is-asker qw-code-orb">${escapeHtml(u.codeLetter)}</span>` : `<span class="th-code-pill is-asker qw-code-orb" style="font-size:0.78rem;">&mdash;</span>`}
                      <div class="qw-team-meta">
                        <div class="qw-team-name">${escapeHtml(tName)}</div>
                        <div class="muted-text" style="font-size:0.78rem;">
                          ID: <strong>${escapeHtml(u.registerId || 'Unassigned')}</strong>${u.college ? ` &bull; ${escapeHtml(u.college)}` : ''}
                        </div>
                      </div>
                    </div>
                    <div class="qw-team-right">
                      <input type="number" min="0" step="any" class="inline-input qw-mark-inp"
                        data-qw-q="${qNum}" data-qw-uid="${escapeHtml(u.id)}"
                        value="${escapeHtml(disp)}" placeholder="0" aria-label="Question ${qNum} mark for ${escapeHtml(u.codeLetter || tName)}" />
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </section>
        `;
      };

      const renderAll = () => {
        if (state.activePage !== pageId) return;
        main.innerHTML = `
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span>${escapeHtml(title)}</span>
                  <span class="badge badge-indigo">Admin Only</span>
                  <span class="badge badge-green">Live Multi-Admin Sync</span>
                </h2>
                <p class="modal-sub">${subtitle}</p>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                ${unlimited ? `<button type="button" id="qw-add-q-top-btn" class="btn btn-primary btn-sm">+ Add Question</button>` : ''}
                <button type="button" id="qw-save-all-btn" class="btn btn-success btn-sm spin-icon-btn">
                  ${FR_ICON_SAVE}<span>Save All</span>
                </button>
                <button type="button" id="qw-open-result-btn" class="btn btn-outline btn-sm">Open Result</button>
              </div>
            </div>

            <div class="qw-totals-strip-label">Live ${escapeHtml(resultLabel)} Totals (Auto-synced to Result)</div>
            <div id="qw-totals-strip" class="qw-totals-strip">
              ${renderTotalsStripHtml()}
            </div>
          </div>

          <div id="qw-questions-stack" class="qw-questions-stack">
            ${Array.from({ length: qCount }, (_, i) => renderQuestionCardHtml(i + 1)).join('')}
          </div>

          ${unlimited ? `
            <div class="qw-add-footer">
              <button type="button" id="qw-add-q-bottom-btn" class="btn btn-primary qw-add-big-btn">
                + Add Question-${qCount + 1}
              </button>
            </div>
          ` : ''}
        `;

        const readQInputs = (qNum) => {
          const map = {};
          main.querySelectorAll(`.qw-mark-inp[data-qw-q="${qNum}"]`).forEach(inp => {
            const uid = inp.getAttribute('data-qw-uid');
            const v = inp.value === '' ? 0 : Math.max(0, Number(inp.value) || 0);
            map[uid] = Math.round(v * 100) / 100;
          });
          return map;
        };

        const refreshTotalsUI = () => {
          const totals = calcTotalsFromMap();
          for (const u of selectedUsers) {
            const el = main.querySelector(`[data-qw-sum="${u.id}"]`);
            if (el) el.textContent = formatScoreNum(totals[u.id] || 0);
          }
        };

        const setQDirtyUI = (qNum, dirty) => {
          const card = main.querySelector(`[data-qw-qcard="${qNum}"]`);
          const badge = main.querySelector(`[data-qw-dirty="${qNum}"]`);
          if (card) card.classList.toggle('is-dirty', dirty);
          if (badge) badge.classList.toggle('hidden', !dirty);
        };

        main.querySelectorAll('.qw-mark-inp').forEach(inp => {
          inp.addEventListener('input', () => {
            const qn = Number(inp.getAttribute('data-qw-q'));
            const uid = inp.getAttribute('data-qw-uid');
            const val = inp.value === '' ? 0 : Math.max(0, Number(inp.value) || 0);
            if (!questionsMap[String(qn)]) questionsMap[String(qn)] = {};
            questionsMap[String(qn)][uid] = Math.round(val * 100) / 100;
            dirtyQuestions.add(qn);
            setQDirtyUI(qn, true);
            refreshTotalsUI();
          });
        });

        const saveOneQ = async (qNum, btn) => {
          const map = readQInputs(qNum);
          const prevHtml = btn ? btn.innerHTML : '';
          if (btn) {
            btn.disabled = true;
            btn.textContent = 'Saving...';
          }
          try {
            const fresh = await saveQuestionMarks(qNum, map, qCount);
            questionsMap[String(qNum)] = { ...(fresh.questions?.[String(qNum)] || map) };
            dirtyQuestions.delete(qNum);
            setQDirtyUI(qNum, false);
            refreshTotalsUI();
            return fresh;
          } finally {
            if (btn) {
              btn.disabled = false;
              btn.innerHTML = prevHtml;
            }
          }
        };

        main.querySelectorAll('[data-qw-save-q]').forEach(btn => {
          btn.addEventListener('click', async () => {
            const qn = Number(btn.getAttribute('data-qw-save-q'));
            try {
              await saveOneQ(qn, btn);
              toast(`Question-${qn} saved & synced to Result → ${resultLabel}!`, 'success');
            } catch (err) {
              toast(err.message, 'error');
            }
          });
        });

        const saveAllBtn = $('qw-save-all-btn');
        if (saveAllBtn) {
          saveAllBtn.addEventListener('click', async () => {
            const prevHtml = saveAllBtn.innerHTML;
            saveAllBtn.disabled = true;
            saveAllBtn.textContent = 'Saving all...';
            try {
              for (let i = 1; i <= qCount; i++) {
                await saveOneQ(i, null);
              }
              toast(`All ${qCount} questions saved & synced to Result → ${resultLabel}!`, 'success');
            } catch (err) {
              toast(err.message, 'error');
            } finally {
              saveAllBtn.disabled = false;
              saveAllBtn.innerHTML = prevHtml;
            }
          });
        }

        $('qw-open-result-btn').addEventListener('click', () => navigateTo('result'));

        if (unlimited) {
          const handleAdd = async (btn) => {
            const nextCount = qCount + 1;
            btn.disabled = true;
            try {
              qCount = nextCount;
              if (!questionsMap[String(qCount)]) questionsMap[String(qCount)] = {};
              await setQuestionCount(qCount);
              renderAll();
              const newCard = main.querySelector(`[data-qw-qcard="${qCount}"]`);
              if (newCard) newCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } catch (err) {
              qCount = Math.max(1, qCount - 1);
              toast(err.message, 'error');
              btn.disabled = false;
            }
          };
          const addTop = $('qw-add-q-top-btn');
          const addBot = $('qw-add-q-bottom-btn');
          if (addTop) addTop.addEventListener('click', () => handleAdd(addTop));
          if (addBot) addBot.addEventListener('click', () => handleAdd(addBot));

          main.querySelectorAll('[data-qw-rm-last]').forEach(btn => {
            btn.addEventListener('click', () => {
              const qn = Number(btn.getAttribute('data-qw-rm-last'));
              openThanafusConfirmModal({
                title: `Remove Question-${qn}?`,
                message: `Any marks entered under <strong>Question-${qn}</strong> will be deleted and totals will update.`,
                confirmLabel: 'Remove',
                onConfirm: async () => {
                  const fresh = await removeLastQuestion(qn);
                  qCount = fresh.questionCount;
                  questionsMap = { ...fresh.questions };
                  dirtyQuestions.delete(qn);
                  renderAll();
                  toast(`Question-${qn} removed.`, 'info');
                }
              });
            });
          });
        }
      };

      renderAll();

      const unsub = subscribeData((live) => {
        if (state.activePage !== pageId) return;
        const countChanged = unlimited && live.questionCount !== qCount;
        if (countChanged && dirtyQuestions.size === 0) {
          qCount = live.questionCount;
          questionsMap = { ...live.questions };
          renderAll();
          return;
        }
        // In-place sync for non-dirty questions so typing on another device never breaks active edits
        if (unlimited && live.questionCount > qCount) {
          qCount = live.questionCount;
          for (let i = 1; i <= qCount; i++) {
            if (!questionsMap[String(i)]) questionsMap[String(i)] = { ...(live.questions?.[String(i)] || {}) };
          }
          if (dirtyQuestions.size === 0) {
            renderAll();
            return;
          }
        }
        for (let i = 1; i <= qCount; i++) {
          if (dirtyQuestions.has(i)) continue;
          const nextMap = { ...(live.questions?.[String(i)] || {}) };
          questionsMap[String(i)] = nextMap;
          main.querySelectorAll(`.qw-mark-inp[data-qw-q="${i}"]`).forEach(inp => {
            if (document.activeElement === inp) return;
            const uid = inp.getAttribute('data-qw-uid');
            const v = nextMap[uid];
            inp.value = v === undefined || v === null || Number(v) === 0 ? '' : String(v);
          });
        }
        const totals = calcTotalsFromMap();
        for (const u of selectedUsers) {
          const el = main.querySelector(`[data-qw-sum="${u.id}"]`);
          if (el) el.textContent = formatScoreNum(totals[u.id] || 0);
        }
      });

      if (pageId === 'thanafus_r') thanafusScoresUnsub = unsub;
      else quizStageScoresUnsub = unsub;
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function renderAdminThanafusResultPage() {
    await renderQuestionWiseScoringPage({
      pageId: 'thanafus_r',
      title: 'Thanafus-R — 15 Questions',
      subtitle: 'Enter marks under each heading (<strong>Question-1</strong> to <strong>Question-15</strong>) in code letter order. Totals auto-sync to <strong>Result &rarr; Thanafus</strong>.',
      resultLabel: 'Thanafus',
      unlimited: false,
      fixedCount: fb.THANAFUS_Q_COUNT,
      getSectionBadge: (qNum) => (qNum <= 10
        ? { label: 'One-word', cls: 'badge-green' }
        : { label: 'Descriptive', cls: 'badge-amber' }),
      loadData: fb.getThanafusScoresData,
      subscribeData: fb.subscribeThanafusScoresData,
      saveQuestionMarks: (qNum, map) => fb.saveThanafusQuestionMarks(qNum, map),
      setQuestionCount: null,
      removeLastQuestion: null
    });
  }

  async function renderAdminRQuizPage() {
    await renderQuestionWiseScoringPage({
      pageId: 'r_quiz',
      title: 'R-Quiz — Live Question Scoring',
      subtitle: 'Add unlimited questions one by one (<strong>Question-1</strong>, <strong>Question-2</strong>, ...) and enter each team\'s marks in code letter order. Totals auto-sync to <strong>Result &rarr; Quiz</strong>.',
      resultLabel: 'Quiz',
      unlimited: true,
      fixedCount: 1,
      getSectionBadge: null,
      loadData: fb.getQuizStageScoresData,
      subscribeData: fb.subscribeQuizStageScoresData,
      saveQuestionMarks: (qNum, map, cnt) => fb.saveQuizStageQuestionMarks(qNum, map, cnt),
      setQuestionCount: fb.setQuizStageQuestionCount,
      removeLastQuestion: fb.removeLastQuizStageQuestion
    });
  }

  // ==================== ADMIN: FINAL ROUND RESULT (ADMIN ONLY) ====================
  const FR_ICON_PRESENT = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>`;
  const FR_ICON_PRINT = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>`;
  const FR_ICON_SAVE = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/></svg>`;

  function formatScoreNum(n) {
    const num = Number(n) || 0;
    return Number.isInteger(num) ? String(num) : num.toFixed(1).replace(/\.0$/, '');
  }

  function openResultPosterOverlay({ mode, programLabel, selectedUsers, programs }) {
    const prev = $('final-result-poster-overlay');
    if (prev) prev.remove();

    const isTotal = mode === 'total';
    const rows = selectedUsers.map(u => {
      const qirath = Number(programs.qirath?.[u.id]) || 0;
      const munafasa = Number(programs.munafasa?.[u.id]) || 0;
      const quiz = Number(programs.quiz?.[u.id]) || 0;
      const special = Number(programs.special?.[u.id]) || 0;
      const total = qirath + munafasa + quiz + special;
      const score = isTotal ? total : (Number(programs[mode]?.[u.id]) || 0);
      return { user: u, qirath, munafasa, quiz, special, total, score };
    }).sort((a, b) => b.score - a.score);

    const posterTitle = isTotal ? 'Grand Total — Final Results' : `${programLabel} — Points Table`;

    const overlay = document.createElement('div');
    overlay.id = 'final-result-poster-overlay';
    overlay.className = 'fr-poster-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    const formatOrdinalShort = (n) => (n === 1 ? '1ST' : (n === 2 ? '2ND' : (n === 3 ? '3RD' : String(n))));

    const renderAvatar = (pic, fullName, cls = '') => {
      const initial = escapeHtml((String(fullName || 'U').trim()[0] || 'U').toUpperCase());
      if (pic) {
        return `<img src="${escapeHtml(pic)}" alt="${escapeHtml(fullName || 'Participant')}" class="fr-poster-avatar ${cls}" draggable="false" />`;
      }
      return `<div class="fr-poster-avatar fr-poster-avatar-fallback ${cls}" aria-hidden="true">${initial}</div>`;
    };

    const posterSubtitle = isTotal
      ? 'Final Grand Standings • Official Declaration'
      : `${programLabel} • Official Stage Evaluation`;

    overlay.innerHTML = `
      <article class="fr-poster-sheet ${isTotal ? 'is-total' : 'is-program'}">
        <div class="fr-poster-inner-frame" aria-hidden="true"></div>
        <header class="fr-poster-hero">
          <div class="fr-poster-banner-wrap">
            <img src="/assets/banner.jpg" alt="Al-Bayan Qur'an Premio" class="fr-poster-banner-img" draggable="false" />
          </div>
          <div class="fr-poster-header">
            <div class="fr-poster-kicker-row">
              <span class="fr-kicker-line"></span>
              <span class="fr-poster-eyebrow">Official Scoreboard</span>
              <span class="fr-kicker-line"></span>
            </div>
            <h1 class="fr-poster-title">${escapeHtml(posterTitle)}</h1>
            <div class="fr-poster-subline">${escapeHtml(posterSubtitle)}</div>
          </div>
          <div class="fr-poster-toolbar">
            <button type="button" id="fr-poster-fs-btn" class="spin-fs-icon-btn fr-ghost-ctrl" title="Fullscreen" aria-label="Fullscreen">
              ${SPIN_ICON_EXPAND}
            </button>
            <button type="button" id="fr-poster-print-btn" class="btn btn-outline btn-sm fr-toolbar-btn fr-ghost-ctrl" title="Print / Save PDF">
              ${FR_ICON_PRINT}<span>PDF</span>
            </button>
            <button type="button" id="fr-poster-close-btn" class="qr-ov-close-icon fr-ghost-close" title="Close" aria-label="Close">&times;</button>
          </div>
        </header>

        <div class="fr-poster-gold-rule" aria-hidden="true"></div>

        <div class="fr-poster-list">
          ${rows.map((r, idx) => {
            const rank = idx + 1;
            const rankCls = isTotal
              ? (rank === 1 ? 'is-gold' : (rank === 2 ? 'is-silver' : (rank === 3 ? 'is-bronze' : '')))
              : '';
            const isPodium = isTotal && rank <= 3;
            const u = r.user;
            const t = u.teammate || {};
            const teammate = t.name || '';
            const college = u.college || t.college || '';
            const podiumTag = isTotal
              ? (rank === 1 ? 'Champion' : (rank === 2 ? '1st Runner-Up' : (rank === 3 ? '2nd Runner-Up' : '')))
              : '';
            return `
              <div class="fr-poster-row ${rankCls}">
                <div class="fr-poster-rank ${rankCls}">
                  <span class="fr-rank-num">${isPodium ? formatOrdinalShort(rank) : rank}</span>
                </div>
                <div class="fr-poster-avatars">
                  ${renderAvatar(u.profilePic, u.name, rankCls)}
                  ${teammate || t.profilePic ? renderAvatar(t.profilePic, teammate || u.name, rankCls) : ''}
                </div>
                <div class="fr-poster-team">
                  ${podiumTag ? `<div class="fr-podium-label ${rankCls}">${escapeHtml(podiumTag)}</div>` : ''}
                  <div class="fr-poster-name">${escapeHtml(u.name)}${teammate ? ` <span class="fr-poster-amp">&amp;</span> ${escapeHtml(teammate)}` : ''}</div>
                  ${college ? `<div class="fr-poster-college">${escapeHtml(college)}</div>` : ''}
                </div>
                <div class="fr-poster-score-box ${rankCls}">
                  <div class="fr-poster-score-num">${formatScoreNum(r.score)}</div>
                  <div class="fr-poster-score-lbl">${isTotal ? 'TOTAL' : 'POINTS'}</div>
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <footer class="fr-poster-footer">
          <span>AL-BAYAN QUR'AN PREMIO &bull; ALL-KERALA FINALE</span>
          <span class="fr-footer-diamond" aria-hidden="true">&#9670;</span>
          <span>OFFICIAL RELEASE &bull; ${escapeHtml(formatDateTime(new Date().toISOString()))}</span>
        </footer>
      </article>
    `;

    document.body.appendChild(overlay);
    overlay.requestFullscreen?.().catch(() => {});

    const closePoster = () => {
      if (document.fullscreenElement === overlay) {
        document.exitFullscreen().catch(() => {});
      }
      if (overlay.isConnected) overlay.remove();
      document.removeEventListener('keydown', onEsc);
    };

    const onEsc = (e) => {
      if (e.key === 'Escape') closePoster();
    };
    document.addEventListener('keydown', onEsc);

    overlay.querySelector('#fr-poster-close-btn').addEventListener('click', closePoster);
    overlay.querySelector('#fr-poster-print-btn').addEventListener('click', () => window.print());
    overlay.querySelector('#fr-poster-fs-btn').addEventListener('click', () => {
      const btn = overlay.querySelector('#fr-poster-fs-btn');
      if (!document.fullscreenElement) {
        overlay.requestFullscreen?.().catch(() => {});
        btn.innerHTML = SPIN_ICON_COMPRESS;
        btn.title = 'Exit Fullscreen';
      } else {
        document.exitFullscreen?.().catch(() => {});
        btn.innerHTML = SPIN_ICON_EXPAND;
        btn.title = 'Fullscreen';
      }
    });
  }

  async function renderAdminFinalResultPage() {
    if (state.role !== 'admin') {
      navigateTo('home');
      return;
    }
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading final round result panel...</div>`;
    try {
      const data = await fb.getAdminFinalResultsData();
      const selectedUsers = data.selectedUsers || [];
      const programs = data.programs;

      if (selectedUsers.length === 0) {
        main.innerHTML = `
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Final Round Result</h2>
                <p class="modal-sub">Admin Only — Add marks for Qira'th, Thanafus, Quiz, and Special Session.</p>
              </div>
              <span class="badge badge-indigo">Admin Only</span>
            </div>
            <div class="instructions-box">
              No teams are currently marked as <strong>Selected to Next Round</strong> in the <strong>Elimination</strong> menu.
              Go to <strong>Elimination</strong>, select the qualified teams, and publish them first.
            </div>
            <div style="margin-top:16px;">
              <button type="button" id="fr-go-elim-btn" class="btn btn-primary">Open Elimination Menu</button>
            </div>
          </div>
        `;
        $('fr-go-elim-btn').addEventListener('click', () => navigateTo('elimination'));
        return;
      }

      const renderTotalTableRows = () => {
        const ranked = selectedUsers.map(u => {
          const q = Number(programs.qirath?.[u.id]) || 0;
          const m = Number(programs.munafasa?.[u.id]) || 0;
          const qz = Number(programs.quiz?.[u.id]) || 0;
          const sp = Number(programs.special?.[u.id]) || 0;
          return { user: u, q, m, qz, sp, total: q + m + qz + sp };
        }).sort((a, b) => b.total - a.total);

        return ranked.map((r, idx) => {
          const u = r.user;
          const rank = idx + 1;
          const rankBadgeCls = rank === 1 ? 'fr-rank-gold' : (rank === 2 ? 'fr-rank-silver' : (rank === 3 ? 'fr-rank-bronze' : ''));
          const teamLabel = u.teammate?.name ? `${u.name} & ${u.teammate.name}` : u.name;
          return `
            <tr>
              <td><span class="fr-rank-chip ${rankBadgeCls}">${rank}</span></td>
              <td>
                <strong>${escapeHtml(teamLabel)}</strong>
                ${u.college ? `<div class="muted-text" style="font-size:0.78rem;">${escapeHtml(u.college)}</div>` : ''}
              </td>
              <td>
                <strong>${escapeHtml(u.registerId || 'Unassigned')}</strong>
                ${u.codeLetter ? `<span class="fr-mini-code">${escapeHtml(u.codeLetter)}</span>` : ''}
              </td>
              <td>${formatScoreNum(r.q)}</td>
              <td>${formatScoreNum(r.m)}</td>
              <td>${formatScoreNum(r.qz)}</td>
              <td>${formatScoreNum(r.sp)}</td>
              <td><strong class="fr-total-val">${formatScoreNum(r.total)}</strong></td>
            </tr>
          `;
        }).join('');
      };

      const programCardsHtml = fb.FINAL_PROGRAMS.map((prog, pIdx) => `
        <section class="card fr-program-card" data-fr-program-card="${prog.key}">
          <div class="card-header">
            <div>
              <h2 class="card-title" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <span class="badge badge-indigo">Program ${pIdx + 1}</span>
                <span>${escapeHtml(prog.label)}</span>
                ${prog.key === 'munafasa' ? `<span class="badge badge-green">Auto-synced from Thanafus-R</span>` : ''}
                ${prog.key === 'quiz' ? `<span class="badge badge-green">Auto-synced from R-Quiz</span>` : ''}
              </h2>
              <p class="modal-sub">${prog.key === 'munafasa'
                ? 'Totals are automatically pulled from <strong>Thanafus-R</strong> (Question-1 to Question-15). You can also edit or save directly here.'
                : (prog.key === 'quiz'
                  ? 'Totals are automatically pulled from <strong>R-Quiz</strong> (unlimited question-by-question scoring). You can also edit or save directly here.'
                  : `Enter ${escapeHtml(prog.label)} points for each selected finalist team.`)}</p>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
              ${prog.key === 'munafasa' ? `<button type="button" class="btn btn-outline btn-sm" data-fr-open-thr>Open Thanafus-R</button>` : ''}
              ${prog.key === 'quiz' ? `<button type="button" class="btn btn-outline btn-sm" data-fr-open-rqz>Open R-Quiz</button>` : ''}
              <button type="button" class="btn btn-success btn-sm spin-icon-btn" data-fr-save="${prog.key}">
                ${FR_ICON_SAVE}<span>Save ${escapeHtml(prog.label)}</span>
              </button>
              <button type="button" class="btn btn-primary btn-sm spin-icon-btn" data-fr-present="${prog.key}" data-fr-label="${escapeHtml(prog.label)}">
                ${FR_ICON_PRESENT}<span>Present</span>
              </button>
            </div>
          </div>

          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Team Name</th>
                  <th>Register ID</th>
                  <th>Code</th>
                  <th>Points</th>
                </tr>
              </thead>
              <tbody>
                ${selectedUsers.map((u, idx) => {
                  const val = programs[prog.key]?.[u.id] ?? '';
                  const teamLabel = u.teammate?.name ? `${u.name} & ${u.teammate.name}` : u.name;
                  return `
                    <tr>
                      <td>${idx + 1}</td>
                      <td>
                        <strong>${escapeHtml(teamLabel)}</strong>
                        ${u.college ? `<div class="muted-text" style="font-size:0.78rem;">${escapeHtml(u.college)}</div>` : ''}
                      </td>
                      <td><strong>${escapeHtml(u.registerId || 'Unassigned')}</strong></td>
                      <td>${u.codeLetter ? `<span class="fr-mini-code">${escapeHtml(u.codeLetter)}</span>` : '<span class="muted-text">—</span>'}</td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          class="inline-input fr-point-input"
                          data-fr-prog="${prog.key}"
                          data-fr-uid="${escapeHtml(u.id)}"
                          value="${val === '' ? '' : escapeHtml(String(val))}"
                          placeholder="0"
                        />
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </section>
      `).join('');

      main.innerHTML = `
        <div class="card">
          <div class="card-header" style="margin-bottom:0;">
            <div>
              <h2 class="card-title">Final Round Result</h2>
              <p class="modal-sub">Admin Only &bull; Showing <strong>${selectedUsers.length}</strong> qualified team(s) selected from <strong>Elimination</strong>. Totals calculate automatically below.</p>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
              <span class="badge badge-indigo">Admin Only</span>
              <button type="button" id="fr-top-present-total-btn" class="btn btn-primary btn-sm spin-icon-btn">
                ${FR_ICON_PRESENT}<span>Present Total Poster</span>
              </button>
            </div>
          </div>
        </div>

        ${programCardsHtml}

        <section class="card fr-total-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Total Marks (Auto-Calculated)</h2>
              <p class="modal-sub">Automatically sums Qira'th + Thanafus + Quiz + Special Session for every selected team, ranked highest first.</p>
            </div>
            <button type="button" id="fr-present-total-btn" class="btn btn-primary spin-icon-btn">
              ${FR_ICON_PRESENT}<span>Present Total Result</span>
            </button>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Team Name</th>
                  <th>ID / Code</th>
                  <th>Qira'th</th>
                  <th>Thanafus</th>
                  <th>Quiz</th>
                  <th>Special Session</th>
                  <th>Total Marks</th>
                </tr>
              </thead>
              <tbody id="fr-total-tbody">${renderTotalTableRows()}</tbody>
            </table>
          </div>
        </section>
      `;

      const refreshTotals = () => {
        const tbody = $('fr-total-tbody');
        if (tbody) tbody.innerHTML = renderTotalTableRows();
      };

      main.querySelectorAll('.fr-point-input').forEach(inp => {
        inp.addEventListener('input', () => {
          const pKey = inp.getAttribute('data-fr-prog');
          const uid = inp.getAttribute('data-fr-uid');
          const num = inp.value === '' ? 0 : Math.max(0, Number(inp.value) || 0);
          programs[pKey][uid] = num;
          refreshTotals();
        });
      });

      main.querySelectorAll('[data-fr-save]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const pKey = btn.getAttribute('data-fr-save');
          const progLabel = fb.FINAL_PROGRAMS.find(p => p.key === pKey)?.label || pKey;
          const map = {};
          main.querySelectorAll(`.fr-point-input[data-fr-prog="${pKey}"]`).forEach(inp => {
            const uid = inp.getAttribute('data-fr-uid');
            map[uid] = inp.value === '' ? 0 : Math.max(0, Number(inp.value) || 0);
          });
          const prevHtml = btn.innerHTML;
          btn.disabled = true;
          btn.textContent = 'Saving...';
          try {
            await fb.saveFinalProgramPoints(pKey, map);
            programs[pKey] = { ...map };
            refreshTotals();
            toast(`${progLabel} marks saved!`, 'success');
          } catch (err) {
            toast(err.message, 'error');
          } finally {
            btn.disabled = false;
            btn.innerHTML = prevHtml;
          }
        });
      });

      main.querySelectorAll('[data-fr-present]').forEach(btn => {
        btn.addEventListener('click', () => {
          const pKey = btn.getAttribute('data-fr-present');
          const label = btn.getAttribute('data-fr-label') || pKey;
          openResultPosterOverlay({ mode: pKey, programLabel: label, selectedUsers, programs });
        });
      });

      const openTotalPoster = () => {
        openResultPosterOverlay({ mode: 'total', programLabel: 'Total Marks', selectedUsers, programs });
      };
      $('fr-present-total-btn').addEventListener('click', openTotalPoster);
      $('fr-top-present-total-btn').addEventListener('click', openTotalPoster);
      main.querySelectorAll('[data-fr-open-thr]').forEach(btn => {
        btn.addEventListener('click', () => navigateTo('thanafus_r'));
      });
      main.querySelectorAll('[data-fr-open-rqz]').forEach(btn => {
        btn.addEventListener('click', () => navigateTo('r_quiz'));
      });
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  // ==================== ADMIN: ELIMINATION PAGE ====================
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
              <h2 class="card-title">Elimination Round Results</h2>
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
              <h2 class="card-title">Elimination Result</h2>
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
            <h2 class="card-title">Official Elimination Result</h2>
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

  // ==================== VERSE (CODE-LETTER SPIN & PRESENTATION) ====================

  function splitVerseAndRef(raw) {
    const text = String(raw || '').trim();
    if (!text) return { body: '', ref: '' };
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length >= 2 && /^\[.*\]$/.test(lines[lines.length - 1])) {
      return {
        body: lines.slice(0, -1).join('\n'),
        ref: lines[lines.length - 1].replace(/^\[|\]$/g, '').trim()
      };
    }
    return { body: text, ref: '' };
  }

  function openVersePresentationOverlay(entry, defaultTimerSeconds = 120, isUserView = false) {
    const prev = $('verse-present-overlay');
    if (prev) prev.remove();
    if (verseTimerRaf) {
      cancelAnimationFrame(verseTimerRaf);
      verseTimerRaf = null;
    }

    const parsed = splitVerseAndRef(entry?.verse || '');
    const verseBody = parsed.body;
    const verseRef = parsed.ref;
    const timerSec = Math.max(5, Math.min(600, Math.round(Number(entry?.timerSeconds) || Number(defaultTimerSeconds) || 120)));
    const code = String(entry?.codeLetter || '?').trim().toUpperCase();
    const regId = String(entry?.registerId || 'Unassigned').trim();
    const teamLabel = entry?.teammateName ? `${entry.name} & ${entry.teammateName}` : (entry?.name || '');
    const vDir = detectThanafusDir(verseBody, 'auto');
    const vLang = detectThanafusLangClass(verseBody);
    const ringCircum = (2 * Math.PI * 28).toFixed(2);

    const overlay = document.createElement('div');
    overlay.id = 'verse-present-overlay';
    overlay.className = 'qr-present-overlay is-slide-view verse-present-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = `
      <div class="verse-ov-topbar">
        <div class="verse-ov-left">
          <div class="verse-ov-id-row">
            ${entry?.slNo ? `<span class="verse-ov-sl-pill">Sl. #${escapeHtml(String(entry.slNo))}</span>` : ''}
            <span class="verse-ov-userid">ID: <strong>${escapeHtml(regId)}</strong></span>
          </div>
          ${teamLabel ? `<div class="verse-ov-team">${escapeHtml(teamLabel)}</div>` : ''}
        </div>

        <div class="verse-ov-center">
          <div class="verse-center-code-wrap" aria-label="Code Letter ${escapeHtml(code)}">
            <span class="verse-center-code-kicker">Code</span>
            <span class="verse-center-code-letter">${escapeHtml(code)}</span>
          </div>
        </div>

        <div class="verse-ov-right">
          ${!isUserView ? `
            <div id="verse-ring-wrap" class="verse-round-timer" aria-label="Presentation Timer">
              <svg class="qr-ring-svg" viewBox="0 0 68 68" width="58" height="58" aria-hidden="true">
                <circle class="qr-ring-track" cx="34" cy="34" r="28" fill="none" stroke-width="6"/>
                <circle id="verse-timer-ring" class="qr-ring-progress" cx="34" cy="34" r="28" fill="none" stroke-width="6" stroke-dasharray="${ringCircum}" stroke-dashoffset="0"/>
              </svg>
              <span id="verse-timer-val" class="verse-ring-digits">${formatCountdownMmSs(timerSec)}</span>
            </div>
          ` : ''}
          <button type="button" id="verse-ov-fs-btn" class="spin-fs-icon-btn" title="Fullscreen" aria-label="Fullscreen">${SPIN_ICON_EXPAND}</button>
          <button type="button" id="verse-ov-close-btn" class="qr-ov-close-icon" title="Close" aria-label="Close">&times;</button>
        </div>
      </div>

      <div class="verse-slide-stage">
        <div class="verse-ceremony-frame">
          <div class="verse-frame-kicker">
            <span class="verse-ornament" aria-hidden="true">&#10022;</span>
            <span>Al-Bayan Qur'an Premio &bull; Verse</span>
            <span class="verse-ornament" aria-hidden="true">&#10022;</span>
          </div>
          <div class="verse-stage-text-wrap">
            <div id="verse-stage-text" class="verse-stage-text ${vLang}" dir="${vDir}">${verseBody ? escapeHtml(verseBody).replace(/\n/g, '<br/>') : '<span class="muted-text" style="font-size:1.1rem;">No verse added yet.</span>'}</div>
          </div>
          <div class="verse-frame-footer">
            ${verseRef ? `<span class="verse-ref-pill" dir="ltr">${escapeHtml(verseRef)}</span>` : `<span>User ID: <strong>${escapeHtml(regId)}</strong></span>`}
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const stopTimer = () => {
      if (verseTimerRaf) {
        cancelAnimationFrame(verseTimerRaf);
        verseTimerRaf = null;
      }
    };

    const fitVerseText = () => {
      const wrap = overlay.querySelector('.verse-stage-text-wrap');
      const txtEl = overlay.querySelector('#verse-stage-text');
      if (!wrap || !txtEl || !verseBody) return;
      const maxH = wrap.clientHeight - 16;
      const maxW = wrap.clientWidth - 20;
      if (maxH <= 40 || maxW <= 40) return;

      const isRtl = vDir === 'rtl';
      let lo = 15;
      let hi = Math.min(72, Math.max(22, Math.round(maxH * 0.34)));
      let best = lo;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        txtEl.style.fontSize = `${mid}px`;
        txtEl.style.lineHeight = isRtl ? (mid >= 38 ? '1.78' : '1.68') : '1.42';
        if (txtEl.scrollHeight <= maxH && txtEl.scrollWidth <= maxW) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      const finalSize = Math.max(15, Math.floor(best * 0.94));
      txtEl.style.fontSize = `${finalSize}px`;
      txtEl.style.lineHeight = isRtl ? (finalSize >= 38 ? '1.78' : '1.68') : '1.42';
    };

    const onResizeFit = () => requestAnimationFrame(fitVerseText);
    const onEsc = (e) => {
      if (e.key === 'Escape') closeAll();
    };

    const closeAll = () => {
      stopTimer();
      window.removeEventListener('resize', onResizeFit);
      document.removeEventListener('fullscreenchange', onResizeFit);
      document.removeEventListener('keydown', onEsc);
      if (document.fullscreenElement === overlay) {
        document.exitFullscreen?.().catch(() => {});
      }
      if (overlay.isConnected) overlay.remove();
    };

    document.addEventListener('keydown', onEsc);
    window.addEventListener('resize', onResizeFit);
    document.addEventListener('fullscreenchange', onResizeFit);

    overlay.querySelector('#verse-ov-close-btn')?.addEventListener('click', closeAll);
    const fsBtn = overlay.querySelector('#verse-ov-fs-btn');
    if (fsBtn) {
      fsBtn.addEventListener('click', () => {
        if (!document.fullscreenElement) {
          const req = overlay.requestFullscreen?.();
          if (req && typeof req.then === 'function') {
            req.then(() => {
              screen.orientation?.lock?.('landscape').catch(() => {});
              setTimeout(onResizeFit, 120);
            }).catch(() => {});
          }
          fsBtn.innerHTML = SPIN_ICON_COMPRESS;
        } else {
          document.exitFullscreen?.().catch(() => {});
          fsBtn.innerHTML = SPIN_ICON_EXPAND;
          setTimeout(onResizeFit, 120);
        }
      });
    }

    // Attempt fullscreen + landscape on click
    try {
      const req = overlay.requestFullscreen?.();
      if (req && typeof req.then === 'function') {
        req.then(() => {
          screen.orientation?.lock?.('landscape').catch(() => {});
          setTimeout(onResizeFit, 120);
        }).catch(() => {});
      }
    } catch {}

    // Smooth circular countdown timer (Admin presentation)
    if (!isUserView) {
      const valEl = overlay.querySelector('#verse-timer-val');
      const ringEl = overlay.querySelector('#verse-timer-ring');
      const wrapEl = overlay.querySelector('#verse-ring-wrap');
      const totalMs = timerSec * 1000;
      const startMs = Date.now();
      const circum = 2 * Math.PI * 28;
      const tick = () => {
        if (!valEl || !valEl.isConnected) {
          verseTimerRaf = null;
          return;
        }
        const remainMs = Math.max(0, totalMs - (Date.now() - startMs));
        const pct = Math.max(0, Math.min(1, remainMs / totalMs));
        valEl.textContent = formatCountdownMmSs(remainMs / 1000);
        if (ringEl) ringEl.style.strokeDashoffset = (circum * (1 - pct)).toFixed(2);
        const isWarn = remainMs > 0 && remainMs <= 10000;
        const isEnd = remainMs <= 0;
        wrapEl?.classList.toggle('is-warn', isWarn);
        wrapEl?.classList.toggle('is-ended', isEnd);
        valEl.classList.toggle('is-warn', isWarn);
        valEl.classList.toggle('is-ended', isEnd);
        if (remainMs <= 0) {
          verseTimerRaf = null;
          return;
        }
        verseTimerRaf = requestAnimationFrame(tick);
      };
      verseTimerRaf = requestAnimationFrame(tick);
    }

    // Fit immediately, again after layout settles, and once web fonts finish loading
    requestAnimationFrame(fitVerseText);
    setTimeout(onResizeFit, 180);
    if (document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (overlay.isConnected) fitVerseText();
      }).catch(() => {});
    }
  }

  async function renderAdminVersePage() {
    if (state.role !== 'admin') {
      navigateTo('home');
      return;
    }
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading Verse manager...</div>`;

    try {
      const [users, regData, initialVerse] = await Promise.all([
        fb.getAllUsers(),
        fb.getRegistrationData(),
        fb.getVerseData()
      ]);

      let verseData = initialVerse;
      let isSpinning = false;
      let wheelRotationDeg = 0;

      // Map assigned code letters A-F -> user object
      const removedSet = new Set(regData.removedUserIds || []);
      const letterMap = new Map();
      for (const [uid, entry] of Object.entries(regData.entries || {})) {
        if (removedSet.has(uid)) continue;
        const letter = String(entry?.codeLetter || '').trim().toUpperCase();
        if (!fb.REG_CODE_LETTERS.includes(letter)) continue;
        const u = users.find((x) => x.id === uid);
        if (u) letterMap.set(letter, u);
      }
      const allAssignedLetters = fb.REG_CODE_LETTERS.filter((l) => letterMap.has(l));

      const getRemainingLetters = () => {
        const picked = new Set((verseData.entries || []).map((e) => e.codeLetter));
        return allAssignedLetters.filter((l) => !picked.has(l));
      };

      // Draft edits map so spinning / saving one row never wipes unsaved text in another row
      const draftVerses = new Map();
      const draftTimers = new Map();
      (verseData.entries || []).forEach((e) => {
        draftVerses.set(e.codeLetter, e.verse || '');
        draftTimers.set(e.codeLetter, e.timerSeconds || verseData.timerSeconds || 120);
      });

      const syncDraftsFromDom = () => {
        main.querySelectorAll('[data-verse-input]').forEach((ta) => {
          draftVerses.set(ta.getAttribute('data-verse-input'), ta.value);
        });
        main.querySelectorAll('[data-verse-timer]').forEach((inp) => {
          const val = Number(inp.value);
          if (Number.isFinite(val) && val >= 5 && val <= 600) {
            draftTimers.set(inp.getAttribute('data-verse-timer'), Math.round(val));
          }
        });
      };

      const showWinnerBannerPopup = (entry) => {
        const prev = $('verse-win-popup');
        if (prev) prev.remove();
        const teamLabel = entry.teammateName ? `${entry.name} & ${entry.teammateName}` : entry.name;
        const pop = document.createElement('div');
        pop.id = 'verse-win-popup';
        pop.className = 'reg-spin-popup';
        pop.setAttribute('role', 'dialog');
        pop.innerHTML = `
          <canvas id="verse-win-confetti" class="spin-popup-confetti" aria-hidden="true"></canvas>
          <div class="reg-spin-dialog" style="text-align:center;">
            <div class="reg-result-kicker">Sl. No. ${entry.slNo} Selected</div>
            <div class="reg-result-letter-orb">${escapeHtml(entry.codeLetter)}</div>
            <h3 class="reg-spin-team-name" style="margin-top:8px;">${escapeHtml(teamLabel)}</h3>
            <div class="reg-spin-regid">User ID: <strong>${escapeHtml(entry.registerId || 'Unassigned')}</strong></div>
            <div class="spin-popup-timer-track" style="position:relative; margin-top:16px; border-radius:999px;">
              <div class="spin-popup-timer-fill" style="animation-duration:2.4s;"></div>
            </div>
          </div>
        `;
        document.body.appendChild(pop);
        launchSpinConfetti(pop.querySelector('#verse-win-confetti'));
        setTimeout(() => {
          if (pop.isConnected) {
            pop.classList.add('is-closing');
            setTimeout(() => { if (pop.isConnected) pop.remove(); }, 280);
          }
        }, 2400);
      };

      const openResetConfirm = () => {
        const prev = $('verse-reset-modal');
        if (prev) prev.remove();
        const modal = document.createElement('div');
        modal.id = 'verse-reset-modal';
        modal.className = 'qr-access-modal-overlay';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.innerHTML = `
          <div class="qr-access-modal-card" style="max-width:440px;">
            <div class="qr-acc-modal-head">
              <h3 class="qr-acc-modal-title">Reset Verse Spin?</h3>
              <button type="button" id="verse-rst-x" class="qr-acc-close-x" aria-label="Close">&times;</button>
            </div>
            <p class="modal-sub" style="margin-bottom:18px;">This will clear the current selected order list and assigned verses so all registered code letters return to the spinner. Your presentation timer will be kept.</p>
            <div style="display:flex; justify-content:flex-end; gap:10px;">
              <button type="button" id="verse-rst-cancel" class="btn btn-outline btn-sm">Cancel</button>
              <button type="button" id="verse-rst-confirm" class="btn btn-danger btn-sm">Confirm Reset</button>
            </div>
          </div>
        `;
        document.body.appendChild(modal);
        const closeM = () => { if (modal.isConnected) modal.remove(); };
        modal.addEventListener('click', (e) => { if (e.target === modal) closeM(); });
        modal.querySelector('#verse-rst-x')?.addEventListener('click', closeM);
        modal.querySelector('#verse-rst-cancel')?.addEventListener('click', closeM);
        modal.querySelector('#verse-rst-confirm')?.addEventListener('click', async () => {
          const btn = modal.querySelector('#verse-rst-confirm');
          if (btn) btn.disabled = true;
          try {
            verseData = await fb.resetVerseEntries();
            draftVerses.clear();
            draftTimers.clear();
            wheelRotationDeg = 0;
            closeM();
            toast('Verse spinner and list reset.', 'info');
            render();
          } catch (err) {
            toast(err.message, 'error');
            if (btn) btn.disabled = false;
          }
        });
      };

      const render = () => {
        const remaining = getRemainingLetters();
        const entries = verseData.entries || [];

        main.innerHTML = `
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span>Verse &mdash; Code Letter Spinner</span>
                  <span class="badge badge-indigo">Admin Control</span>
                </h2>
                <p class="modal-sub">Spin to pick one code letter at a time. Each selected team joins the list below in order (Sl. No. 1, 2, 3...) where you can add their verse and present it fullscreen with a timer.</p>
              </div>
              <span class="badge ${remaining.length > 0 ? 'badge-amber' : 'badge-green'}">${remaining.length} / ${allAssignedLetters.length} Remaining</span>
            </div>

            <!-- Global Presentation Timer -->
            <div class="verse-timer-bar">
              <label class="verse-timer-label" for="verse-global-timer-inp">
                <span>Presentation Timer (seconds):</span>
                <input type="number" id="verse-global-timer-inp" class="inline-input" min="5" max="600" value="${verseData.timerSeconds || 120}" />
              </label>
              <button type="button" id="verse-save-global-timer-btn" class="btn btn-outline btn-sm spin-icon-btn">
                ${FR_ICON_SAVE}<span>Save Timer</span>
              </button>
            </div>

            <!-- Code Letter Wheel Stage -->
            <div class="verse-wheel-stage">
              ${allAssignedLetters.length === 0 ? `
                <div class="verse-empty-wheel-box">
                  <p style="margin:0 0 6px; font-weight:800; color:#1e1b4b;">No Code Letters Assigned Yet</p>
                  <p class="muted-text" style="margin:0; font-size:0.86rem;">Assign code letters (A&ndash;F) to teams in the <strong>Registration</strong> menu first, then return here to spin.</p>
                </div>
              ` : remaining.length === 0 ? `
                <div class="verse-empty-wheel-box is-done">
                  <p style="margin:0 0 6px; font-weight:800; color:#065f46;">All ${allAssignedLetters.length} Code Letters Selected!</p>
                  <p class="muted-text" style="margin:0; font-size:0.86rem;">Add verses and click <strong>Present</strong> in the list below, or reset to spin again.</p>
                </div>
              ` : `
                <div class="verse-wheel-wrap">
                  <div id="verse-spin-pointer" class="spin-pointer" aria-hidden="true">
                    <svg viewBox="0 0 54 62" width="46" height="52">
                      <defs>
                        <linearGradient id="versePtrGold" x1="0" y1="0" x2="1" y2="1">
                          <stop offset="0%" stop-color="#fef9c3"/><stop offset="45%" stop-color="#f59e0b"/><stop offset="100%" stop-color="#92400e"/>
                        </linearGradient>
                        <linearGradient id="versePtrRuby" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stop-color="#fb7185"/><stop offset="55%" stop-color="#e11d48"/><stop offset="100%" stop-color="#881337"/>
                        </linearGradient>
                      </defs>
                      <path d="M27 59 L6 16 Q27 -1 48 16 Z" fill="url(#versePtrGold)" stroke="#fffbeb" stroke-width="2.6" stroke-linejoin="round"/>
                      <path d="M27 50 L12 19 Q27 7 42 19 Z" fill="url(#versePtrRuby)"/>
                      <circle cx="27" cy="18" r="8" fill="#1e1b4b" stroke="#fde047" stroke-width="2.5"/>
                      <circle cx="27" cy="18" r="3.4" fill="#fef08a"/>
                    </svg>
                  </div>
                  <div class="verse-canvas-box">
                    <canvas id="verse-wheel-canvas"></canvas>
                  </div>
                </div>
                <div id="verse-spin-status" class="verse-spin-status">Ready &bull; ${remaining.map((l) => `<strong>${l}</strong>`).join(' &bull; ')}</div>
              `}

              <div class="verse-wheel-cta-row">
                <button type="button" id="verse-spin-btn" class="btn btn-primary verse-spin-btn" ${remaining.length === 0 || isSpinning ? 'disabled' : ''}>
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3v9l5 3"/></svg>
                  <span>${isSpinning ? 'Spinning...' : 'Spin Code Letter'}</span>
                </button>
                ${entries.length > 0 ? `
                  <button type="button" id="verse-reset-btn" class="btn btn-outline btn-sm spin-icon-btn verse-reset-stage-btn" ${isSpinning ? 'disabled' : ''}>
                    ${TH_ICON_RESET}<span>Reset Spin</span>
                  </button>
                ` : ''}
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Selected Order (${entries.length})</h2>
                <p class="modal-sub">Preset verses <strong>1&ndash;6</strong> are linked secretly by spin position (hidden here). Use <strong>Save</strong>, <strong>Publish</strong> (to show to that user), and <strong>Present</strong> (to reveal the verse fullscreen with timer).</p>
              </div>
            </div>

            ${entries.length === 0 ? `
              <div class="muted-text" style="padding:18px; text-align:center; background:#f8fafc; border-radius:12px; border:1px dashed #cbd5e1;">
                No teams selected yet. Click <strong>Spin Code Letter</strong> above to select Sl. No. 1.
              </div>
            ` : `
              <div class="verse-entries-list">
                ${entries.map((entry) => {
                  const curTimer = draftTimers.has(entry.codeLetter) ? draftTimers.get(entry.codeLetter) : (entry.timerSeconds || verseData.timerSeconds || 120);
                  const teamLabel = entry.teammateName ? `${entry.name} & ${entry.teammateName}` : entry.name;
                  const resolvedVerse = (entry.verse || verseData.presetVerses?.[String(entry.slNo)] || '').trim();
                  const isPublished = Boolean(entry.published && resolvedVerse);
                  return `
                    <div class="verse-entry-card ${isPublished ? 'is-published' : ''}" data-verse-card="${escapeHtml(entry.codeLetter)}">
                      <div class="verse-entry-head">
                        <div class="verse-entry-id-block">
                          <span class="verse-sl-badge">Sl. ${entry.slNo}</span>
                          <span class="verse-code-badge">${escapeHtml(entry.codeLetter)}</span>
                          <div>
                            <div class="verse-entry-team">${escapeHtml(teamLabel || 'Unnamed Team')}</div>
                            <div class="verse-entry-sub">
                              User ID: <strong>${escapeHtml(entry.registerId || 'Unassigned')}</strong>
                              ${entry.college ? ` &bull; ${escapeHtml(entry.college)}` : ''}
                            </div>
                          </div>
                        </div>
                        <span class="badge ${isPublished ? 'badge-green' : 'badge-amber'}">${isPublished ? 'Published' : 'Hidden'}</span>
                      </div>

                      <div class="verse-entry-actions">
                        <label class="qr-timer-inline">
                          <span>Timer (sec)</span>
                          <input type="number" class="inline-input" data-verse-timer="${escapeHtml(entry.codeLetter)}" min="5" max="600" value="${curTimer}" style="width:78px;" />
                        </label>
                        <div style="display:flex; gap:8px; flex-wrap:wrap;">
                          <button type="button" class="btn btn-outline btn-sm spin-icon-btn" data-verse-save="${escapeHtml(entry.codeLetter)}">
                            ${FR_ICON_SAVE}<span>Save</span>
                          </button>
                          <button type="button" class="btn ${isPublished ? 'btn-danger' : 'btn-success'} btn-sm spin-icon-btn" data-verse-publish="${escapeHtml(entry.codeLetter)}" data-verse-next-pub="${isPublished ? '0' : '1'}">
                            <span>${isPublished ? 'Unpublish' : 'Publish'}</span>
                          </button>
                          <button type="button" class="btn btn-primary btn-sm spin-icon-btn" data-verse-present="${escapeHtml(entry.codeLetter)}">
                            ${FR_ICON_PRESENT}<span>Present</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            `}
          </div>
        `;

        // Draw wheel canvas
        const canvas = $('verse-wheel-canvas');
        if (canvas && remaining.length > 0) {
          requestAnimationFrame(() => drawCodeLetterWheelCanvas(canvas, remaining, wheelRotationDeg, ''));
        }

        // Save global timer
        $('verse-save-global-timer-btn')?.addEventListener('click', async () => {
          syncDraftsFromDom();
          const inp = $('verse-global-timer-inp');
          const sec = Math.max(5, Math.min(600, Math.round(Number(inp?.value) || 120)));
          const btn = $('verse-save-global-timer-btn');
          if (btn) btn.disabled = true;
          try {
            const saved = await fb.saveVerseTimer(sec);
            verseData.timerSeconds = saved;
            if (inp) inp.value = String(saved);
            toast(`Default Verse presentation timer set to ${saved}s.`, 'success');
          } catch (err) {
            toast(err.message, 'error');
          } finally {
            if (btn) btn.disabled = false;
          }
        });

        // Reset Spin
        $('verse-reset-btn')?.addEventListener('click', openResetConfirm);

        // Spin Code Letter (5s for 2+, 2s for 1 remaining)
        $('verse-spin-btn')?.addEventListener('click', () => {
          if (isSpinning) return;
          const pool = getRemainingLetters();
          if (pool.length === 0) return;
          syncDraftsFromDom();
          isSpinning = true;
          const spinBtn = $('verse-spin-btn');
          const resetBtn = $('verse-reset-btn');
          const statusEl = $('verse-spin-status');
          const ptrEl = $('verse-spin-pointer');
          if (spinBtn) { spinBtn.disabled = true; spinBtn.querySelector('span').textContent = 'Spinning...'; }
          if (resetBtn) resetBtn.disabled = true;

          const n = pool.length;
          const sliceDeg = 360 / n;
          const chosenIdx = Math.floor(Math.random() * n);
          const chosenLetter = pool[chosenIdx];
          const midAngle = chosenIdx * sliceDeg + sliceDeg / 2;
          const targetMod = ((360 - midAngle) % 360 + 360) % 360;
          const extraTurns = n === 1 ? 3 : 8;
          const targetDeg = extraTurns * 360 + targetMod;

          const fastMs = n === 1 ? 900 : 2800;
          const slowMs = n === 1 ? 1100 : 2200;
          const totalMs = fastMs + slowMs;
          const startAt = performance.now();
          let lastSliceIdx = -1;

          const frame = (now) => {
            const c = $('verse-wheel-canvas');
            if (!c || !c.isConnected) {
              verseSpinRaf = null;
              isSpinning = false;
              return;
            }
            const elapsed = now - startAt;
            if (elapsed >= totalMs) {
              wheelRotationDeg = targetDeg;
              drawCodeLetterWheelCanvas(c, pool, targetDeg, chosenLetter);
              verseSpinRaf = null;
              const u = letterMap.get(chosenLetter);
              const payload = {
                codeLetter: chosenLetter,
                userId: u?.id || '',
                registerId: u?.registerId || '',
                name: u?.name || '',
                teammateName: u?.teammate?.name || '',
                college: u?.college || u?.teammate?.college || '',
                verse: '',
                timerSeconds: verseData.timerSeconds || 120
              };
              fb.addVerseSpinEntry(payload)
                .then((updated) => {
                  verseData = updated;
                  const added = updated.entries.find((x) => x.codeLetter === chosenLetter);
                  if (added) {
                    draftVerses.set(chosenLetter, added.verse || '');
                    draftTimers.set(chosenLetter, added.timerSeconds || updated.timerSeconds || 120);
                    showWinnerBannerPopup(added);
                  }
                  wheelRotationDeg = 0;
                  isSpinning = false;
                  render();
                })
                .catch((err) => {
                  toast(err.message, 'error');
                  isSpinning = false;
                  render();
                });
              return;
            }

            const progress = evalSpinProgress(elapsed, fastMs, slowMs);
            const curDeg = targetDeg * progress;
            drawCodeLetterWheelCanvas(c, pool, curDeg, '');

            const ptrAngle = ((360 - (curDeg % 360)) % 360 + 360) % 360;
            const idxUnder = Math.floor(ptrAngle / sliceDeg) % n;
            if (idxUnder !== lastSliceIdx) {
              lastSliceIdx = idxUnder;
              if (ptrEl) {
                ptrEl.classList.remove('is-ticking');
                void ptrEl.offsetWidth;
                ptrEl.classList.add('is-ticking');
              }
            }
            if (statusEl) {
              statusEl.textContent = elapsed < fastMs
                ? `Spinning fast... (${((totalMs - elapsed) / 1000).toFixed(1)}s)`
                : `Slowing down... (${((totalMs - elapsed) / 1000).toFixed(1)}s)`;
            }
            verseSpinRaf = requestAnimationFrame(frame);
          };

          verseSpinRaf = requestAnimationFrame(frame);
        });

        // Auto-detect text direction while typing verse
        main.querySelectorAll('[data-verse-input]').forEach((ta) => {
          ta.addEventListener('input', () => {
            ta.setAttribute('dir', detectThanafusDir(ta.value || 'ا', 'auto'));
            draftVerses.set(ta.getAttribute('data-verse-input'), ta.value);
          });
        });

        // Helper to resolve assigned hidden verse without showing it in the Admin row
        const resolveEntryVerse = (code) => {
          const baseEntry = (verseData.entries || []).find((e) => e.codeLetter === code);
          if (!baseEntry) return '';
          const draftVal = (draftVerses.get(code) || '').trim();
          const entryVal = (baseEntry.verse || '').trim();
          const presetVal = (verseData.presetVerses?.[String(baseEntry.slNo)] || '').trim();
          return draftVal || entryVal || presetVal;
        };

        // Save row timer & hidden verse (keeps current published status)
        main.querySelectorAll('[data-verse-save]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            syncDraftsFromDom();
            const code = btn.getAttribute('data-verse-save');
            const vText = resolveEntryVerse(code);
            const tSec = draftTimers.get(code) ?? verseData.timerSeconds ?? 120;
            btn.disabled = true;
            try {
              verseData = await fb.saveVerseEntryText(code, vText, tSec);
              toast(`Saved Code ${code} (timer: ${tSec}s).`, 'success');
              render();
            } catch (err) {
              toast(err.message, 'error');
              btn.disabled = false;
            }
          });
        });

        // Publish / Unpublish verse to the assigned user's Verse menu
        main.querySelectorAll('[data-verse-publish]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            syncDraftsFromDom();
            const code = btn.getAttribute('data-verse-publish');
            const nextPub = btn.getAttribute('data-verse-next-pub') === '1';
            const vText = resolveEntryVerse(code);
            const tSec = draftTimers.get(code) ?? verseData.timerSeconds ?? 120;
            if (nextPub && !vText) {
              toast('No preset verse assigned for this position yet.', 'warning');
              return;
            }
            btn.disabled = true;
            try {
              verseData = await fb.saveVerseEntryText(code, vText, tSec, nextPub);
              toast(
                nextPub
                  ? `Code ${code} verse published! User can now see it live.`
                  : `Code ${code} verse hidden from user.`,
                nextPub ? 'success' : 'info'
              );
              render();
            } catch (err) {
              toast(err.message, 'error');
              btn.disabled = false;
            }
          });
        });

        // Present fullscreen for a specific code letter
        main.querySelectorAll('[data-verse-present]').forEach((btn) => {
          btn.addEventListener('click', () => {
            syncDraftsFromDom();
            const code = btn.getAttribute('data-verse-present');
            const baseEntry = (verseData.entries || []).find((e) => e.codeLetter === code);
            if (!baseEntry) return;
            const liveVerse = resolveEntryVerse(code);
            const liveTimer = draftTimers.has(code) ? draftTimers.get(code) : baseEntry.timerSeconds;
            openVersePresentationOverlay(
              { ...baseEntry, verse: liveVerse, timerSeconds: liveTimer },
              verseData.timerSeconds || 120,
              false
            );
          });
        });
      };

      render();
    } catch (err) {
      main.innerHTML = `<div class="card"><p class="muted-text">Error loading Verse: ${escapeHtml(err.message)}</p></div>`;
    }
  }

  async function renderUserVersePage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading your verse...</div>`;
    const myUserId = state.user?.id || '';

    verseUnsub = fb.subscribeVerseData(
      (docData) => {
        const mine = (docData.entries || []).find((e) => e.userId && e.userId === myUserId);
        if (!mine) {
          main.innerHTML = `
            <div class="card qr-user-wait-card">
              <div class="qr-user-status-chip is-waiting">Waiting for Selection</div>
              <h2 class="card-title" style="margin-top:12px;">Verse</h2>
              <p class="modal-sub" style="max-width:500px; margin:8px auto 0;">
                Your code letter has not been selected in the Verse spinner yet. Once the Admin selects your code letter and adds your verse, it will appear here automatically.
              </p>
            </div>
          `;
          return;
        }

        const teamLabel = mine.teammateName ? `${mine.name} & ${mine.teammateName}` : mine.name;
        const hasVerse = Boolean(mine.published && (mine.verse || '').trim());

        if (!hasVerse) {
          main.innerHTML = `
            <div class="card qr-user-wait-card is-granted">
              <div class="qr-user-code-badge">${escapeHtml(mine.codeLetter)}</div>
              <div class="qr-user-status-chip is-ready">Sl. No. ${mine.slNo} Selected</div>
              <h2 class="card-title" style="margin-top:12px;">${escapeHtml(teamLabel || 'Your Team')}</h2>
              <div class="muted-text" style="font-size:0.86rem; margin-top:2px;">User ID: <strong>${escapeHtml(mine.registerId || 'Unassigned')}</strong></div>
              <p class="modal-sub" style="max-width:500px; margin:12px auto 0;">
                Your code letter has been selected! Waiting for the Admin to publish your verse...
              </p>
            </div>
          `;
          return;
        }

        const vDir = detectThanafusDir(mine.verse, 'auto');
        const vLang = detectThanafusLangClass(mine.verse);
        main.innerHTML = `
          <div class="card verse-user-card">
            <div class="verse-user-head">
              <div class="verse-entry-id-block">
                <span class="verse-sl-badge">Sl. ${mine.slNo}</span>
                <span class="verse-code-badge">${escapeHtml(mine.codeLetter)}</span>
                <div>
                  <div class="verse-entry-team">${escapeHtml(teamLabel || 'Your Team')}</div>
                  <div class="verse-entry-sub">User ID: <strong>${escapeHtml(mine.registerId || 'Unassigned')}</strong></div>
                </div>
              </div>
              <button type="button" id="verse-user-fs-btn" class="btn btn-primary btn-sm spin-icon-btn">
                ${FR_ICON_PRESENT}<span>Fullscreen</span>
              </button>
            </div>

            <div class="verse-user-display-box">
              <div class="verse-frame-kicker">
                <span class="verse-ornament" aria-hidden="true">&#10022;</span>
                <span>Assigned Verse</span>
                <span class="verse-ornament" aria-hidden="true">&#10022;</span>
              </div>
              <div class="verse-user-text ${vLang}" dir="${vDir}">${escapeHtml(mine.verse).replace(/\n/g, '<br/>')}</div>
            </div>
          </div>
        `;

        $('verse-user-fs-btn')?.addEventListener('click', () => {
          openVersePresentationOverlay(mine, docData.timerSeconds || 120, true);
        });
      },
      (err) => {
        main.innerHTML = `<div class="card"><p class="muted-text">${escapeHtml(err?.message || 'Unable to load Verse.')}</p></div>`;
      }
    );
  }

  init();
})();
