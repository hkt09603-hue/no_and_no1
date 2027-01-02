import pino from 'pino';
import readline from 'readline';
import fs from 'fs';
import path from 'path';

// نظام حماية متقدم ضد أخطاء تشفير الواتساب (Bad MAC / SessionError) لمنع انهيار البوت تلقائياً
const isIgnorableError = (err) => {
  const msg = err?.message || String(err || '');
  const stack = err?.stack || '';
  return (
    msg.includes('Bad MAC') ||
    msg.includes('decryption') ||
    msg.includes('SessionError') ||
    msg.includes('No matching sessions') ||
    msg.includes('Session error') ||
    msg.includes('PreKey') ||
    msg.includes('Closing session') ||
    stack.includes('session_cipher') ||
    stack.includes('libsignal')
  );
};

process.on('uncaughtException', err => {
  if (isIgnorableError(err)) return;
  console.error('UncaughtException:', err?.message || err);
});
process.on('unhandledRejection', err => {
  const msgStr = String(err?.message || err || '');
  if (msgStr.includes('ENOSPC')) {
    const now = Date.now();
    if (!global.__lastEnospcClean || now - global.__lastEnospcClean > 30000) {
      global.__lastEnospcClean = now;
      try { cleanVolumeAndTemp(); } catch {}
    }
  }
  const stack = err?.stack || '';
  const match = stack.match(/session-([0-9.]+)\.json/) || stack.match(/([0-9]{10,}\.[0-9]+)/);
  if (match && match[1]) {
    try {
      const badFile = path.join('session', `session-${match[1]}.json`);
      if (fs.existsSync(badFile)) {
        fs.unlinkSync(badFile);
        console.log(`🧹 تم إزالة ملف الجلسة التالف تلقائياً لتجديد التشفير: ${badFile}`);
      }
    } catch {}
  }
  if (isIgnorableError(err)) return;
  const shortStack = String(err?.stack || '').split('\n').slice(1, 3).map(s => s.trim()).join(' | ');
  console.error('UnhandledRejection:', err?.message || err, shortStack ? `(${shortStack})` : '');
});

// اعتراض console.error و console.log لمنع سيل رسائل أخطاء وتفريغ تشفير الجلسات الداخلية من libsignal من إغراق الشاشة
const originalConsoleError = console.error;
console.error = function (...args) {
  const fullText = args.map(a => String(a?.stack || a?.message || a || '')).join(' ');
  if (
    fullText.includes('Session error') ||
    fullText.includes('MessageCounterError') ||
    fullText.includes('Key used already') ||
    fullText.includes('Bad MAC') ||
    fullText.includes('Failed to decrypt message') ||
    fullText.includes('No matching sessions') ||
    fullText.includes('Closing session') ||
    fullText.includes('session_cipher') ||
    fullText.includes('خطأ في الجلسة') ||
    fullText.includes('خطأ في عداد الرسائل')
  ) {
    return; // كتم رسائل تشفير الواتساب الداخلية لمنع إغراق السجلات
  }
  originalConsoleError.apply(console, args);
};

const originalConsoleLog = console.log;
const isSignalNoise = (args) => {
  const fullText = args.map(a => String(a?.stack || a?.message || a || '')).join(' ');
  return (
    fullText.includes('Closing open session') ||
    fullText.includes('Closing session:') ||
    fullText.includes('SessionEntry') ||
    fullText.includes('incoming prekey bundle') ||
    fullText.includes('_chains:') ||
    fullText.includes('ephemeralKeyPair:')
  );
};
console.log = function (...args) {
  if (isSignalNoise(args)) return;
  originalConsoleLog.apply(console, args);
};
const originalConsoleInfo = console.info;
console.info = function (...args) {
  if (isSignalNoise(args)) return;
  originalConsoleInfo.apply(console, args);
};

// دالة لتنظيف الملفات التالفة فقط في الجلسة إن وجدت دون حذف جلسات التشفير النشطة
function cleanStaleRatchets() {
  try {
    if (fs.existsSync(MAIN_SESSION_DIR)) {
      const files = fs.readdirSync(MAIN_SESSION_DIR);
      for (const f of files) {
        if (f.endsWith('.tmp') || f.endsWith('.corrupt')) {
          try {
            fs.unlinkSync(path.join(MAIN_SESSION_DIR, f));
          } catch {}
        }
      }
    }
  } catch {}
}
import { loadCommands, uniqueCommands } from './lib/loader.js';
import { handle, handleGroupStatusStanza } from './handler.js';
import { onParticipants, onGroupUpdate } from './lib/events.js';
import config from './config.js';
import { db, saveNow } from './lib/db.js';
import { saveMessage, getStoredMessage, handleAntiDeleteAndCache } from './lib/message_store.js';
import { rememberLid, resolvePhone, numOf, getEgyptNow, isWithinTimeWindow } from './lib/utils.js';
import { initAutoBackup } from './lib/backup.js';
import { makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, makeCacheableSignalKeyStore, Browsers, downloadMediaMessage } from './lib/baileys.js';
import qrcode from 'qrcode-terminal';
import { startWebServer, startPublicWebServer, reloadExistingSubBots, setMainSocket, setCurrentQR, activeSubBots } from './lib/subbot_server.js';
import { ensureDailyReportScheduler } from './commands/group/group_automation.js';
import { startDiskCleanerLoop, cleanVolumeAndTemp } from './lib/disk_cleaner.js';

