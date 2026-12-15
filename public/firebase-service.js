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
  query,
  where
} from 'https://www.gstatic.com/firebasejs/11.3.1/firebase-firestore.js';
import {
  getStorage,
  ref,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject
} from 'https://www.gstatic.com/firebasejs/11.3.1/firebase-storage.js';
import { firebaseConfig, isFirebaseConfigured } from './firebase-config.js';

const DEFAULT_INSTRUCTIONS =
  '1. Read every question carefully before answering.\n' +
  '2. Each question has an individual timer. When time runs out, it will automatically move forward.\n' +
  '3. The quiz runs in fullscreen mode. Exiting fullscreen, switching tabs, minimizing, or using restricted keys will trigger an immediate malpractice alert and auto-submit your quiz.\n' +
  '4. You may only participate once during the active quiz window.';

let app = null;
let db = null;
let storage = null;

export function ensureFirebaseReady() {
  if (!isFirebaseConfigured()) {
    throw new Error('Firebase is not configured yet. Please add your Firebase Web App config in public/firebase-config.js.');
  }
  if (!app) {
    app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    storage = getStorage(app);
  }
  return { app, db, storage };
}

function sanitizeFileName(name) {
  return String(name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
}

export function uploadToFirebaseStorage(folder, file, onProgress) {
  const { storage } = ensureFirebaseReady();
  const storagePath = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFileName(file.name)}`;
  const storageRef = ref(storage, storagePath);
  const task = uploadBytesResumable(storageRef, file, {
    contentType: file.type || undefined
  });

  return new Promise((resolve, reject) => {
    task.on(
      'state_changed',
      (snapshot) => {
        if (typeof onProgress === 'function' && snapshot.totalBytes > 0) {
          const pct = Math.min(100, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
          onProgress(pct, snapshot.bytesTransferred, snapshot.totalBytes);
        }
      },
      (err) => reject(err),
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          resolve({ url, storagePath });
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

export async function deleteFromFirebaseStorage(storagePath) {
  if (!storagePath) return;
  try {
    const { storage } = ensureFirebaseReady();
    await deleteObject(ref(storage, storagePath));
  } catch (err) {
    if (err?.code !== 'storage/object-not-found') {
      console.warn('Storage delete warning:', err);
    }
  }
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

export async function registerParticipant({ name, place, whatsapp, profileFile, paymentFile }) {
  const { db } = ensureFirebaseReady();
  if (!name || !place || !whatsapp) {
    throw new Error('Name, Place, and WhatsApp Number are required.');
  }
  if (!profileFile || !paymentFile) {
    throw new Error('Both Profile Picture and Payment Screenshot are required.');
  }

  const [profileUp, paymentUp] = await Promise.all([
    uploadToFirebaseStorage('profiles', profileFile),
    uploadToFirebaseStorage('payments', paymentFile)
  ]);

  await addDoc(collection(db, 'users'), {
    name,
    place,
    whatsapp,
    profilePic: profileUp.url,
    profilePicPath: profileUp.storagePath,
    paymentScreenshot: paymentUp.url,
    paymentScreenshotPath: paymentUp.storagePath,
    registerId: '',
    password: '',
    createdAt: new Date().toISOString(),
    video: null
  });

  return 'Registration submitted successfully! Admin will verify your payment and send your Register ID and Password to your WhatsApp number.';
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

export async function createUserByAdmin({ name, place, whatsapp, registerId, password, profileFile, paymentFile }) {
  const { db } = ensureFirebaseReady();
  if (!name || !place || !whatsapp) {
    throw new Error('Name, Place, and WhatsApp Number are required.');
  }
  await assertUniqueRegisterId(registerId);

  let profilePic = '';
  let profilePicPath = '';
  let paymentScreenshot = '';
  let paymentScreenshotPath = '';

  if (profileFile) {
    const up = await uploadToFirebaseStorage('profiles', profileFile);
    profilePic = up.url;
    profilePicPath = up.storagePath;
  }
  if (paymentFile) {
    const up = await uploadToFirebaseStorage('payments', paymentFile);
    paymentScreenshot = up.url;
    paymentScreenshotPath = up.storagePath;
  }

  const docRef = await addDoc(collection(db, 'users'), {
    name,
    place,
    whatsapp,
    profilePic,
    profilePicPath,
    paymentScreenshot,
    paymentScreenshotPath,
    registerId: registerId || '',
    password: password || '',
    createdAt: new Date().toISOString(),
    video: null
  });

  return { id: docRef.id };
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
  const registerId = fields.registerId !== undefined ? fields.registerId : existing.registerId;
  const password = fields.password !== undefined ? fields.password : existing.password;

  if (!name || !place || !whatsapp) {
    throw new Error('Name, Place, and WhatsApp Number cannot be empty.');
  }

  await assertUniqueRegisterId(registerId, userId);

  const updates = { name, place, whatsapp, registerId, password };

  if (fields.profileFile) {
    const up = await uploadToFirebaseStorage('profiles', fields.profileFile);
    await deleteFromFirebaseStorage(existing.profilePicPath);
    updates.profilePic = up.url;
    updates.profilePicPath = up.storagePath;
  }

  if (fields.paymentFile) {
    const up = await uploadToFirebaseStorage('payments', fields.paymentFile);
    await deleteFromFirebaseStorage(existing.paymentScreenshotPath);
    updates.paymentScreenshot = up.url;
    updates.paymentScreenshotPath = up.storagePath;
  }

  await updateDoc(userRef, updates);
  return { id: userId, ...existing, ...updates };
}

export async function deleteUserByAdmin(userId) {
  const { db } = ensureFirebaseReady();
  const userRef = doc(db, 'users', userId);
  const snap = await getDoc(userRef);
  if (snap.exists()) {
    const data = snap.data();
    await Promise.all([
      deleteFromFirebaseStorage(data.profilePicPath),
      deleteFromFirebaseStorage(data.paymentScreenshotPath),
      deleteFromFirebaseStorage(data.video?.storagePath)
    ]);
    await deleteDoc(userRef);
  }
  await deleteDoc(doc(db, 'quiz_submissions', userId));
}

// ==================== VIDEOS ====================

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

  const up = await uploadToFirebaseStorage(`videos/${userId}`, file, onProgress);

  // Re-check deadline after upload completes
  const latestDeadline = await getVideoDeadline();
  if (latestDeadline && Date.now() > new Date(latestDeadline).getTime()) {
    await deleteFromFirebaseStorage(up.storagePath);
    throw new Error('Video upload deadline has passed.');
  }

  const oldPath = user.video?.storagePath;
  const videoData = {
    originalName: file.name,
    url: up.url,
    storagePath: up.storagePath,
    size: file.size,
    uploadedAt: new Date().toISOString()
  };

  await updateDoc(doc(db, 'users', userId), { video: videoData });
  if (oldPath) {
    await deleteFromFirebaseStorage(oldPath);
  }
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
    await updateDoc(doc(db, 'quiz_questions', questionId), {
      type,
      text,
      options,
      correctOptionIndex,
      points,
      timeLimit,
      required
    });
  } else {
    await addDoc(collection(db, 'quiz_questions'), {
      type,
      text,
      options,
      correctOptionIndex,
      points,
      timeLimit,
      required,
      order: Date.now()
    });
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
  const [config, questions, submissions] = await Promise.all([
    getQuizConfig(),
    getQuizQuestions(),
    getAllSubmissions()
  ]);
  const maxScore = questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
  return {
    quiz: { ...config, questions, maxScore },
    submissions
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
  const [config, questions, subSnap] = await Promise.all([
    getQuizConfig(),
    getQuizQuestions(),
    getDoc(doc(db, 'quiz_submissions', userId))
  ]);

  const totalMaxPoints = questions.reduce((s, q) => s + (Number(q.points) || 0), 0);

  if (subSnap.exists()) {
    const sub = subSnap.data();
    return {
      instructions: config.instructions,
      startTime: config.startTime,
      endTime: config.endTime,
      questionCount: questions.length,
      totalMaxPoints,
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
              type: a.type,
              awardedPoints: a.awardedPoints,
              maxPoints: a.maxPoints
            }))
          }
        : null
    };
  }

  const windowInfo = getQuizWindowStatus(config, questions);
  return {
    instructions: config.instructions,
    startTime: config.startTime,
    endTime: config.endTime,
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

  const [config, questions] = await Promise.all([getQuizConfig(), getQuizQuestions()]);
  const windowInfo = getQuizWindowStatus(config, questions);
  if (!windowInfo.canStart) {
    throw new Error(windowInfo.message);
  }

  const maxScore = questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);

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
    answers: questions.map((q) => ({
      questionId: q.id,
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
    questions: questions.map((q) => ({
      id: q.id,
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
