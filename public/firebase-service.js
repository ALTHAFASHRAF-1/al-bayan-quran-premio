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
  onSnapshot,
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
  'എല്ലാ ചോദ്യങ്ങളും ശ്രദ്ധാപൂർവ്വം വായിച്ച ശേഷം ഉത്തരം നൽകുക (അറബി / മലയാളം / ഇംഗ്ലീഷ്).\n' +
  'ആദ്യം എല്ലാ മൾട്ടിപ്പിൾ ചോയ്സ് (MCQ) ചോദ്യങ്ങളും കാണിക്കും; അവസാനം എല്ലാ വിവരണാത്മക (Descriptive) ചോദ്യങ്ങളും ഉണ്ടായിരിക്കും.\n' +
  'ഓരോ ചോദ്യത്തിനും നിശ്ചിത സമയപരിധിയുണ്ട്; സമയം കഴിയുമ്പോൾ അടുത്ത ചോദ്യത്തിലേക്ക് സ്വയം മാറും.\n' +
  'എല്ലാ ചോദ്യങ്ങളും നിർബന്ധമാണ്. അടുത്ത ചോദ്യത്തിലേക്ക് പോകാൻ ഉത്തരം നൽകേണ്ടതുണ്ട്.\n' +
  'ചോദ്യങ്ങളുടെ ക്രമം ഓരോ ടീമിനും വ്യത്യസ്തമായിരിക്കാം (1, 2, 3...). ഓരോ ചോദ്യത്തിന്റെയും മുകളിൽ അതിന്റെ വിഭാഗത്തിന്റെ പേര് (Section) കാണാം.\n' +
  'ക്വിസ് ഫുൾസ്ക്രീൻ ആന്റി-മാൽപ്രാക്ടീസ് സുരക്ഷയിലാണ് നടക്കുന്നത്. ഫുൾസ്ക്രീൻ വിടുക, ടാബ്/ആപ്പ് മാറ്റുക, മിനിമൈസ് ചെയ്യുക, കോപ്പി/പേസ്റ്റ് ചെയ്യുക, അല്ലെങ്കിൽ നിയന്ത്രിത കീകൾ അമർത്തുക എന്നിവ ക്വിസ് ഉടൻ ഓട്ടോ-സബ്മിറ്റ് ചെയ്യാൻ ഇടയാക്കും.\n' +
  'കമ്പ്യൂട്ടറിൽ കീബോർഡ് ഭാഷ മാറ്റാൻ Alt + Shift ഉപയോഗിക്കാം. മൊബൈൽ ഫോണിൽ വിവരണാത്മക ഉത്തരങ്ങൾ ടൈപ്പ് ചെയ്യാൻ കീബോർഡ് സുരക്ഷിതമായി ഉപയോഗിക്കാം.\n' +
  'നിശ്ചിത സമയപരിധിക്കുള്ളിൽ ഒരു തവണ മാത്രമേ ക്വിസിൽ പങ്കെടുക്കാൻ കഴിയൂ.';

const DEFAULT_VIDEO_INSTRUCTIONS =
  '1. Upload a clear, good-quality recitation video before the deadline.\n' +
  '2. Video must be 100 MB or smaller.\n' +
  '3. You can edit or re-upload your video until the deadline.\n' +
  '4. Only one video per team is accepted.';

const DEFAULT_FILES_INSTRUCTIONS =
  '1. Only PDF (.pdf) and Word (.doc, .docx) files are accepted.\n' +
  '2. Maximum file size is 50 MB.\n' +
  '3. Upload is allowed only between the scheduled start time and end time.\n' +
  '4. You can replace your uploaded file until the closing time.';

const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;
const DOC_EXT_RE = /\.(pdf|doc|docx)$/i;
const DOC_MIME_SET = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]);

export function isDocumentFile(file) {
  if (!file) return false;
  if (file.type && DOC_MIME_SET.has(file.type.toLowerCase())) {
    return true;
  }
  return DOC_EXT_RE.test(String(file.name || ''));
}

export async function uploadDocumentToFreeStorage(folder, file, onProgress) {
  if (!isCloudinaryConfigured()) {
    throw new Error('Free file storage (Cloudinary) is not configured yet. Please add your Cloud Name and Unsigned Upload Preset in public/firebase-config.js.');
  }
  if (!isDocumentFile(file)) {
    throw new Error('Only PDF (.pdf) and Word (.doc, .docx) files are allowed.');
  }
  if (file.size >= MAX_DOCUMENT_BYTES) {
    throw new Error('File size must be under 50 MB. Please compress the file and try again.');
  }

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudinaryConfig.cloudName)}/raw/upload`;
  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', cloudinaryConfig.uploadPreset);
  formData.append('folder', `al-bayan/${folder}`);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint, true);
    xhr.timeout = 300000;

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
        if (typeof onProgress === 'function') onProgress(100, file.size, file.size);
        resolve({ url: data.secure_url, storagePath: data.public_id || '' });
      } else {
        const rawErr = data.error?.message || '';
        const friendly = /file size too large/i.test(rawErr)
          ? `Storage limit reached: ${rawErr}. Please compress the file or check your Cloudinary plan limit.`
          : (rawErr || `Upload failed (${xhr.status}). Check your Cloudinary upload preset.`);
        reject(new Error(friendly));
      }
    };

    xhr.onerror = () => reject(new Error('Network error during file upload.'));
    xhr.ontimeout = () => reject(new Error('Upload timed out. Please check your internet connection and try again.'));
    xhr.send(formData);
  });
}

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

const VIDEO_EXT_RE = /\.(mov|mp4|m4v|webm|mkv|avi|3gp|3g2|ogv|ogg|wmv|flv|mpeg|mpg)$/i;

export function isVideoFile(file) {
  if (!file) return false;
  if (file.type && (file.type.startsWith('video/') || file.type === 'application/quicktime')) {
    return true;
  }
  return VIDEO_EXT_RE.test(String(file.name || ''));
}

export async function uploadToFreeStorage(folder, file, onProgress) {
  if (!isCloudinaryConfigured()) {
    throw new Error('Free file storage (Cloudinary) is not configured yet. Please add your Cloud Name and Unsigned Upload Preset in public/firebase-config.js.');
  }

  const isVideo = isVideoFile(file);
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

export function subscribeAllUsers(onChange, onError) {
  const { db } = ensureFirebaseReady();
  return onSnapshot(
    collection(db, 'users'),
    (snap) => {
      const users = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      onChange(users);
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
}

// ==================== ONLINE / OFFLINE PRESENCE ====================
export const PRESENCE_ONLINE_WINDOW_MS = 3 * 60 * 1000;

export function isUserCurrentlyOnline(user) {
  const p = user?.presence;
  if (!p || p.online !== true || !p.lastSeen) return false;
  const ts = new Date(p.lastSeen).getTime();
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= PRESENCE_ONLINE_WINDOW_MS;
}

export async function setUserPresence(userId, online, page = 'home') {
  if (!userId) return;
  try {
    const { db } = ensureFirebaseReady();
    await updateDoc(doc(db, 'users', userId), {
      presence: {
        online: Boolean(online),
        lastSeen: new Date().toISOString(),
        page: String(page || 'home')
      }
    });
  } catch {
    // Non-critical presence update failure should never block user flows
  }
}

export function sendUserOfflineBeacon(userId, page = 'home') {
  if (!userId || !isFirebaseConfigured()) return;
  const url =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}` +
    `/databases/(default)/documents/users/${encodeURIComponent(userId)}` +
    `?updateMask.fieldPaths=presence`;
  const body = JSON.stringify({
    fields: {
      presence: {
        mapValue: {
          fields: {
            online: { booleanValue: false },
            lastSeen: { stringValue: new Date().toISOString() },
            page: { stringValue: String(page || 'home') }
          }
        }
      }
    }
  });
  try {
    fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true
    }).catch(() => {});
  } catch {
    // Ignore unload errors
  }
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

export async function getVideoScheduleSettings() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'general'));
  if (!snap.exists()) {
    return {
      videoStartTime: '',
      videoDeadline: '',
      videoInstructions: DEFAULT_VIDEO_INSTRUCTIONS
    };
  }
  const data = snap.data();
  const rawInstr = data.videoInstructions;
  return {
    videoStartTime: data.videoStartTime || '',
    videoDeadline: data.videoDeadline || '',
    videoInstructions: (rawInstr !== undefined && rawInstr !== null && String(rawInstr).trim() !== '')
      ? String(rawInstr)
      : DEFAULT_VIDEO_INSTRUCTIONS
  };
}

export async function saveVideoScheduleSettings({ videoStartTime = '', videoDeadline = '' }) {
  if (videoStartTime && videoDeadline && new Date(videoStartTime).getTime() >= new Date(videoDeadline).getTime()) {
    throw new Error('Video close date & time must be after open date & time.');
  }
  const { db } = ensureFirebaseReady();
  await setDoc(
    doc(db, 'settings', 'general'),
    { videoStartTime: videoStartTime || '', videoDeadline: videoDeadline || '' },
    { merge: true }
  );
}

export async function getVideoDeadline() {
  const s = await getVideoScheduleSettings();
  return s.videoDeadline;
}

export async function setVideoDeadline(videoDeadline) {
  const { db } = ensureFirebaseReady();
  await setDoc(doc(db, 'settings', 'general'), { videoDeadline: videoDeadline || '' }, { merge: true });
}

export async function saveUserVideoSchedule(userId, { startTime = '', endTime = '' }) {
  if (startTime && endTime && new Date(startTime).getTime() >= new Date(endTime).getTime()) {
    throw new Error('Close date & time must be after open date & time.');
  }
  const { db } = ensureFirebaseReady();
  const nextSchedule = (startTime || endTime)
    ? { startTime: startTime || '', endTime: endTime || '' }
    : null;
  await updateDoc(doc(db, 'users', userId), { videoSchedule: nextSchedule });
  return nextSchedule;
}

export async function saveUserQuizSchedule(userId, { startTime = '', endTime = '' }) {
  if (startTime && endTime && new Date(startTime).getTime() >= new Date(endTime).getTime()) {
    throw new Error('Close date & time must be after open date & time.');
  }
  const { db } = ensureFirebaseReady();
  const nextSchedule = (startTime || endTime)
    ? { startTime: startTime || '', endTime: endTime || '' }
    : null;
  await updateDoc(doc(db, 'users', userId), { quizSchedule: nextSchedule });
  return nextSchedule;
}