try { startDiskCleanerLoop(); } catch {}

let webServerStarted = false;
function ensureWebServer() {
  if (!webServerStarted) {
    webServerStarted = true;
    try {
      startWebServer();
      startPublicWebServer(5000);
      reloadExistingSubBots().catch(() => {});
    } catch (e) {
      console.error('تحذير تشغيل سيرفر الويب:', e.message);
    }
  }
}

const MAIN_SESSION_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH
  ? (path.basename(process.env.RAILWAY_VOLUME_MOUNT_PATH) === 'session'
      ? process.env.RAILWAY_VOLUME_MOUNT_PATH
      : path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'session'))
  : 'session';
if (!fs.existsSync(MAIN_SESSION_DIR)) fs.mkdirSync(MAIN_SESSION_DIR, { recursive: true });
const MAIN_CREDS_BACKUP = path.join(MAIN_SESSION_DIR, '.main_creds_backup.json');

function persistMainSession() {
  try {
    const credsPath = path.join(MAIN_SESSION_DIR, 'creds.json');
    if (!fs.existsSync(credsPath)) return;
    const raw = fs.readFileSync(credsPath, 'utf8');
    const parsed = JSON.parse(raw || '{}');
    if (parsed?.registered !== true) return;
    const phone = parsed?.me?.id ? parsed.me.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '';
    db.settings.mainSession = { creds: raw, phone, updatedAt: Date.now() };
    saveNow();
    try { fs.writeFileSync(MAIN_CREDS_BACKUP, raw, 'utf8'); } catch {}
  } catch {}
}
global.__persistMainSession = persistMainSession;

function clearPersistedMainSession() {
  try {
    if (db.settings?.mainSession) {
      delete db.settings.mainSession;
      saveNow();
    }
    if (fs.existsSync(MAIN_CREDS_BACKUP)) fs.unlinkSync(MAIN_CREDS_BACKUP);
  } catch {}
}

// دالة آمنة لمسح محتويات الجلسة دون حذف مجلد الـ Volume لتجنب خطأ EBUSY
function clearSessionFiles() {
  try {
    if (fs.existsSync(MAIN_SESSION_DIR)) {
      const files = fs.readdirSync(MAIN_SESSION_DIR);
      for (const file of files) {
        if (file === 'subbot_sessions' || file === '.main_creds_backup.json') continue;
        try {
          fs.rmSync(path.join(MAIN_SESSION_DIR, file), { recursive: true, force: true });
        } catch {}
      }
      console.log('🧹 تم مسح ملفات الجلسة القديمة بنجاح');
    }
  } catch (e) {
    console.error('تحذير مسح الجلسة:', e.message);
  }
}

