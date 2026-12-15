import { isFirebaseConfigured, isCloudinaryConfigured } from './firebase-config.js';
import * as fb from './firebase-service.js';

(() => {
  'use strict';

  const SESSION_STORAGE_KEY = 'al_bayan_firebase_session_v1';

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
    adminQuizData: null,
    editingQuestionId: null,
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

  function toast(msg, type = 'info') {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3800);
  }

  function saveLocalSession(role, user) {
    localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({
        role,
        userId: user?.id || null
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

  window.openImageLightbox = function (src, title) {
    $('image-modal-title').textContent = title || 'Image Preview';
    $('image-modal-src').src = src;
    openModal('image-modal');
  };

  // ==================== INITIALIZATION ====================
  async function init() {
    if (!isFirebaseConfigured()) {
      $('firebase-setup-banner').classList.remove('hidden');
      showLoginScreen();
      return;
    }

    if (!isCloudinaryConfigured()) {
      $('firebase-setup-banner').innerHTML =
        '<strong>Free File Storage Setup Required:</strong> Create a free Cloudinary account (no card needed) and paste your <code>cloudName</code> &amp; unsigned <code>uploadPreset</code> in <code>public/firebase-config.js</code> (see <code>FIREBASE_VERCEL_SETUP.md</code>) so profile pics, payment screenshots, and videos can upload.';
      $('firebase-setup-banner').classList.remove('hidden');
    }

    try {
      fb.ensureFirebaseReady();
      const saved = readLocalSession();
      if (saved?.role === 'admin') {
        state.authenticated = true;
        state.role = 'admin';
        state.user = { name: 'admin', registerId: 'albayan' };
        showAppShell();
        return;
      }

      if (saved?.role === 'user' && saved.userId) {
        const user = await fb.fetchUserProfile(saved.userId);
        if (user && user.registerId && user.password) {
          state.authenticated = true;
          state.role = 'user';
          state.user = user;
          showAppShell();
          return;
        }
        clearLocalSession();
      }

      showLoginScreen();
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
    $('login-view').classList.remove('hidden');
  }

  function showAppShell() {
    $('login-view').classList.add('hidden');
    $('app-view').classList.remove('hidden');
    renderTopbarProfile();
    renderNavMenu();
    navigateTo('home');
  }

  // ==================== LOGIN & REGISTRATION ====================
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
      saveLocalSession(data.role, data.user);
      $('login-form').reset();
      toast('Welcome back!', 'success');
      showAppShell();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Login';
    }
  });

  $('open-register-btn').addEventListener('click', () => {
    $('register-form').reset();
    $('reg-profile-preview').classList.add('hidden');
    $('reg-payment-preview').classList.add('hidden');
    $('reg-profile-label').textContent = 'Choose Profile Photo';
    $('reg-payment-label').textContent = 'Upload Payment Screenshot';
    openModal('register-modal');
  });

  function bindImagePreview(inputId, previewId, labelId) {
    $(inputId).addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      const img = $(previewId);
      img.src = url;
      img.classList.remove('hidden');
      $(labelId).textContent = file.name;
    });
  }

  bindImagePreview('reg-profile-pic', 'reg-profile-preview', 'reg-profile-label');
  bindImagePreview('reg-payment-pic', 'reg-payment-preview', 'reg-payment-label');

  $('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('reg-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Uploading & Submitting...';
    try {
      const message = await fb.registerParticipant({
        name: $('reg-name').value.trim(),
        place: $('reg-place').value.trim(),
        whatsapp: $('reg-whatsapp').value.trim(),
        profileFile: $('reg-profile-pic').files?.[0],
        paymentFile: $('reg-payment-pic').files?.[0]
      });
      closeModal('register-modal');
      toast(message, 'success');
      alert(message);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit Registration';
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
      container.innerHTML = `
        ${avatar}
        <div class="profile-meta">
          <span class="profile-name">${escapeHtml(state.user.name)}</span>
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
          { id: 'quiz', label: 'Quiz' }
        ]
      : [
          { id: 'home', label: 'Home' },
          { id: 'video', label: 'Video' },
          { id: 'quiz', label: 'Quiz' }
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
    state.activePage = page;
    renderNavMenu();
    if (page === 'home') renderHomePage();
    else if (page === 'users' && state.role === 'admin') renderAdminUsersPage();
    else if (page === 'video') {
      if (state.role === 'admin') renderAdminVideoPage();
      else renderUserVideoPage();
    } else if (page === 'quiz') {
      if (state.role === 'admin') renderAdminQuizPage();
      else renderUserQuizPage();
    }
  }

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
              <div class="stat-label">Registered Users</div>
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
                Manage participant registrations, verify payment screenshots, assign Register IDs &amp; Passwords, review uploaded Qur'an recitation videos, and configure &amp; grade the timed quiz.
              </p>
              <div style="display:flex; flex-wrap:wrap; gap:10px;">
                <button type="button" class="btn btn-primary" data-jump="users">Manage Users</button>
                <button type="button" class="btn btn-outline" data-jump="video">Review Videos</button>
                <button type="button" class="btn btn-outline" data-jump="quiz">Manage Quiz &amp; Scores</button>
              </div>
            </div>
            <div class="card">
              <h2 class="card-title" style="margin-bottom:14px;">Official Program Poster</h2>
              <img src="/assets/poster.jpg" alt="Al-Bayan Qur'an Premio Poster" class="poster-img" />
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
                <span class="badge badge-indigo">Participant</span>
              </div>
              <p class="subtitle" style="margin-bottom:18px;">
                Use the menu in the top-right corner to upload your Qira'at &amp; Tajweed selection round video before the deadline and attend the online quiz during the scheduled window.
              </p>
              <div style="display:flex; flex-wrap:wrap; gap:10px;">
                <button type="button" class="btn btn-primary" data-jump="video">Go to Video Upload</button>
                <button type="button" class="btn btn-outline" data-jump="quiz">Go to Quiz</button>
              </div>
            </div>
            <div class="card">
              <h2 class="card-title" style="margin-bottom:14px;">Program Guidelines</h2>
              <img src="/assets/poster.jpg" alt="Al-Bayan Qur'an Premio Poster" class="poster-img" />
            </div>
          </div>
        `;
      }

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
      state.adminUsers = await fb.getAllUsers();
      drawAdminUsers('');
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  function drawAdminUsers(searchQuery) {
    const main = $('main-content');
    const q = searchQuery.trim().toLowerCase();
    const filtered = state.adminUsers.filter(u =>
      !q ||
      (u.name || '').toLowerCase().includes(q) ||
      (u.place || '').toLowerCase().includes(q) ||
      (u.whatsapp || '').toLowerCase().includes(q) ||
      (u.registerId || '').toLowerCase().includes(q)
    );

    main.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Registered Users (${state.adminUsers.length})</h2>
            <p class="modal-sub">Verify payment screenshots, edit profiles, add users manually, and assign Register ID &amp; Password.</p>
          </div>
          <button type="button" id="add-user-btn" class="btn btn-primary">+ Add User Manually</button>
        </div>

        <div class="toolbar">
          <input type="text" id="user-search-input" class="search-input" placeholder="Search by name, place, WhatsApp, or Register ID..." value="${escapeHtml(searchQuery)}" />
        </div>

        <div class="users-list">
          ${filtered.length === 0 ? `<p class="muted-text">No users found.</p>` : filtered.map(u => {
            const digits = (u.whatsapp || '').replace(/[^\d]/g, '');
            const waText = encodeURIComponent(`Assalamu Alaikum ${u.name},\nYour Al-Bayan Qur'an Premio credentials:\nRegister ID: ${u.registerId}\nPassword: ${u.password}`);
            const waLink = digits ? `https://wa.me/${digits}?text=${waText}` : '#';
            const hasCreds = Boolean(u.registerId && u.password);

            return `
              <div class="user-row-card" data-user-id="${escapeHtml(u.id)}">
                <div class="user-row-pics">
                  ${u.profilePic
                    ? `<img src="${escapeHtml(u.profilePic)}" alt="Profile" class="user-avatar-lg" onclick="openImageLightbox('${escapeHtml(u.profilePic)}', '${escapeHtml(u.name)} — Profile Photo')" style="cursor:pointer;" />`
                    : `<div class="user-avatar-lg" style="display:flex;align-items:center;justify-content:center;font-weight:800;color:#28258a;">${escapeHtml((u.name || 'U')[0].toUpperCase())}</div>`}
                  ${u.paymentScreenshot
                    ? `<img src="${escapeHtml(u.paymentScreenshot)}" alt="Payment Screenshot" class="payment-thumb" title="Click to enlarge payment screenshot" onclick="openImageLightbox('${escapeHtml(u.paymentScreenshot)}', '${escapeHtml(u.name)} — Payment Screenshot')" />`
                    : `<div class="payment-thumb" style="display:flex;align-items:center;justify-content:center;font-size:0.7rem;color:#64748b;text-align:center;padding:4px;">No Payment</div>`}
                </div>

                <div class="user-row-info">
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <h3>${escapeHtml(u.name)}</h3>
                    <span class="badge ${hasCreds ? 'badge-green' : 'badge-amber'}">${hasCreds ? 'Active' : 'Pending ID'}</span>
                  </div>
                  <div class="user-meta-line">
                    <span><strong>Place:</strong> ${escapeHtml(u.place)}</span>
                    <span><strong>WhatsApp:</strong> ${escapeHtml(u.whatsapp)}</span>
                  </div>
                  <form class="cred-inline-form" data-cred-form="${escapeHtml(u.id)}">
                    <input type="text" class="inline-input" name="registerId" placeholder="Register ID" value="${escapeHtml(u.registerId || '')}" />
                    <input type="text" class="inline-input" name="password" placeholder="Password" value="${escapeHtml(u.password || '')}" />
                    <button type="submit" class="btn btn-primary btn-sm">Save ID &amp; Pass</button>
                    ${hasCreds && digits ? `<a href="${waLink}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-sm">Send WhatsApp</a>` : ''}
                  </form>
                </div>

                <div class="user-row-actions">
                  <button type="button" class="btn btn-outline btn-sm" data-edit-user="${escapeHtml(u.id)}">Edit Details</button>
                  <button type="button" class="btn btn-danger btn-sm" data-delete-user="${escapeHtml(u.id)}">Delete</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    $('add-user-btn').addEventListener('click', () => openUserModal(null));

    const searchInput = $('user-search-input');
    searchInput.addEventListener('input', (e) => {
      const pos = e.target.selectionStart;
      drawAdminUsers(e.target.value);
      const nextInput = $('user-search-input');
      nextInput.focus();
      nextInput.setSelectionRange(pos, pos);
    });

    main.querySelectorAll('[data-cred-form]').forEach(form => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const uid = form.getAttribute('data-cred-form');
        const registerId = form.elements.registerId.value.trim();
        const password = form.elements.password.value.trim();
        try {
          const updated = await fb.updateUserByAdmin(uid, { registerId, password });
          const idx = state.adminUsers.findIndex(x => x.id === uid);
          if (idx > -1) state.adminUsers[idx] = updated;
          toast('Credentials updated!', 'success');
          drawAdminUsers($('user-search-input').value);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    main.querySelectorAll('[data-edit-user]').forEach(btn => {
      btn.addEventListener('click', () => {
        const u = state.adminUsers.find(x => x.id === btn.getAttribute('data-edit-user'));
        if (u) openUserModal(u);
      });
    });

    main.querySelectorAll('[data-delete-user]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uid = btn.getAttribute('data-delete-user');
        if (!confirm('Delete this user and all their uploads/quiz data?')) return;
        try {
          await fb.deleteUserByAdmin(uid);
          state.adminUsers = state.adminUsers.filter(x => x.id !== uid);
          toast('User deleted.', 'info');
          drawAdminUsers($('user-search-input').value);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  function openUserModal(user) {
    $('user-modal-form').reset();
    $('um-id').value = user ? user.id : '';
    $('user-modal-title').textContent = user ? `Edit User — ${user.name}` : 'Add New User Manually';
    $('um-name').value = user ? user.name : '';
    $('um-place').value = user ? user.place : '';
    $('um-whatsapp').value = user ? user.whatsapp : '';
    $('um-regid').value = user ? (user.registerId || '') : '';
    $('um-password').value = user ? (user.password || '') : '';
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
      registerId: $('um-regid').value.trim(),
      password: $('um-password').value.trim(),
      profileFile: $('um-profile-pic').files[0] || null,
      paymentFile: $('um-payment-pic').files[0] || null
    };

    try {
      if (id) {
        await fb.updateUserByAdmin(id, fields);
        toast('User updated successfully.', 'success');
      } else {
        await fb.createUserByAdmin(fields);
        toast('User added successfully.', 'success');
      }
      closeModal('user-modal');
      renderAdminUsersPage();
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
            <span class="badge ${isClosed ? 'badge-red' : 'badge-green'}">
              ${data.videoDeadline ? (isClosed ? 'Deadline Passed' : 'Accepting Uploads') : 'No Deadline Set'}
            </span>
          </div>
          <form id="video-deadline-form" style="display:flex; flex-wrap:wrap; gap:12px; align-items:flex-end;">
            <div class="form-group" style="margin-bottom:0; min-width:260px; flex:1;">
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
          toast('Video deadline saved!', 'success');
          renderAdminVideoPage();
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      $('clear-video-deadline-btn').addEventListener('click', async () => {
        await fb.setVideoDeadline('');
        toast('Video deadline cleared.', 'info');
        renderAdminVideoPage();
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

  // ==================== ADMIN: QUIZ PAGE ====================
  async function renderAdminQuizPage() {
    const main = $('main-content');
    main.innerHTML = `<div class="card">Loading quiz setup and scores...</div>`;
    try {
      state.adminQuizData = await fb.getAdminQuizData();
      drawAdminQuizPage();
    } catch (err) {
      main.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  function drawAdminQuizPage() {
    const main = $('main-content');
    const { quiz, submissions } = state.adminQuizData;
    const questions = quiz.questions || [];

    main.innerHTML = `
      <!-- 1. Quiz Schedule & Instructions -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Quiz Schedule &amp; Instructions</h2>
            <p class="modal-sub">Participants can attend the quiz only once between the starting and ending date &amp; time.</p>
          </div>
          <span class="badge badge-indigo">Max Score: ${quiz.maxScore} pts</span>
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
          <button type="submit" class="btn btn-primary">Save Instructions &amp; Schedule</button>
        </form>
      </div>

      <!-- 2. Question Builder -->
      <div class="card">
        <div class="card-header">
          <h2 class="card-title" id="qb-heading">${state.editingQuestionId ? 'Edit Question' : 'Add Quiz Question'}</h2>
          ${state.editingQuestionId ? `<button type="button" id="qb-cancel-edit" class="btn btn-ghost btn-sm">Cancel Edit</button>` : ''}
        </div>
        <form id="question-builder-form">
          <div class="form-grid">
            <div class="form-group">
              <label for="qb-type">Question Type</label>
              <select id="qb-type">
                <option value="optional">Optional (Multiple Choice)</option>
                <option value="descriptive">Descriptive (Written Answer)</option>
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
            <button type="submit" class="btn btn-primary">${state.editingQuestionId ? 'Update Question' : 'Add Question'}</button>
          </div>
        </form>

        <hr style="border:none; border-top:1px solid var(--slate-200); margin:24px 0;" />

        <h3 style="margin:0 0 14px; color:var(--indigo-950);">Questions List (${questions.length})</h3>
        ${questions.length === 0 ? `<p class="muted-text">No questions added yet.</p>` : questions.map((q, idx) => `
          <div class="question-card-admin">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap;">
              <div>
                <span class="badge badge-indigo">Q${idx + 1}</span>
                <span class="badge ${q.type === 'optional' ? 'badge-green' : 'badge-amber'}">${q.type === 'optional' ? 'Optional' : 'Descriptive'}</span>
                <span class="badge badge-indigo">${q.points} Mark(s) &bull; ${q.timeLimit}s</span>
                ${q.required ? `<span class="badge badge-red">Required</span>` : ''}
                <p style="margin:10px 0 4px; font-weight:700; color:var(--slate-900);">${escapeHtml(q.text)}</p>
              </div>
              <div style="display:flex; gap:8px;">
                <button type="button" class="btn btn-outline btn-sm" data-edit-q="${escapeHtml(q.id)}">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-del-q="${escapeHtml(q.id)}">Delete</button>
              </div>
            </div>
            ${q.type === 'optional' ? `
              <ul class="option-list-preview">
                ${(q.options || []).map((opt, oi) => `
                  <li class="${oi === q.correctOptionIndex ? 'correct-opt' : ''}">
                    ${oi === q.correctOptionIndex ? '&#10003; ' : ''}${escapeHtml(opt)}
                  </li>
                `).join('')}
              </ul>
            ` : ''}
          </div>
        `).join('')}
      </div>

      <!-- 3. Participant Scores & Grading (Same Quiz Page) -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Participant Scores (${submissions.length})</h2>
            <p class="modal-sub">Click a participant's name to view their answers, grade descriptive questions, and publish their total score.</p>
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
              ${submissions.length === 0 ? `<tr><td colspan="5" class="muted-text">No quiz submissions yet.</td></tr>` : submissions.map(sub => `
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
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('quiz-config-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await fb.saveQuizConfig({
          instructions: $('qc-instructions').value,
          startTime: fromLocalInputValue($('qc-start').value),
          endTime: fromLocalInputValue($('qc-end').value)
        });
        toast('Quiz instructions & schedule saved!', 'success');
        renderAdminQuizPage();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    initQuestionBuilder(questions);

    main.querySelectorAll('[data-edit-q]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.editingQuestionId = btn.getAttribute('data-edit-q');
        drawAdminQuizPage();
        $('question-builder-form').scrollIntoView({ behavior: 'smooth' });
      });
    });

    main.querySelectorAll('[data-del-q]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this question?')) return;
        await fb.deleteQuizQuestion(btn.getAttribute('data-del-q'));
        toast('Question deleted.', 'info');
        renderAdminQuizPage();
      });
    });

    main.querySelectorAll('[data-grade-sub]').forEach(btn => {
      btn.addEventListener('click', () => {
        const sub = submissions.find(s => s.id === btn.getAttribute('data-grade-sub'));
        if (sub) openGradeModal(sub);
      });
    });

    main.querySelectorAll('[data-toggle-pub]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-toggle-pub');
        const published = btn.getAttribute('data-pub-val') === 'true';
        await fb.updateSubmissionGrade(id, { published });
        toast(published ? 'Result published to participant!' : 'Result unpublished.', 'success');
        renderAdminQuizPage();
      });
    });

    const pubAllBtn = $('publish-all-btn');
    if (pubAllBtn) {
      pubAllBtn.addEventListener('click', async () => {
        await fb.publishAllSubmissions(true);
        toast('All submitted scores published!', 'success');
        renderAdminQuizPage();
      });
    }
  }

  function initQuestionBuilder(questions) {
    const editingQ = state.editingQuestionId ? questions.find(q => q.id === state.editingQuestionId) : null;
    const typeSel = $('qb-type');
    const optList = $('qb-options-list');
    let builderOptions = editingQ && editingQ.type === 'optional'
      ? [...editingQ.options]
      : ['', '', '', ''];
    let correctIdx = editingQ && Number.isInteger(editingQ.correctOptionIndex) ? editingQ.correctOptionIndex : 0;

    if (editingQ) {
      typeSel.value = editingQ.type;
      $('qb-points').value = editingQ.points;
      $('qb-time').value = editingQ.timeLimit;
      $('qb-text').value = editingQ.text;
      $('qb-required').checked = Boolean(editingQ.required);
      $('qb-cancel-edit').addEventListener('click', () => {
        state.editingQuestionId = null;
        drawAdminQuizPage();
      });
    }

    function syncTypeUI() {
      const isOpt = typeSel.value === 'optional';
      $('qb-options-section').classList.toggle('hidden', !isOpt);
      $('qb-descriptive-note').classList.toggle('hidden', isOpt);
    }

    function renderOptionsRows() {
      optList.innerHTML = builderOptions.map((val, i) => `
        <div class="option-row-builder">
          <input type="radio" name="qb-correct" value="${i}" ${i === correctIdx ? 'checked' : ''} title="Tick as correct answer" />
          <input type="text" class="inline-input" data-opt-idx="${i}" placeholder="Option ${i + 1}" value="${escapeHtml(val)}" />
          ${builderOptions.length > 2 ? `<button type="button" class="btn btn-danger btn-sm" data-rm-opt="${i}">&times;</button>` : ''}
        </div>
      `).join('');

      optList.querySelectorAll('input[name="qb-correct"]').forEach(r => {
        r.addEventListener('change', () => { correctIdx = Number(r.value); });
      });
      optList.querySelectorAll('[data-opt-idx]').forEach(inp => {
        inp.addEventListener('input', () => {
          builderOptions[Number(inp.getAttribute('data-opt-idx'))] = inp.value;
        });
      });
      optList.querySelectorAll('[data-rm-opt]').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-rm-opt'));
          builderOptions.splice(idx, 1);
          if (correctIdx >= builderOptions.length) correctIdx = 0;
          renderOptionsRows();
        });
      });
    }

    typeSel.addEventListener('change', syncTypeUI);
    $('qb-add-option-btn').addEventListener('click', () => {
      builderOptions.push('');
      renderOptionsRows();
    });

    syncTypeUI();
    renderOptionsRows();

    $('question-builder-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        type: typeSel.value,
        text: $('qb-text').value.trim(),
        points: Number($('qb-points').value),
        timeLimit: Number($('qb-time').value),
        required: $('qb-required').checked,
        options: builderOptions,
        correctOptionIndex: correctIdx
      };

      try {
        await fb.saveQuizQuestion(state.editingQuestionId, payload);
        toast(state.editingQuestionId ? 'Question updated!' : 'Question added!', 'success');
        state.editingQuestionId = null;
        renderAdminQuizPage();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  function openGradeModal(sub) {
    $('grade-modal-title').textContent = `${sub.userName} (${sub.registerId})`;
    $('grade-modal-sub').textContent = `Current Total: ${sub.totalScore} / ${sub.maxScore} pts` +
      (sub.malpractice ? ` — Malpractice Flag: ${sub.malpracticeReason}` : '');

    const body = $('grade-modal-body');
    body.innerHTML = (sub.answers || []).map((ans, idx) => {
      let answerHtml = '';
      if (ans.type === 'optional') {
        const chosen = Number.isInteger(ans.selectedOptionIndex) ? ans.options[ans.selectedOptionIndex] : 'No answer';
        const correct = Number.isInteger(ans.correctOptionIndex) ? ans.options[ans.correctOptionIndex] : 'N/A';
        const isCorrect = ans.selectedOptionIndex === ans.correctOptionIndex;
        answerHtml = `
          <div><strong>Participant Answer:</strong> <span class="${isCorrect ? 'badge badge-green' : 'badge badge-red'}">${escapeHtml(chosen)}</span></div>
          <div style="margin-top:4px;"><strong>Correct Answer:</strong> ${escapeHtml(correct)}</div>
        `;
      } else {
        answerHtml = `
          <div style="margin-top:6px;">
            <strong>Participant Answer (Descriptive):</strong>
            <div class="instructions-box" style="margin-top:6px; background:#fff;">${escapeHtml(ans.textAnswer || 'No written answer')}</div>
          </div>
        `;
      }

      return `
        <div class="question-card-admin">
          <div style="display:flex; justify-content:space-between; gap:10px; align-items:center; flex-wrap:wrap;">
            <strong>Q${idx + 1}. ${escapeHtml(ans.questionText)}</strong>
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
        closeModal('grade-modal');
        toast(publishFlag ? 'Points saved & published!' : 'Points saved!', 'success');
        renderAdminQuizPage();
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    $('gm-save-btn').addEventListener('click', () => submitGrades(undefined));
    $('gm-publish-btn').addEventListener('click', () => submitGrades(true));
    openModal('grade-modal');
  }

  // ==================== USER: QUIZ PAGE & FULLSCREEN ANTI-MALPRACTICE ====================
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
                        <td>${escapeHtml(a.questionText)}</td>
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
            <div class="instructions-box" style="border-left-color:${data.malpractice ? 'var(--red-600)' : 'var(--green-600)'}; background:${data.malpractice ? 'var(--red-100)' : 'var(--green-100)'}; color:${data.malpractice ? '#7f1d1d' : '#14532d'};">
              ${data.malpractice
                ? `<strong>Quiz Auto-Submitted (Malpractice Detected):</strong> ${escapeHtml(data.malpracticeReason || 'Rule violation')}.<br/>`
                : `<strong>Quiz Submitted Successfully!</strong><br/>`}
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
            <span class="badge badge-indigo">${data.questionCount} Questions &bull; ${data.totalMaxPoints} Marks</span>
          </div>

          <h3 style="margin:0 0 10px; color:var(--indigo-950);">Quiz Instructions</h3>
          <div class="instructions-box">${escapeHtml(data.instructions || 'Follow all quiz rules.')}</div>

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
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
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
      state.submittingQuiz = false;
      quizSessionActive = true;
      state.malpracticeArmed = false;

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

  function renderActiveQuestion() {
    clearInterval(state.quizTimerHandle);
    const questions = state.quizQuestions;
    const idx = state.quizCurrentIdx;
    const q = questions[idx];
    if (!q) {
      finishAndSubmitQuiz(false, '');
      return;
    }

    $('qr-progress-text').textContent = `Question ${idx + 1} of ${questions.length}`;
    const card = $('qr-question-card');
    const saved = state.quizAnswers[q.id] || {};

    card.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:14px; flex-wrap:wrap;">
        <span class="badge badge-indigo">${q.points} Mark(s)</span>
        ${q.required ? `<span class="badge badge-red">* Required</span>` : `<span class="badge badge-amber">Optional to Answer</span>`}
      </div>
      <h2 style="margin:0 0 18px; font-size:1.25rem; line-height:1.45; color:var(--indigo-950);">
        ${idx + 1}. ${escapeHtml(q.text)}
      </h2>

      ${q.type === 'optional' ? `
        <div id="qr-options-wrap">
          ${q.options.map((opt, oi) => `
            <div class="quiz-option-choice ${saved.selectedOptionIndex === oi ? 'selected' : ''}" data-opt-choice="${oi}">
              <input type="radio" name="qr-opt" value="${oi}" ${saved.selectedOptionIndex === oi ? 'checked' : ''} style="pointer-events:none;" />
              <span>${escapeHtml(opt)}</span>
            </div>
          `).join('')}
        </div>
      ` : `
        <div class="form-group">
          <label for="qr-desc-input">Write Your Answer</label>
          <textarea id="qr-desc-input" rows="5" placeholder="Type your detailed answer here...">${escapeHtml(saved.textAnswer || '')}</textarea>
        </div>
      `}

      <div style="display:flex; justify-content:flex-end; margin-top:20px;">
        <button type="button" id="qr-next-btn" class="btn btn-primary">
          ${idx === questions.length - 1 ? 'Submit Quiz' : 'Next Question'}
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
      ta.addEventListener('input', () => {
        state.quizAnswers[q.id] = { questionId: q.id, textAnswer: ta.value };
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

  function updateQuestionTimerUI() {
    const remainingMs = Math.max(0, state.quizQuestionEndsAt - Date.now());
    const secs = Math.ceil(remainingMs / 1000);
    const pct = Math.max(0, (remainingMs / state.quizQuestionDuration) * 100);

    const badge = $('qr-timer-badge');
    const bar = $('qr-timer-bar');
    badge.textContent = `${secs}s`;
    badge.classList.toggle('urgent', secs <= 5);
    bar.style.width = `${pct}%`;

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
    state.submittingQuiz = true;
    quizSessionActive = false;
    state.malpracticeArmed = false;
    clearInterval(state.quizTimerHandle);

    const answers = state.quizQuestions.map(q => ({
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
      $('quiz-runner-overlay').classList.add('hidden');
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      renderUserQuizPage();
    }
  }

  init();
})();