function getEffectiveVideoWindow(user, globalSettings) {
  const custom = user?.videoSchedule || null;
  const startTime = custom?.startTime || globalSettings?.videoStartTime || '';
  const endTime = custom?.endTime || globalSettings?.videoDeadline || '';
  const isCustom = Boolean(custom?.startTime || custom?.endTime);
  const now = Date.now();
  const startMs = startTime ? new Date(startTime).getTime() : null;
  const endMs = endTime ? new Date(endTime).getTime() : null;

  if (startMs && now < startMs) {
    return {
      startTime,
      endTime,
      isCustom,
      isNotStarted: true,
      isExpired: false,
      canUpload: false,
      status: 'upcoming',
      message: 'Video upload has not opened yet. Please check your scheduled open time.'
    };
  }
  if (endMs && now > endMs) {
    return {
      startTime,
      endTime,
      isCustom,
      isNotStarted: false,
      isExpired: true,
      canUpload: false,
      status: 'closed',
      message: 'The upload deadline has passed. Upload and edit options are disabled — you may only play your uploaded video below.'
    };
  }
  return {
    startTime,
    endTime,
    isCustom,
    isNotStarted: false,
    isExpired: false,
    canUpload: true,
    status: 'open',
    message: 'Video upload is currently open.'
  };
}

function getEffectiveQuizTimes(user, config) {
  const custom = user?.quizSchedule || null;
  return {
    startTime: custom?.startTime || config?.startTime || '',
    endTime: custom?.endTime || config?.endTime || '',
    isCustom: Boolean(custom?.startTime || custom?.endTime)
  };
}

// ==================== VIDEO INSTRUCTIONS ====================

export async function getVideoInstructions() {
  const s = await getVideoScheduleSettings();
  return s.videoInstructions;
}

export async function saveVideoInstructions(text) {
  const { db } = ensureFirebaseReady();
  const clean = String(text || '');
  await setDoc(doc(db, 'settings', 'general'), { videoInstructions: clean }, { merge: true });
  return clean;
}

export async function getAdminVideos() {
  const [users, settings] = await Promise.all([
    getAllUsers(),
    getVideoScheduleSettings()
  ]);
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
  return {
    videoStartTime: settings.videoStartTime,
    videoDeadline: settings.videoDeadline,
    videoInstructions: settings.videoInstructions,
    videos,
    users
  };
}

export async function deleteUserVideo(userId) {
  const { db } = ensureFirebaseReady();
  await updateDoc(doc(db, 'users', userId), { video: null });
}

export async function getUserVideoStatus(userId) {
  const [user, settings] = await Promise.all([
    fetchUserProfile(userId),
    getVideoScheduleSettings()
  ]);
  const win = getEffectiveVideoWindow(user, settings);
  return {
    videoStartTime: win.startTime,
    videoDeadline: win.endTime,
    isCustomSchedule: win.isCustom,
    videoInstructions: settings.videoInstructions,
    isNotStarted: win.isNotStarted,
    isExpired: win.isExpired,
    canUpload: win.canUpload,
    windowStatus: win.status,
    windowMessage: win.message,
    video: user?.video || null
  };
}

export async function uploadUserVideo(userId, file, onProgress) {
  if (!isVideoFile(file)) {
    throw new Error('Please select a valid video file (e.g. MP4, MOV, M4V, WebM).');
  }
  const { db } = ensureFirebaseReady();
  const [user, settings] = await Promise.all([
    fetchUserProfile(userId),
    getVideoScheduleSettings()
  ]);
  if (!user) throw new Error('User account not found.');

  const win = getEffectiveVideoWindow(user, settings);
  if (!win.canUpload) {
    throw new Error(win.message);
  }

  const up = await uploadToFreeStorage(`videos/${userId}`, file, onProgress);

  const [latestUser, latestSettings] = await Promise.all([
    fetchUserProfile(userId),
    getVideoScheduleSettings()
  ]);
  const latestWin = getEffectiveVideoWindow(latestUser, latestSettings);
  if (!latestWin.canUpload) {
    throw new Error(latestWin.message);
  }

  const videoData = {
    originalName: file.name,
    mimeType: file.type || (String(file.name || '').toLowerCase().endsWith('.mov') ? 'video/quicktime' : 'video/mp4'),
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
    return {
      instructions: DEFAULT_INSTRUCTIONS,
      startTime: '',
      endTime: '',
      sections: [],
      shuffleQuestions: false,
      shuffleMode: 'all'
    };
  }
  const data = snap.data();
  const sections = Array.isArray(data.sections)
    ? [...data.sections]
        .filter((s) => s && s.id && s.name)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    : [];
  return {
    instructions: data.instructions !== undefined ? data.instructions : DEFAULT_INSTRUCTIONS,
    startTime: data.startTime || '',
    endTime: data.endTime || '',
    sections,
    shuffleQuestions: Boolean(data.shuffleQuestions),
    shuffleMode: data.shuffleMode === 'within_sections' ? 'within_sections' : 'all'
  };
}

export async function saveQuizConfig({
  instructions,
  startTime,
  endTime,
  shuffleQuestions,
  shuffleMode
}) {
  if (startTime && endTime && new Date(startTime).getTime() >= new Date(endTime).getTime()) {
    throw new Error('Quiz ending date & time must be after starting date & time.');
  }
  const { db } = ensureFirebaseReady();
  const patch = { instructions, startTime, endTime };
  if (typeof shuffleQuestions === 'boolean') {
    patch.shuffleQuestions = shuffleQuestions;
  }
  if (shuffleMode === 'all' || shuffleMode === 'within_sections') {
    patch.shuffleMode = shuffleMode;
  }
  await setDoc(doc(db, 'quiz', 'config'), patch, { merge: true });
}

export async function saveQuizSections(sections) {
  const { db } = ensureFirebaseReady();
  const clean = (Array.isArray(sections) ? sections : [])
    .map((s, idx) => ({
      id: String(s.id || `sec_${Date.now()}_${idx}`),
      name: String(s.name || '').trim(),
      description: String(s.description || '').trim(),
      order: idx
    }))
    .filter((s) => s.name);
  await setDoc(doc(db, 'quiz', 'config'), { sections: clean }, { merge: true });
  return clean;
}