// ✅ استعادة الجلسة تلقائياً (من SESSION_CREDS أو النسخة الاحتياطية على القرص الدائم أو الداتابيز)
let sessionRestoredFromEnv = false;
let skipEnvRestore = false;
let wasEverConnected = false;
function restoreMainSessionIfNeeded() {
  const credsPath = path.join(MAIN_SESSION_DIR, 'creds.json');
  let shouldRestore = !fs.existsSync(credsPath);
  if (!shouldRestore) {
    try {
      const cur = JSON.parse(fs.readFileSync(credsPath, 'utf8') || '{}');
      if (!cur.registered && !cur.me?.id) shouldRestore = true;
    } catch {
      shouldRestore = true;
    }
  }
  if (!shouldRestore) return;

  // 1. من متغير البيئة SESSION_CREDS (إلا إذا ثبت أنه ملغي 401 في هذه الجلسة)
  if (process.env.SESSION_CREDS && !skipEnvRestore) {
    try {
      fs.mkdirSync(MAIN_SESSION_DIR, { recursive: true });
      const rawEnv = process.env.SESSION_CREDS.trim();
      const creds = rawEnv.startsWith('{') ? rawEnv : Buffer.from(rawEnv, 'base64').toString('utf8');
      const parsedCreds = JSON.parse(creds);
      if (parsedCreds?.registered === true) {
        fs.writeFileSync(credsPath, creds, 'utf8');
        sessionRestoredFromEnv = true;
        const restoredNum = parsedCreds?.me?.id ? parsedCreds.me.id.split(':')[0].split('@')[0] : 'غير معروف';
        console.log(`✅ تم استعادة الجلسة الثابتة من SESSION_CREDS للرقم: +${restoredNum}`);
        return;
      }
    } catch (e) {
      console.error('❌ فشل استعادة الجلسة من SESSION_CREDS:', e.message);
    }
  }

  // 2. من النسخة الاحتياطية التلقائية على القرص الدائم
  if (fs.existsSync(MAIN_CREDS_BACKUP)) {
    try {
      const rawBak = fs.readFileSync(MAIN_CREDS_BACKUP, 'utf8');
      const parsedBak = JSON.parse(rawBak || '{}');
      if (parsedBak?.registered === true) {
        fs.mkdirSync(MAIN_SESSION_DIR, { recursive: true });
        fs.writeFileSync(credsPath, rawBak, 'utf8');
        const restoredNum = parsedBak?.me?.id ? parsedBak.me.id.split(':')[0].split('@')[0] : 'غير معروف';
        console.log(`🔒 تم استعادة جلسة البوت الأساسي تلقائياً من النسخة المحفوظة للرقم: +${restoredNum}`);
        return;
      }
    } catch {}
  }

  // 3. من قاعدة البيانات (db.settings.mainSession)
  if (db.settings?.mainSession?.creds) {
    try {
      const rawDb = db.settings.mainSession.creds;
      const parsedDb = JSON.parse(rawDb || '{}');
      if (parsedDb?.registered === true) {
        fs.mkdirSync(MAIN_SESSION_DIR, { recursive: true });
        fs.writeFileSync(credsPath, rawDb, 'utf8');
        const restoredNum = parsedDb?.me?.id ? parsedDb.me.id.split(':')[0].split('@')[0] : 'غير معروف';
        console.log(`💾 تم استعادة جلسة البوت الأساسي تلقائياً من الداتابيز للرقم: +${restoredNum}`);
      }
    } catch {}
  }
}
restoreMainSessionIfNeeded();

// ✅ تفعيل كوكيز يوتيوب من متغير البيئة
if (process.env.YOUTUBE_COOKIES && !fs.existsSync('cookies.txt')) {
  try {
    fs.writeFileSync('cookies.txt', process.env.YOUTUBE_COOKIES.trim(), 'utf8');
    console.log('✅ تم تفعيل ملف cookies.txt من متغيرات البيئة بنجاح');
  } catch (e) {
    console.error('❌ فشل حفظ كوكيز يوتيوب:', e.message);
  }
}

const ask = q => new Promise(r => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(q, a => {
    rl.close();
    r(a.trim());
  });
});

let isConnecting = false;
let pairingRequested = false;
let lastPairingCodeAt = 0;
let reconnectTimer = null;
function scheduleReconnect(ms) {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    start();
  }, ms);
}

