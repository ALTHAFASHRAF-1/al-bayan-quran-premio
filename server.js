const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Directories
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');
const PROFILES_DIR = path.join(UPLOADS_DIR, 'profiles');
const PAYMENTS_DIR = path.join(UPLOADS_DIR, 'payments');
const VIDEOS_DIR = path.join(UPLOADS_DIR, 'videos');

for (const dir of [PUBLIC_DIR, DATA_DIR, UPLOADS_DIR, PROFILES_DIR, PAYMENTS_DIR, VIDEOS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

// Persistent session secret
const SECRET_FILE = path.join(DATA_DIR, 'secret.key');
let SESSION_SECRET;
if (fs.existsSync(SECRET_FILE)) {
  SESSION_SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim();
} else {
  SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(SECRET_FILE, SESSION_SECRET, 'utf8');
}

// Default DB structure
const DEFAULT_DB = {
  users: [],
  settings: {
    videoDeadline: ''
  },
  quiz: {
    instructions: '1. Read every question carefully before answering.\n2. Each question has an individual timer. When time runs out, it will automatically move forward.\n3. The quiz runs in fullscreen mode. Exiting fullscreen, switching tabs, minimizing, or using restricted keys will trigger an immediate malpractice alert and auto-submit your quiz.\n4. You may only participate once during the active quiz window.',
    startTime: '',
    endTime: '',
    questions: []
  },
  submissions: []
};

function readDB() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify(DEFAULT_DB, null, 2), 'utf8');
      return JSON.parse(JSON.stringify(DEFAULT_DB));
    }
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      settings: { ...DEFAULT_DB.settings, ...(parsed.settings || {}) },
      quiz: {
        ...DEFAULT_DB.quiz,
        ...(parsed.quiz || {}),
        questions: Array.isArray(parsed.quiz?.questions) ? parsed.quiz.questions : []
      },
      submissions: Array.isArray(parsed.submissions) ? parsed.submissions : []
    };
  } catch (err) {
    console.error('Failed to read DB:', err);
    return JSON.parse(JSON.stringify(DEFAULT_DB));
  }
}

function writeDB(data) {
  const tmpFile = DB_FILE + '.tmp';
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

// Ensure DB initialized
readDB();

// Cookie & Token Helpers
function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      cookies[k] = decodeURIComponent(v);
    }
  }
  return cookies;
}

function signToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function getAuthSession(req) {
  const cookies = parseCookies(req);
  const token = cookies.al_bayan_session;
  return verifyToken(token);
}

function requireAuth(req, res, next) {
  const session = getAuthSession(req);
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized. Please log in.' });
  }
  req.session = session;
  next();
}

function requireAdmin(req, res, next) {
  const session = getAuthSession(req);
  if (!session || session.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }
  req.session = session;
  next();
}

function requireUser(req, res, next) {
  const session = getAuthSession(req);
  if (!session || session.role !== 'user') {
    return res.status(403).json({ error: 'Participant access required.' });
  }
  const db = readDB();
  const user = db.users.find(u => u.id === session.userId);
  if (!user) {
    return res.status(401).json({ error: 'User account not found.' });
  }
  req.session = session;
  req.currentUser = user;
  next();
}

// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Static assets
app.use(express.static(PUBLIC_DIR));
app.use('/uploads', express.static(UPLOADS_DIR));

// Serve existing root images cleanly
app.get('/assets/banner.jpg', (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'banner.jpg'));
});
app.get('/assets/poster.jpg', (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'poster.jpg'));
});

// Multer configurations
const imageFilter = (req, file, cb) => {
  if (file.mimetype && file.mimetype.startsWith('image/')) {
    cb(null, true);
  } else {
    cb(new Error('Only image files are allowed for profile picture and payment screenshot.'));
  }
};

const registrationStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    if (file.fieldname === 'profilePic') return cb(null, PROFILES_DIR);
    if (file.fieldname === 'paymentScreenshot') return cb(null, PAYMENTS_DIR);
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${file.fieldname}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  }
});

const uploadRegistrationFiles = multer({
  storage: registrationStorage,
  fileFilter: imageFilter,
  limits: { fileSize: 15 * 1024 * 1024 }
});

const videoStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, VIDEOS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.mp4';
    cb(null, `video-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  }
});

const uploadVideo = multer({
  storage: videoStorage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('video/')) {
      cb(null, true);
    } else {
      cb(new Error('Please select a valid video file (MP4, MOV, WebM, etc.).'));
    }
  },
  limits: { fileSize: 500 * 1024 * 1024 } // 500 MB
});

function safeUnlink(urlPath) {
  if (!urlPath || !urlPath.startsWith('/uploads/')) return;
  const rel = urlPath.replace(/^\/uploads\//, '');
  const full = path.join(UPLOADS_DIR, rel);
  if (full.startsWith(UPLOADS_DIR) && fs.existsSync(full)) {
    try { fs.unlinkSync(full); } catch {}
  }
}

// ==================== AUTH & PUBLIC REGISTRATION ====================

app.get('/api/auth/me', (req, res) => {
  const session = getAuthSession(req);
  if (!session) return res.json({ authenticated: false });

  if (session.role === 'admin') {
    return res.json({
      authenticated: true,
      role: 'admin',
      user: { name: 'admin', registerId: 'albayan' }
    });
  }

  const db = readDB();
  const user = db.users.find(u => u.id === session.userId);
  if (!user) return res.json({ authenticated: false });

  return res.json({
    authenticated: true,
    role: 'user',
    user: {
      id: user.id,
      name: user.name,
      place: user.place,
      whatsapp: user.whatsapp,
      registerId: user.registerId,
      profilePic: user.profilePic
    }
  });
});

app.post('/api/auth/login', (req, res) => {
  const registerId = String(req.body.registerId || '').trim();
  const password = String(req.body.password || '').trim();

  if (!registerId || !password) {
    return res.status(400).json({ error: 'Please enter both Register ID and Password.' });
  }

  // Admin login check
  if (registerId === 'albayan' && password === '2026premio') {
    const token = signToken({
      role: 'admin',
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000
    });
    res.setHeader('Set-Cookie', `al_bayan_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 3600}`);
    return res.json({
      role: 'admin',
      user: { name: 'admin', registerId: 'albayan' }
    });
  }

  // User login check
  const db = readDB();
  const user = db.users.find(
    u => u.registerId && u.password && u.registerId === registerId && u.password === password
  );

  if (!user) {
    return res.status(401).json({ error: 'Invalid Register ID or Password. If you just registered, please wait for Admin to send your credentials via WhatsApp.' });
  }

  const token = signToken({
    role: 'user',
    userId: user.id,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000
  });
  res.setHeader('Set-Cookie', `al_bayan_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 3600}`);
  return res.json({
    role: 'user',
    user: {
      id: user.id,
      name: user.name,
      place: user.place,
      whatsapp: user.whatsapp,
      registerId: user.registerId,
      profilePic: user.profilePic
    }
  });
});

app.post('/api/auth/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'al_bayan_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

app.post(
  '/api/register',
  uploadRegistrationFiles.fields([
    { name: 'profilePic', maxCount: 1 },
    { name: 'paymentScreenshot', maxCount: 1 }
  ]),
  (req, res) => {
    const name = String(req.body.name || '').trim();
    const place = String(req.body.place || '').trim();
    const whatsapp = String(req.body.whatsapp || '').trim();
    const profileFile = req.files?.profilePic?.[0];
    const paymentFile = req.files?.paymentScreenshot?.[0];

    if (!name || !place || !whatsapp) {
      if (profileFile) safeUnlink(`/uploads/profiles/${profileFile.filename}`);
      if (paymentFile) safeUnlink(`/uploads/payments/${paymentFile.filename}`);
      return res.status(400).json({ error: 'Name, Place, and WhatsApp Number are required.' });
    }
    if (!profileFile || !paymentFile) {
      if (profileFile) safeUnlink(`/uploads/profiles/${profileFile.filename}`);
      if (paymentFile) safeUnlink(`/uploads/payments/${paymentFile.filename}`);
      return res.status(400).json({ error: 'Both Profile Picture and Payment Screenshot are required.' });
    }

    const db = readDB();
    const newUser = {
      id: crypto.randomUUID(),
      name,
      place,
      whatsapp,
      profilePic: `/uploads/profiles/${profileFile.filename}`,
      paymentScreenshot: `/uploads/payments/${paymentFile.filename}`,
      registerId: '',
      password: '',
      createdAt: new Date().toISOString(),
      video: null
    };
    db.users.push(newUser);
    writeDB(db);

    res.status(201).json({
      ok: true,
      message: 'Registration submitted successfully! Admin will verify your payment and send your Register ID and Password to your WhatsApp number.'
    });
  }
);

// ==================== HOME OVERVIEW ====================

app.get('/api/overview', requireAuth, (req, res) => {
  const db = readDB();
  const maxScore = db.quiz.questions.reduce((acc, q) => acc + (Number(q.points) || 0), 0);

  if (req.session.role === 'admin') {
    return res.json({
      role: 'admin',
      stats: {
        totalUsers: db.users.length,
        assignedUsers: db.users.filter(u => u.registerId && u.password).length,
        uploadedVideos: db.users.filter(u => Boolean(u.video)).length,
        quizQuestions: db.quiz.questions.length,
        quizSubmissions: db.submissions.length,
        videoDeadline: db.settings.videoDeadline,
        quizStartTime: db.quiz.startTime,
        quizEndTime: db.quiz.endTime,
        maxQuizScore: maxScore
      }
    });
  }

  const user = db.users.find(u => u.id === req.session.userId);
  const submission = db.submissions.find(s => s.userId === req.session.userId);
  return res.json({
    role: 'user',
    stats: {
      videoUploaded: Boolean(user?.video),
      videoDeadline: db.settings.videoDeadline,
      quizStartTime: db.quiz.startTime,
      quizEndTime: db.quiz.endTime,
      quizSubmitted: Boolean(submission),
      quizPublished: Boolean(submission?.published),
      quizScore: submission?.published ? submission.totalScore : null,
      maxQuizScore: submission?.published ? submission.maxScore : maxScore
    }
  });
});

// ==================== ADMIN: USERS MANAGEMENT ====================

app.get('/api/admin/users', requireAdmin, (req, res) => {
  const db = readDB();
  res.json({ users: db.users });
});

app.post(
  '/api/admin/users',
  requireAdmin,
  uploadRegistrationFiles.fields([
    { name: 'profilePic', maxCount: 1 },
    { name: 'paymentScreenshot', maxCount: 1 }
  ]),
  (req, res) => {
    const name = String(req.body.name || '').trim();
    const place = String(req.body.place || '').trim();
    const whatsapp = String(req.body.whatsapp || '').trim();
    const registerId = String(req.body.registerId || '').trim();
    const password = String(req.body.password || '').trim();
    const profileFile = req.files?.profilePic?.[0];
    const paymentFile = req.files?.paymentScreenshot?.[0];

    if (!name || !place || !whatsapp) {
      if (profileFile) safeUnlink(`/uploads/profiles/${profileFile.filename}`);
      if (paymentFile) safeUnlink(`/uploads/payments/${paymentFile.filename}`);
      return res.status(400).json({ error: 'Name, Place, and WhatsApp Number are required.' });
    }

    const db = readDB();
    if (registerId) {
      if (registerId === 'albayan' || db.users.some(u => u.registerId === registerId)) {
        if (profileFile) safeUnlink(`/uploads/profiles/${profileFile.filename}`);
        if (paymentFile) safeUnlink(`/uploads/payments/${paymentFile.filename}`);
        return res.status(400).json({ error: 'This Register ID is already in use.' });
      }
    }

    const user = {
      id: crypto.randomUUID(),
      name,
      place,
      whatsapp,
      profilePic: profileFile ? `/uploads/profiles/${profileFile.filename}` : '',
      paymentScreenshot: paymentFile ? `/uploads/payments/${paymentFile.filename}` : '',
      registerId,
      password,
      createdAt: new Date().toISOString(),
      video: null
    };
    db.users.push(user);
    writeDB(db);
    res.status(201).json({ user });
  }
);

app.put(
  '/api/admin/users/:id',
  requireAdmin,
  uploadRegistrationFiles.fields([
    { name: 'profilePic', maxCount: 1 },
    { name: 'paymentScreenshot', maxCount: 1 }
  ]),
  (req, res) => {
    const db = readDB();
    const idx = db.users.findIndex(u => u.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const user = db.users[idx];
    const name = req.body.name !== undefined ? String(req.body.name).trim() : user.name;
    const place = req.body.place !== undefined ? String(req.body.place).trim() : user.place;
    const whatsapp = req.body.whatsapp !== undefined ? String(req.body.whatsapp).trim() : user.whatsapp;
    const registerId = req.body.registerId !== undefined ? String(req.body.registerId).trim() : user.registerId;
    const password = req.body.password !== undefined ? String(req.body.password).trim() : user.password;

    if (!name || !place || !whatsapp) {
      return res.status(400).json({ error: 'Name, Place, and WhatsApp Number cannot be empty.' });
    }

    if (registerId) {
      if (registerId === 'albayan' || db.users.some(u => u.id !== user.id && u.registerId === registerId)) {
        return res.status(400).json({ error: 'This Register ID is already assigned to another user.' });
      }
    }

    const profileFile = req.files?.profilePic?.[0];
    const paymentFile = req.files?.paymentScreenshot?.[0];

    if (profileFile) {
      safeUnlink(user.profilePic);
      user.profilePic = `/uploads/profiles/${profileFile.filename}`;
    }
    if (paymentFile) {
      safeUnlink(user.paymentScreenshot);
      user.paymentScreenshot = `/uploads/payments/${paymentFile.filename}`;
    }

    user.name = name;
    user.place = place;
    user.whatsapp = whatsapp;
    user.registerId = registerId;
    user.password = password;

    db.users[idx] = user;
    writeDB(db);
    res.json({ user });
  }
);

app.delete('/api/admin/users/:id', requireAdmin, (req, res) => {
  const db = readDB();
  const idx = db.users.findIndex(u => u.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'User not found.' });

  const user = db.users[idx];
  safeUnlink(user.profilePic);
  safeUnlink(user.paymentScreenshot);
  if (user.video) safeUnlink(user.video.url);

  db.users.splice(idx, 1);
  db.submissions = db.submissions.filter(s => s.userId !== user.id);
  writeDB(db);
  res.json({ ok: true });
});

// ==================== VIDEOS (ADMIN & USER) ====================

app.get('/api/admin/videos', requireAdmin, (req, res) => {
  const db = readDB();
  const videos = db.users
    .filter(u => u.video)
    .map(u => ({
      userId: u.id,
      name: u.name,
      registerId: u.registerId || 'Unassigned',
      place: u.place,
      profilePic: u.profilePic,
      video: u.video
    }))
    .sort((a, b) => new Date(b.video.uploadedAt) - new Date(a.video.uploadedAt));

  res.json({
    videoDeadline: db.settings.videoDeadline,
    videos
  });
});

app.put('/api/admin/video-deadline', requireAdmin, (req, res) => {
  const db = readDB();
  db.settings.videoDeadline = String(req.body.videoDeadline || '').trim();
  writeDB(db);
  res.json({ videoDeadline: db.settings.videoDeadline });
});

app.get('/api/user/video', requireUser, (req, res) => {
  const db = readDB();
  const deadline = db.settings.videoDeadline;
  const isExpired = deadline ? Date.now() > new Date(deadline).getTime() : false;

  res.json({
    videoDeadline: deadline,
    isExpired,
    video: req.currentUser.video || null
  });
});

app.post('/api/user/video', requireUser, (req, res, next) => {
  const db = readDB();
  const deadline = db.settings.videoDeadline;
  if (deadline && Date.now() > new Date(deadline).getTime()) {
    return res.status(403).json({ error: 'Video upload deadline has passed. Uploads and edits are now closed.' });
  }
  next();
}, uploadVideo.single('video'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Please choose a video file to upload.' });
  }

  const db = readDB();
  const idx = db.users.findIndex(u => u.id === req.currentUser.id);
  if (idx === -1) {
    safeUnlink(`/uploads/videos/${req.file.filename}`);
    return res.status(404).json({ error: 'User not found.' });
  }

  // Re-check deadline after upload completes
  const deadline = db.settings.videoDeadline;
  if (deadline && Date.now() > new Date(deadline).getTime()) {
    safeUnlink(`/uploads/videos/${req.file.filename}`);
    return res.status(403).json({ error: 'Video upload deadline has passed.' });
  }

  const oldVideo = db.users[idx].video;
  if (oldVideo) safeUnlink(oldVideo.url);

  const videoData = {
    filename: req.file.filename,
    originalName: req.file.originalname,
    url: `/uploads/videos/${req.file.filename}`,
    size: req.file.size,
    uploadedAt: new Date().toISOString()
  };
  db.users[idx].video = videoData;
  writeDB(db);

  res.json({ ok: true, video: videoData });
});

// ==================== QUIZ (ADMIN) ====================

app.get('/api/admin/quiz', requireAdmin, (req, res) => {
  const db = readDB();
  const maxScore = db.quiz.questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);

  const submissions = db.submissions.map(sub => {
    const user = db.users.find(u => u.id === sub.userId);
    return {
      ...sub,
      userName: user ? user.name : 'Deleted User',
      registerId: user?.registerId || 'Unassigned',
      profilePic: user?.profilePic || ''
    };
  });

  res.json({
    quiz: {
      ...db.quiz,
      maxScore
    },
    submissions
  });
});

app.put('/api/admin/quiz/config', requireAdmin, (req, res) => {
  const db = readDB();
  const instructions = req.body.instructions !== undefined ? String(req.body.instructions) : db.quiz.instructions;
  const startTime = req.body.startTime !== undefined ? String(req.body.startTime).trim() : db.quiz.startTime;
  const endTime = req.body.endTime !== undefined ? String(req.body.endTime).trim() : db.quiz.endTime;

  if (startTime && endTime && new Date(startTime).getTime() >= new Date(endTime).getTime()) {
    return res.status(400).json({ error: 'Quiz ending date & time must be after starting date & time.' });
  }

  db.quiz.instructions = instructions;
  db.quiz.startTime = startTime;
  db.quiz.endTime = endTime;
  writeDB(db);

  res.json({ quiz: db.quiz });
});

app.post('/api/admin/quiz/questions', requireAdmin, (req, res) => {
  const type = req.body.type === 'descriptive' ? 'descriptive' : 'optional';
  const text = String(req.body.text || '').trim();
  const points = Number(req.body.points);
  const timeLimit = Number(req.body.timeLimit);
  const required = Boolean(req.body.required);

  if (!text) return res.status(400).json({ error: 'Question text is required.' });
  if (!Number.isFinite(points) || points <= 0) return res.status(400).json({ error: 'Points must be greater than 0.' });
  if (!Number.isFinite(timeLimit) || timeLimit < 5) return res.status(400).json({ error: 'Question time must be at least 5 seconds.' });

  let options = [];
  let correctOptionIndex = null;
  if (type === 'optional') {
    options = Array.isArray(req.body.options) ? req.body.options.map(o => String(o).trim()).filter(Boolean) : [];
    if (options.length < 2) {
      return res.status(400).json({ error: 'Optional questions require at least 2 options.' });
    }
    correctOptionIndex = Number(req.body.correctOptionIndex);
    if (!Number.isInteger(correctOptionIndex) || correctOptionIndex < 0 || correctOptionIndex >= options.length) {
      return res.status(400).json({ error: 'Please tick the correct option for this question.' });
    }
  }

  const db = readDB();
  const question = {
    id: crypto.randomUUID(),
    type,
    text,
    options,
    correctOptionIndex,
    points,
    timeLimit,
    required
  };
  db.quiz.questions.push(question);
  writeDB(db);
  res.status(201).json({ question });
});

app.put('/api/admin/quiz/questions/:id', requireAdmin, (req, res) => {
  const db = readDB();
  const idx = db.quiz.questions.findIndex(q => q.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Question not found.' });

  const type = req.body.type === 'descriptive' ? 'descriptive' : 'optional';
  const text = String(req.body.text || '').trim();
  const points = Number(req.body.points);
  const timeLimit = Number(req.body.timeLimit);
  const required = Boolean(req.body.required);

  if (!text) return res.status(400).json({ error: 'Question text is required.' });
  if (!Number.isFinite(points) || points <= 0) return res.status(400).json({ error: 'Points must be greater than 0.' });
  if (!Number.isFinite(timeLimit) || timeLimit < 5) return res.status(400).json({ error: 'Question time must be at least 5 seconds.' });

  let options = [];
  let correctOptionIndex = null;
  if (type === 'optional') {
    options = Array.isArray(req.body.options) ? req.body.options.map(o => String(o).trim()).filter(Boolean) : [];
    if (options.length < 2) {
      return res.status(400).json({ error: 'Optional questions require at least 2 options.' });
    }
    correctOptionIndex = Number(req.body.correctOptionIndex);
    if (!Number.isInteger(correctOptionIndex) || correctOptionIndex < 0 || correctOptionIndex >= options.length) {
      return res.status(400).json({ error: 'Please tick the correct option.' });
    }
  }

  db.quiz.questions[idx] = {
    id: req.params.id,
    type,
    text,
    options,
    correctOptionIndex,
    points,
    timeLimit,
    required
  };
  writeDB(db);
  res.json({ question: db.quiz.questions[idx] });
});

app.delete('/api/admin/quiz/questions/:id', requireAdmin, (req, res) => {
  const db = readDB();
  db.quiz.questions = db.quiz.questions.filter(q => q.id !== req.params.id);
  writeDB(db);
  res.json({ ok: true });
});

app.put('/api/admin/quiz/submissions/:id', requireAdmin, (req, res) => {
  const db = readDB();
  const idx = db.submissions.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Submission not found.' });

  const sub = db.submissions[idx];
  if (Array.isArray(req.body.answers)) {
    for (const upd of req.body.answers) {
      const ans = sub.answers.find(a => a.questionId === upd.questionId);
      if (ans) {
        const pts = Number(upd.awardedPoints);
        if (Number.isFinite(pts) && pts >= 0) {
          ans.awardedPoints = Math.min(pts, ans.maxPoints);
        }
      }
    }
    sub.totalScore = sub.answers.reduce((sum, a) => sum + (Number(a.awardedPoints) || 0), 0);
  }

  if (typeof req.body.published === 'boolean') {
    sub.published = req.body.published;
  }

  db.submissions[idx] = sub;
  writeDB(db);
  res.json({ submission: sub });
});

app.post('/api/admin/quiz/publish-all', requireAdmin, (req, res) => {
  const db = readDB();
  const publish = req.body.published !== false;
  db.submissions.forEach(s => {
    if (s.status === 'submitted') {
      s.published = publish;
    }
  });
  writeDB(db);
  res.json({ ok: true });
});

app.delete('/api/admin/quiz/submissions/:id', requireAdmin, (req, res) => {
  const db = readDB();
  db.submissions = db.submissions.filter(s => s.id !== req.params.id);
  writeDB(db);
  res.json({ ok: true });
});

// ==================== QUIZ (USER) ====================

function getQuizWindowStatus(quiz) {
  const now = Date.now();
  const start = quiz.startTime ? new Date(quiz.startTime).getTime() : null;
  const end = quiz.endTime ? new Date(quiz.endTime).getTime() : null;

  if (!quiz.questions || quiz.questions.length === 0) {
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

app.get('/api/user/quiz', requireUser, (req, res) => {
  const db = readDB();
  const submission = db.submissions.find(s => s.userId === req.currentUser.id);
  const windowInfo = getQuizWindowStatus(db.quiz);
  const totalMaxPoints = db.quiz.questions.reduce((s, q) => s + (Number(q.points) || 0), 0);

  if (submission) {
    // User already started or submitted — single attempt only
    return res.json({
      instructions: db.quiz.instructions,
      startTime: db.quiz.startTime,
      endTime: db.quiz.endTime,
      questionCount: db.quiz.questions.length,
      totalMaxPoints,
      attempted: true,
      canStart: false,
      status: submission.status,
      malpractice: submission.malpractice,
      malpracticeReason: submission.malpracticeReason,
      submittedAt: submission.submittedAt,
      published: submission.published,
      result: submission.published
        ? {
            totalScore: submission.totalScore,
            maxScore: submission.maxScore,
            answers: submission.answers.map(a => ({
              questionText: a.questionText,
              type: a.type,
              awardedPoints: a.awardedPoints,
              maxPoints: a.maxPoints
            }))
          }
        : null
    });
  }

  res.json({
    instructions: db.quiz.instructions,
    startTime: db.quiz.startTime,
    endTime: db.quiz.endTime,
    questionCount: db.quiz.questions.length,
    totalMaxPoints,
    attempted: false,
    canStart: windowInfo.canStart,
    windowStatus: windowInfo.status,
    windowMessage: windowInfo.message,
    published: false,
    result: null
  });
});

app.post('/api/user/quiz/start', requireUser, (req, res) => {
  const db = readDB();
  const existing = db.submissions.find(s => s.userId === req.currentUser.id);
  if (existing) {
    return res.status(403).json({ error: 'You have already participated in this quiz. Only one attempt is allowed.' });
  }

  const windowInfo = getQuizWindowStatus(db.quiz);
  if (!windowInfo.canStart) {
    return res.status(403).json({ error: windowInfo.message });
  }

  const maxScore = db.quiz.questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);

  // Lock attempt immediately so refreshing or reopening cannot bypass 1-attempt rule
  const submission = {
    id: crypto.randomUUID(),
    userId: req.currentUser.id,
    status: 'in_progress',
    startedAt: new Date().toISOString(),
    submittedAt: null,
    malpractice: false,
    malpracticeReason: '',
    published: false,
    answers: db.quiz.questions.map(q => ({
      questionId: q.id,
      questionText: q.text,
      type: q.type,
      options: q.options || [],
      correctOptionIndex: q.correctOptionIndex,
      selectedOptionIndex: null,
      textAnswer: '',
      awardedPoints: 0,
      maxPoints: Number(q.points) || 0
    })),
    totalScore: 0,
    maxScore
  };

  db.submissions.push(submission);
  writeDB(db);

  // Send sanitized questions (NO correctOptionIndex!)
  const safeQuestions = db.quiz.questions.map(q => ({
    id: q.id,
    type: q.type,
    text: q.text,
    options: q.options || [],
    points: q.points,
    timeLimit: q.timeLimit,
    required: q.required
  }));

  res.json({
    submissionId: submission.id,
    questions: safeQuestions
  });
});

app.post('/api/user/quiz/submit', requireUser, (req, res) => {
  const db = readDB();
  const idx = db.submissions.findIndex(s => s.userId === req.currentUser.id);
  if (idx === -1) {
    return res.status(400).json({ error: 'No active quiz session found.' });
  }

  const sub = db.submissions[idx];
  if (sub.status === 'submitted') {
    return res.json({ ok: true, alreadySubmitted: true });
  }

  const incomingAnswers = Array.isArray(req.body.answers) ? req.body.answers : [];
  const malpractice = Boolean(req.body.malpractice);
  const malpracticeReason = String(req.body.malpracticeReason || '').trim();

  for (const ans of sub.answers) {
    const provided = incomingAnswers.find(a => a.questionId === ans.questionId);
    const question = db.quiz.questions.find(q => q.id === ans.questionId);
    if (!provided) continue;

    if (ans.type === 'optional') {
      const sel = provided.selectedOptionIndex;
      ans.selectedOptionIndex = Number.isInteger(sel) ? sel : null;
      if (question && ans.selectedOptionIndex === question.correctOptionIndex) {
        ans.awardedPoints = ans.maxPoints;
      } else {
        ans.awardedPoints = 0;
      }
    } else {
      ans.textAnswer = String(provided.textAnswer || '').trim();
      ans.awardedPoints = 0; // Descriptive awaits admin review
    }
  }

  sub.totalScore = sub.answers.reduce((sum, a) => sum + (Number(a.awardedPoints) || 0), 0);
  sub.status = 'submitted';
  sub.submittedAt = new Date().toISOString();
  sub.malpractice = malpractice;
  sub.malpracticeReason = malpracticeReason;

  db.submissions[idx] = sub;
  writeDB(db);

  res.json({ ok: true, malpractice });
});

// Error handler (including multer errors)
app.use((err, req, res, next) => {
  console.error(err);
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Uploaded file is too large.' });
    }
    return res.status(400).json({ error: err.message });
  }
  res.status(400).json({ error: err.message || 'Server error.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Al-Bayan Qur'an Premio server running at http://localhost:${PORT}`);
});