export async function deleteQuizSection(sectionId, currentSections = null) {
  const { db } = ensureFirebaseReady();
  const sections = currentSections || (await getQuizConfig()).sections;
  const nextSections = sections
    .filter((s) => s.id !== sectionId)
    .map((s, idx) => ({ ...s, order: idx }));
  await setDoc(doc(db, 'quiz', 'config'), { sections: nextSections }, { merge: true });

  // Safely unassign any questions under the deleted section so no questions are lost
  const qSnap = await getDocs(collection(db, 'quiz_questions'));
  const toUpdate = qSnap.docs.filter((d) => d.data().sectionId === sectionId);
  await Promise.all(toUpdate.map((d) => updateDoc(doc(db, 'quiz_questions', d.id), { sectionId: '' })));
  return nextSections;
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildOrderedQuestionsForUser(questions, config) {
  const sections = Array.isArray(config?.sections) ? config.sections : [];
  const sectionOrderMap = new Map(sections.map((s, idx) => [s.id, idx]));
  const sectionNameMap = new Map(sections.map((s) => [s.id, s.name]));

  const enriched = questions.map((q) => ({
    ...q,
    sectionId: q.sectionId || '',
    sectionName: (q.sectionId && sectionNameMap.get(q.sectionId)) || ''
  }));

  const orderGroup = (list) => {
    if (config?.shuffleQuestions) {
      if (config.shuffleMode === 'within_sections' && sections.length > 0) {
        const grouped = new Map();
        for (const q of list) {
          const key = q.sectionId && sectionOrderMap.has(q.sectionId) ? q.sectionId : '__none__';
          if (!grouped.has(key)) grouped.set(key, []);
          grouped.get(key).push(q);
        }
        const ordered = [];
        for (const sec of sections) {
          if (grouped.has(sec.id)) ordered.push(...shuffleArray(grouped.get(sec.id)));
        }
        if (grouped.has('__none__')) {
          ordered.push(...shuffleArray(grouped.get('__none__')));
        }
        return ordered;
      }
      return shuffleArray(list);
    }

    // Default order: grouped by section order (uncategorized last), then question order
    if (sections.length > 0) {
      return [...list].sort((a, b) => {
        const aSec = sectionOrderMap.has(a.sectionId) ? sectionOrderMap.get(a.sectionId) : Number.MAX_SAFE_INTEGER;
        const bSec = sectionOrderMap.has(b.sectionId) ? sectionOrderMap.get(b.sectionId) : Number.MAX_SAFE_INTEGER;
        if (aSec !== bSec) return aSec - bSec;
        return (a.order || 0) - (b.order || 0);
      });
    }

    return list;
  };

  // Always show ALL multiple-choice (optional) questions first, and ALL descriptive questions last
  const mcqQuestions = enriched.filter((q) => q.type !== 'descriptive');
  const descQuestions = enriched.filter((q) => q.type === 'descriptive');
  return [...orderGroup(mcqQuestions), ...orderGroup(descQuestions)];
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
  const sectionId = String(payload.sectionId || '').trim();
  const rawDir = String(payload.textDir || 'auto').toLowerCase();
  const textDir = (rawDir === 'rtl' || rawDir === 'ltr') ? rawDir : 'auto';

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
      sectionId,
      textDir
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
      sectionId,
      textDir,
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

export async function getAllSubmissions(existingUsers = null) {
  const { db } = ensureFirebaseReady();
  const [subSnap, users] = await Promise.all([
    getDocs(collection(db, 'quiz_submissions')),
    existingUsers ? Promise.resolve(existingUsers) : getAllUsers()
  ]);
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
    .sort((a, b) => {
      const aDone = a.status === 'submitted' && Boolean(a.submittedAt);
      const bDone = b.status === 'submitted' && Boolean(b.submittedAt);
      if (aDone !== bDone) return aDone ? -1 : 1;
      const aTime = new Date(a.submittedAt || a.startedAt || 0).getTime() || 0;
      const bTime = new Date(b.submittedAt || b.startedAt || 0).getTime() || 0;
      return aTime - bTime;
    });
}

export async function getAdminQuizData() {
  const [config, questions, users] = await Promise.all([
    getQuizConfig(),
    getQuizQuestions(),
    getAllUsers()
  ]);
  const submissions = await getAllSubmissions(users);
  const maxScore = questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
  return {
    quiz: { ...config, questions, maxScore },
    submissions,
    users
  };
}

export async function deleteQuizSubmission(subId) {
  const { db } = ensureFirebaseReady();
  await deleteDoc(doc(db, 'quiz_submissions', subId));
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
  const [user, config, questions, subSnap] = await Promise.all([
    fetchUserProfile(userId),
    getQuizConfig(),
    getQuizQuestions(),
    getDoc(doc(db, 'quiz_submissions', userId))
  ]);

  const effectiveTimes = getEffectiveQuizTimes(user, config);
  const totalMaxPoints = questions.reduce((s, q) => s + (Number(q.points) || 0), 0);

  if (subSnap.exists()) {
    let sub = subSnap.data();
    const endMs = effectiveTimes.endTime ? new Date(effectiveTimes.endTime).getTime() : null;
    if (sub.status === 'in_progress' && endMs && Date.now() > endMs) {
      try {
        await submitUserQuiz(userId, {
          answers: (sub.answers || []).map((a) => ({
            questionId: a.questionId,
            selectedOptionIndex: a.selectedOptionIndex ?? null,
            textAnswer: a.textAnswer || ''
          })),
          malpractice: false,
          malpracticeReason: '',
          autoSubmittedBySchedule: true
        });
        const refreshed = await getDoc(doc(db, 'quiz_submissions', userId));
        if (refreshed.exists()) sub = refreshed.data();
      } catch {
        // Ignore auto-finalize error and display current record
      }
    }
    return {
      instructions: config.instructions,
      startTime: effectiveTimes.startTime,
      endTime: effectiveTimes.endTime,
      isCustomSchedule: effectiveTimes.isCustom,
      questionCount: questions.length,
      totalMaxPoints,
      attempted: true,
      canStart: false,
      status: sub.status,
      malpractice: sub.malpractice,
      malpracticeReason: sub.malpracticeReason,
      autoSubmittedBySchedule: Boolean(sub.autoSubmittedBySchedule),
      submittedAt: sub.submittedAt,
      published: Boolean(sub.published),
      result: sub.published
        ? {
            totalScore: sub.totalScore,
            maxScore: sub.maxScore,
            answers: (sub.answers || []).map((a) => ({
              questionText: a.questionText,
              sectionName: a.sectionName || '',
              textDir: a.textDir || 'auto',
              type: a.type,
              awardedPoints: a.awardedPoints,
              maxPoints: a.maxPoints
            }))
          }
        : null
    };
  }

  const windowInfo = getQuizWindowStatus(effectiveTimes, questions);
  return {
    instructions: config.instructions,
    startTime: effectiveTimes.startTime,
    endTime: effectiveTimes.endTime,
    isCustomSchedule: effectiveTimes.isCustom,
    questionCount: questions.length,
    totalMaxPoints,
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

  const [freshUser, config, questions] = await Promise.all([
    fetchUserProfile(user.id),
    getQuizConfig(),
    getQuizQuestions()
  ]);
  const effectiveTimes = getEffectiveQuizTimes(freshUser || user, config);
  const windowInfo = getQuizWindowStatus(effectiveTimes, questions);
  if (!windowInfo.canStart) {
    throw new Error(windowInfo.message);
  }

  const orderedQuestions = buildOrderedQuestionsForUser(questions, config);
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
    shuffled: Boolean(config.shuffleQuestions),
    answers: orderedQuestions.map((q, idx) => ({
      questionId: q.id,
      questionText: q.text,
      sectionId: q.sectionId || '',
      sectionName: q.sectionName || '',
      textDir: q.textDir || 'auto',
      displayOrder: idx + 1,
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
    endTime: effectiveTimes.endTime || '',
    questions: orderedQuestions.map((q) => ({
      id: q.id,
      type: q.type,
      text: q.text,
      sectionId: q.sectionId || '',
      sectionName: q.sectionName || '',
      textDir: q.textDir || 'auto',
      options: q.options || [],
      points: q.points,
      timeLimit: q.timeLimit,
      required: q.required
    }))
  };
}

export async function submitUserQuiz(userId, { answers, malpractice, malpracticeReason, autoSubmittedBySchedule = false }) {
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
    malpracticeReason: String(malpracticeReason || '').trim(),
    autoSubmittedBySchedule: Boolean(autoSubmittedBySchedule)
  });

  return { ok: true, malpractice: Boolean(malpractice), autoSubmittedBySchedule: Boolean(autoSubmittedBySchedule) };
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
  const [user, videoSettings, config, questions, subSnap] = await Promise.all([
    fetchUserProfile(userId),
    getVideoScheduleSettings(),
    getQuizConfig(),
    getQuizQuestions(),
    getDoc(doc(db, 'quiz_submissions', userId))
  ]);

  const effectiveVideo = getEffectiveVideoWindow(user, videoSettings);
  const effectiveQuiz = getEffectiveQuizTimes(user, config);
  const maxQuizScore = questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
  const sub = subSnap.exists() ? subSnap.data() : null;

  return {
    videoUploaded: Boolean(user?.video),
    videoStartTime: effectiveVideo.startTime,
    videoDeadline: effectiveVideo.endTime,
    quizStartTime: effectiveQuiz.startTime,
    quizEndTime: effectiveQuiz.endTime,
    quizSubmitted: Boolean(sub),
    quizPublished: Boolean(sub?.published),
    quizScore: sub?.published ? sub.totalScore : null,
    maxQuizScore: sub?.published ? sub.maxScore : maxQuizScore
  };
}

// ==================== FILES (PDF & WORD SUBMISSION) ====================

export async function getFilesScheduleSettings() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'general'));
  if (!snap.exists()) {
    return {
      filesStartTime: '',
      filesEndTime: '',
      filesInstructions: DEFAULT_FILES_INSTRUCTIONS
    };
  }
  const data = snap.data();
  const rawInstr = data.filesInstructions;
  return {
    filesStartTime: data.filesStartTime || '',
    filesEndTime: data.filesEndTime || '',
    filesInstructions: (rawInstr !== undefined && rawInstr !== null && String(rawInstr).trim() !== '')
      ? String(rawInstr)
      : DEFAULT_FILES_INSTRUCTIONS
  };
}

export async function saveFilesScheduleSettings({ filesStartTime = '', filesEndTime = '' }) {
  if (filesStartTime && filesEndTime && new Date(filesStartTime).getTime() >= new Date(filesEndTime).getTime()) {
    throw new Error('End date & time must be after start date & time.');
  }
  const { db } = ensureFirebaseReady();
  await setDoc(
    doc(db, 'settings', 'general'),
    { filesStartTime: filesStartTime || '', filesEndTime: filesEndTime || '' },
    { merge: true }
  );
}

export async function saveFilesInstructions(text) {
  const { db } = ensureFirebaseReady();
  const clean = String(text || '');
  await setDoc(doc(db, 'settings', 'general'), { filesInstructions: clean }, { merge: true });
  return clean;
}

function getEffectiveFilesWindow(settings) {
  const startTime = settings?.filesStartTime || '';
  const endTime = settings?.filesEndTime || '';
  const now = Date.now();
  const startMs = startTime ? new Date(startTime).getTime() : null;
  const endMs = endTime ? new Date(endTime).getTime() : null;

  if (!startMs || !endMs) {
    return {
      startTime,
      endTime,
      canUpload: false,
      status: 'not_scheduled',
      message: 'File upload schedule has not been set by the Admin yet.'
    };
  }
  if (now < startMs) {
    return {
      startTime,
      endTime,
      canUpload: false,
      status: 'upcoming',
      message: 'File upload has not started yet. Please check the scheduled start time.'
    };
  }
  if (now > endMs) {
    return {
      startTime,
      endTime,
      canUpload: false,
      status: 'closed',
      message: 'File upload window has closed. Upload and replace options are disabled.'
    };
  }
  return {
    startTime,
    endTime,
    canUpload: true,
    status: 'open',
    message: 'File upload is currently open.'
  };
}

export async function getAdminFiles() {
  const [users, settings] = await Promise.all([
    getAllUsers(),
    getFilesScheduleSettings()
  ]);
  const files = users
    .filter((u) => Boolean(u.uploadedFile))
    .map((u) => ({
      userId: u.id,
      name: u.name,
      registerId: u.registerId || 'Unassigned',
      place: u.place,
      profilePic: u.profilePic || '',
      file: u.uploadedFile
    }))
    .sort((a, b) => new Date(b.file.uploadedAt || 0) - new Date(a.file.uploadedAt || 0));

  return {
    filesStartTime: settings.filesStartTime,
    filesEndTime: settings.filesEndTime,
    filesInstructions: settings.filesInstructions,
    window: getEffectiveFilesWindow(settings),
    files
  };
}

export async function deleteUserFile(userId) {
  const { db } = ensureFirebaseReady();
  await updateDoc(doc(db, 'users', userId), { uploadedFile: null });
}

export async function getUserFilesStatus(userId) {
  const [user, settings] = await Promise.all([
    fetchUserProfile(userId),
    getFilesScheduleSettings()
  ]);
  const win = getEffectiveFilesWindow(settings);
  return {
    filesStartTime: win.startTime,
    filesEndTime: win.endTime,
    filesInstructions: settings.filesInstructions,
    canUpload: win.canUpload,
    windowStatus: win.status,
    windowMessage: win.message,
    file: user?.uploadedFile || null
  };
}

export async function uploadUserFile(userId, file, onProgress) {
  if (!isDocumentFile(file)) {
    throw new Error('Only PDF (.pdf) and Word (.doc, .docx) files are allowed.');
  }
  if (file.size >= MAX_DOCUMENT_BYTES) {
    throw new Error('File size must be under 50 MB. Please compress the file and try again.');
  }

  const { db } = ensureFirebaseReady();
  const [user, settings] = await Promise.all([
    fetchUserProfile(userId),
    getFilesScheduleSettings()
  ]);
  if (!user) throw new Error('User account not found.');

  const win = getEffectiveFilesWindow(settings);
  if (!win.canUpload) {
    throw new Error(win.message);
  }

  const up = await uploadDocumentToFreeStorage(`files/${userId}`, file, onProgress);

  // Re-check schedule window right before saving
  const latestSettings = await getFilesScheduleSettings();
  const latestWin = getEffectiveFilesWindow(latestSettings);
  if (!latestWin.canUpload) {
    throw new Error(latestWin.message);
  }

  const nameStr = String(file.name || 'document');
  const extMatch = nameStr.match(/\.(pdf|doc|docx)$/i);
  const ext = extMatch ? extMatch[0].toLowerCase() : (file.type === 'application/pdf' ? '.pdf' : '.docx');

  const fileData = {
    originalName: nameStr,
    extension: ext,
    mimeType: file.type || (ext === '.pdf' ? 'application/pdf' : (ext === '.doc' ? 'application/msword' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
    url: up.url,
    storagePath: up.storagePath,
    size: file.size,
    uploadedAt: new Date().toISOString()
  };

  await updateDoc(doc(db, 'users', userId), { uploadedFile: fileData });
  return fileData;
}

// ==================== LIVE SPIN WHEEL (ADMIN & USER) ====================

const SPIN_PALETTE = [
  '#312e81', '#b45309', '#0f766e', '#6d28d9',
  '#be123c', '#1d4ed8', '#047857', '#a21caf',
  '#c2410c', '#1e40af', '#4338ca', '#15803d'
];

export async function getSpinWheelState() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'spin'));
  return snap.exists() ? snap.data() : null;
}