async function start() {
  if (isConnecting) return;
  isConnecting = true;

  try {
    await loadCommands();
    ensureWebServer();
    console.log(`\n========================================`);
    console.log(`🚀 [${config.botName.toUpperCase()}] - جاري بدء التشغيل...`);
    console.log(`📦 تم تحميل ${uniqueCommands().length} أمر بنجاح`);
    console.log(`👑 المطور: ${config.developer}`);
    console.log(`========================================\n`);

    // مسح الجلسة إجبارياً إذا تم طلب ذلك عبر متغير البيئة
    if (process.env.CLEAR_SESSION === 'true') {
      clearPersistedMainSession();
      clearSessionFiles();
    } else {
      restoreMainSessionIfNeeded();
    }

    const mainCredsPath = path.join(MAIN_SESSION_DIR, 'creds.json');
    // فحص ما إذا كانت الجلسة مسجلة أو في مرحلة إتمام الربط لنفس الرقم
    let hasRegisteredSession = false;
    if (fs.existsSync(mainCredsPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(mainCredsPath, 'utf8') || '{}');
        if (raw.me?.id || raw.registered) {
          const credPhone = raw.me?.id ? raw.me.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '';
          const targetPhone = config.botNumber ? config.botNumber.replace(/\D/g, '') : '';
          if (!credPhone || !targetPhone || credPhone === targetPhone) {
            hasRegisteredSession = true;
          }
        }
      } catch {}
    }

    // لا نمسح الجلسة المسجلة تلقائياً أبداً عند اختلاف الرقم حتى لا تضيع الجلسة بعد التحديثات
    if (fs.existsSync(mainCredsPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(mainCredsPath, 'utf8') || '{}');
        const credPhone = raw.me?.id ? raw.me.id.split(':')[0].split('@')[0].replace(/\D/g, '') : '';
        const targetPhone = config.botNumber ? config.botNumber.replace(/\D/g, '') : '';
        if (credPhone && targetPhone && credPhone !== targetPhone) {
          console.log(`ℹ️ ملاحظة: الجلسة المحفوظة للرقم (+${credPhone}) سيتم الإبقاء عليها تلقائياً بدون مسح.`);
        }
      } catch {}
    }

    // تنظيف مفاتيح الشاتات القديمة التي تسبب تعليق التشفير (Bad MAC / Key used already) مع الاحتفاظ بالجلسة المسجلة
    cleanStaleRatchets();

    const { state, saveCreds } = await useMultiFileAuthState(MAIN_SESSION_DIR);

    let version = [2, 3000, 1043857760];
    try {
      const v = await fetchLatestBaileysVersion();
      if (v?.version) version = v.version;
    } catch {}

    const msgRetryCounterCache = new Map();

    const sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' })),
      },
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: Browsers ? Browsers.ubuntu('Chrome') : ['Ubuntu', 'Chrome', '20.0.04'],
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      keepAliveIntervalMs: 30000,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      msgRetryCounterCache,
      getMessage: async key => getStoredMessage(key?.id)?.message || undefined,
      shouldIgnoreJid: jid => jid?.endsWith('@broadcast') || jid?.includes('status'),
    });
    setMainSocket(sock);
    global.__activeMainSock = sock;

    sock.ev.on('creds.update', async () => {
      await saveCreds();
      persistMainSession();
    });

    let lastPrintedQr = '';

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) { setCurrentQR(qr); }
      const rawPhone = (config.botNumber || '').replace(/\D/g, '');

      // إذا كان الربط بكود الهاتف مفعلاً، يتم إظهار كود رقمي واحد فقط وثابت دون تكرار أو تشويش
      if (rawPhone && !sock.authState.creds.registered) {
        if (!pairingRequested && (Date.now() - lastPairingCodeAt > 90000)) {
          pairingRequested = true;
          setTimeout(async () => {
            try {
              if (!sock.authState.creds.registered && (Date.now() - lastPairingCodeAt > 90000)) {
                const code = await sock.requestPairingCode(rawPhone);
                lastPairingCodeAt = Date.now();
                console.log('\n======================================================================');
                console.log('            🚀 [NO AND NO] - كود ربط الواتساب المباشر');
                console.log('======================================================================');
                console.log(`📱 رقم الهاتف المستهدف: [ +${rawPhone} ]`);
                console.log(`🔑 كود الربط (Pairing Code): [  ${code}  ]`);
                console.log('\n👉 خطوات الربط بهاتفك:');
                console.log('   1. افتح تطبيق واتساب في هاتفك > الإعدادات > الأجهزة المرتبطة');
                console.log('   2. اضغط "ربط جهاز" ثم اضغط بالأسفل "الربط باستخدام رقم الهاتف بدلاً من ذلك"');
                console.log(`   3. أدخل الكود الموضح أعلاه المكون من 8 أحرف: [ ${code} ]`);
                console.log('⏳ الكود ثابت ومستقر لمدة 90 ثانية ولن يتكرر أو يتغير حتى تدخله بهدوء.');
                console.log('======================================================================\n');
              }
            } catch (e) {
              pairingRequested = false;
              console.log('ملاحظة كود الربط:', e?.message || e);
            }
          }, 3000);
        }
      } else if (!rawPhone && qr && !sock.authState.creds.registered && qr !== lastPrintedQr) {
        // في حال عدم وجود رقم هاتف، يظهر باركود الكاميرا فقط
        lastPrintedQr = qr;
        try {
          console.log('\n======================================================================');
          console.log('            🚀 [NO AND NO] - امسح الباركود للربط');
          console.log('======================================================================\n');
          qrcode.generate(qr, { small: true });
          console.log('\n📷 افتح واتساب > الأجهزة المرتبطة > ربط جهاز > وجّه الكاميرا للباركود');
          console.log('======================================================================\n');
        } catch (e) {}
      }

      if (connection === 'open') {
        isConnecting = false;
        pairingRequested = false;
        wasEverConnected = true;
        setCurrentQR(null);
        persistMainSession();
        let sessionFilesCount = 0;
        try { sessionFilesCount = fs.readdirSync(MAIN_SESSION_DIR).length; } catch {}
        console.log(`\n========================================`);
        console.log(`🟢 [${config.botName}] متصل وشغال بنجاح الآن! (ملفات الجلسة: ${sessionFilesCount})`);
        console.log(`🔒 تم تثبيت وحفظ جلسة البوت الأساسي تلقائياً في الداتابيز والقرص الدائم ✅`);
        console.log(`========================================\n`);
        initAutoBackup(sock);
        try { ensureDailyReportScheduler(sock); } catch {}

        // 🌙 جدولة القفل الليلي التلقائي + فك القفل المؤقت بتوقيت مصر 24 ساعة (كل 20 ثانية)
        if (!global.__nightLockInterval) {
          global.__nightLockInterval = setInterval(async () => {
            try {
              const egypt = getEgyptNow();
              const nowMs = Date.now();
              const candidateSocks = [
                global.__activeMainSock,
                ...[...activeSubBots.values()].filter(b => b?.connected && b?.sock).map(b => b.sock)
              ].filter(Boolean);
              if (!candidateSocks.length) return;

              const execGroupSetting = async (gid, state) => {
                for (const s of candidateSocks) {
                  try {
                    await s.groupSettingUpdate(gid, state);
                    return s;
                  } catch {}
                }
                return null;
              };

              for (const [gid, gData] of Object.entries(db.groups || {})) {
                if (!gData) continue;

                // 0) فك كتم الأعضاء المنتهية مدتهم تلقائياً
                if (gData.mutedUntil && typeof gData.mutedUntil === 'object') {
                  let mutedChanged = false;
                  for (const [mk, until] of Object.entries(gData.mutedUntil)) {
                    if (until && nowMs >= until) {
                      delete gData.mutedUntil[mk];
                      if (Array.isArray(gData.muted)) {
                        gData.muted = gData.muted.filter(x => x !== mk);
                      }
                      mutedChanged = true;
                    }
                  }
                  if (mutedChanged) saveNow();
                }

                // 1) فحص القفل المؤقت المحفوظ (حتى لو أُعيد تشغيل السيرفر)
                if (gData.tempUnlockAt && nowMs >= gData.tempUnlockAt) {
                  const usedSock = await execGroupSetting(gid, 'not_announcement');
                  if (usedSock) {
                    const mins = gData.tempUnlockMins || '';
                    delete gData.tempUnlockAt;
                    delete gData.tempUnlockMins;
                    saveNow();
                    await usedSock.sendMessage(gid, {
                      text: `🔓 *انتهى الوقت المحدد${mins ? ` (${mins} دقيقة)` : ''}!* تم إعادة فتح المجموعة لكافة الأعضاء للكتابة. 🎉`
                    }).catch(() => {});
                  }
                }

                // 2) فحص القفل الليلي التلقائي بتوقيت مصر 24 ساعة
                if (!gData.nightLock) continue;
                const nl = gData.nightLock;
                const closeMins = typeof nl.closeMins === 'number' ? nl.closeMins : ((nl.closeH ?? 23) * 60 + (nl.closeM || 0));
                const openMins = typeof nl.openMins === 'number' ? nl.openMins : ((nl.openH ?? 7) * 60 + (nl.openM || 0));
                const shouldClose = isWithinTimeWindow(egypt.totalMinutes, closeMins, openMins);
                const targetState = shouldClose ? 'announcement' : 'not_announcement';

                if (nl.lastState !== targetState) {
                  const usedSock = await execGroupSetting(gid, targetState);
                  if (usedSock) {
                    nl.lastState = targetState;
                    saveNow();
                    await usedSock.sendMessage(gid, {
                      text: shouldClose
                        ? `🌙 *تم تفعيل القفل الليلي التلقائي للجروب* (🕒 ${egypt.time24} بتوقيت مصر). تصبحون على خير!`
                        : `☀️ *تم فتح الجروب تلقائياً* (🕒 ${egypt.time24} بتوقيت مصر). صباح الخير!`
                    }).catch(() => {});
                  }
                }
              }

              // 3) تنفيذ الرسائل المجدولة من لوحة المطور (للجروبات / لكل الأرقام / للجميع)
              if (Array.isArray(db.settings?.scheduledPosts) && db.settings.scheduledPosts.length && global.__activeMainSock) {
                let schedChanged = false;
                for (const sc of db.settings.scheduledPosts) {
                  if (!sc?.text || !sc.everyMins) continue;
                  if (nowMs - (sc.lastRun || 0) >= sc.everyMins * 60 * 1000) {
                    sc.lastRun = nowMs;
                    schedChanged = true;
                    const t = String(sc.target || 'all').trim().toLowerCase();
                    if (t === 'all' || t === 'everyone' || t === 'all+users') {
                      const chats = await global.__activeMainSock.groupFetchAllParticipating().catch(() => ({}));
                      for (const gId of Object.keys(chats || {})) {
                        await global.__activeMainSock.sendMessage(gId, { text: sc.text }).catch(() => {});
                      }
                    }
                    if (t === 'users' || t === 'everyone' || t === 'all+users') {
                      for (const uKey of Object.keys(db.users || {})) {
                        const cleanU = String(uKey).replace(/\D/g, '');
                        if (cleanU.length < 10 || cleanU.length > 13) continue;
                        const uJid = uKey.includes('@') ? uKey : `${cleanU}@s.whatsapp.net`;
                        await global.__activeMainSock.sendMessage(uJid, { text: sc.text }).catch(() => {});
                        await new Promise(r => setTimeout(r, 250));
                      }
                    }
                    if (!['all', 'users', 'everyone', 'all+users'].includes(t)) {
                      const rawT = String(sc.target).trim();
                      const dest = rawT.includes('@') ? rawT : (rawT.replace(/\D/g, '').length <= 13 ? `${rawT.replace(/\D/g, '')}@s.whatsapp.net` : `${rawT.replace(/\D/g, '')}@g.us`);
                      await global.__activeMainSock.sendMessage(dest, { text: sc.text }).catch(() => {});
                    }
                  }
                }
                if (schedChanged) saveNow();
              }
            } catch {}
          }, 20000);
        }

        // 📢 جلب وحفظ بيانات القناة (مؤجل 4 ثوانٍ لتجنب ضغط الاتصال الأولي على واتساب)
        setTimeout(async () => {
          try {
            const inviteCode = '0029VbBvRjeHrDZmSEd8sV12';
            if (typeof sock.newsletterMetadata === 'function') {
              const meta = await sock.newsletterMetadata('INVITE', inviteCode);
              console.log('📢 [بيانات القناة الرسمية الحقيقية]:', JSON.stringify({ id: meta?.id, name: meta?.name }));
              if (meta?.id) {
                config.newsletterJid = meta.id;
                config.newsletterName = meta.name || 'no and no';
                try {
                  const cfgPath = path.resolve('config.js');
                  let cfgText = fs.readFileSync(cfgPath, 'utf8');
                  cfgText = cfgText.replace(/newsletterJid:\s*['"][^'"]*['"]/, `newsletterJid: '${meta.id}'`);
                  cfgText = cfgText.replace(/newsletterName:\s*['"][^'"]*['"]/, `newsletterName: '${meta.name || 'no and no'}'`);
                  fs.writeFileSync(cfgPath, cfgText, 'utf8');
                } catch {}
              }
            }
          } catch (e) {
            console.log('ℹ️ إشعار جلب بيانات القناة:', e.message);
          }
        }, 4000);

        // 🔑 رفع مفاتيح التشفير الأولية تلقائياً إذا كانت الجلسة مستعادة حديثاً بدون ملفات pre-key
        try {
          const sFiles = fs.existsSync(SESSION_DIR) ? fs.readdirSync(SESSION_DIR).length : 0;
          if (sFiles < 10 && typeof sock.uploadPreKeys === 'function') {
            sock.uploadPreKeys(30).then(() => console.log('🔑 [تشفير] تم رفع مفاتيح pre-keys للجلسة بنجاح.')).catch(() => {});
          }
        } catch {}

        // 🔗 مزامنة LIDs الخاصة بالمطورين (مؤجل 8 ثوانٍ)
        setTimeout(async () => {
          try {
            if (typeof sock.onWhatsApp === 'function') {
              const devs = [...(config.owners || []), ...(config.coOwners || [])].filter(n => n && n.length <= 13 && !n.includes('@'));
              if (devs.length) {
                const results = await sock.onWhatsApp(...devs);
                (results || []).forEach(r => {
                  if (r?.jid && r?.lid) {
                    rememberLid(r.lid, r.jid);
                    console.log(`🔗 [مزامنة الهوية] LID ${r.lid} مرتبط برقم ${r.jid}`);
                  }
                });
              }
            }
          } catch (e) {
            console.log('ℹ️ إشعار مزامنة أرقام المطورين:', e.message);
          }
        }, 8000);

        // 👥 مزامنة كافة LIDs لجميع أعضاء المجموعات (مؤجل 12 ثانية)
        setTimeout(async () => {
          try {
            if (typeof sock.groupFetchAllParticipating === 'function') {
              const groups = await sock.groupFetchAllParticipating();
              for (const g of Object.values(groups)) {
                if (g?.participants) {
                  for (const p of g.participants) {
                    const lidVal = (p.lid && p.lid.includes('@lid') ? p.lid : null) || (p.id && p.id.includes('@lid') ? p.id : null);
                    const pnVal = (p.phoneNumber && !p.phoneNumber.includes('@lid') ? p.phoneNumber : null) ||
                                  (p.jid && !p.jid.includes('@lid') ? p.jid : null) ||
                                  (p.id && !p.id.includes('@lid') ? p.id : null);
                    if (lidVal && pnVal) {
                      rememberLid(lidVal, pnVal);
                    }
                  }
                }
              }
              console.log('✅ تم فحص ومزامنة هواتف أعضاء المجموعات بالكامل.');
            }
          } catch (e) {}
        }, 12000);
      }

      if (connection === 'close') {
        isConnecting = false;
        const code = lastDisconnect?.error?.output?.statusCode;
        const errMsg = lastDisconnect?.error?.message || '';
        console.log(`🔌 [انقطع الاتصال] code=${code || 'unknown'} | ${errMsg}`);

        if (global.__isShuttingDown) return;

        if (code === DisconnectReason.loggedOut) {
          pairingRequested = false;
          clearPersistedMainSession();
          if (sessionRestoredFromEnv && !wasEverConnected) {
            console.log('🔴 كود SESSION_CREDS الموجود في Railway تم إلغاء ربطه (401) — تم تجاهله وتنظيف الجلسة لبدء ربط جديد نظيف.');
            sessionRestoredFromEnv = false;
            skipEnvRestore = true;
          } else if (sock.authState.creds.registered) {
            console.log('🔴 تم تسجيل الخروج من الهاتف (401). جاري مسح الجلسة القديمة...');
          } else {
            console.log('🔄 تنظيف مفاتيح المصافحة المؤقتة لانتظار الربط المستقر...');
          }
          clearSessionFiles();
          scheduleReconnect(12000);
        } else if (code === DisconnectReason.connectionReplaced || code === 440) {
          console.log('⚠️ تم استبدال الاتصال مؤقتاً (440 Connection Replaced) — غالباً أثناء تحديث السيرفر. انتظار 12 ثانية قبل إعادة المحاولة...');
          scheduleReconnect(12000);
        } else if (code === DisconnectReason.restartRequired || code === 515) {
          console.log('⚡ تم تأكيد الربط بنجاح! جاري تثبيت الجلسة والاتصال...');
          scheduleReconnect(2000);
        } else {
          const waitTime = sock.authState.creds.registered ? 3500 : 15000;
          scheduleReconnect(waitTime);
        }
      }
    });

    sock.ws?.on?.('CB:status', (node) => {
      handleGroupStatusStanza(sock, node).catch(() => {});
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      for (const m of messages) {
        if (!m?.message) continue;

        // كاشف الرسائل المحذوفة (Anti-Delete) + تخزين الرسائل والوسائط
        const wasDeleted = await handleAntiDeleteAndCache(sock, m, downloadMediaMessage);
        if (wasDeleted) continue;

        // منع إعادة تنفيذ الأوامر القديمة أثناء مزامنة السجل أو إعادة الاتصال
        if (type && type !== 'notify') continue;

        // صائد رسائل العرض لمرة واحدة تلقائياً وتخزينها للفك الفوري (Auto-Unveil ViewOnce)
        const isVO = Boolean(m.message?.viewOnceMessage || m.message?.viewOnceMessageV2 || m.message?.viewOnceMessageV2Extension);
        if (isVO && !m.key.fromMe) {
          try {
            const voMsg = m.message?.viewOnceMessage?.message || m.message?.viewOnceMessageV2?.message || m.message?.viewOnceMessageV2Extension?.message;
            if (voMsg?.imageMessage || voMsg?.videoMessage) {
              const buf = await downloadMediaMessage(
                { key: m.key, message: voMsg },
                'buffer',
                {},
                { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage }
              );
              if (buf) {
                saveMessage(m, buf, voMsg?.imageMessage ? 'image/jpeg' : 'video/mp4');
                const isAutoOn = db.settings?.autoUnveilViewOnce !== false;
                if (isAutoOn) {
                  const senderNum = (m.key.participant || m.key.remoteJid || '').split('@')[0];
                  const caption = `🔓 *صائد رسائل العرض لمرة واحدة (Anti-ViewOnce)* ✨\n\n👤 أرسلها: @${senderNum}\n👁️ تم فك التشفير وإظهارها للجميع بشكل دائم!`;
                  if (voMsg?.imageMessage) {
                    sock.sendMessage(m.key.remoteJid, { image: buf, caption, mentions: [m.key.participant || m.key.remoteJid] }, { quoted: m }).catch(() => {});
                  } else {
                    sock.sendMessage(m.key.remoteJid, { video: buf, caption, mentions: [m.key.participant || m.key.remoteJid] }, { quoted: m }).catch(() => {});
                  }
                }
              }
            }
          } catch (e) {
            console.error('ملاحظة فك وسائط المرة الواحدة:', e.message);
          }
        }

        console.log(`📩 [رسالة جديدة] من: ${m.key.remoteJid} | fromMe: ${m.key.fromMe}`);
        handle(sock, m).catch(e => console.error('❌ خطأ في معالجة الرسالة:', e));
      }
    });

    sock.ev.on('group-participants.update', ({ id, participants, action, author }) => {
      onParticipants(sock, id, participants, action, author).catch(e => console.error('Error in participant update:', e));
    });

    sock.ev.on('groups.update', (updates) => {
      onGroupUpdate(sock, updates).catch(() => {});
    });

    sock.ev.on('presence.update', ({ id, presences }) => {
      try {
        if (!presences) return;
        global.__lastSeenMap ??= {};
        global.__userPresenceMap ??= {};
        for (const [jidP, data] of Object.entries(presences)) {
          const st = data?.lastKnownPresence;
          const pNum = numOf(resolvePhone(jidP) || jidP);
          if (!pNum) continue;
          if (st) {
            global.__userPresenceMap[pNum] = {
              t: Date.now(),
              id: jidP,
              state: st,
              lastSeen: data?.lastSeen || 0
            };
          }
          if (id?.endsWith('@g.us') && ['available', 'composing', 'recording'].includes(st)) {
            const lsm = (global.__lastSeenMap[id] ??= {});
            lsm[pNum] = { t: Date.now(), id: jidP, name: lsm[pNum]?.name || pNum, state: st };
          }
        }
      } catch {}
    });

    // 📇 مزامنة جهات الاتصال وربط LIDs تلقائياً فور وصولها
    sock.ev.on('contacts.upsert', (contacts) => {
      try {
        for (const c of contacts) {
          if (c?.lid && c?.id && c.id.endsWith('@s.whatsapp.net')) {
            rememberLid(c.lid, c.id);
          }
        }
      } catch {}
    });
    sock.ev.on('contacts.update', (updates) => {
      try {
        for (const c of updates) {
          if (c?.lid && c?.id && c.id.endsWith('@s.whatsapp.net')) {
            rememberLid(c.lid, c.id);
          }
        }
      } catch {}
    });

    // 📞 حارس المكالمات التلقائي والرد الصوتي المباشر (AI Live Call Responder)
    sock.ev.on('call', async (calls) => {
      for (const call of calls) {
        if (call.status === 'offer') {
          console.log(`📞 مكالمة واردة من: ${call.from} | جاري الرفض اللبق والرد...`);
          try {
            await sock.rejectCall(call.id, call.from);
          } catch {}

          const callerNum = call.from.split('@')[0];
          const callerJid = call.from;
          const msg = 'أهلاً بك يا فندم! أنا المساعد الذكي الخاص بالمطور. المطور غير متاح حالياً للرد على المكالمات الهاتفية، يرجى ترك رسالتك هنا وسيراها فور عودته. شكراً لتفهمك!';

          try {
            const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(msg)}&tl=ar&client=tw-ob`;
            const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
            if (r.ok) {
              const buf = Buffer.from(await r.arrayBuffer());
              await sock.sendMessage(callerJid, { audio: buf, mimetype: 'audio/mp4', ptt: true });
            }
          } catch {
            await sock.sendMessage(callerJid, { text: `📞 *المساعد الشخصي للمطور:*\n\n${msg}` });
          }

          // إرسال إشعار فوري لرقم المطور
          const ownerJid = config.owners[0] ? `${config.owners[0].replace(/\D/g, '')}@s.whatsapp.net` : null;
          if (ownerJid) {
            const timeStr = `${getEgyptNow().time24} (توقيت مصر)`;
            const alert = `╭━━━〔 📞 *تنبيه مكالمة هاتفية واردة* 〕━━━╮\n│\n` +
              `│ 👤 *المتصل:* @${callerNum}\n` +
              `│ 🕒 *الوقت:* ${timeStr}\n` +
              `│ 🤖 تم الرفض اللبق وإرسال تسجيل صوتي موجه له.\n│\n` +
              `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
            await sock.sendMessage(ownerJid, { text: alert, mentions: [call.from] }).catch(() => {});
          }
        }
      }
    });

  } catch (err) {
    isConnecting = false;
    console.error('❌ خطأ أثناء بدء البوت:', err);
    setTimeout(start, 5000);
  }
}

const gracefulExit = () => {
  global.__isShuttingDown = true;
  try { persistMainSession(); saveNow(); } catch {}
  try { global.__activeMainSock?.ws?.close?.(); } catch {}
  setTimeout(() => process.exit(0), 500);
};
process.on('SIGTERM', gracefulExit);
process.on('SIGINT', gracefulExit);

start();
