import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.3.1/firebase-app.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  query,
  where
} from 'https://www.gstatic.com/firebasejs/11.3.1/firebase-firestore.js';
import {
  firebaseConfig,
  cloudinaryConfig,
  isFirebaseConfigured,
  isCloudinaryConfigured
} from './firebase-config.js';

const DEFAULT_INSTRUCTIONS =
  '1. Read every question carefully before answering.\n' +
  '2. Each question has an individual timer. When time runs out, it will automatically move forward.\n' +
  '3. The quiz runs in fullscreen mode. Exiting fullscreen, switching tabs, minimizing, or using restricted keys will trigger an immediate malpractice alert and auto-submit your quiz.\n' +
  '4. You may only participate once during the active quiz window.';

let app = null;
let db = null;

export function ensureFirebaseReady() {
  if (!isFirebaseConfigured()) {
    throw new Error('Firebase is not configured yet. Please add your Firebase Web App config in public/firebase-config.js.');
  }
  if (!app) {
    app = initializeApp(firebaseConfig);
    db = getFirestore(app);
  }
  return { app, db };
}

const compressedImageCache = new WeakMap();

async function compressImageFile(file, maxDimension = 1280, quality = 0.8) {
  if (
    !file ||
    !file.type ||
    !file.type.startsWith('image/') ||
    file.type === 'image/gif' ||
    file.type === 'image/svg+xml' ||
    file.size <= 160 * 1024
  ) {
    return file;
  }

  let bitmap = null;
  let objectUrl = null;
  try {
    let width = 0;
    let height = 0;
    let drawSource = null;

    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
      drawSource = bitmap;
    } else {
      objectUrl = URL.createObjectURL(file);
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objectUrl;
      });
      width = img.naturalWidth || img.width;
      height = img.naturalHeight || img.height;
      drawSource = img;
    }

    if (!width || !height) return file;

    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    // White background in case transparent PNG is converted to JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(drawSource, 0, 0, targetW, targetH);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file;

    const baseName = (file.name || 'upload').replace(/\.[^/.]+$/, '');
    return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
  } catch {
    return file;
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

export function precompressImage(file) {
  if (!file || !file.type || !file.type.startsWith('image/')) {
    return Promise.resolve(file);
  }
  if (!compressedImageCache.has(file)) {
    compressedImageCache.set(file, compressImageFile(file));
  }
  return compressedImageCache.get(file);
}

export async function uploadToFreeStorage(folder, file, onProgress) {
  if (!isCloudinaryConfigured()) {
    throw new Error('Free file storage (Cloudinary) is not configured yet. Please add your Cloud Name and Unsigned Upload Preset in public/firebase-config.js.');
  }

  const isVideo = file.type && file.type.startsWith('video/');
  const maxBytes = isVideo ? 100 * 1024 * 1024 : 10 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(
      isVideo
        ? 'Video must be 100 MB or smaller on the free storage plan. Please compress/trim the video and try again.'
        : 'Image must be 10 MB or smaller.'
    );
  }

  const fileToUpload = isVideo ? file : await precompressImage(file);
  const resourceType = isVideo ? 'video' : 'image';
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudinaryConfig.cloudName)}/${resourceType}/upload`;
  const formData = new FormData();
  formData.append('file', fileToUpload);
  formData.append('upload_preset', cloudinaryConfig.uploadPreset);
  formData.append('folder', `al-bayan/${folder}`);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint, true);
    xhr.timeout = isVideo ? 300000 : 45000;

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && typeof onProgress === 'function') {
        const pct = Math.min(100, Math.round((e.loaded / e.total) * 100));
        onProgress(pct, e.loaded, e.total);
      }
    };

    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && data.secure_url) {
        if (typeof onProgress === 'function') onProgress(100, fileToUpload.size, fileToUpload.size);
        resolve({ url: data.secure_url, storagePath: data.public_id || '' });
      } else {
        reject(new Error(data.error?.message || `Upload failed (${xhr.status}). Check your Cloudinary upload preset.`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error during file upload.'));
    xhr.ontimeout = () => reject(new Error('Upload timed out. Please check your internet connection and try again.'));
    xhr.send(formData);
  });
}

// ==================== AUTH & REGISTRATION ====================

export async function loginAccount(registerId, password) {
  const cleanId = String(registerId || '').trim();
  const cleanPass = String(password || '').trim();
  if (!cleanId || !cleanPass) {
    throw new Error('Please enter both Register ID and Password.');
  }

  if (cleanId === 'albayan' && cleanPass === '2026premio') {
    return {
      role: 'admin',
      user: { name: 'admin', registerId: 'albayan' }
    };
  }

  const { db } = ensureFirebaseReady();
  const q = query(
    collection(db, 'users'),
    where('registerId', '==', cleanId),
    where('password', '==', cleanPass)
  );
  const snap = await getDocs(q);
  if (snap.empty) {
    throw new Error('Invalid Register ID or Password. If you just registered, please wait for Admin to send your credentials via WhatsApp.');
  }

  const docSnap = snap.docs[0];
  const data = docSnap.data();
  return {
    role: 'user',
    user: {
      id: docSnap.id,
      name: data.name,
      place: data.place,
      whatsapp: data.whatsapp,
      registerId: data.registerId,
      profilePic: data.profilePic || ''
    }
  };
}

export async function fetchUserProfile(userId) {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'users', userId));
  if (!snap.exists()) return null;
  const data = snap.data();
  return { id: snap.id, ...data };
}

export async function registerParticipant({ p1, p2, onProgress }) {
  const { db } = ensureFirebaseReady();
  if (!p1?.name || !p1?.place || !p1?.whatsapp || !p1?.dob || !p1?.college) {
    throw new Error('All Participant 1 fields are required.');
  }
  if (!p1.profileFile || !p1.idCardFile) {
    throw new Error('Participant 1 requires Profile Picture and ID Card.');
  }
  if (!p2?.name || !p2?.place || !p2?.whatsapp || !p2?.dob || !p2?.college) {
    throw new Error('All Participant 2 (Teammate) fields are required.');
  }
  if (!p2.profileFile || !p2.idCardFile || !p2.paymentFile) {
    throw new Error('Participant 2 requires Profile Picture, ID Card, and Payment Screenshot.');
  }

  const uploadSpecs = [
    ['profiles', p1.profileFile],
    ['idcards', p1.idCardFile],
    ['profiles', p2.profileFile],
    ['idcards', p2.idCardFile],
    ['payments', p2.paymentFile]
  ];

  const activeCount = uploadSpecs.length;
  const pcts = new Array(uploadSpecs.length).fill(0);
  const report = (stage) => {
    if (typeof onProgress !== 'function') return;
    const sum = pcts.reduce((a, b) => a + b, 0);
    const percent = activeCount ? Math.min(100, Math.round(sum / activeCount)) : 100;
    onProgress({ stage, percent });
  };

  report('uploading');
  const uploads = uploadSpecs.map((spec, idx) => {
    const [folder, file] = spec;
    return uploadToFreeStorage(folder, file, (pct) => {
      pcts[idx] = pct;
      report('uploading');
    });
  });

  const [p1Prof, p1Id, p2Prof, p2Id, p2Pay] = await Promise.all(uploads);
  report('saving');

  await addDoc(collection(db, 'users'), {
    name: p1.name,
    place: p1.place,
    whatsapp: p1.whatsapp,
    dob: p1.dob,
    college: p1.college,
    profilePic: p1Prof.url,
    profilePicPath: p1Prof.storagePath,
    idCard: p1Id.url,
    idCardPath: p1Id.storagePath,
    paymentScreenshot: '',
    paymentScreenshotPath: '',
    teammate: {
      name: p2.name,
      place: p2.place,
      whatsapp: p2.whatsapp,
      dob: p2.dob,
      college: p2.college,
      profilePic: p2Prof.url,
      profilePicPath: p2Prof.storagePath,
      idCard: p2Id.url,
      idCardPath: p2Id.storagePath,
      paymentScreenshot: p2Pay.url,
      paymentScreenshotPath: p2Pay.storagePath
    },
    registerId: '',
    password: '',
    createdAt: new Date().toISOString(),
    video: null
  });

  return 'Team registration submitted successfully! Admin will verify your payment and send your Register ID, Password, and WhatsApp Group link via WhatsApp.';
}

// ==================== USERS (ADMIN) ====================

export async function getAllUsers() {
  const { db } = ensureFirebaseReady();
  const snap = await getDocs(collection(db, 'users'));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

async function assertUniqueRegisterId(registerId, excludeUserId = null) {
  if (!registerId) return;
  if (registerId === 'albayan') {
    throw new Error('This Register ID is reserved for Admin.');
  }
  const { db } = ensureFirebaseReady();
  const q = query(collection(db, 'users'), where('registerId', '==', registerId));
  const snap = await getDocs(q);
  const conflict = snap.docs.find((d) => d.id !== excludeUserId);
  if (conflict) {
    throw new Error('This Register ID is already assigned to another user.');
  }
}

export async function createUserByAdmin({
  name,
  place,
  whatsapp,
  dob = '',
  college = '',
  registerId,
  password,
  profileFile,
  idCardFile,
  teammate = {}
}) {
  const { db } = ensureFirebaseReady();
  if (!name || !place || !whatsapp) {
    throw new Error('Participant 1 Name, Place, and WhatsApp Number are required.');
  }
  await assertUniqueRegisterId(registerId);

  const [p1Prof, p1Id, p2Prof, p2Id, p2Pay] = await Promise.all([
    profileFile ? uploadToFreeStorage('profiles', profileFile) : Promise.resolve(null),
    idCardFile ? uploadToFreeStorage('idcards', idCardFile) : Promise.resolve(null),
    teammate.profileFile ? uploadToFreeStorage('profiles', teammate.profileFile) : Promise.resolve(null),
    teammate.idCardFile ? uploadToFreeStorage('idcards', teammate.idCardFile) : Promise.resolve(null),
    teammate.paymentFile ? uploadToFreeStorage('payments', teammate.paymentFile) : Promise.resolve(null)
  ]);

  const docData = {
    name,
    place,
    whatsapp,
    dob,
    college,
    profilePic: p1Prof ? p1Prof.url : '',
    profilePicPath: p1Prof ? p1Prof.storagePath : '',
    idCard: p1Id ? p1Id.url : '',
    idCardPath: p1Id ? p1Id.storagePath : '',
    paymentScreenshot: '',
    paymentScreenshotPath: '',
    teammate: {
      name: teammate.name || '',
      place: teammate.place || '',
      whatsapp: teammate.whatsapp || '',
      dob: teammate.dob || '',
      college: teammate.college || '',
      profilePic: p2Prof ? p2Prof.url : '',
      profilePicPath: p2Prof ? p2Prof.storagePath : '',
      idCard: p2Id ? p2Id.url : '',
      idCardPath: p2Id ? p2Id.storagePath : '',
      paymentScreenshot: p2Pay ? p2Pay.url : '',
      paymentScreenshotPath: p2Pay ? p2Pay.storagePath : ''
    },
    registerId: registerId || '',
    password: password || '',
    createdAt: new Date().toISOString(),
    video: null
  };

  const docRef = await addDoc(collection(db, 'users'), docData);
  return { id: docRef.id, ...docData };
}

export async function updateUserByAdmin(userId, fields) {
  const { db } = ensureFirebaseReady();
  const userRef = doc(db, 'users', userId);
  const snap = await getDoc(userRef);
  if (!snap.exists()) throw new Error('User not found.');
  const existing = snap.data();

  const name = fields.name !== undefined ? fields.name : existing.name;
  const place = fields.place !== undefined ? fields.place : existing.place;
  const whatsapp = fields.whatsapp !== undefined ? fields.whatsapp : existing.whatsapp;
  const dob = fields.dob !== undefined ? fields.dob : (existing.dob || '');
  const college = fields.college !== undefined ? fields.college : (existing.college || '');
  const registerId = fields.registerId !== undefined ? fields.registerId : existing.registerId;
  const password = fields.password !== undefined ? fields.password : existing.password;

  if (!name || !place || !whatsapp) {
    throw new Error('Name, Place, and WhatsApp Number cannot be empty.');
  }

  await assertUniqueRegisterId(registerId, userId);

  const updates = { name, place, whatsapp, dob, college, registerId, password };

  const [p1Prof, p1Id, p2Prof, p2Id, p2Pay] = await Promise.all([
    fields.profileFile ? uploadToFreeStorage('profiles', fields.profileFile) : Promise.resolve(null),
    fields.idCardFile ? uploadToFreeStorage('idcards', fields.idCardFile) : Promise.resolve(null),
    fields.teammate?.profileFile ? uploadToFreeStorage('profiles', fields.teammate.profileFile) : Promise.resolve(null),
    fields.teammate?.idCardFile ? uploadToFreeStorage('idcards', fields.teammate.idCardFile) : Promise.resolve(null),
    fields.teammate?.paymentFile ? uploadToFreeStorage('payments', fields.teammate.paymentFile) : Promise.resolve(null)
  ]);

  if (p1Prof) { updates.profilePic = p1Prof.url; updates.profilePicPath = p1Prof.storagePath; }
  if (p1Id) { updates.idCard = p1Id.url; updates.idCardPath = p1Id.storagePath; }

  if (fields.teammate !== undefined) {
    const prevT = existing.teammate || {};
    const nextT = {
      name: fields.teammate.name !== undefined ? fields.teammate.name : (prevT.name || ''),
      place: fields.teammate.place !== undefined ? fields.teammate.place : (prevT.place || ''),
      whatsapp: fields.teammate.whatsapp !== undefined ? fields.teammate.whatsapp : (prevT.whatsapp || ''),
      dob: fields.teammate.dob !== undefined ? fields.teammate.dob : (prevT.dob || ''),
      college: fields.teammate.college !== undefined ? fields.teammate.college : (prevT.college || ''),
      profilePic: p2Prof ? p2Prof.url : (prevT.profilePic || ''),
      profilePicPath: p2Prof ? p2Prof.storagePath : (prevT.profilePicPath || ''),
      idCard: p2Id ? p2Id.url : (prevT.idCard || ''),
      idCardPath: p2Id ? p2Id.storagePath : (prevT.idCardPath || ''),
      paymentScreenshot: p2Pay ? p2Pay.url : (prevT.paymentScreenshot || ''),
      paymentScreenshotPath: p2Pay ? p2Pay.storagePath : (prevT.paymentScreenshotPath || '')
    };
    updates.teammate = nextT;
  }

  await updateDoc(userRef, updates);
  return { id: userId, ...existing, ...updates };
}

export async function deleteUserByAdmin(userId) {
  const { db } = ensureFirebaseReady();
  const userRef = doc(db, 'users', userId);
  const snap = await getDoc(userRef);
  if (snap.exists()) {
    await deleteDoc(userRef);
  }
  await deleteDoc(doc(db, 'quiz_submissions', userId));
}

// ==================== VIDEOS ====================

export async function getWhatsappGroupLink() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'general'));
  return snap.exists() ? (snap.data().whatsappGroupLink || '') : '';
}

export async function saveWhatsappGroupLink(whatsappGroupLink) {
  const { db } = ensureFirebaseReady();
  const clean = String(whatsappGroupLink || '').trim();
  await setDoc(doc(db, 'settings', 'general'), { whatsappGroupLink: clean }, { merge: true });
  return clean;
}

export async function getVideoDeadline() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'general'));
  return snap.exists() ? (snap.data().videoDeadline || '') : '';
}

export async function setVideoDeadline(videoDeadline) {
  const { db } = ensureFirebaseReady();
  await setDoc(doc(db, 'settings', 'general'), { videoDeadline: videoDeadline || '' }, { merge: true });
}

export async function getAdminVideos() {
  const [users, videoDeadline] = await Promise.all([getAllUsers(), getVideoDeadline()]);
  const videos = users
    .filter((u) => Boolean(u.video))
    .map((u) => ({
      userId: u.id,
      name: u.name,
      registerId: u.registerId || 'Unassigned',
      place: u.place,
      profilePic: u.profilePic || '',
      video: u.video
    }))
    .sort((a, b) => new Date(b.video.uploadedAt) - new Date(a.video.uploadedAt));
  return { videoDeadline, videos };
}

export async function getUserVideoStatus(userId) {
  const [user, videoDeadline] = await Promise.all([fetchUserProfile(userId), getVideoDeadline()]);
  const isExpired = videoDeadline ? Date.now() > new Date(videoDeadline).getTime() : false;
  return {
    videoDeadline,
    isExpired,
    video: user?.video || null
  };
}

export async function uploadUserVideo(userId, file, onProgress) {
  const { db } = ensureFirebaseReady();
  const deadline = await getVideoDeadline();
  if (deadline && Date.now() > new Date(deadline).getTime()) {
    throw new Error('Video upload deadline has passed. Uploads and edits are now closed.');
  }

  const user = await fetchUserProfile(userId);
  if (!user) throw new Error('User account not found.');

  const up = await uploadToFreeStorage(`videos/${userId}`, file, onProgress);

  // Re-check deadline after upload completes
  const latestDeadline = await getVideoDeadline();
  if (latestDeadline && Date.now() > new Date(latestDeadline).getTime()) {
    throw new Error('Video upload deadline has passed.');
  }

  const videoData = {
    originalName: file.name,
    url: up.url,
    storagePath: up.storagePath,
    size: file.size,
    uploadedAt: new Date().toISOString()
  };

  await updateDoc(doc(db, 'users', userId), { video: videoData });
  return videoData;
}

// ==================== QUIZ (ADMIN) ====================

export async function getQuizConfig() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'quiz', 'config'));
  if (!snap.exists()) {
    return { instructions: DEFAULT_INSTRUCTIONS, startTime: '', endTime: '' };
  }
  const data = snap.data();
  return {
    instructions: data.instructions !== undefined ? data.instructions : DEFAULT_INSTRUCTIONS,
    startTime: data.startTime || '',
    endTime: data.endTime || ''
  };
}

export async function saveQuizConfig({ instructions, startTime, endTime }) {
  if (startTime && endTime && new Date(startTime).getTime() >= new Date(endTime).getTime()) {
    throw new Error('Quiz ending date & time must be after starting date & time.');
  }
  const { db } = ensureFirebaseReady();
  await setDoc(doc(db, 'quiz', 'config'), { instructions, startTime, endTime }, { merge: true });
}

export async function getQuizSections() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'quiz', 'sections'));
  if (!snap.exists()) return [];
  const raw = snap.data().sections;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s) => s && typeof s.name === 'string' && s.name.trim())
    .map((s, idx) => ({
      id: String(s.id || `sec_${idx}`),
      name: s.name.trim(),
      order: Number.isFinite(Number(s.order)) ? Number(s.order) : idx
    }))
    .sort((a, b) => a.order - b.order)
    .map((s, idx) => ({ ...s, order: idx }));
}

export async function saveQuizSections(sections) {
  const { db } = ensureFirebaseReady();
  const clean = (Array.isArray(sections) ? sections : [])
    .filter((s) => s && typeof s.name === 'string' && s.name.trim())
    .map((s, idx) => ({
      id: String(s.id || `sec_${Date.now()}_${idx}`),
      name: s.name.trim(),
      order: idx
    }));
  await setDoc(doc(db, 'quiz', 'sections'), { sections: clean, updatedAt: new Date().toISOString() }, { merge: true });
  return clean;
}

export async function getQuizShuffle() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'quiz', 'shuffle'));
  if (!snap.exists()) {
    return { globalMixedOrder: [], globalMixedAt: '', userOrders: {} };
  }
  const data = snap.data() || {};
  return {
    globalMixedOrder: Array.isArray(data.globalMixedOrder) ? data.globalMixedOrder : [],
    globalMixedAt: data.globalMixedAt || '',
    userOrders: data.userOrders && typeof data.userOrders === 'object' ? data.userOrders : {}
  };
}

export async function saveGlobalQuizOrder(questionIds) {
  const { db } = ensureFirebaseReady();
  const clean = Array.isArray(questionIds) ? questionIds.filter(Boolean).map(String) : [];
  await setDoc(
    doc(db, 'quiz', 'shuffle'),
    {
      globalMixedOrder: clean,
      globalMixedAt: clean.length ? new Date().toISOString() : ''
    },
    { merge: true }
  );
  return { globalMixedOrder: clean, globalMixedAt: clean.length ? new Date().toISOString() : '' };
}

export async function saveUserQuizOrder(userId, orderEntry) {
  if (!userId) throw new Error('User ID is required.');
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'quiz', 'shuffle');
  const snap = await getDoc(ref);

  if (!orderEntry || !Array.isArray(orderEntry.questionIds) || orderEntry.questionIds.length === 0) {
    if (!snap.exists()) return null;
    await updateDoc(ref, { [`userOrders.${userId}`]: deleteField() });
    return null;
  }

  const cleanEntry = {
    questionIds: orderEntry.questionIds.filter(Boolean).map(String),
    mode: orderEntry.mode === 'random' ? 'random' : 'custom',
    inputText: String(orderEntry.inputText || '').trim(),
    updatedAt: new Date().toISOString()
  };

  if (!snap.exists()) {
    await setDoc(ref, { globalMixedOrder: [], globalMixedAt: '', userOrders: { [userId]: cleanEntry } });
  } else {
    await updateDoc(ref, { [`userOrders.${userId}`]: cleanEntry });
  }
  return cleanEntry;
}

export async function saveAllUserQuizOrders(userOrdersMap) {
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'quiz', 'shuffle');
  const safeMap = userOrdersMap && typeof userOrdersMap === 'object' ? userOrdersMap : {};
  await setDoc(ref, { userOrders: safeMap }, { merge: true });
  return safeMap;
}

export async function resetAllQuizOrders() {
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'quiz', 'shuffle');
  await setDoc(
    ref,
    { globalMixedOrder: [], globalMixedAt: '', userOrders: {} },
    { merge: false }
  );
  return { globalMixedOrder: [], globalMixedAt: '', userOrders: {} };
}

export function sortQuestionsBySectionOrder(questions, sections) {
  const list = Array.isArray(questions) ? [...questions] : [];
  const secList = Array.isArray(sections) ? sections : [];
  const secIndex = new Map(secList.map((s, idx) => [s.id, idx]));
  const secNameMap = new Map(secList.map((s) => [s.id, s.name]));

  return list
    .map((q) => {
      const sid = q.sectionId && secIndex.has(q.sectionId) ? q.sectionId : '';
      const sName = sid ? secNameMap.get(sid) : (q.sectionName && String(q.sectionName).trim() ? String(q.sectionName).trim() : 'General');
      return {
        ...q,
        sectionId: sid,
        sectionName: sName || 'General'
      };
    })
    .sort((a, b) => {
      const idxA = a.sectionId && secIndex.has(a.sectionId) ? secIndex.get(a.sectionId) : Number.MAX_SAFE_INTEGER;
      const idxB = b.sectionId && secIndex.has(b.sectionId) ? secIndex.get(b.sectionId) : Number.MAX_SAFE_INTEGER;
      if (idxA !== idxB) return idxA - idxB;
      return (a.order || 0) - (b.order || 0);
    });
}

export function resolveOrderedQuestions(questions, sections, shuffle, userId = null) {
  const canonical = sortQuestionsBySectionOrder(questions, sections);
  const byId = new Map(canonical.map((q) => [q.id, q]));

  let desiredIds = [];
  if (userId && shuffle?.userOrders?.[userId]?.questionIds?.length) {
    desiredIds = shuffle.userOrders[userId].questionIds;
  } else if (shuffle?.globalMixedOrder?.length) {
    desiredIds = shuffle.globalMixedOrder;
  }

  if (!desiredIds.length) return canonical;

  const seen = new Set();
  const ordered = [];
  for (const id of desiredIds) {
    if (!seen.has(id) && byId.has(id)) {
      seen.add(id);
      ordered.push(byId.get(id));
    }
  }
  for (const q of canonical) {
    if (!seen.has(q.id)) {
      seen.add(q.id);
      ordered.push(q);
    }
  }
  return ordered;
}

export function buildSectionsSummary(questions, sections) {
  const canonical = sortQuestionsBySectionOrder(questions, sections);
  const map = new Map();

  for (const s of Array.isArray(sections) ? sections : []) {
    map.set(s.id, { id: s.id, name: s.name, questionCount: 0, totalPoints: 0, totalTime: 0 });
  }

  for (const q of canonical) {
    const key = q.sectionId || '__general__';
    if (!map.has(key)) {
      map.set(key, {
        id: q.sectionId || '',
        name: q.sectionName || 'General',
        questionCount: 0,
        totalPoints: 0,
        totalTime: 0
      });
    }
    const entry = map.get(key);
    entry.questionCount += 1;
    entry.totalPoints += Number(q.points) || 0;
    entry.totalTime += Number(q.timeLimit) || 30;
  }

  return Array.from(map.values()).filter((s) => s.questionCount > 0 || s.id);
}

export async function getQuizQuestions() {
  const { db } = ensureFirebaseReady();
  const snap = await getDocs(collection(db, 'quiz_questions'));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.order || 0) - (b.order || 0));
}

export async function saveQuizQuestion(questionId, payload) {
  const { db } = ensureFirebaseReady();
  const type = payload.type === 'descriptive' ? 'descriptive' : 'optional';
  const text = String(payload.text || '').trim();
  const points = Number(payload.points);
  const timeLimit = Number(payload.timeLimit);
  const required = Boolean(payload.required);
  const align = payload.align === 'right' ? 'right' : 'left';
  const sectionId = String(payload.sectionId || '').trim();
  const sectionName = String(payload.sectionName || '').trim() || 'General';

  if (!text) throw new Error('Question text is required.');
  if (!Number.isFinite(points) || points <= 0) throw new Error('Points must be greater than 0.');
  if (!Number.isFinite(timeLimit) || timeLimit < 5) throw new Error('Question time must be at least 5 seconds.');

  let options = [];
  let correctOptionIndex = null;
  if (type === 'optional') {
    options = Array.isArray(payload.options) ? payload.options.map((o) => String(o).trim()).filter(Boolean) : [];
    if (options.length < 2) throw new Error('Optional questions require at least 2 options.');
    correctOptionIndex = Number(payload.correctOptionIndex);
    if (!Number.isInteger(correctOptionIndex) || correctOptionIndex < 0 || correctOptionIndex >= options.length) {
      throw new Error('Please tick the correct option for this question.');
    }
  }

  if (questionId) {
    const updated = {
      type,
      text,
      options,
      correctOptionIndex,
      points,
      timeLimit,
      required,
      align,
      sectionId,
      sectionName
    };
    await updateDoc(doc(db, 'quiz_questions', questionId), updated);
    return { id: questionId, ...updated };
  } else {
    const newDoc = {
      type,
      text,
      options,
      correctOptionIndex,
      points,
      timeLimit,
      required,
      align,
      sectionId,
      sectionName,
      order: Date.now()
    };
    const docRef = await addDoc(collection(db, 'quiz_questions'), newDoc);
    return { id: docRef.id, ...newDoc };
  }
}

export async function deleteQuizQuestion(questionId) {
  const { db } = ensureFirebaseReady();
  await deleteDoc(doc(db, 'quiz_questions', questionId));
}

export async function getAllSubmissions() {
  const { db } = ensureFirebaseReady();
  const [subSnap, users] = await Promise.all([getDocs(collection(db, 'quiz_submissions')), getAllUsers()]);
  const userMap = new Map(users.map((u) => [u.id, u]));

  return subSnap.docs
    .map((d) => {
      const data = d.data();
      const user = userMap.get(data.userId || d.id);
      return {
        id: d.id,
        ...data,
        userName: user ? user.name : data.userName || 'Deleted User',
        registerId: user?.registerId || data.registerId || 'Unassigned',
        profilePic: user?.profilePic || ''
      };
    })
    .sort((a, b) => new Date(b.submittedAt || b.startedAt || 0) - new Date(a.submittedAt || a.startedAt || 0));
}

export async function getAdminQuizData() {
  const [config, sections, questions, submissions, shuffle, users] = await Promise.all([
    getQuizConfig(),
    getQuizSections(),
    getQuizQuestions(),
    getAllSubmissions(),
    getQuizShuffle(),
    getAllUsers()
  ]);
  const sortedQuestions = sortQuestionsBySectionOrder(questions, sections);
  const maxScore = sortedQuestions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
  return {
    quiz: { ...config, sections, questions: sortedQuestions, maxScore, shuffle },
    submissions,
    users
  };
}

export async function updateSubmissionGrade(subId, { answers, published }) {
  const { db } = ensureFirebaseReady();
  const subRef = doc(db, 'quiz_submissions', subId);
  const snap = await getDoc(subRef);
  if (!snap.exists()) throw new Error('Submission not found.');
  const sub = snap.data();

  const updatedAnswers = Array.isArray(sub.answers) ? [...sub.answers] : [];
  if (Array.isArray(answers)) {
    for (const upd of answers) {
      const target = updatedAnswers.find((a) => a.questionId === upd.questionId);
      if (target) {
        const pts = Number(upd.awardedPoints);
        if (Number.isFinite(pts) && pts >= 0) {
          target.awardedPoints = Math.min(pts, target.maxPoints);
        }
      }
    }
  }

  const totalScore = updatedAnswers.reduce((sum, a) => sum + (Number(a.awardedPoints) || 0), 0);
  const patch = {
    answers: updatedAnswers,
    totalScore
  };
  if (typeof published === 'boolean') {
    patch.published = published;
  }

  await updateDoc(subRef, patch);
}

export async function publishAllSubmissions(published = true) {
  const { db } = ensureFirebaseReady();
  const snap = await getDocs(collection(db, 'quiz_submissions'));
  await Promise.all(
    snap.docs
      .filter((d) => d.data().status === 'submitted')
      .map((d) => updateDoc(doc(db, 'quiz_submissions', d.id), { published }))
  );
}

export async function deleteQuizSubmission(subId) {
  if (!subId) throw new Error('Submission ID is required.');
  const { db } = ensureFirebaseReady();
  await deleteDoc(doc(db, 'quiz_submissions', subId));
}

// ==================== QUIZ (USER) ====================

function getQuizWindowStatus(quiz, questions) {
  const now = Date.now();
  const start = quiz.startTime ? new Date(quiz.startTime).getTime() : null;
  const end = quiz.endTime ? new Date(quiz.endTime).getTime() : null;

  if (!questions || questions.length === 0) {
    return { canStart: false, status: 'not_configured', message: 'Quiz questions have not been published yet.' };
  }
  if (!start || !end) {
    return { canStart: false, status: 'not_scheduled', message: 'Quiz schedule has not been set by the Admin yet.' };
  }
  if (now < start) {
    return { canStart: false, status: 'upcoming', message: 'Quiz has not started yet. Please check the scheduled start time.' };
  }
  if (now > end) {
    return { canStart: false, status: 'ended', message: 'Quiz window has ended.' };
  }
  return { canStart: true, status: 'active', message: 'Quiz is currently active.' };
}

export async function getUserQuizOverview(userId) {
  const { db } = ensureFirebaseReady();
  const [config, sections, questions, subSnap] = await Promise.all([
    getQuizConfig(),
    getQuizSections(),
    getQuizQuestions(),
    getDoc(doc(db, 'quiz_submissions', userId))
  ]);

  const sortedQuestions = sortQuestionsBySectionOrder(questions, sections);
  const totalMaxPoints = sortedQuestions.reduce((s, q) => s + (Number(q.points) || 0), 0);
  const totalTimeSeconds = sortedQuestions.reduce((s, q) => s + (Number(q.timeLimit) || 30), 0);
  const sectionsSummary = buildSectionsSummary(sortedQuestions, sections).filter((s) => s.questionCount > 0);

  if (subSnap.exists()) {
    const sub = subSnap.data();
    return {
      instructions: config.instructions,
      startTime: config.startTime,
      endTime: config.endTime,
      questionCount: sortedQuestions.length,
      totalMaxPoints,
      totalTimeSeconds,
      sections: sectionsSummary,
      attempted: true,
      canStart: false,
      status: sub.status,
      malpractice: sub.malpractice,
      malpracticeReason: sub.malpracticeReason,
      submittedAt: sub.submittedAt,
      published: Boolean(sub.published),
      result: sub.published
        ? {
            totalScore: sub.totalScore,
            maxScore: sub.maxScore,
            answers: (sub.answers || []).map((a) => ({
              questionText: a.questionText,
              sectionName: a.sectionName || 'General',
              align: a.align === 'right' ? 'right' : 'left',
              type: a.type,
              awardedPoints: a.awardedPoints,
              maxPoints: a.maxPoints
            }))
          }
        : null
    };
  }

  const windowInfo = getQuizWindowStatus(config, sortedQuestions);
  return {
    instructions: config.instructions,
    startTime: config.startTime,
    endTime: config.endTime,
    questionCount: sortedQuestions.length,
    totalMaxPoints,
    totalTimeSeconds,
    sections: sectionsSummary,
    attempted: false,
    canStart: windowInfo.canStart,
    windowStatus: windowInfo.status,
    windowMessage: windowInfo.message,
    published: false,
    result: null
  };
}

export async function startUserQuiz(user) {
  const { db } = ensureFirebaseReady();
  const subRef = doc(db, 'quiz_submissions', user.id);
  const existing = await getDoc(subRef);
  if (existing.exists()) {
    throw new Error('You have already participated in this quiz. Only one attempt is allowed.');
  }

  const [config, sections, questions, shuffle] = await Promise.all([
    getQuizConfig(),
    getQuizSections(),
    getQuizQuestions(),
    getQuizShuffle()
  ]);
  const windowInfo = getQuizWindowStatus(config, questions);
  if (!windowInfo.canStart) {
    throw new Error(windowInfo.message);
  }

  const orderedQuestions = resolveOrderedQuestions(questions, sections, shuffle, user.id);
  const maxScore = orderedQuestions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);

  await setDoc(subRef, {
    userId: user.id,
    userName: user.name,
    registerId: user.registerId,
    status: 'in_progress',
    startedAt: new Date().toISOString(),
    submittedAt: null,
    malpractice: false,
    malpracticeReason: '',
    published: false,
    answers: orderedQuestions.map((q) => ({
      questionId: q.id,
      sectionId: q.sectionId || '',
      sectionName: q.sectionName || 'General',
      align: q.align === 'right' ? 'right' : 'left',
      questionText: q.text,
      type: q.type,
      options: q.options || [],
      correctOptionIndex: q.correctOptionIndex ?? null,
      selectedOptionIndex: null,
      textAnswer: '',
      awardedPoints: 0,
      maxPoints: Number(q.points) || 0
    })),
    totalScore: 0,
    maxScore
  });

  return {
    submissionId: user.id,
    questions: orderedQuestions.map((q) => ({
      id: q.id,
      sectionId: q.sectionId || '',
      sectionName: q.sectionName || 'General',
      align: q.align === 'right' ? 'right' : 'left',
      type: q.type,
      text: q.text,
      options: q.options || [],
      points: q.points,
      timeLimit: q.timeLimit,
      required: q.required
    }))
  };
}

export async function submitUserQuiz(userId, { answers, malpractice, malpracticeReason }) {
  const { db } = ensureFirebaseReady();
  const subRef = doc(db, 'quiz_submissions', userId);
  const snap = await getDoc(subRef);
  if (!snap.exists()) {
    throw new Error('No active quiz session found.');
  }
  const sub = snap.data();
  if (sub.status === 'submitted') {
    return { ok: true, alreadySubmitted: true };
  }

  const questions = await getQuizQuestions();
  const incomingAnswers = Array.isArray(answers) ? answers : [];

  const updatedAnswers = (sub.answers || []).map((ans) => {
    const provided = incomingAnswers.find((a) => a.questionId === ans.questionId);
    const question = questions.find((q) => q.id === ans.questionId);
    if (!provided) return ans;

    if (ans.type === 'optional') {
      const sel = provided.selectedOptionIndex;
      const selectedOptionIndex = Number.isInteger(sel) ? sel : null;
      const awardedPoints =
        question && selectedOptionIndex === question.correctOptionIndex ? ans.maxPoints : 0;
      return { ...ans, selectedOptionIndex, awardedPoints };
    }

    return {
      ...ans,
      textAnswer: String(provided.textAnswer || '').trim(),
      awardedPoints: 0
    };
  });

  const totalScore = updatedAnswers.reduce((sum, a) => sum + (Number(a.awardedPoints) || 0), 0);

  await updateDoc(subRef, {
    answers: updatedAnswers,
    totalScore,
    status: 'submitted',
    submittedAt: new Date().toISOString(),
    malpractice: Boolean(malpractice),
    malpracticeReason: String(malpracticeReason || '').trim()
  });

  return { ok: true, malpractice: Boolean(malpractice) };
}

// ==================== OVERVIEW ====================

export async function getOverviewStats(role, userId) {
  if (role === 'admin') {
    const [users, videoDeadline, config, questions, submissions] = await Promise.all([
      getAllUsers(),
      getVideoDeadline(),
      getQuizConfig(),
      getQuizQuestions(),
      getAllSubmissions()
    ]);
    return {
      totalUsers: users.length,
      assignedUsers: users.filter((u) => u.registerId && u.password).length,
      uploadedVideos: users.filter((u) => Boolean(u.video)).length,
      quizQuestions: questions.length,
      quizSubmissions: submissions.length,
      videoDeadline,
      quizStartTime: config.startTime,
      quizEndTime: config.endTime,
      maxQuizScore: questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0)
    };
  }

  const { db } = ensureFirebaseReady();
  const [user, videoDeadline, config, questions, subSnap] = await Promise.all([
    fetchUserProfile(userId),
    getVideoDeadline(),
    getQuizConfig(),
    getQuizQuestions(),
    getDoc(doc(db, 'quiz_submissions', userId))
  ]);

  const maxQuizScore = questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
  const sub = subSnap.exists() ? subSnap.data() : null;

  return {
    videoUploaded: Boolean(user?.video),
    videoDeadline,
    quizStartTime: config.startTime,
    quizEndTime: config.endTime,
    quizSubmitted: Boolean(sub),
    quizPublished: Boolean(sub?.published),
    quizScore: sub?.published ? sub.totalScore : null,
    maxQuizScore: sub?.published ? sub.maxScore : maxQuizScore
  };
}

// ==================== NEXT-ROUND RESULTS (ADMIN & USER) ====================

export async function getAdminResultsData() {
  const { db } = ensureFirebaseReady();
  const [users, resSnap] = await Promise.all([getAllUsers(), getDoc(doc(db, 'settings', 'results'))]);
  const resData = resSnap.exists() ? resSnap.data() : {};
  return {
    users,
    published: Boolean(resData.published),
    updatedAt: resData.updatedAt || '',
    statuses: resData.statuses || {}
  };
}

export async function saveAndPublishResults(statuses, publish = true) {
  const { db } = ensureFirebaseReady();
  const payload = {
    statuses: statuses || {},
    published: Boolean(publish),
    updatedAt: new Date().toISOString()
  };
  await setDoc(doc(db, 'settings', 'results'), payload, { merge: true });
  return payload;
}

export async function getUserResultStatus(userId) {
  const { db } = ensureFirebaseReady();
  const [user, resSnap] = await Promise.all([fetchUserProfile(userId), getDoc(doc(db, 'settings', 'results'))]);
  if (!user) throw new Error('User profile not found.');
  const resData = resSnap.exists() ? resSnap.data() : {};
  const published = Boolean(resData.published);
  const status = resData.statuses?.[userId] || '';
  return {
    user,
    published,
    updatedAt: resData.updatedAt || '',
    status
  };
}