export function subscribeSpinWheel(onChange, onError) {
  const { db } = ensureFirebaseReady();
  return onSnapshot(
    doc(db, 'settings', 'spin'),
    (snap) => {
      onChange(snap.exists() ? snap.data() : null);
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
}

export async function createOrUpdateSpinWheel({ title = 'Al-Bayan Live Spin', selectedUsers = [] }) {
  if (!Array.isArray(selectedUsers) || selectedUsers.length < 2) {
    throw new Error('Please select at least 2 teams/users to create the spin wheel.');
  }
  const { db } = ensureFirebaseReady();
  const items = selectedUsers.map((u, idx) => ({
    userId: String(u.id || u.userId || ''),
    name: String(u.name || 'Participant').trim(),
    teammateName: String(u.teammate?.name ?? u.teammateName ?? '').trim(),
    registerId: String(u.registerId || 'Unassigned').trim(),
    college: String(u.college || u.teammate?.college || '').trim(),
    color: SPIN_PALETTE[idx % SPIN_PALETTE.length]
  }));

  const payload = {
    title: String(title || 'Al-Bayan Live Spin').trim() || 'Al-Bayan Live Spin',
    items,
    spinId: '',
    status: 'idle',
    startedAt: 0,
    durationMs: 8000,
    fastDurationMs: 5000,
    slowDurationMs: 3000,
    winnerIndex: -1,
    winner: null,
    startRotationDeg: 0,
    targetRotationDeg: 0,
    updatedAt: new Date().toISOString()
  };

  await setDoc(doc(db, 'settings', 'spin'), payload);
  return payload;
}

export async function triggerSpinWheel(currentState) {
  if (!currentState || !Array.isArray(currentState.items) || currentState.items.length < 2) {
    throw new Error('Create a spin wheel with at least 2 teams first.');
  }
  const { db } = ensureFirebaseReady();
  const items = currentState.items;
  const n = items.length;
  const sliceAngle = 360 / n;

  // Pick a random winner using crypto if available
  let winnerIndex = 0;
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    winnerIndex = arr[0] % n;
  } else {
    winnerIndex = Math.floor(Math.random() * n);
  }

  const prevRot = Number(currentState.targetRotationDeg) || 0;
  const baseNorm = ((prevRot % 360) + 360) % 360;
  // Center of winner slice in clockwise degrees from top pointer (12 o'clock)
  const sliceCenter = (winnerIndex + 0.5) * sliceAngle;
  // Desired modulo-360 rotation so sliceCenter sits directly under top pointer (0 deg)
  const desiredMod = ((360 - sliceCenter) % 360 + 360) % 360;
  let extraAlign = desiredMod - baseNorm;
  if (extraAlign < 0) extraAlign += 360;

  // High speed spin for 5s + smooth slowdown for 3s (~11 full rotations total)
  const fullTurns = 11;
  const targetRotationDeg = prevRot + fullTurns * 360 + extraAlign;

  const winnerItem = items[winnerIndex];
  const spinPatch = {
    spinId: `spin_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    status: 'spinning',
    startedAt: Date.now(),
    durationMs: 8000,
    fastDurationMs: 5000,
    slowDurationMs: 3000,
    winnerIndex,
    winner: {
      userId: winnerItem.userId,
      name: winnerItem.name,
      teammateName: winnerItem.teammateName || '',
      registerId: winnerItem.registerId || 'Unassigned',
      college: winnerItem.college || ''
    },
    startRotationDeg: prevRot,
    targetRotationDeg,
    updatedAt: new Date().toISOString()
  };

  await setDoc(doc(db, 'settings', 'spin'), spinPatch, { merge: true });
  return { ...currentState, ...spinPatch };
}

export async function markSpinWheelStopped(spinId) {
  if (!spinId) return;
  try {
    const { db } = ensureFirebaseReady();
    await updateDoc(doc(db, 'settings', 'spin'), {
      status: 'stopped',
      stoppedAt: new Date().toISOString()
    });
  } catch {
    // Non-critical status sync
  }
}

export async function removeItemFromSpinWheel(currentState, userId) {
  if (!currentState || !Array.isArray(currentState.items)) return null;
  const nextItems = currentState.items
    .filter((item) => item.userId !== userId)
    .map((item, idx) => ({ ...item, color: SPIN_PALETTE[idx % SPIN_PALETTE.length] }));
  const { db } = ensureFirebaseReady();
  const patch = {
    items: nextItems,
    spinId: '',
    status: 'idle',
    startedAt: 0,
    winnerIndex: -1,
    winner: null,
    startRotationDeg: 0,
    targetRotationDeg: 0,
    updatedAt: new Date().toISOString()
  };
  await setDoc(doc(db, 'settings', 'spin'), patch, { merge: true });
  return { ...currentState, ...patch };
}

export async function clearSpinWheel() {
  const { db } = ensureFirebaseReady();
  await deleteDoc(doc(db, 'settings', 'spin'));
}

// ==================== FINAL ROUND REGISTRATION & CODE LETTER SPIN ====================

export const REG_CODE_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export async function getRegistrationData() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'registration'));
  if (!snap.exists()) {
    return {
      codeLetters: REG_CODE_LETTERS,
      entries: {},
      removedUserIds: [],
      updatedAt: ''
    };
  }
  const data = snap.data();
  return {
    codeLetters: Array.isArray(data.codeLetters) && data.codeLetters.length > 0
      ? data.codeLetters
      : REG_CODE_LETTERS,
    entries: data.entries && typeof data.entries === 'object' ? data.entries : {},
    removedUserIds: Array.isArray(data.removedUserIds) ? data.removedUserIds : [],
    updatedAt: data.updatedAt || ''
  };
}

export function subscribeRegistrationData(onChange, onError) {
  const { db } = ensureFirebaseReady();
  return onSnapshot(
    doc(db, 'settings', 'registration'),
    (snap) => {
      const data = snap.exists() ? snap.data() : {};
      onChange({
        codeLetters: Array.isArray(data.codeLetters) && data.codeLetters.length > 0
          ? data.codeLetters
          : REG_CODE_LETTERS,
        entries: data.entries && typeof data.entries === 'object' ? data.entries : {},
        removedUserIds: Array.isArray(data.removedUserIds) ? data.removedUserIds : [],
        updatedAt: data.updatedAt || ''
      });
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
}

export async function saveUserRegistrationAttendance(userId, present) {
  const { db } = ensureFirebaseReady();
  const regRef = doc(db, 'settings', 'registration');
  const snap = await getDoc(regRef);
  const existing = snap.exists() ? snap.data() : {};
  const entries = { ...(existing.entries || {}) };
  const prev = entries[userId] || {};
  entries[userId] = {
    userId,
    present: Boolean(present),
    codeLetter: prev.codeLetter || '',
    updatedAt: new Date().toISOString()
  };
  await setDoc(
    regRef,
    { codeLetters: REG_CODE_LETTERS, entries, updatedAt: new Date().toISOString() },
    { merge: true }
  );
  return entries[userId];
}

export async function saveAllRegistrationAttendance(attendanceMap) {
  const { db } = ensureFirebaseReady();
  const regRef = doc(db, 'settings', 'registration');
  const snap = await getDoc(regRef);
  const existing = snap.exists() ? snap.data() : {};
  const entries = { ...(existing.entries || {}) };
  const now = new Date().toISOString();
  for (const [uid, isPresent] of Object.entries(attendanceMap || {})) {
    const prev = entries[uid] || {};
    entries[uid] = {
      userId: uid,
      present: Boolean(isPresent),
      codeLetter: prev.codeLetter || '',
      updatedAt: now
    };
  }
  await setDoc(
    regRef,
    { codeLetters: REG_CODE_LETTERS, entries, updatedAt: now },
    { merge: true }
  );
  return entries;
}

export async function assignUserCodeLetter(userId, letter) {
  const cleanLetter = String(letter || '').trim().toUpperCase();
  if (!REG_CODE_LETTERS.includes(cleanLetter)) {
    throw new Error('Invalid code letter.');
  }
  const { db } = ensureFirebaseReady();
  const regRef = doc(db, 'settings', 'registration');
  const snap = await getDoc(regRef);
  const existing = snap.exists() ? snap.data() : {};
  const entries = { ...(existing.entries || {}) };
  const conflict = Object.entries(entries).find(
    ([uid, e]) => uid !== userId && String(e?.codeLetter || '').toUpperCase() === cleanLetter
  );
  if (conflict) {
    throw new Error(`Code letter ${cleanLetter} is already assigned to another team.`);
  }
  const prev = entries[userId] || {};
  entries[userId] = {
    userId,
    present: Boolean(prev.present),
    codeLetter: cleanLetter,
    updatedAt: new Date().toISOString()
  };
  await setDoc(
    regRef,
    { codeLetters: REG_CODE_LETTERS, entries, updatedAt: new Date().toISOString() },
    { merge: true }
  );
  return entries[userId];
}

export async function resetUserCodeLetter(userId) {
  const { db } = ensureFirebaseReady();
  const regRef = doc(db, 'settings', 'registration');
  const snap = await getDoc(regRef);
  const existing = snap.exists() ? snap.data() : {};
  const entries = { ...(existing.entries || {}) };
  const prev = entries[userId] || {};
  entries[userId] = {
    userId,
    present: Boolean(prev.present),
    codeLetter: '',
    updatedAt: new Date().toISOString()
  };
  await setDoc(
    regRef,
    { codeLetters: REG_CODE_LETTERS, entries, updatedAt: new Date().toISOString() },
    { merge: true }
  );
  return entries[userId];
}

export async function removeUserFromRegistration(userId) {
  const { db } = ensureFirebaseReady();
  const regRef = doc(db, 'settings', 'registration');
  const snap = await getDoc(regRef);
  const existing = snap.exists() ? snap.data() : {};
  const removed = new Set(Array.isArray(existing.removedUserIds) ? existing.removedUserIds : []);
  removed.add(userId);
  const entries = { ...(existing.entries || {}) };
  if (entries[userId]) {
    delete entries[userId];
  }
  await setDoc(
    regRef,
    {
      codeLetters: REG_CODE_LETTERS,
      entries,
      removedUserIds: Array.from(removed),
      updatedAt: new Date().toISOString()
    },
    { merge: true }
  );
}

export async function restoreRemovedRegistrationUsers() {
  const { db } = ensureFirebaseReady();
  const regRef = doc(db, 'settings', 'registration');
  await setDoc(
    regRef,
    { removedUserIds: [], updatedAt: new Date().toISOString() },
    { merge: true }
  );
}

// ==================== FINAL ROUND PROGRAM RESULTS (ADMIN ONLY) ====================

export const FINAL_PROGRAMS = [
  { key: 'qirath', label: "Qira'th" },
  { key: 'munafasa', label: 'Thanafus' },
  { key: 'quiz', label: 'Quiz' },
  { key: 'special', label: 'Special Session' }
];

export async function getAdminFinalResultsData() {
  const { db } = ensureFirebaseReady();
  const [users, elimSnap, regData, finalSnap, thScoresSnap, qzScoresSnap] = await Promise.all([
    getAllUsers(),
    getDoc(doc(db, 'settings', 'results')),
    getRegistrationData(),
    getDoc(doc(db, 'settings', 'final_results')),
    getDoc(doc(db, 'settings', 'thanafus_scores')),
    getDoc(doc(db, 'settings', 'quiz_stage_scores'))
  ]);

  const elimData = elimSnap.exists() ? elimSnap.data() : {};
  const statuses = elimData.statuses || {};
  const entries = regData.entries || {};

  const selectedUsers = users
    .filter((u) => statuses[u.id] === 'selected')
    .map((u) => ({
      ...u,
      codeLetter: String(entries[u.id]?.codeLetter || '').trim().toUpperCase()
    }))
    .sort((a, b) => {
      // Sort nicely by Code Letter first if assigned, else Register ID / Name
      if (a.codeLetter && b.codeLetter) return a.codeLetter.localeCompare(b.codeLetter);
      if (a.codeLetter) return -1;
      if (b.codeLetter) return 1;
      return String(a.registerId || a.name || '').localeCompare(String(b.registerId || b.name || ''));
    });

  const finalData = finalSnap.exists() ? finalSnap.data() : {};
  const rawPrograms = finalData.programs && typeof finalData.programs === 'object' ? finalData.programs : {};
  const programs = {};
  for (const p of FINAL_PROGRAMS) {
    programs[p.key] = rawPrograms[p.key] && typeof rawPrograms[p.key] === 'object' ? { ...rawPrograms[p.key] } : {};
  }

  // Always reflect totals calculated in Thanafus-R inside Result -> Thanafus
  const thNorm = normalizeThanafusScoresDoc(thScoresSnap.exists() ? thScoresSnap.data() : null);
  const thTotals = computeQuestionMapTotals(thNorm.questions);
  for (const [uid, tot] of Object.entries(thTotals)) {
    programs.munafasa[uid] = tot;
  }

  // Always reflect totals calculated in R-Quiz inside Result -> Quiz
  const qzNorm = normalizeQuizStageScoresDoc(qzScoresSnap.exists() ? qzScoresSnap.data() : null);
  const qzTotals = computeQuestionMapTotals(qzNorm.questions);
  for (const [uid, tot] of Object.entries(qzTotals)) {
    programs.quiz[uid] = tot;
  }

  return {
    selectedUsers,
    programs,
    updatedAt: finalData.updatedAt || ''
  };
}

export async function saveFinalProgramPoints(programKey, pointsMap) {
  const valid = FINAL_PROGRAMS.some((p) => p.key === programKey);
  if (!valid) throw new Error('Invalid program.');
  const { db } = ensureFirebaseReady();
  const docRef = doc(db, 'settings', 'final_results');
  const cleanMap = {};
  for (const [uid, val] of Object.entries(pointsMap || {})) {
    const num = Number(val);
    cleanMap[uid] = Number.isFinite(num) && num >= 0 ? num : 0;
  }
  const updatedAt = new Date().toISOString();
  // Nested merge so multiple admins saving different programs simultaneously never overwrite each other
  await setDoc(docRef, { programs: { [programKey]: cleanMap }, updatedAt }, { merge: true });
  return { programs: { [programKey]: cleanMap }, updatedAt };
}

// ==================== QUESTION-WISE SCORING HELPERS (THANAFUS-R & R-QUIZ) ====================

export const THANAFUS_Q_COUNT = 15;

function cleanMarkVal(raw) {
  if (raw === '' || raw === null || raw === undefined) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

function cleanUserMarkMap(rawMap) {
  const out = {};
  if (rawMap && typeof rawMap === 'object') {
    for (const [uid, v] of Object.entries(rawMap)) {
      if (!uid) continue;
      out[uid] = cleanMarkVal(v);
    }
  }
  return out;
}

function computeQuestionMapTotals(questionsMap) {
  const totals = {};
  if (!questionsMap || typeof questionsMap !== 'object') return totals;
  for (const userMap of Object.values(questionsMap)) {
    if (!userMap || typeof userMap !== 'object') continue;
    for (const [uid, val] of Object.entries(userMap)) {
      const n = cleanMarkVal(val);
      totals[uid] = Math.round(((totals[uid] || 0) + n) * 100) / 100;
    }
  }
  return totals;
}

function normalizeThanafusScoresDoc(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const questions = {};
  for (let i = 1; i <= THANAFUS_Q_COUNT; i++) {
    questions[String(i)] = {};
  }
  // Seed from legacy per-user format if present
  if (data.scores && typeof data.scores === 'object') {
    for (const [uid, entry] of Object.entries(data.scores)) {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.q)) continue;
      for (let i = 0; i < THANAFUS_Q_COUNT; i++) {
        const val = cleanMarkVal(entry.q[i]);
        if (val > 0 || questions[String(i + 1)][uid] === undefined) {
          questions[String(i + 1)][uid] = val;
        }
      }
    }
  }
  // Overlay question-wise format (authoritative)
  if (data.questions && typeof data.questions === 'object') {
    for (const [qKey, userMap] of Object.entries(data.questions)) {
      const qn = Number(qKey);
      if (!Number.isInteger(qn) || qn < 1 || qn > THANAFUS_Q_COUNT) continue;
      questions[String(qn)] = {
        ...(questions[String(qn)] || {}),
        ...cleanUserMarkMap(userMap)
      };
    }
  }
  return {
    questionCount: THANAFUS_Q_COUNT,
    questions,
    totals: computeQuestionMapTotals(questions),
    updatedAt: data.updatedAt || ''
  };
}

export async function getThanafusScoresData() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'thanafus_scores'));
  return normalizeThanafusScoresDoc(snap.exists() ? snap.data() : null);
}

export function subscribeThanafusScoresData(onChange, onError) {
  const { db } = ensureFirebaseReady();
  return onSnapshot(
    doc(db, 'settings', 'thanafus_scores'),
    (snap) => {
      onChange(normalizeThanafusScoresDoc(snap.exists() ? snap.data() : null));
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
}

export async function saveThanafusQuestionMarks(qNum, marksByUser) {
  const num = Number(qNum);
  if (!Number.isInteger(num) || num < 1 || num > THANAFUS_Q_COUNT) {
    throw new Error('Invalid question number (1–15).');
  }
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'thanafus_scores');
  const cleanMap = cleanUserMarkMap(marksByUser);
  const now = new Date().toISOString();

  // Deep merge ONLY this question so multiple admins scoring different questions never overwrite each other
  await setDoc(ref, { questions: { [String(num)]: cleanMap }, updatedAt: now }, { merge: true });

  // Recompute totals from latest doc & sync into Result -> Thanafus (munafasa)
  const freshSnap = await getDoc(ref);
  const freshNorm = normalizeThanafusScoresDoc(freshSnap.exists() ? freshSnap.data() : null);
  await setDoc(
    doc(db, 'settings', 'final_results'),
    { programs: { munafasa: freshNorm.totals }, updatedAt: now },
    { merge: true }
  );
  return freshNorm;
}

// ==================== R-QUIZ (ADMIN-ONLY UNLIMITED QUESTION SCORING) ====================

function normalizeQuizStageScoresDoc(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const questions = {};
  let maxKey = 0;
  if (data.questions && typeof data.questions === 'object') {
    for (const [qKey, userMap] of Object.entries(data.questions)) {
      const qn = Number(qKey);
      if (!Number.isInteger(qn) || qn < 1) continue;
      if (qn > maxKey) maxKey = qn;
      questions[String(qn)] = cleanUserMarkMap(userMap);
    }
  }
  const rawCount = Math.round(Number(data.questionCount) || 0);
  const questionCount = Math.max(1, rawCount, maxKey);
  for (let i = 1; i <= questionCount; i++) {
    if (!questions[String(i)]) questions[String(i)] = {};
  }
  return {
    questionCount,
    questions,
    totals: computeQuestionMapTotals(questions),
    updatedAt: data.updatedAt || ''
  };
}

export async function getQuizStageScoresData() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'quiz_stage_scores'));
  return normalizeQuizStageScoresDoc(snap.exists() ? snap.data() : null);
}

export function subscribeQuizStageScoresData(onChange, onError) {
  const { db } = ensureFirebaseReady();
  return onSnapshot(
    doc(db, 'settings', 'quiz_stage_scores'),
    (snap) => {
      onChange(normalizeQuizStageScoresDoc(snap.exists() ? snap.data() : null));
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
}

export async function saveQuizStageQuestionMarks(qNum, marksByUser, minCount = 1) {
  const num = Number(qNum);
  if (!Number.isInteger(num) || num < 1) {
    throw new Error('Invalid question number.');
  }
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'quiz_stage_scores');
  const cleanMap = cleanUserMarkMap(marksByUser);
  const now = new Date().toISOString();
  const nextCount = Math.max(1, Number(minCount) || 1, num);

  await setDoc(
    ref,
    { questionCount: nextCount, questions: { [String(num)]: cleanMap }, updatedAt: now },
    { merge: true }
  );

  const freshSnap = await getDoc(ref);
  const freshNorm = normalizeQuizStageScoresDoc(freshSnap.exists() ? freshSnap.data() : null);
  await setDoc(
    doc(db, 'settings', 'final_results'),
    { programs: { quiz: freshNorm.totals }, updatedAt: now },
    { merge: true }
  );
  return freshNorm;
}

export async function setQuizStageQuestionCount(count) {
  const nextCount = Math.max(1, Math.round(Number(count) || 1));
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'quiz_stage_scores');
  const now = new Date().toISOString();
  await setDoc(ref, { questionCount: nextCount, updatedAt: now }, { merge: true });
  return nextCount;
}

export async function removeLastQuizStageQuestion(qNum) {
  const num = Number(qNum);
  if (!Number.isInteger(num) || num < 2) {
    throw new Error('At least Question-1 must remain.');
  }
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'quiz_stage_scores');
  const snap = await getDoc(ref);
  const current = normalizeQuizStageScoresDoc(snap.exists() ? snap.data() : null);
  const nextQuestions = { ...current.questions };
  delete nextQuestions[String(num)];
  const nextCount = Math.max(1, num - 1);
  const now = new Date().toISOString();
  await setDoc(ref, { questionCount: nextCount, questions: nextQuestions, updatedAt: now });
  const freshNorm = normalizeQuizStageScoresDoc({ questionCount: nextCount, questions: nextQuestions, updatedAt: now });
  await setDoc(
    doc(db, 'settings', 'final_results'),
    { programs: { quiz: freshNorm.totals }, updatedAt: now },
    { merge: true }
  );
  return freshNorm;
}

// ==================== NEXT-ROUND RESULTS (ELIMINATION) ====================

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

// ==================== THANAFUS (LIVE QUESTION SPIN & CHALLENGE) ====================

function normalizeThanafusDoc(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const qByCode = {};
  const usedByCode = {};
  for (const letter of REG_CODE_LETTERS) {
    const arr = data.questionsByCode?.[letter];
    qByCode[letter] = Array.isArray(arr) ? arr.filter((q) => q && q.id && q.text) : [];
    const used = data.usedQuestionIds?.[letter];
    usedByCode[letter] = Array.isArray(used) ? [...new Set(used.map(String))] : [];
  }
  const qByUser = {};
  if (data.questionsByUser && typeof data.questionsByUser === 'object') {
    for (const [uid, arr] of Object.entries(data.questionsByUser)) {
      qByUser[uid] = Array.isArray(arr) ? arr.filter((q) => q && q.id && q.text) : [];
    }
  }
  const usedByUser = {};
  if (data.usedQuestionIdsByUser && typeof data.usedQuestionIdsByUser === 'object') {
    for (const [uid, arr] of Object.entries(data.usedQuestionIdsByUser)) {
      usedByUser[uid] = Array.isArray(arr) ? [...new Set(arr.map(String))] : [];
    }
  }
  const timerRaw = Number(data.timerSeconds);
  const timerSeconds = Number.isFinite(timerRaw) && timerRaw >= 5 && timerRaw <= 600 ? Math.round(timerRaw) : 30;
  const received = Array.isArray(data.receivedOpponents)
    ? [...new Set(data.receivedOpponents.map((c) => String(c || '').trim().toUpperCase()).filter((c) => REG_CODE_LETTERS.includes(c)))]
    : [];
  const askedByAsker = {};
  for (const letter of REG_CODE_LETTERS) {
    const rawList = data.askedOpponentsByAsker?.[letter];
    askedByAsker[letter] = Array.isArray(rawList)
      ? [...new Set(rawList.map((c) => String(c || '').trim().toUpperCase()).filter((c) => REG_CODE_LETTERS.includes(c) && c !== letter))]
      : [];
  }
  return {
    codeLetters: REG_CODE_LETTERS,
    timerSeconds,
    questionsByCode: qByCode,
    usedQuestionIds: usedByCode,
    questionsByUser: qByUser,
    usedQuestionIdsByUser: usedByUser,
    receivedOpponents: received,
    askedOpponentsByAsker: askedByAsker,
    activeTurn: data.activeTurn && typeof data.activeTurn === 'object' ? data.activeTurn : null,
    updatedAt: data.updatedAt || ''
  };
}

export function getThanafusQuestionsForTeam(thData, codeLetter, userId) {
  if (userId && Array.isArray(thData?.questionsByUser?.[userId]) && thData.questionsByUser[userId].length > 0) {
    return thData.questionsByUser[userId];
  }
  if (codeLetter && Array.isArray(thData?.questionsByCode?.[codeLetter])) {
    return thData.questionsByCode[codeLetter];
  }
  return [];
}

export function getThanafusUsedIdsForTeam(thData, codeLetter, userId) {
  const out = new Set();
  if (userId && Array.isArray(thData?.usedQuestionIdsByUser?.[userId])) {
    thData.usedQuestionIdsByUser[userId].forEach((id) => out.add(String(id)));
  }
  if (codeLetter && Array.isArray(thData?.usedQuestionIds?.[codeLetter])) {
    thData.usedQuestionIds[codeLetter].forEach((id) => out.add(String(id)));
  }
  return out;
}

export async function getThanafusData() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'thanafus'));
  return normalizeThanafusDoc(snap.exists() ? snap.data() : null);
}

export function subscribeThanafusData(onChange, onError) {
  const { db } = ensureFirebaseReady();
  return onSnapshot(
    doc(db, 'settings', 'thanafus'),
    (snap) => {
      onChange(normalizeThanafusDoc(snap.exists() ? snap.data() : null));
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
}

export async function saveThanafusTimer(seconds) {
  const num = Math.round(Number(seconds));
  if (!Number.isFinite(num) || num < 5 || num > 600) {
    throw new Error('Timer must be between 5 and 600 seconds.');
  }
  const { db } = ensureFirebaseReady();
  await setDoc(
    doc(db, 'settings', 'thanafus'),
    { timerSeconds: num, updatedAt: new Date().toISOString() },
    { merge: true }
  );
  return num;
}

export async function startThanafusAskTurn(askerInfo) {
  const cleanCode = String(askerInfo?.codeLetter || '').trim().toUpperCase();
  if (!REG_CODE_LETTERS.includes(cleanCode)) {
    throw new Error('Please select a valid code letter (A–F).');
  }
  const { db } = ensureFirebaseReady();
  const now = new Date().toISOString();
  const activeTurn = {
    turnId: `turn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    spinId: '',
    status: 'waiting_spin',
    askerCode: cleanCode,
    askerUserId: askerInfo.userId || '',
    askerName: askerInfo.name || `Team ${cleanCode}`,
    askerRegId: askerInfo.registerId || '',
    askerCollege: askerInfo.college || '',
    opponentCode: '',
    opponentUserId: '',
    opponentName: '',
    opponentRegId: '',
    opponentCollege: '',
    questionId: '',
    questionText: '',
    questionDir: 'auto',
    questionNumber: 0,
    wheelLetters: [],
    targetDeg: 0,
    spinStartMs: 0,
    spinFastMs: 3600,
    spinSlowMs: 2400,
    timerSeconds: Number(askerInfo.timerSeconds) || 30,
    askedAt: now,
    acceptedAt: 0
  };
  await setDoc(
    doc(db, 'settings', 'thanafus'),
    { activeTurn, updatedAt: now },
    { merge: true }
  );
  return activeTurn;
}

export async function triggerThanafusSpin({
  askerCode,
  askerUserId,
  questionId,
  questionText,
  questionDir,
  questionSection,
  questionNumber,
  codeTeamMap
}) {
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'thanafus');
  const snap = await getDoc(ref);
  const current = normalizeThanafusDoc(snap.exists() ? snap.data() : null);
  const turn = current.activeTurn;

  if (!turn || turn.status !== 'waiting_spin' || turn.askerCode !== askerCode) {
    throw new Error('It is not your turn to spin right now.');
  }
  const uidKey = askerUserId || turn.askerUserId || '';
  const alreadyUsedSet = getThanafusUsedIdsForTeam(current, askerCode, uidKey);
  if (alreadyUsedSet.has(questionId)) {
    throw new Error('This question has already been asked and is locked.');
  }

  // Per-asker opponent pool: each team (e.g. A) can ask ALL 5 other teams (B,C,D,E,F).
  // Once a team asks all 5 opponents, their pool automatically resets to show all 5 again!
  const allOtherOpponents = REG_CODE_LETTERS.filter((c) => c !== askerCode);
  const alreadyAskedByMe = Array.isArray(current.askedOpponentsByAsker?.[askerCode])
    ? current.askedOpponentsByAsker[askerCode].filter((c) => c !== askerCode && REG_CODE_LETTERS.includes(c))
    : [];
  let wheelLetters = allOtherOpponents.filter((c) => !alreadyAskedByMe.includes(c));
  let baseAsked = [...alreadyAskedByMe];
  if (wheelLetters.length === 0) {
    wheelLetters = [...allOtherOpponents];
    baseAsked = [];
  }

  // Cryptographically fair random selection
  let winnerIdx = 0;
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    winnerIdx = arr[0] % wheelLetters.length;
  } else {
    winnerIdx = Math.floor(Math.random() * wheelLetters.length);
  }
  const opponentCode = wheelLetters[winnerIdx];
  const n = wheelLetters.length;
  const sliceDeg = 360 / n;
  const sliceCenter = (winnerIdx + 0.5) * sliceDeg;
  const desiredMod = ((360 - sliceCenter) % 360 + 360) % 360;
  // 2s total when only 1 code letter remains; 5s total otherwise
  const isSingle = n === 1;
  const spinFastMs = isSingle ? 1200 : 3000;
  const spinSlowMs = isSingle ? 800 : 2000;
  const targetDeg = (isSingle ? 3 : 7) * 360 + desiredMod;

  // Record chosen opponent for this asker; auto-reset once all 5 other teams have been asked
  const nextAskedSet = new Set(baseAsked);
  nextAskedSet.add(opponentCode);
  const nextAskerPool = nextAskedSet.size >= allOtherOpponents.length ? [] : Array.from(nextAskedSet);
  const nextAskedByAsker = {
    ...(current.askedOpponentsByAsker || {}),
    [askerCode]: nextAskerPool
  };

  // Lock this question for both userId (primary) and codeLetter
  const nextUsedByCode = { ...current.usedQuestionIds };
  nextUsedByCode[askerCode] = [...new Set([...(current.usedQuestionIds[askerCode] || []), questionId])];
  const nextUsedByUser = { ...current.usedQuestionIdsByUser };
  if (uidKey) {
    nextUsedByUser[uidKey] = [...new Set([...(current.usedQuestionIdsByUser[uidKey] || []), questionId])];
  }

  const oppTeam = codeTeamMap?.[opponentCode] || {};
  const spinStartMs = Date.now();
  const spinId = `spin_${spinStartMs}_${Math.random().toString(36).slice(2, 7)}`;

  const nextTurn = {
    ...turn,
    spinId,
    status: 'spinning',
    opponentCode,
    opponentUserId: oppTeam.userId || '',
    opponentName: oppTeam.name || `Team ${opponentCode}`,
    opponentRegId: oppTeam.registerId || '',
    opponentCollege: oppTeam.college || '',
    questionId,
    questionText,
    questionDir: questionDir || 'auto',
    questionSection: questionSection || '',
    questionNumber: Number(questionNumber) || 1,
    wheelLetters,
    targetDeg,
    spinStartMs,
    spinFastMs,
    spinSlowMs,
    timerSeconds: current.timerSeconds,
    acceptedAt: 0
  };

  await setDoc(
    ref,
    {
      usedQuestionIds: nextUsedByCode,
      usedQuestionIdsByUser: nextUsedByUser,
      askedOpponentsByAsker: { [askerCode]: nextAskerPool },
      activeTurn: nextTurn,
      updatedAt: new Date().toISOString()
    },
    { merge: true }
  );
  return {
    activeTurn: nextTurn,
    askedOpponentsByAsker: nextAskedByAsker,
    usedQuestionIds: nextUsedByCode,
    usedQuestionIdsByUser: nextUsedByUser
  };
}

export async function markThanafusSpinFinished(spinId) {
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'thanafus');
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const current = normalizeThanafusDoc(snap.data());
  if (current.activeTurn && current.activeTurn.spinId === spinId && current.activeTurn.status === 'spinning') {
    await setDoc(
      ref,
      {
        activeTurn: { ...current.activeTurn, status: 'awaiting_accept' },
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );
  }
}

export async function acceptThanafusQuestion(spinId, acceptedBy = 'opponent') {
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'thanafus');
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const current = normalizeThanafusDoc(snap.data());
  if (
    current.activeTurn &&
    (!spinId || current.activeTurn.spinId === spinId) &&
    current.activeTurn.status === 'awaiting_accept'
  ) {
    const by = acceptedBy === 'admin' ? 'admin' : 'opponent';
    await setDoc(
      ref,
      {
        activeTurn: {
          ...current.activeTurn,
          status: 'accepted',
          acceptedAt: Date.now(),
          acceptedBy: by
        },
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );
  }
}

export async function closeThanafusTurn() {
  const { db } = ensureFirebaseReady();
  await setDoc(
    doc(db, 'settings', 'thanafus'),
    { activeTurn: null, updatedAt: new Date().toISOString() },
    { merge: true }
  );
}

export async function resetThanafusOpponentCycle() {
  const { db } = ensureFirebaseReady();
  const emptyPools = {};
  for (const letter of REG_CODE_LETTERS) emptyPools[letter] = [];
  await setDoc(
    doc(db, 'settings', 'thanafus'),
    { receivedOpponents: [], askedOpponentsByAsker: emptyPools, updatedAt: new Date().toISOString() },
    { merge: true }
  );
}

export async function resetThanafusOpponentPoolForTeam(codeLetter) {
  const cleanCode = String(codeLetter || '').trim().toUpperCase();
  if (!REG_CODE_LETTERS.includes(cleanCode)) throw new Error('Invalid code letter.');
  const { db } = ensureFirebaseReady();
  await setDoc(
    doc(db, 'settings', 'thanafus'),
    { askedOpponentsByAsker: { [cleanCode]: [] }, updatedAt: new Date().toISOString() },
    { merge: true }
  );
}

export async function resetThanafusUsedQuestions() {
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'thanafus');
  const empty = {};
  for (const letter of REG_CODE_LETTERS) empty[letter] = [];
  const snap = await getDoc(ref);
  const current = normalizeThanafusDoc(snap.exists() ? snap.data() : null);
  const emptyUsers = {};
  for (const uid of Object.keys(current.usedQuestionIdsByUser || {})) {
    emptyUsers[uid] = [];
  }
  await setDoc(
    ref,
    { usedQuestionIds: empty, usedQuestionIdsByUser: emptyUsers, updatedAt: new Date().toISOString() },
    { merge: true }
  );
}

export async function resetThanafusUsedQuestionsForTeam(codeLetter, userId) {
  const cleanCode = String(codeLetter || '').trim().toUpperCase();
  const { db } = ensureFirebaseReady();
  const patch = { updatedAt: new Date().toISOString() };
  if (REG_CODE_LETTERS.includes(cleanCode)) {
    patch.usedQuestionIds = { [cleanCode]: [] };
  }
  if (userId) {
    patch.usedQuestionIdsByUser = { [userId]: [] };
  }
  await setDoc(doc(db, 'settings', 'thanafus'), patch, { merge: true });
}

export async function saveThanafusQuestionsForUser(userId, questions) {
  if (!userId) throw new Error('Invalid user ID.');
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'thanafus');
  const snap = await getDoc(ref);
  const current = normalizeThanafusDoc(snap.exists() ? snap.data() : null);
  const cleanList = (Array.isArray(questions) ? questions : [])
    .map((q, i) => ({
      id: String(q.id || `th_${userId}_${Date.now()}_${i}`),
      text: String(q.text || '').trim(),
      section: String(q.section || '').trim(),
      dir: q.dir === 'rtl' || q.dir === 'ltr' ? q.dir : 'auto'
    }))
    .filter((q) => q.text);
  const nextByUser = { ...current.questionsByUser, [userId]: cleanList };
  await setDoc(
    ref,
    { questionsByUser: nextByUser, updatedAt: new Date().toISOString() },
    { merge: true }
  );
  return cleanList;
}

export async function saveThanafusQuestionsForCode(codeLetter, questions) {
  const cleanCode = String(codeLetter || '').trim().toUpperCase();
  if (!REG_CODE_LETTERS.includes(cleanCode)) {
    throw new Error('Invalid code letter.');
  }
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'thanafus');
  const snap = await getDoc(ref);
  const current = normalizeThanafusDoc(snap.exists() ? snap.data() : null);
  const cleanList = (Array.isArray(questions) ? questions : [])
    .map((q, i) => ({
      id: String(q.id || `th_${cleanCode}_${Date.now()}_${i}`),
      text: String(q.text || '').trim(),
      dir: q.dir === 'rtl' || q.dir === 'ltr' ? q.dir : 'auto'
    }))
    .filter((q) => q.text);
  const nextQuestionsByCode = { ...current.questionsByCode, [cleanCode]: cleanList };
  await setDoc(
    ref,
    { questionsByCode: nextQuestionsByCode, updatedAt: new Date().toISOString() },
    { merge: true }
  );
  return cleanList;
}

// ==================== QIRA'TH (STAGE PRESENTATION WITH LIVE ACCESS CONTROL) ====================

export const QIRATH_SLOT_COUNT = 10;

function normalizeQirathTimer(val, fallback = 180) {
  const num = Math.round(Number(val));
  if (Number.isFinite(num) && num >= 5 && num <= 600) return num;
  return fallback;
}

function normalizeQirathAccess(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const codeLetter = String(data.codeLetter || '').trim().toUpperCase();
  const userId = String(data.userId || '').trim();
  return {
    codeLetter: REG_CODE_LETTERS.includes(codeLetter) ? codeLetter : '',
    userId,
    updatedAt: String(data.updatedAt || '')
  };
}

function normalizeQirathLiveState(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const num = Number(data.slotNumber);
  const slotNumber = Number.isInteger(num) && num >= 1 && num <= QIRATH_SLOT_COUNT ? num : null;
  const idx = Number(data.slideIndex);
  const slideIndex = Number.isInteger(idx) && idx >= 0 ? idx : 0;
  const timerSec = Number(data.timerSeconds);
  const timerSeconds = Number.isFinite(timerSec) && timerSec >= 0 ? Math.round(timerSec) : 0;
  const started = Number(data.timerStartedAt);
  const timerStartedAt = Number.isFinite(started) && started > 0 ? started : 0;
  return {
    active: Boolean(data.active),
    mode: data.mode === 'slide' && slotNumber ? 'slide' : 'board',
    slotNumber,
    slideIndex,
    timerSeconds,
    timerStartedAt,
    updatedAt: String(data.updatedAt || '')
  };
}

function normalizeQirathSlot(num, raw, defaults) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const questions = Array.isArray(data.questions)
    ? data.questions
        .map((q, i) => ({
          id: String(q?.id || `qr_${num}_q_${i + 1}`),
          text: String(q?.text || '').trim(),
          dir: q?.dir === 'rtl' || q?.dir === 'ltr' ? q.dir : 'auto',
          timer: normalizeQirathTimer(q?.timer, defaults.questionTimer)
        }))
        .filter((q) => q.text)
    : [];
  return {
    number: num,
    imageUrl: String(data.imageUrl || '').trim(),
    imageUrl2: String(data.imageUrl2 || '').trim(),
    imageTimer: normalizeQirathTimer(data.imageTimer, defaults.imageTimer),
    text: String(data.text || '').trim(),
    textTimer: normalizeQirathTimer(data.textTimer, defaults.textTimer),
    questions
  };
}

function normalizeQirathDoc(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const defaults = {
    imageTimer: normalizeQirathTimer(data.defaults?.imageTimer, 180),
    textTimer: normalizeQirathTimer(data.defaults?.textTimer, 180),
    questionTimer: normalizeQirathTimer(data.defaults?.questionTimer, 180)
  };
  const slots = {};
  for (let i = 1; i <= QIRATH_SLOT_COUNT; i++) {
    slots[String(i)] = normalizeQirathSlot(i, data.slots?.[String(i)], defaults);
  }
  const usedNumbers = Array.isArray(data.usedNumbers)
    ? [...new Set(data.usedNumbers.map((n) => Number(n)).filter((n) => n >= 1 && n <= QIRATH_SLOT_COUNT))]
    : [];
  return {
    defaults,
    slots,
    usedNumbers,
    access: normalizeQirathAccess(data.access),
    liveState: normalizeQirathLiveState(data.liveState),
    updatedAt: data.updatedAt || ''
  };
}

export async function getQirathData() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'qirath'));
  return normalizeQirathDoc(snap.exists() ? snap.data() : null);
}

export function subscribeQirathData(onChange, onError) {
  const { db } = ensureFirebaseReady();
  return onSnapshot(
    doc(db, 'settings', 'qirath'),
    (snap) => {
      onChange(normalizeQirathDoc(snap.exists() ? snap.data() : null));
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
}

export async function saveQirathAccess(codeLetter, userId) {
  const { db } = ensureFirebaseReady();
  const cleanCode = String(codeLetter || '').trim().toUpperCase();
  const cleanUserId = String(userId || '').trim();
  const now = new Date().toISOString();
  const access = {
    codeLetter: REG_CODE_LETTERS.includes(cleanCode) && cleanUserId ? cleanCode : '',
    userId: REG_CODE_LETTERS.includes(cleanCode) && cleanUserId ? cleanUserId : '',
    updatedAt: now
  };
  const payload = { access, updatedAt: now };
  if (!access.userId) {
    payload.liveState = {
      active: false,
      mode: 'board',
      slotNumber: null,
      slideIndex: 0,
      timerSeconds: 0,
      timerStartedAt: 0,
      updatedAt: now
    };
  }
  await setDoc(doc(db, 'settings', 'qirath'), payload, { merge: true });
  return access;
}

export async function updateQirathLiveState(nextState) {
  const { db } = ensureFirebaseReady();
  const now = new Date().toISOString();
  const clean = normalizeQirathLiveState({ ...(nextState || {}), updatedAt: now });
  await setDoc(
    doc(db, 'settings', 'qirath'),
    { liveState: clean, updatedAt: now },
    { merge: true }
  );
  return clean;
}

export async function saveQirathSlot(slotNumber, slotData) {
  const num = Number(slotNumber);
  if (!Number.isInteger(num) || num < 1 || num > QIRATH_SLOT_COUNT) {
    throw new Error('Invalid slot number (1–10).');
  }
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'qirath');
  const snap = await getDoc(ref);
  const current = normalizeQirathDoc(snap.exists() ? snap.data() : null);
  const cleanSlot = normalizeQirathSlot(num, slotData, current.defaults);
  const nextSlots = { ...current.slots, [String(num)]: cleanSlot };
  const updatedAt = new Date().toISOString();
  await setDoc(
    ref,
    { defaults: current.defaults, slots: nextSlots, usedNumbers: current.usedNumbers, updatedAt },
    { merge: true }
  );
  return { slot: cleanSlot, slots: nextSlots, updatedAt };
}

export async function saveQirathDefaults(defaults) {
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'qirath');
  const cleanDefaults = {
    imageTimer: normalizeQirathTimer(defaults?.imageTimer, 180),
    textTimer: normalizeQirathTimer(defaults?.textTimer, 180),
    questionTimer: normalizeQirathTimer(defaults?.questionTimer, 180)
  };
  await setDoc(
    ref,
    { defaults: cleanDefaults, updatedAt: new Date().toISOString() },
    { merge: true }
  );
  return cleanDefaults;
}

export async function setQirathUsedNumbers(usedNumbers) {
  const { db } = ensureFirebaseReady();
  const clean = [...new Set((Array.isArray(usedNumbers) ? usedNumbers : []).map(Number).filter((n) => n >= 1 && n <= QIRATH_SLOT_COUNT))];
  await setDoc(
    doc(db, 'settings', 'qirath'),
    { usedNumbers: clean, updatedAt: new Date().toISOString() },
    { merge: true }
  );
  return clean;
}

export async function uploadQirathImage(slotNumber, file, onProgress) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPG, PNG, WebP).');
  }
  const up = await uploadToFreeStorage(`qirath/slot_${slotNumber}`, file, onProgress);
  return up.url;
}

// ==================== QUIZ-F (ADMIN-ONLY 3-ROUND FINAL QUIZ) ====================

function normalizeQuizFTimer(val, fallback = 30) {
  const n = Math.round(Number(val));
  if (Number.isFinite(n) && n >= 5 && n <= 600) return n;
  return fallback;
}

function normalizeQuizFDoc(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const round1 = Array.isArray(data.round1)
    ? data.round1.map((q, i) => ({
        id: String(q?.id || `qf_r1_${i + 1}`),
        question: String(q?.question || '').trim(),
        options: Array.isArray(q?.options) ? q.options.map((o) => String(o || '').trim()).filter(Boolean) : [],
        answer: String(q?.answer || '').trim(),
        timer: normalizeQuizFTimer(q?.timer, 30),
        dir: q?.dir === 'ltr' || q?.dir === 'rtl' ? q.dir : 'rtl'
      })).filter((q) => q.question)
    : [];

  const round2 = Array.isArray(data.round2)
    ? data.round2.map((s, i) => ({
        id: String(s?.id || `qf_r2_${i + 1}`),
        answer: String(s?.answer || '').trim(),
        dir: s?.dir === 'ltr' || s?.dir === 'rtl' ? s.dir : 'auto',
        timer: normalizeQuizFTimer(s?.timer, 20),
        clues: Array.isArray(s?.clues)
          ? s.clues.map((c, j) => ({
              label: String(c?.label !== undefined ? c.label : String(j + 1)),
              text: String(c?.text || '').trim()
            })).filter((c) => c.text)
          : []
      })).filter((s) => s.clues.length > 0 || s.answer)
    : [];

  const round3 = Array.isArray(data.round3)
    ? data.round3.map((sl, i) => ({
        id: String(sl?.id || `qf_r3_${i + 1}`),
        type: sl?.type === 'define' ? 'define' : 'text',
        heading: String(sl?.heading || '').trim(),
        text: String(sl?.text || '').trim(),
        items: Array.isArray(sl?.items)
          ? sl.items.map((it) => ({
              ar: String(it?.ar || '').trim(),
              en: String(it?.en || '').trim()
            })).filter((it) => it.ar || it.en)
          : [],
        timer: normalizeQuizFTimer(sl?.timer, sl?.type === 'define' ? 120 : 60),
        dir: sl?.dir === 'ltr' || sl?.dir === 'rtl' ? sl.dir : 'rtl'
      })).filter((sl) => sl.text || sl.items.length > 0)
    : [];

  return {
    round1Title: String(data.round1Title || 'مقدمة في علم المناسبة'),
    round2Title: String(data.round2Title || 'Who am I? / من أنا؟'),
    round3Title: String(data.round3Title || 'المناسبات'),
    round1,
    round2,
    round3,
    updatedAt: data.updatedAt || ''
  };
}

export async function getQuizFData() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'quiz_f'));
  return normalizeQuizFDoc(snap.exists() ? snap.data() : null);
}

export async function saveQuizFRound(roundKey, items, title) {
  if (!['round1', 'round2', 'round3'].includes(roundKey)) {
    throw new Error('Invalid round key.');
  }
  const { db } = ensureFirebaseReady();
  const patch = {
    [roundKey]: Array.isArray(items) ? items : [],
    updatedAt: new Date().toISOString()
  };
  if (typeof title === 'string' && title.trim()) {
    patch[`${roundKey}Title`] = title.trim();
  }
  await setDoc(doc(db, 'settings', 'quiz_f'), patch, { merge: true });
  return getQuizFData();
}

// ==================== VERSE (CODE-LETTER SPIN & LIVE VERSE DISPLAY) ====================

function normalizeVerseTimer(val, fallback = 120) {
  const n = Math.round(Number(val));
  if (Number.isFinite(n) && n >= 5 && n <= 600) return n;
  return fallback;
}

function normalizeVersePresets(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (let i = 1; i <= 6; i++) {
    out[String(i)] = String(d[String(i)] || '').trim();
  }
  return out;
}

function normalizeVerseEntry(raw, fallbackTimer, index) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const codeLetter = String(d.codeLetter || '').trim().toUpperCase();
  if (!REG_CODE_LETTERS.includes(codeLetter)) return null;
  const slNum = Number(d.slNo);
  return {
    slNo: Number.isInteger(slNum) && slNum > 0 ? slNum : index + 1,
    codeLetter,
    userId: String(d.userId || '').trim(),
    registerId: String(d.registerId || '').trim(),
    name: String(d.name || '').trim(),
    teammateName: String(d.teammateName || '').trim(),
    college: String(d.college || '').trim(),
    verse: String(d.verse || '').trim(),
    published: Boolean(d.published),
    timerSeconds: normalizeVerseTimer(d.timerSeconds, fallbackTimer),
    updatedAt: String(d.updatedAt || '')
  };
}

function normalizeVerseDoc(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const timerSeconds = normalizeVerseTimer(data.timerSeconds, 120);
  const presetVerses = normalizeVersePresets(data.presetVerses);
  const rawEntries = Array.isArray(data.entries) ? data.entries : [];
  const seen = new Set();
  const entries = [];
  rawEntries.forEach((e, i) => {
    const clean = normalizeVerseEntry(e, timerSeconds, i);
    if (!clean || seen.has(clean.codeLetter)) return;
    seen.add(clean.codeLetter);
    clean.slNo = entries.length + 1;
    entries.push(clean);
  });
  return {
    timerSeconds,
    presetVerses,
    entries,
    updatedAt: String(data.updatedAt || '')
  };
}

export async function getVerseData() {
  const { db } = ensureFirebaseReady();
  const snap = await getDoc(doc(db, 'settings', 'verse'));
  return normalizeVerseDoc(snap.exists() ? snap.data() : null);
}

export function subscribeVerseData(onChange, onError) {
  const { db } = ensureFirebaseReady();
  return onSnapshot(
    doc(db, 'settings', 'verse'),
    (snap) => {
      onChange(normalizeVerseDoc(snap.exists() ? snap.data() : null));
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
}

export async function saveVerseTimer(seconds) {
  const { db } = ensureFirebaseReady();
  const clean = normalizeVerseTimer(seconds, 120);
  const now = new Date().toISOString();
  await setDoc(doc(db, 'settings', 'verse'), { timerSeconds: clean, updatedAt: now }, { merge: true });
  return clean;
}

export async function addVerseSpinEntry(entry) {
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'verse');
  const snap = await getDoc(ref);
  const current = normalizeVerseDoc(snap.exists() ? snap.data() : null);
  const code = String(entry?.codeLetter || '').trim().toUpperCase();
  if (!REG_CODE_LETTERS.includes(code)) {
    throw new Error('Invalid code letter.');
  }
  if (current.entries.some((e) => e.codeLetter === code)) {
    return current;
  }
  const now = new Date().toISOString();
  const nextSlNo = current.entries.length + 1;
  const presetVerse = current.presetVerses?.[String(nextSlNo)] || '';
  const initialVerse = String(entry?.verse || '').trim() || presetVerse;
  const nextEntry = {
    slNo: nextSlNo,
    codeLetter: code,
    userId: String(entry?.userId || '').trim(),
    registerId: String(entry?.registerId || '').trim(),
    name: String(entry?.name || '').trim(),
    teammateName: String(entry?.teammateName || '').trim(),
    college: String(entry?.college || '').trim(),
    verse: initialVerse,
    published: false, // Hidden from user until Admin clicks Publish!
    timerSeconds: normalizeVerseTimer(entry?.timerSeconds, current.timerSeconds),
    updatedAt: now
  };
  const nextEntries = [...current.entries, nextEntry];
  await setDoc(
    ref,
    { timerSeconds: current.timerSeconds, presetVerses: current.presetVerses, entries: nextEntries, updatedAt: now },
    { merge: true }
  );
  return { timerSeconds: current.timerSeconds, presetVerses: current.presetVerses, entries: nextEntries, updatedAt: now };
}

export async function saveVerseEntryText(codeLetter, verseText, timerSeconds, published) {
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'verse');
  const snap = await getDoc(ref);
  const current = normalizeVerseDoc(snap.exists() ? snap.data() : null);
  const code = String(codeLetter || '').trim().toUpperCase();
  const now = new Date().toISOString();
  const nextEntries = current.entries.map((e) => {
    if (e.codeLetter !== code) return e;
    return {
      ...e,
      verse: verseText !== undefined ? String(verseText || '').trim() : e.verse,
      published: typeof published === 'boolean' ? published : e.published,
      timerSeconds: timerSeconds !== undefined ? normalizeVerseTimer(timerSeconds, current.timerSeconds) : e.timerSeconds,
      updatedAt: now
    };
  });
  await setDoc(
    ref,
    { timerSeconds: current.timerSeconds, presetVerses: current.presetVerses, entries: nextEntries, updatedAt: now },
    { merge: true }
  );
  return { timerSeconds: current.timerSeconds, presetVerses: current.presetVerses, entries: nextEntries, updatedAt: now };
}

export async function setVerseEntryPublished(codeLetter, published) {
  return saveVerseEntryText(codeLetter, undefined, undefined, Boolean(published));
}

export async function resetVerseEntries() {
  const { db } = ensureFirebaseReady();
  const ref = doc(db, 'settings', 'verse');
  const now = new Date().toISOString();
  await setDoc(ref, { entries: [], updatedAt: now }, { merge: true });
  return getVerseData();
}
