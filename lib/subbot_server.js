import { tokiCommands } from './toki_commands_data.js';
import os from 'os';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import pino from 'pino';
import config from '../config.js';
import { db, save } from './db.js';
import { handle, handleGroupStatusStanza } from '../handler.js';
import { onParticipants, onGroupUpdate } from './events.js';
import { uniqueCommands } from './loader.js';
import { getActiveTheme } from './theme_engine.js';
import { makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, makeCacheableSignalKeyStore } from './baileys.js';

import { renderPublicHtml } from './public_website.js';
import { dbFile } from './db.js';
import { queryCustomAI, getChatHistory, clearChatHistory } from './no_ai_engine.js';
import { rememberLid, resolvePhone } from './utils.js';
import { handleAntiDeleteAndCache, getStoredMessage } from './message_store.js';
import { downloadMediaMessage } from './baileys.js';
import { buildDeveloperBroadcastPayload } from './broadcast_helper.js';

const subRetryMap = new Map();
const subMsgRetryCache = {
  get: (k) => subRetryMap.get(k),
  set: (k, v) => { subRetryMap.set(k, v); if (subRetryMap.size > 500) subRetryMap.delete(subRetryMap.keys().next().value); },
  del: (k) => subRetryMap.delete(k),
  flushAll: () => subRetryMap.clear()
};

export const SESSIONS_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH
  ? path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'subbot_sessions')
  : path.join(process.cwd(), 'sessions');
if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR, { recursive: true });

// مخزن سجلات السيرفر المباشرة للوحة المطور

// مخزن رسائل الشات الجماعي للويب
export const groupChatStore = [
  { id: 1, name: 'نظام NO & NO', text: 'أهلاً وسهلاً بجميع زوار ومستخدمي المنصة! الشات مفتوح للجميع 🎐', time: Date.now() }
];

export const serverLogs = [];
const originalLog = console.log;
const originalErr = console.error;
console.log = (...args) => {
  const line = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
  serverLogs.push(`[${new Date().toLocaleTimeString('ar-EG')}] ℹ️ ${line}`);
  if (serverLogs.length > 80) serverLogs.shift();
  originalLog.apply(console, args);
};
console.error = (...args) => {
  const line = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
  serverLogs.push(`[${new Date().toLocaleTimeString('ar-EG')}] ⚠️ ${line}`);
  if (serverLogs.length > 80) serverLogs.shift();
  originalErr.apply(console, args);
};

// قائمة البوتات الفرعية النشطة في الذاكرة
export const activeSubBots = new Map();
const DEV_PASSCODE = process.env.DEV_PASSCODE || config.devPasscode || 'noandno12';
const devSessionTokens = new Map();
const devAuthAttempts = new Map();
function isDevAuthorized(req, url, bodyPasscode) {
  const token = req.headers['x-dev-token'] || url.searchParams.get('token') || '';
  if (token && devSessionTokens.has(token)) {
    const exp = devSessionTokens.get(token);
    if (Date.now() < exp) return true;
    devSessionTokens.delete(token);
  }
  const pass = bodyPasscode || req.headers['x-dev-passcode'] || url.searchParams.get('passcode') || '';
  return Boolean(pass && pass === DEV_PASSCODE);
}
const pairingPending = new Map();
const subConnectingLocks = new Set();
const subReconnectTimers = new Map();
export let mainSocket = null;
export function setMainSocket(s) { mainSocket = s; }
export let currentQR = '';
export function setCurrentQR(qr) { currentQR = qr; }
let mainRequestHandler = null;

// حفظ نسخة احتياطية من ملفات جلسة البوت الفرعي في قاعدة البيانات لمنع ضياعها عند التحديث
function backupSubBotSession(phone, sessionPath) {
  try {
    const credsFile = path.join(sessionPath, 'creds.json');
    if (!fs.existsSync(credsFile)) return;
    const credsRaw = fs.readFileSync(credsFile, 'utf8');
    const parsed = JSON.parse(credsRaw || '{}');
    if (!parsed.registered && !parsed.me?.id) return;

    const files = { 'creds.json': credsRaw };
    try {
      for (const f of fs.readdirSync(sessionPath)) {
        if (f === 'creds.json' || !f.endsWith('.json')) continue;
        // حفظ مفاتيح التزامن والجلسة الضرورية (بحد أقصى 120 ملف)
        if (Object.keys(files).length >= 120) break;
        const fp = path.join(sessionPath, f);
        const st = fs.statSync(fp);
        if (st.isFile() && st.size < 65536) {
          files[f] = fs.readFileSync(fp, 'utf8');
        }
      }
    } catch {}

    db.settings.subBots ??= {};
    const prev = db.settings.subBots[phone] || {};
    db.settings.subBots[phone] = {
      ...prev,
      connected: true,
      linkedAt: prev.linkedAt || Date.now(),
      updatedAt: Date.now(),
      files
    };
    save();
  } catch {}
}

export function exportSubBotSessionsToken() {
  const bundle = {};
  if (fs.existsSync(SESSIONS_DIR)) {
    for (const d of fs.readdirSync(SESSIONS_DIR).filter(x => x.startsWith('sub_'))) {
      const phone = d.replace('sub_', '');
      const sp = path.join(SESSIONS_DIR, d);
      const cf = path.join(sp, 'creds.json');
      if (fs.existsSync(cf)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(cf, 'utf8') || '{}');
          if (parsed.registered || parsed.me?.id) {
            bundle[phone] = { 'creds.json': fs.readFileSync(cf, 'utf8') };
          }
        } catch {}
      }
    }
  }
  for (const [phone, data] of Object.entries(db.settings.subBots || {})) {
    if (!bundle[phone] && data?.files?.['creds.json']) {
      bundle[phone] = { 'creds.json': data.files['creds.json'] };
    }
  }
  return Object.keys(bundle).length ? Buffer.from(JSON.stringify(bundle), 'utf8').toString('base64') : '';
}

// تشغيل بوت فرعي لرقم هاتف محدد
export async function createSubBot(rawPhone) {
  let phone = rawPhone.replace(/\D/g, '');
  if (phone.startsWith('01') && phone.length === 11) phone = '2' + phone;
  if (!phone || phone.length < 10) throw new Error('رقم الهاتف غير صالح، يجب كتابة كود الدولة مع الرقم.');

  if (Array.isArray(db.settings.bannedSubBots) && db.settings.bannedSubBots.includes(phone)) {
    throw new Error('هذا الرقم محظور من تنصيب أو تشغيل البوتات الفرعية من قِبل المطور.');
  }
  const maxSub = Number(db.settings.maxSubBots || 0);
  if (maxSub > 0 && !activeSubBots.has(phone) && activeSubBots.size >= maxSub) {
    throw new Error(`تم الوصول للحد الأقصى للبوتات الفرعية على السيرفر (${maxSub}).`);
  }

  // لو البوت شغال بالفعل أو فيه محاولة قديمة معلقة
  if (activeSubBots.has(phone)) {
    const existing = activeSubBots.get(phone);
    if (existing.connected) {
      return { status: 'already_connected', message: 'هذا البوت الفرعي متصل ويعمل بالفعل!' };
    }
    try { existing.sock?.end?.(); } catch {}
    activeSubBots.delete(phone);
  }

  const sessionPath = path.join(SESSIONS_DIR, `sub_${phone}`);
  // فحص ما إذا كانت الجلسة مسجلة أو محاولة سابقة غير مكتملة
  const credsFile = path.join(sessionPath, 'creds.json');
  if (fs.existsSync(credsFile)) {
    try {
      const c = JSON.parse(fs.readFileSync(credsFile, 'utf8') || '{}');
      if (!c.registered) {
        // تنظيف المحاولة غير المكتملة السابقة لتجنب تعذر الربط
        fs.rmSync(sessionPath, { recursive: true, force: true });
      }
    } catch {
      fs.rmSync(sessionPath, { recursive: true, force: true });
    }
  }
  if (!fs.existsSync(sessionPath)) fs.mkdirSync(sessionPath, { recursive: true });

  return startSubBotSocket(phone, sessionPath);
}

// دالة تشغيل السوكيت مع إعادة الاتصال التلقائي لإتمام الربط
async function startSubBotSocket(phone, sessionPath) {
  if (subConnectingLocks.has(phone)) return { status: 'already_connecting', phone };
  subConnectingLocks.add(phone);
  const prevTimer = subReconnectTimers.get(phone);
  if (prevTimer) { clearTimeout(prevTimer); subReconnectTimers.delete(phone); }
  try {
  const { state, saveCreds } = await useMultiFileAuthState(sessionPath);
  let version = [2, 3000, 1015901307];
  try {
    const v = await fetchLatestBaileysVersion();
    if (v?.version) version = v.version;
  } catch {}

  const subLogger = {
    level: 'warn',
    fatal: (...a) => console.error(`🔴 [فرعي +${phone}]`, ...a),
    error: (...a) => {
      const s = a.map(x => typeof x === 'object' ? (x?.err?.message || x?.msg || JSON.stringify(x)) : String(x)).join(' ');
      if (s.includes('decrypt') || s.includes('Bad MAC') || s.includes('session') || s.includes('Session') || s.includes('error')) {
        console.log(`⚠️ [تشفير فرعي +${phone}] ${s.slice(0, 180)}`);
      }
    },
    warn: () => {},
    info: () => {},
    debug: () => {},
    trace: () => {},
    child: () => subLogger
  };

  const sock = makeWASocket({
    version,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' })),
    },
    logger: subLogger,
    printQRInTerminal: false,
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
    markOnlineOnConnect: true,
    syncFullHistory: false,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    keepAliveIntervalMs: 25000,
    msgRetryCounterCache: subMsgRetryCache,
    getMessage: async key => getStoredMessage(key?.id)?.message || undefined,
    shouldIgnoreJid: jid => jid?.endsWith('@broadcast') || jid?.includes('status'),
  });

  sock.ev.on('creds.update', async () => {
    await saveCreds();
    backupSubBotSession(phone, sessionPath);
  });

  const prevSub = activeSubBots.get(phone);
  if (prevSub?.sock && prevSub.sock !== sock) {
    try { prevSub.sock.end?.(); } catch {}
  }

  activeSubBots.set(phone, {
    sock,
    phone,
    connected: false,
    startedAt: Date.now(),
    lastAliveAt: Date.now(),
    sessionPath,
  });

  if (!global.__subBotWatchdogStarted) {
    global.__subBotWatchdogStarted = true;
    setInterval(async () => {
      for (const [p, b] of activeSubBots.entries()) {
        if (!b || !b.connected || !b.sock) continue;
        try {
          const isOpen = Boolean(b.sock.ws?.isOpen ?? (b.sock.ws?.readyState === 1));
          if (!isOpen) throw new Error('ws_closed');
          await Promise.race([
            b.sock.sendPresenceUpdate('available'),
            new Promise((_, rej) => setTimeout(() => rej(new Error('presence_timeout')), 8000))
          ]);
          b.lastAliveAt = Date.now();
        } catch (err) {
          console.log(`🩹 [إنعاش تلقائي] البوت الفرعي +${p} غير مستجيب (${err.message}) — جاري إعادة الاتصال...`);
          b.connected = false;
          try { b.sock.end?.(); } catch {}
          setTimeout(() => startSubBotSocket(p, b.sessionPath).catch(() => {}), 2000);
        }
      }
    }, 180000);
  }

  return new Promise((resolve, reject) => {
    let codeResolved = false;

    // مهلة 60 ثانية لتوليد الكود
    const timeout = setTimeout(() => {
      if (!codeResolved && !sock.authState.creds.registered) {
        reject(new Error('انتهت مهلة استخراج كود الربط. يرجى المحاولة مرة أخرى.'));
      }
    }, 60000);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      // طلب كود الربط إذا لم يكن مسجلاً
      if (qr && !sock.authState.creds.registered && !codeResolved) {
        try {
          await new Promise(r => setTimeout(r, 2000));
          const code = await sock.requestPairingCode(phone);
          const formatted = code?.match(/.{1,4}/g)?.join('-') || code;
          codeResolved = true;
          clearTimeout(timeout);
          resolve({ status: 'code_ready', code: formatted, phone });
        } catch (err) {
          clearTimeout(timeout);
          reject(new Error('فشل طلب كود الربط: ' + err.message));
        }
      }

      if (connection === 'open') {
        const botData = activeSubBots.get(phone);
        if (botData) {
          botData.connected = true;
          botData.lastAliveAt = Date.now();
        }
        console.log(`🟢 [بوت فرعي] الرقم +${phone} متصل ويعمل بنجاح الآن!`);
        sock.sendPresenceUpdate('available').catch(() => {});
        backupSubBotSession(phone, sessionPath);
        try {
          const preKeyCount = fs.existsSync(sessionPath) ? fs.readdirSync(sessionPath).filter(f => f.startsWith('pre-key-')).length : 0;
          if (preKeyCount < 5 && typeof sock.uploadPreKeys === 'function') {
            sock.uploadPreKeys(30).catch(() => {});
          }
        } catch {}
        // مزامنة LIDs الخاصة بالمطورين وأعضاء الجروبات للبوت الفرعي (مؤجل 10 ثوانٍ حتى يكتمل اتصال البداية)
        setTimeout(async () => {
          try {
            if (!activeSubBots.get(phone)?.connected) return;
            if (typeof sock.onWhatsApp === 'function') {
              const devs = [...(config.owners || []), ...(config.coOwners || [])].filter(n => n && n.length <= 13 && !n.includes('@'));
              if (devs.length) {
                const res = await sock.onWhatsApp(...devs);
                (res || []).forEach(r => { if (r?.jid && r?.lid) rememberLid(r.lid, r.jid); });
              }
            }
            if (typeof sock.groupFetchAllParticipating === 'function') {
              const groups = await sock.groupFetchAllParticipating();
              for (const g of Object.values(groups || {})) {
                for (const p of (g?.participants || [])) {
                  const lidVal = (p.lid && p.lid.includes('@lid') ? p.lid : null) || (p.id && p.id.includes('@lid') ? p.id : null);
                  const pnVal = (p.phoneNumber && !p.phoneNumber.includes('@lid') ? p.phoneNumber : null) ||
                                (p.jid && !p.jid.includes('@lid') ? p.jid : null) ||
                                (p.id && !p.id.includes('@lid') ? p.id : null);
                  if (lidVal && pnVal) rememberLid(lidVal, pnVal);
                }
              }
            }
          } catch {}
        }, 10000);
        if (!codeResolved) {
          codeResolved = true;
          clearTimeout(timeout);
          resolve({ status: 'connected', phone });
        }
      }

      if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode;
        const botData = activeSubBots.get(phone);
        if (botData) botData.connected = false;

        if (code === DisconnectReason.loggedOut) {
          console.log(`🔴 [بوت فرعي] تم تسجيل الخروج للرقم +${phone}`);
          try {
            const ownerNum = (config.owners?.[0] || '').replace(/\D/g, '');
            if (ownerNum && global.__activeMainSock?.user?.id) {
              global.__activeMainSock.sendMessage(`${ownerNum}@s.whatsapp.net`, {
                text: `🔴 *تنبيه مراقب الجلسات:*\nالبوت الفرعي *+${phone}* تم تسجيل خروجه (401 Logged Out) وتم حذف جلسته.`
              }).catch(() => {});
            }
          } catch {}
          try {
            fs.rmSync(sessionPath, { recursive: true, force: true });
          } catch {}
          activeSubBots.delete(phone);
          if (db.settings.subBots) {
            delete db.settings.subBots[phone];
            save();
          }
        } else if (code === 440) {
          console.log(`⚠️ [بوت فرعي] تعارض جلسة (+${phone}) — تم إيقاف التكرار بدون حذف الجلسة.`);
          try {
            const ownerNum = (config.owners?.[0] || '').replace(/\D/g, '');
            if (ownerNum && global.__activeMainSock?.user?.id) {
              global.__activeMainSock.sendMessage(`${ownerNum}@s.whatsapp.net`, {
                text: `⚠️ *تنبيه مراقب الجلسات:*\nالبوت الفرعي *+${phone}* توقف بسبب تعارض جلسة (440) مع الاحتفاظ بملفات الجلسة.`
              }).catch(() => {});
            }
          } catch {}
          activeSubBots.delete(phone);
        } else if (code === 403) {
          console.log(`🚫 [بوت فرعي] الرقم +${phone} مقيّد أو محظور من واتساب (code=403) — تم إيقاف المحاولة.`);
          try {
            const ownerNum = (config.owners?.[0] || '').replace(/\D/g, '');
            if (ownerNum && global.__activeMainSock?.user?.id) {
              global.__activeMainSock.sendMessage(`${ownerNum}@s.whatsapp.net`, {
                text: `🚫 *تنبيه مراقب الجلسات:*\nالبوت الفرعي *+${phone}* تم تقييده أو فصله من واتساب (403 Forbidden) — توقفت محاولات إعادة الاتصال.`
              }).catch(() => {});
            }
          } catch {}
          activeSubBots.delete(phone);
        } else {
          // إعادة الاتصال التلقائي لإتمام الربط أو استئناف الاتصال (Restart Required 515 / Network)
          console.log(`🔄 [بوت فرعي] إعادة محاولة الاتصال (+${phone}) [code=${code || 'net'}]...`);
          if (!subReconnectTimers.has(phone)) {
            const t = setTimeout(() => {
              subReconnectTimers.delete(phone);
              startSubBotSocket(phone, sessionPath).catch(() => {});
            }, 4000);
            subReconnectTimers.set(phone, t);
          }
        }
      }
    });

    // تتبع وصول حزم الرسائل الخام للبوت الفرعي للتشخيص
    sock.ws?.on?.('CB:message', (node) => {
      try {
        global.__subRawMsgs ??= [];
        global.__subRawMsgs.unshift({
          t: new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour12: false }),
          bot: phone,
          from: node?.attrs?.from,
          participant: node?.attrs?.participant,
          type: node?.attrs?.type
        });
        if (global.__subRawMsgs.length > 25) global.__subRawMsgs.length = 25;
      } catch {}
    });

    sock.ws?.on?.('CB:status', (node) => {
      handleGroupStatusStanza(sock, node).catch(() => {});
    });

    // معالجة الرسائل والأوامر للبوت الفرعي + كاشف المحذوف
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type && type !== 'notify') return;
      for (const m of messages) {
        if (!m?.message) continue;
        try {
          const wasDeleted = await handleAntiDeleteAndCache(sock, m, downloadMediaMessage);
          if (wasDeleted) continue;
        } catch {}
        console.log(`📩 [بوت فرعي +${phone}] من: ${m.key?.remoteJid} | fromMe: ${m.key?.fromMe}`);
        handle(sock, m).catch(e => console.error(`خطأ في بوت فرعي (+${phone}):`, e));
      }
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      try {
        for (const c of contacts) {
          if (c?.lid && c?.id && c.id.endsWith('@s.whatsapp.net')) rememberLid(c.lid, c.id);
        }
      } catch {}
    });
    sock.ev.on('contacts.update', (updates) => {
      try {
        for (const c of updates) {
          if (c?.lid && c?.id && c.id.endsWith('@s.whatsapp.net')) rememberLid(c.lid, c.id);
        }
      } catch {}
    });

    // أحداث المجموعات
    sock.ev.on('presence.update', ({ id, presences }) => {
      try {
        if (!presences) return;
        global.__lastSeenMap ??= {};
        global.__userPresenceMap ??= {};
        for (const [jidP, data] of Object.entries(presences)) {
          const st = data?.lastKnownPresence;
          const pNum = String(resolvePhone(jidP) || jidP).replace(/\D/g, '').split('@')[0];
          if (!pNum) continue;
          if (st) {
            global.__userPresenceMap[pNum] = { t: Date.now(), id: jidP, state: st, lastSeen: data?.lastSeen || 0 };
          }
          if (id?.endsWith('@g.us') && ['available', 'composing', 'recording'].includes(st)) {
            const lsm = (global.__lastSeenMap[id] ??= {});
            lsm[pNum] = { t: Date.now(), id: jidP, name: lsm[pNum]?.name || pNum, state: st };
          }
        }
      } catch {}
    });
    sock.ev.on('group-participants.update', ({ id, participants, action }) => {
      onParticipants(sock, id, participants, action).catch(() => {});
    });
    sock.ev.on('groups.update', (updates) => {
      onGroupUpdate(sock, updates).catch(() => {});
    });

    // إذا كانت مسجلة بالفعل
    if (sock.authState.creds.registered) {
      codeResolved = true;
      clearTimeout(timeout);
      resolve({ status: 'already_connected', phone });
    }
  });
  } finally {
    subConnectingLocks.delete(phone);
  }
}

// تشغيل كافة البوتات الفرعية المحفوظة مسبقاً عند إقلاع السيرفر (من القرص أو قاعدة البيانات أو SUBBOT_SESSIONS)
export async function reloadExistingSubBots() {
  try {
    if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR, { recursive: true });

    // 1) استعادة من متغير البيئة SUBBOT_SESSIONS إن وجد
    if (process.env.SUBBOT_SESSIONS) {
      try {
        const raw = process.env.SUBBOT_SESSIONS.trim();
        const jsonStr = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
        const bundle = JSON.parse(jsonStr);
        for (const [phone, files] of Object.entries(bundle)) {
          const sp = path.join(SESSIONS_DIR, `sub_${phone}`);
          if (!fs.existsSync(path.join(sp, 'creds.json')) && files?.['creds.json']) {
            fs.mkdirSync(sp, { recursive: true });
            for (const [fn, content] of Object.entries(files)) {
              fs.writeFileSync(path.join(sp, fn), content, 'utf8');
            }
            console.log(`✅ [SUBBOT_SESSIONS] تم استعادة جلسة البوت الفرعي: +${phone}`);
          }
        }
      } catch (e) {
        console.error('⚠️ خطأ في قراءة SUBBOT_SESSIONS:', e.message);
      }
    }

    // 2) استعادة من قاعدة البيانات db.settings.subBots (عند إعادة النشر على Railway)
    for (const [phone, data] of Object.entries(db.settings.subBots || {})) {
      const sp = path.join(SESSIONS_DIR, `sub_${phone}`);
      if (!fs.existsSync(path.join(sp, 'creds.json')) && data?.files?.['creds.json']) {
        try {
          fs.mkdirSync(sp, { recursive: true });
          for (const [fn, content] of Object.entries(data.files)) {
            fs.writeFileSync(path.join(sp, fn), content, 'utf8');
          }
          console.log(`✅ [DB Backup] تم استعادة جلسة البوت الفرعي من قاعدة البيانات: +${phone}`);
        } catch {}
      }
    }

    // 3) تشغيل كل البوتات الفرعية المسجلة
    const dirs = fs.readdirSync(SESSIONS_DIR).filter(d => d.startsWith('sub_'));
    for (const d of dirs) {
      const phone = d.replace('sub_', '');
      const credsFile = path.join(SESSIONS_DIR, d, 'creds.json');
      if (fs.existsSync(credsFile)) {
        try {
          const raw = JSON.parse(fs.readFileSync(credsFile, 'utf8') || '{}');
          if (raw.registered) {
            console.log(`🔄 جاري إعادة تشغيل البوت الفرعي المسجل: +${phone}...`);
            createSubBot(phone).catch(() => {});
          }
        } catch {}
      }
    }
  } catch (e) {
    console.error('خطأ في استعادة البوتات الفرعية:', e.message);
  }
}

// ══════════════════════════════════════════════════════════════
// ✦ NO & NO - AURORA GLASS CONTROL PLATFORM
// ══════════════════════════════════════════════════════════════
function renderHtmlPage() {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>NO &amp; NO • STEALTH OPS V6 COMMAND CENTER</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Outfit:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #03070e;
      --sidebar-bg: rgba(5, 11, 22, 0.92);
      --card-bg: rgba(8, 17, 32, 0.8);
      --card-hover: rgba(13, 28, 50, 0.94);
      --border: rgba(6, 182, 212, 0.28);
      --border-glow: rgba(245, 158, 11, 0.5);
      --primary: #06b6d4;
      --primary-glow: rgba(6, 182, 212, 0.45);
      --cyan: #22d3ee;
      --cyan-glow: rgba(34, 211, 238, 0.4);
      --emerald: #10b981;
      --emerald-glow: rgba(16, 185, 129, 0.4);
      --whatsapp: #25d366;
      --whatsapp-glow: rgba(37, 211, 102, 0.35);
      --amber: #f59e0b;
      --rose: #06b6d4;
      --violet: #f59e0b;
      --text: #f1f5f9;
      --text-dim: #94a3b8;
      --text-muted: #64748b;
      --sidebar-w: 274px;
    }
    .anime-bg-video {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      object-fit: cover;
      z-index: 0;
      filter: brightness(0.38) contrast(1.15) saturate(0.85);
      pointer-events: none;
    }
    .anime-bg-vignette {
      position: fixed;
      inset: 0;
      z-index: 0;
      pointer-events: none;
      background:
        radial-gradient(circle at 14% 16%, rgba(6, 182, 212, 0.22), transparent 46%),
        radial-gradient(circle at 86% 82%, rgba(245, 158, 11, 0.16), transparent 50%),
        linear-gradient(180deg, rgba(3, 7, 14, 0.62) 0%, rgba(3, 7, 14, 0.92) 100%);
    }
    @keyframes kenBurnsAnime {
      0% { transform: scale(1) translate(0, 0); }
      100% { transform: scale(1.09) translate(-1.5%, -1%); }
    }
    .shortlinks-hud {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      padding: 10px 14px;
      margin-bottom: 16px;
      border-radius: 12px;
      background: linear-gradient(135deg, rgba(6,182,212,0.16), rgba(245,158,11,0.1));
      border: 1px solid rgba(6,182,212,0.38);
      backdrop-filter: blur(14px);
    }
    .shortlink-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 10px;
      border-radius: 10px;
      background: rgba(0,0,0,0.45);
      border: 1px solid rgba(255,255,255,0.14);
      color: #f8fafc;
      font-size: 11px;
      font-weight: 800;
      text-decoration: none;
      cursor: pointer;
      transition: 0.2s;
    }
    .shortlink-chip:hover {
      border-color: #facc15;
      color: #fde047;
      transform: translateY(-1px);
    }
    .card, .dev-panel {
      backdrop-filter: blur(20px) !important;
      border-radius: 14px !important;
      border: 1px solid rgba(6, 182, 212, 0.24) !important;
      box-shadow: 0 10px 32px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.05) !important;
    }
    #dashBattleCanvas {
      position: fixed;
      inset: 0;
      width: 100%;
      height: 100%;
      z-index: 0;
      pointer-events: none;
    }
    body[data-anime-theme="dark-battle"] { --bg: #05020a; }
    body[data-anime-theme="cyber-anime"] { --bg: #070414; }
    body[data-anime-theme="samurai-lightning"] { --bg: #04030e; }
    .dash-theme-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      justify-content: center;
      margin-top: 10px;
    }
    .dash-theme-pill {
      padding: 4px 8px;
      border-radius: 999px;
      border: 1px solid rgba(255,255,255,0.14);
      background: rgba(15, 23, 42, 0.75);
      color: #cbd5e1;
      font-family: inherit;
      font-size: 10px;
      font-weight: 800;
      cursor: pointer;
      transition: 0.2s;
    }
    .dash-theme-pill.active, .dash-theme-pill:hover {
      border-color: #06b6d4;
      background: linear-gradient(135deg, rgba(6,182,212,0.35), rgba(245,158,11,0.28));
      color: #fff;
      box-shadow: 0 0 10px rgba(244,63,94,0.35);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Cairo', 'Tajawal', sans-serif;
      background: radial-gradient(circle at 50% 0%, #171c38 0%, #080c1a 50%, var(--bg) 100%);
      background-attachment: fixed;
      color: var(--text);
      min-height: 100vh;
      overflow-x: hidden;
    }
    .app-shell { display: flex; min-height: 100vh; }
    
    /* Sleek Sidebar */
    .sidebar {
      width: var(--sidebar-w);
      background: var(--sidebar-bg);
      backdrop-filter: blur(20px);
      border-left: 1px solid var(--border);
      padding: 24px 16px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      position: fixed;
      top: 0; right: 0; bottom: 0;
      overflow-y: auto;
      overflow-x: hidden;
      z-index: 100;
    }
    .sidebar-brand {
      text-align: center;
      padding-bottom: 20px;
      margin-bottom: 12px;
      border-bottom: 1px solid var(--border);
    }
    .sidebar-brand h1 {
      font-size: 22px;
      font-weight: 900;
      background: linear-gradient(135deg, #fff 0%, #a5b4fc 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      letter-spacing: 1px;
    }
    .sidebar-brand .badge {
      display: inline-block;
      margin-top: 6px;
      padding: 3px 10px;
      background: rgba(99, 102, 241, 0.15);
      border: 1px solid rgba(99, 102, 241, 0.35);
      border-radius: 20px;
      font-size: 10px;
      font-weight: 800;
      color: var(--primary);
      letter-spacing: 1px;
    }
    .nav-link {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 12px 14px;
      border-radius: 12px;
      cursor: pointer;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-dim);
      font-size: 14px;
      font-weight: 700;
      font-family: inherit;
      width: 100%;
      text-align: right;
      transition: all 0.25s;
    }
    .nav-link:hover {
      background: rgba(255, 255, 255, 0.05);
      color: #fff;
    }
    .nav-link.active {
      background: linear-gradient(135deg, rgba(99, 102, 241, 0.2), rgba(99, 102, 241, 0.05));
      border-color: rgba(99, 102, 241, 0.5);
      color: #fff;
      box-shadow: 0 4px 20px var(--primary-glow);
    }
    .nav-link.dev-link {
      margin-top: auto;
      border-color: rgba(245, 158, 11, 0.3);
      color: var(--amber);
    }
    .nav-link.dev-link.active {
      background: rgba(245, 158, 11, 0.15);
      border-color: var(--amber);
    }

    /* Main Area */
    .main-content {
      flex: 1;
      margin-right: var(--sidebar-w);
      padding: 36px 32px;
      max-width: 950px;
      width: 100%;
    }
    .page-header { margin-bottom: 28px; }
    .page-header h2 { font-size: 26px; font-weight: 900; color: #fff; margin-bottom: 6px; }
    .page-header p { font-size: 14px; color: var(--text-dim); line-height: 1.6; }

    /* Cards */
    .glass-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      backdrop-filter: blur(16px);
      border-radius: 20px;
      padding: 26px;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
      transition: all 0.3s ease;
      margin-bottom: 20px;
    }
    .glass-card:hover { border-color: rgba(255, 255, 255, 0.18); }

    /* Stats Grid */
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 14px;
      margin-bottom: 28px;
    }
    .stat-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 18px 14px;
      text-align: center;
      transition: all 0.3s;
    }
    .stat-card:hover {
      border-color: var(--primary);
      transform: translateY(-2px);
      box-shadow: 0 8px 25px var(--primary-glow);
    }
    .stat-label { font-size: 11px; font-weight: 600; color: var(--text-muted); margin-bottom: 6px; }
    .stat-val { font-family: 'Inter', monospace; font-size: 24px; font-weight: 900; color: #fff; }

    /* Form Elements */
    input, select, textarea {
      width: 100%;
      padding: 13px 16px;
      background: rgba(0, 0, 0, 0.3);
      border: 1px solid var(--border);
      border-radius: 12px;
      color: #fff;
      font-size: 14px;
      font-family: inherit;
      outline: none;
      transition: all 0.25s;
    }
    input:focus, textarea:focus {
      border-color: var(--primary);
      box-shadow: 0 0 0 3px var(--primary-glow);
    }
    .btn-action {
      width: 100%;
      padding: 13px 18px;
      background: linear-gradient(135deg, var(--primary), #4338ca);
      border: none;
      border-radius: 12px;
      color: #fff;
      font-size: 14px;
      font-weight: 800;
      font-family: inherit;
      cursor: pointer;
      box-shadow: 0 4px 15px var(--primary-glow);
      transition: all 0.25s;
    }
    .btn-action:hover {
      transform: translateY(-2px);
      box-shadow: 0 8px 25px var(--primary-glow);
    }
    .dev-panel {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 20px;
      margin-bottom: 16px;
    }
    .dev-tools-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
      gap: 10px;
      margin-bottom: 18px;
    }
    .dev-modal-overlay {
      display: none;
      position: fixed; top: 0; left: 0; width: 100%; height: 100%;
      background: rgba(3, 7, 18, 0.85);
      backdrop-filter: blur(12px);
      z-index: 9999;
      align-items: center; justify-content: center;
    }
    .dev-modal-box {
      background: rgba(17, 24, 39, 0.95);
      border: 1px solid var(--amber);
      border-radius: 20px;
      padding: 32px;
      width: 90%; max-width: 400px;
      text-align: center;
      box-shadow: 0 20px 50px rgba(0,0,0,0.5);
    }
    .tab-content { display: none; }
    .tab-content.active { display: block; animation: tabFade 0.3s ease; }
    @keyframes tabFade { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }

    /* Mobile drawer & overlay */
    .hamburger {
      display: none;
      position: fixed;
      top: 14px;
      right: 14px;
      z-index: 1001;
      background: rgba(17, 24, 39, 0.9);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px 10px;
      cursor: pointer;
      flex-direction: column;
      gap: 5px;
    }
    .hamburger span {
      display: block;
      width: 20px;
      height: 2px;
      background: #fff;
      transition: 0.3s;
    }
    .sidebar-overlay {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.6);
      backdrop-filter: blur(4px);
      z-index: 99;
    }
    .sidebar-overlay.open {
      display: block;
    }
    .faq-item.open .faq-answer {
      display: block !important;
      animation: fadeIn 0.2s ease;
    }
    .faq-item.open {
      border-color: rgba(239, 68, 68, 0.7) !important;
    }
    /* ═══ NO & NO V7 — MODERN SLATE EMERALD BENTO DASHBOARD ═══ */
    body {
      background: #070b14 !important;
      background-image:
        radial-gradient(ellipse 80% 50% at 20% -10%, rgba(16, 185, 129, 0.18), transparent 55%),
        radial-gradient(ellipse 60% 45% at 85% 15%, rgba(56, 189, 248, 0.12), transparent 55%),
        radial-gradient(rgba(148, 163, 184, 0.06) 1px, transparent 1px) !important;
      background-size: 100% 100%, 100% 100%, 26px 26px !important;
      color: #f1f5f9 !important;
    }
    .anime-bg-video, #dashBattleCanvas, .anime-bg-vignette { display: none !important; }
    .dash-theme-bar { display: none !important; }

    .sidebar {
      background: #0b1120 !important;
      border-left: 1px solid rgba(148, 163, 184, 0.14) !important;
      box-shadow: -8px 0 30px rgba(0, 0, 0, 0.5) !important;
      padding: 18px 14px !important;
    }
    .sidebar-brand {
      background: rgba(16, 185, 129, 0.07) !important;
      border: 1px solid rgba(16, 185, 129, 0.22) !important;
      border-radius: 16px !important;
      padding: 16px 12px !important;
      margin-bottom: 14px !important;
    }
    .nav-link {
      border-radius: 10px !important;
      border: 1px solid transparent !important;
      color: #cbd5e1 !important;
      font-weight: 700 !important;
      padding: 11px 14px !important;
      margin-bottom: 4px !important;
      background: transparent !important;
      transition: all 0.18s ease !important;
    }
    .nav-link:hover {
      background: rgba(255, 255, 255, 0.05) !important;
      color: #ffffff !important;
    }
    .nav-link.active {
      background: linear-gradient(90deg, rgba(16, 185, 129, 0.22), rgba(56, 189, 248, 0.08)) !important;
      border-color: rgba(16, 185, 129, 0.45) !important;
      color: #6ee7b7 !important;
      box-shadow: none !important;
    }
    .nav-link.dev-link {
      background: rgba(245, 158, 11, 0.08) !important;
      border: 1px solid rgba(245, 158, 11, 0.35) !important;
      color: #fcd34d !important;
      margin-top: 8px !important;
    }
    .nav-link.dev-link.active {
      background: linear-gradient(90deg, rgba(245, 158, 11, 0.25), rgba(245, 158, 11, 0.08)) !important;
      border-color: #f59e0b !important;
      color: #fef08a !important;
    }

    .card, .dev-panel, .glass-card, .shortlinks-hud {
      background: rgba(13, 19, 33, 0.92) !important;
      border: 1px solid rgba(148, 163, 184, 0.16) !important;
      border-radius: 16px !important;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45) !important;
      opacity: 1 !important;
    }
    .stats-grid {
      display: grid !important;
      grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)) !important;
      gap: 14px !important;
      margin-bottom: 22px !important;
    }
    .stat-card {
      background: linear-gradient(145deg, #11192c, #0c1322) !important;
      border: 1px solid rgba(148, 163, 184, 0.18) !important;
      border-right: 4px solid #10b981 !important;
      border-radius: 14px !important;
      padding: 18px 16px !important;
      opacity: 1 !important;
      visibility: visible !important;
      filter: none !important;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35) !important;
    }
    .stat-card:hover {
      border-color: rgba(16, 185, 129, 0.55) !important;
      transform: translateY(-2px) !important;
    }
    .stat-card .stat-label {
      color: #94a3b8 !important;
      font-size: 12px !important;
      font-weight: 700 !important;
      opacity: 1 !important;
    }
    .stat-card .stat-val {
      color: #f8fafc !important;
      font-size: 24px !important;
      font-weight: 900 !important;
      margin-top: 6px !important;
      opacity: 1 !important;
    }
    .shortlink-chip {
      border-radius: 8px !important;
      border-color: rgba(148, 163, 184, 0.25) !important;
      background: rgba(15, 23, 42, 0.9) !important;
      color: #e2e8f0 !important;
    }
    .shortlink-chip:hover { border-color: #10b981 !important; color: #6ee7b7 !important; }
    .btn-action, .btn-primary {
      background: linear-gradient(135deg, #10b981, #059669) !important;
      color: #022c22 !important;
      font-weight: 900 !important;
      border: none !important;
      border-radius: 12px !important;
      box-shadow: 0 6px 18px rgba(16, 185, 129, 0.3) !important;
    }
    .control-row {
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      gap: 16px !important;
      padding: 14px 16px !important;
      border-radius: 12px !important;
      background: rgba(17, 25, 42, 0.65) !important;
      border: 1px solid rgba(148, 163, 184, 0.1) !important;
      margin-bottom: 10px !important;
    }
    .control-title { color: #f8fafc !important; font-weight: 800 !important; font-size: 14px !important; }
    .control-desc { color: #94a3b8 !important; font-size: 12px !important; }
    .toggle-switch {
      position: relative !important;
      display: inline-block !important;
      width: 48px !important;
      height: 26px !important;
      flex-shrink: 0 !important;
    }
    .toggle-switch input { opacity: 0 !important; width: 0 !important; height: 0 !important; }
    .toggle-switch .slider {
      position: absolute !important;
      inset: 0 !important;
      background: #334155 !important;
      border-radius: 999px !important;
      cursor: pointer !important;
      transition: 0.25s !important;
    }
    .toggle-switch .slider::before {
      content: "" !important;
      position: absolute !important;
      width: 20px !important;
      height: 20px !important;
      right: 3px !important;
      top: 3px !important;
      background: #fff !important;
      border-radius: 50% !important;
      transition: 0.25s !important;
    }
    .toggle-switch input:checked + .slider {
      background: linear-gradient(135deg, #10b981, #059669) !important;
    }
    .toggle-switch input:checked + .slider::before {
      transform: translateX(-22px) !important;
    }
    @media (max-width: 900px) {
      .hamburger { display: flex; }
      .sidebar {
        right: -280px;
        transition: right 0.3s cubic-bezier(0.4, 0, 0.2, 1);
      }
      .sidebar.open {
        right: 0;
      }
      .main-content {
        margin-right: 0;
        padding: 60px 16px 24px 16px;
      }
    }

</style>
</head>
<body data-anime-theme="dark-battle">
  <video id="dashAnimeVideo" class="anime-bg-video" autoplay muted loop playsinline poster="/bg/dark-battle.jpg">
    <source src="/bg/dark-battle.mp4" type="video/mp4">
  </video>
  <div class="anime-bg-vignette"></div>
  <canvas id="dashBattleCanvas"></canvas>

  <!-- Mobile Hamburger -->
  <button class="hamburger" id="hamburgerBtn" onclick="toggleMobileMenu()">
    <span></span><span></span><span></span>
  </button>
  <div class="sidebar-overlay" id="sidebarOverlay" onclick="toggleMobileMenu()"></div>

  <div class="app-shell">
    <!-- ═══ Sidebar ═══ -->
    <nav class="sidebar" id="sidebarNav">
      <div class="sidebar-brand">
        <div style="font-size: 32px; margin-bottom: 6px;">👑</div>
        <h1 style="font-family: 'Outfit', sans-serif; font-size: 24px; font-weight: 900; background: linear-gradient(135deg, #38bdf8 0%, #818cf8 50%, #c084fc 100%); -webkit-background-clip: text; -webkit-text-fill-color: transparent;">NO &amp; NO</h1>
        <div style="font-size: 11px; font-weight: 800; color: #10b981; letter-spacing: 1.5px; margin-top: 4px;">● BENTO CLOUD V7 ●</div>
        <div class="dash-theme-bar">
          <button class="dash-theme-pill active" onclick="dashSetAnimeTheme('dark-battle', this)">⚔️ معركة الظلام</button>
          <button class="dash-theme-pill" onclick="dashSetAnimeTheme('cyber-anime', this)">🌸 أنمي سايبربانك</button>
          <button class="dash-theme-pill" onclick="dashSetAnimeTheme('samurai-lightning', this)">⚡ برق الساموراي</button>
        </div>
        <div style="margin-top: 10px; display: flex; flex-wrap: wrap; gap: 4px; justify-content: center;">
          <a href="/go" class="shortlink-chip" title="الموقع العام">🌐 /go</a>
          <a href="/link" class="shortlink-chip" title="ربط QR">📷 /link</a>
          <a href="/sub" class="shortlink-chip" title="تنصيب فرعي">🤖 /sub</a>
          <button onclick="copyShortlink('/go')" class="shortlink-chip" style="border-color:rgba(250,204,21,0.4);color:#fde047;">📋 نسخ الاختصارات</button>
        </div>

        <!-- رابط الجروب السريع المباشر في القائمة -->
        <a href="${db.settings?.groupLink || config.groupLink || 'https://chat.whatsapp.com/FuJKSNWnmjN3YfzGb9Y8SZ'}" target="_blank" style="display: flex; align-items: center; justify-content: center; gap: 8px; margin-top: 14px; padding: 10px 14px; background: linear-gradient(135deg, rgba(37, 211, 102, 0.2), rgba(16, 185, 129, 0.1)); border: 1px solid rgba(37, 211, 102, 0.4); border-radius: 12px; color: #25d366; font-size: 12px; font-weight: 800; text-decoration: none; box-shadow: 0 4px 15px rgba(37, 211, 102, 0.15); transition: 0.25s;">
          <span>👥</span> انضم لجروب الواتساب ↗
        </a>
      </div>

      <button class="nav-link active" onclick="switchTab('dashboard')">
        <span class="nav-icon">📊</span> لوحة التحكم
      </button>
      <button class="nav-link" onclick="switchTab('saas')">
        <span class="nav-icon">⚡</span> ربط بوت جديد
      </button>
      <button class="nav-link" onclick="switchTab('groups')">
        <span class="nav-icon">🛡️</span> حماية المجموعات
      </button>
      <button class="nav-link" onclick="switchTab('ai')">
        <span class="nav-icon">🧠</span> وكيل AI الذكي
      </button>
      <button class="nav-link" onclick="switchTab('store')">
        <span class="nav-icon">🛒</span> المتجر والدفع
      </button>
      <button class="nav-link" onclick="switchTab('cmdsearch')">
        <span class="nav-icon">🔍</span> دليل الأوامر
      </button>
      <button class="nav-link" onclick="switchTab('contact')">
        <span class="nav-icon">📩</span> تواصل معنا
      </button>
      <button class="nav-link" onclick="switchTab('faq')">
        <span class="nav-icon">❓</span> الأسئلة الشائعة
      </button>
      <button class="nav-link" onclick="switchTab('aitools')">
        <span class="nav-icon">🎨</span> أدوات الذكاء الاصطناعي
      </button>
      <button class="nav-link" onclick="switchTab('speedtest')">
        <span class="nav-icon">⚡</span> فحص سرعة واستجابة البوت
      </button>
      <button class="nav-link dev-link" id="devTabBtn" onclick="switchTab('dev')">
        <span class="nav-icon">👑</span> لوحة المطور VIP
      </button>

      <div class="sidebar-footer">
        <a href="${db.settings?.channelLink || config.channelLink || 'https://whatsapp.com/channel/0029VbBvRjeHrDZmSEd8sV12'}" target="_blank">
          📢 قناة NO &amp; NO الرسمية
        </a>
      </div>
    </nav>

    <!-- ═══ Main Content ═══ -->
    <div class="main-content">

      <!-- ══ 1. DASHBOARD TAB ══ -->
      <div class="tab-content active" id="tab-dashboard">
        <!-- 👑 Grand VIP Hero Showcase -->
        <div style="background: linear-gradient(135deg, rgba(30, 41, 59, 0.7), rgba(15, 23, 42, 0.85)); border: 1px solid rgba(56, 189, 248, 0.3); border-radius: 24px; padding: 28px 32px; margin-bottom: 24px; box-shadow: 0 15px 40px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.1); position: relative; overflow: hidden;">
          <div style="position: absolute; top: -50px; left: -50px; width: 160px; height: 160px; background: radial-gradient(circle, rgba(56, 189, 248, 0.25) 0%, transparent 70%); pointer-events: none;"></div>
          <div style="position: absolute; bottom: -50px; right: -50px; width: 160px; height: 160px; background: radial-gradient(circle, rgba(37, 211, 102, 0.2) 0%, transparent 70%); pointer-events: none;"></div>

          <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 20px;">
            <div>
              <div style="display: inline-flex; align-items: center; gap: 8px; background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.35); padding: 5px 14px; border-radius: 9999px; margin-bottom: 12px;">
                <span style="display: inline-block; width: 8px; height: 8px; background: #10b981; border-radius: 50%; box-shadow: 0 0 10px #10b981;"></span>
                <span style="font-size: 12px; font-weight: 800; color: #6ee7b7;">مركز قيادة المطور • نواة 2030 الكمية متصلة 24/7</span>
              </div>
              <h2 style="font-size: 28px; font-weight: 900; color: #fff; margin-bottom: 8px; font-family: 'Cairo', sans-serif;">
                منصة المطور NO &amp; NO • BENTO CLOUD V7 👑
              </h2>
              <p style="font-size: 14px; color: var(--text-dim); line-height: 1.6; max-width: 580px;">
                لوحة التحكم السيادية لإدارة السيرفر السحابي، البوتات الفرعية، دروع الحماية، سجلات النظام الحية، وبنك الأوامر الفريد بدون تكرار • جيل 2030.
              </p>
            </div>

            <!-- أزرار العمليات السريعة -->
            <div style="display: flex; flex-direction: column; gap: 10px; min-width: 210px;">
              <a href="/" style="background: linear-gradient(135deg, #38bdf8, #6366f1); color: #fff; font-weight: 900; font-size: 14px; padding: 12px 24px; border-radius: 14px; text-decoration: none; text-align: center; box-shadow: 0 6px 20px rgba(56, 189, 248, 0.35); transition: 0.25s; display: flex; align-items: center; justify-content: center; gap: 8px;">
                <span>🌐</span> عرض المنصة العامة ↗
              </a>
              <a href="${db.settings?.groupLink || config.groupLink || 'https://chat.whatsapp.com/FuJKSNWnmjN3YfzGb9Y8SZ'}" target="_blank" style="background: linear-gradient(135deg, #25d366, #128c7e); color: #000; font-weight: 900; font-size: 14px; padding: 11px 22px; border-radius: 14px; text-decoration: none; text-align: center; box-shadow: 0 6px 20px rgba(37, 211, 102, 0.3); transition: 0.25s; display: flex; align-items: center; justify-content: center; gap: 8px;">
                <span>👥</span> دخول الجروب الرسمي ↗
              </a>
              <a href="${db.settings?.channelLink || config.channelLink || 'https://whatsapp.com/channel/0029VbBvRjeHrDZmSEd8sV12'}" target="_blank" style="background: rgba(56, 189, 248, 0.1); border: 1px solid rgba(56, 189, 248, 0.3); color: #38bdf8; font-weight: 800; font-size: 13px; padding: 10px 20px; border-radius: 14px; text-decoration: none; text-align: center; transition: 0.25s; display: flex; align-items: center; justify-content: center; gap: 8px;">
                <span>📢</span> قناة التحديثات الرسمية ↗
              </a>
            </div>
          </div>
        </div>

        <div class="page-header" style="margin-bottom: 20px;">
          <h3 style="font-size: 20px; font-weight: 900; color: #fff;">📊 الإحصائيات الحية وإعدادات نواة 2030</h3>
        </div>

        <div class="stats-grid">
          <div class="stat-card">
            <div class="stat-label">الأوامر الفريدة النشطة</div>
            <div class="stat-val" id="cmdCount" style="color: var(--rose);">560+</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">الذكاء الاصطناعي الكمي</div>
            <div class="stat-val" style="color: #38bdf8; font-size: 15px; font-weight: 800;">Quantum AI 2030 🧠</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">المجموعات المسجلة (تراكمي)</div>
            <div class="stat-val" id="groupCount" style="color: #38bdf8;">--</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">حالة الخادم السحابي</div>
            <div class="stat-val" style="color: var(--emerald); font-size: 15px;">متصل 24/7 🟢</div>
          </div>
          <div class="stat-card" style="cursor: pointer;" onclick="switchTab('subbots')">
            <div class="stat-label">توليد كود الربط السريع</div>
            <div class="stat-val" style="color: #a855f7; font-size: 14px;">ربط الهاتف فوراً 🔑</div>
          </div>
        </div>

        <div class="glass-card">
          <h3 class="section-title" style="margin-bottom: 16px;">⚙️ إعدادات البوت العامة</h3>

          <div class="control-row">
            <div class="control-info">
              <div class="control-title">وضع الاستجابة العام (Public Mode)</div>
              <div class="control-desc">السماح للبوت بالاستجابة لكافة الأعضاء في الخاص والمجموعات</div>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" id="publicModeToggle" checked onchange="saveSetting('mode', this.checked ? 'public' : 'private')">
              <span class="slider"></span>
            </label>
          </div>

          <div class="control-row">
            <div class="control-info">
              <div class="control-title">فك وسائط المرة الواحدة تلقائياً (Auto-ViewOnce)</div>
              <div class="control-desc">تفكيك وإظهار أي صورة أو فيديو View Once تلقائياً بمجرد إرساله</div>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" id="autoVoToggle" checked onchange="saveSetting('autoUnveilViewOnce', this.checked)">
              <span class="slider"></span>
            </label>
          </div>

          <div class="control-row">
            <div class="control-info">
              <div class="control-title">ثيم البوت النشط (Bot Theme)</div>
              <div class="control-desc">تبديل الشكل العام للردود والقوائم في الواتساب</div>
            </div>
            <select id="themeSelect" onchange="saveSetting('activeTheme', this.value)">
              <option value="cyberpunk">⚡ سايبر بانك (Cyber Matrix)</option>
              <option value="horror">💀 رعب مظلم (Dark Horror)</option>
              <option value="robot">⚙️ روبوت ميكانيكي (Vintage Mecha)</option>
              <option value="royal">👑 فخامة ملكية (Royal Gold)</option>
            </select>
          </div>
        </div>

        <div class="public-site-banner">
          <div class="banner-text">
            🌐 <strong>الموقع العام المفتوح للجميع:</strong> تم إطلاق موقع NO &amp; NO المخصص للزوار والأعضاء
          </div>
          <a href="/public" target="_blank">فتح الموقع العام ↗</a>
        </div>
      </div>

      <!-- ══ 2. SAAS BOT PAIRING TAB ══ -->
      <div class="tab-content" id="tab-saas">
        <div class="page-header">
          <h2>⚡ استضافة وتنصيب البوت السحابي (SaaS)</h2>
          <p>اربط رقم هاتفك الآن لتحصل على نسخة كاملة من بوت NO &amp; NO تعمل على رقمك 24/7 دون توقف!</p>
        </div>

        <div class="glass-card">
          <div class="input-group">
            <label>📱 رقم الهاتف المراد ربطه (بالصيغة الدولية مع كود الدولة):</label>
            <input type="tel" id="saasPhone" placeholder="مثال: 201012345678" style="direction: ltr; text-align: center; font-family: 'Inter', monospace; font-size: 18px; font-weight: 800; letter-spacing: 2px;">
          </div>

          <button class="btn-action" id="saasSubmitBtn" onclick="requestPairing()">🚀 استخراج كود الربط الفوري (Pairing Code)</button>

          <div class="code-box" id="saasCodeBox">
            <div style="font-size: 13px; color: var(--text-dim);">🔑 كود ربط الواتساب الخاص بك:</div>
            <div class="code-display" id="saasCodeDisplay" onclick="copyCode()" title="اضغط للنسخ">----</div>
            <p style="font-size: 13px; color: var(--violet); cursor: pointer; margin: 0;" onclick="copyCode()">📋 اضغط هنا لنسخ الكود فوراً</p>
          </div>
        </div>

        <div class="glass-card" style="margin-top: 20px;">
          <strong style="color: #fff; font-size: 14px;">📌 خطوات التفعيل في الواتساب:</strong>
          <ol style="padding-right: 20px; margin-top: 10px; font-size: 13px; color: var(--text-dim); line-height: 2;">
            <li>افتح تطبيق واتساب على هاتفك.</li>
            <li>ادخل على <strong style="color: #fff;">الإعدادات ← الأجهزة المرتبطة</strong>.</li>
            <li>اضغط <strong style="color: #fff;">ربط جهاز ← الربط برقم الهاتف بدلاً من ذلك</strong>.</li>
            <li>الصق الكود الظاهر أعلاه وسيتم تفعيل البوت فوراً على رقمك!</li>
          </ol>
        </div>
      </div>

      <!-- ══ 3. GROUP SENTINEL TAB ══ -->
      <div class="tab-content" id="tab-groups">
        <div class="page-header">
          <h2>🛡️ حارس وحماية المجموعات</h2>
          <p>تحكم كامل في حماية المجموعات من الإعلانات، الروابط، السبام، والأرقام الوهمية.</p>
        </div>

        <div class="glass-card">
          <div class="control-row">
            <div class="control-info">
              <div class="control-title">حماية الروابط العامة (Anti-Link)</div>
              <div class="control-desc">حذف أي رسالة تحتوي على روابط وطرد من يكررها</div>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" id="antiLinkToggle" checked onchange="saveSetting('globalAntiLink', this.checked)">
              <span class="slider"></span>
            </label>
          </div>

          <div class="control-row">
            <div class="control-info">
              <div class="control-title">طرد الأرقام الوهمية الأجنبية (Anti-Foreign / Fake)</div>
              <div class="control-desc">طرد تلقائي لأي أرقام أجنبية وهمية أو بوتات مزعجة تدخل المجموعة</div>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" id="antiFakeToggle" checked onchange="saveSetting('antiFake', this.checked)">
              <span class="slider"></span>
            </label>
          </div>

          <div class="control-row">
            <div class="control-info">
              <div class="control-title">مكافحة السبام السريع (Anti-Flood Spam)</div>
              <div class="control-desc">كتم فوري لأي عضو يرسل أكثر من 5 رسائل في الثانية الواحدة</div>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" id="antiFloodToggle" checked onchange="saveSetting('antiFlood', this.checked)">
              <span class="slider"></span>
            </label>
          </div>
        </div>

        <div class="glass-card" style="margin-top: 20px;">
          <div class="input-group" style="margin-bottom: 14px;">
            <label>💬 رسالة الترحيب التلقائية للأعضاء الجدد (Welcome Message):</label>
            <textarea id="welcomeText" rows="3" placeholder="مرحباً بك يا @user في مجموعتنا! نتمنى لك وقتاً ممتعاً."></textarea>
          </div>
          <button class="btn-action" onclick="saveWelcomeMsg()" style="background: linear-gradient(135deg, var(--emerald), #059669); box-shadow: 0 6px 20px var(--emerald-glow);">💾 حفظ إعدادات حماية المجموعات</button>
        </div>
      </div>

      <!-- ══ 4. AI AGENT TAB ══ -->
      <div class="tab-content" id="tab-ai">
        <div class="page-header">
          <h2>🧠 وكيل الذكاء الاصطناعي</h2>
          <p>تواصل مباشرة مع محرك الذكاء الاصطناعي الخاص بالبوت لاختبار الردود والمهام.</p>
        </div>

        <div class="glass-card">
          <div id="aiChatBox" class="ai-chat-box">
            <div class="ai-msg-bot">
              👋 أهلاً بك! أنا وكيل الذكاء الاصطناعي في <strong>NO &amp; NO</strong>. كيف يمكنني خدمتك اليوم؟
            </div>
          </div>

          <div style="display: flex; gap: 10px;">
            <input type="text" id="aiInput" placeholder="اكتب رسالتك للذكاء الاصطناعي هنا..." onkeydown="if(event.key==='Enter') sendAiMessage()" style="flex: 1;">
            <button class="btn-action" onclick="sendAiMessage()" style="width: 110px; padding: 0 16px; flex-shrink: 0;">إرسال 🚀</button>
          </div>
        </div>
      </div>

      <!-- ══ 5. STORE & PAYMENTS TAB ══ -->
      <div class="tab-content" id="tab-store">
        <div class="page-header">
          <h2>🛒 المتجر وبوابات الدفع</h2>
          <p>باقات استضافة البوت وخدمات الـ VIP المتوفرة للتفعيل الفوري.</p>
        </div>

        <div class="packages-grid">
          <div class="package-card vip">
            <div class="package-name">باقة المطور VIP 👑</div>
            <div class="package-price" style="color: var(--violet);">50 ج.م <small>/ شهرياً</small></div>
            <p class="package-desc">استضافة بوت كامل على رقمك + كافة الأوامر والذكاء الاصطناعي بدون أي إعلانات.</p>
            <div class="package-badge" style="background: rgba(124, 58, 237, 0.12); color: var(--violet);">فودافون كاش &bull; إنستاباي</div>
          </div>

          <div class="package-card biz">
            <div class="package-name">باقة الأعمال والجروبات 🏢</div>
            <div class="package-price" style="color: var(--emerald);">120 ج.م <small>/ شهرياً</small></div>
            <p class="package-desc">إدارة عدد غير محدود من المجموعات + تقارير النشاط وحماية متطورة من الاختراق.</p>
            <div class="package-badge" style="background: rgba(16, 185, 129, 0.12); color: var(--emerald);">إنستاباي &bull; فيزا كارد</div>
          </div>
        </div>

        <div class="glass-card">
          <strong style="color: #fff; font-size: 14px;">💳 بيانات التحويل المباشر للتفعيل التلقائي:</strong>
          <div style="margin-top: 12px; font-size: 14px; color: var(--text-dim); line-height: 2;">
            <div>📱 <strong>فودافون كاش:</strong> <code style="color: var(--amber); font-family: 'Inter', monospace; font-size: 15px; background: rgba(245, 158, 11, 0.08); padding: 3px 10px; border-radius: 6px;">01036042537</code></div>
            <div>⚡ <strong>معرّف إنستاباي (InstaPay):</strong> <code style="color: var(--violet); font-family: 'Inter', monospace; font-size: 15px; background: rgba(124, 58, 237, 0.08); padding: 3px 10px; border-radius: 6px;">kmmbhlaty@instapay</code></div>
          </div>
        </div>
      </div>

      <!-- ══ 6. COMMAND SEARCH TAB ══ -->
      <div class="tab-content" id="tab-cmdsearch">
        <div class="page-header">
          <h2>🔍 دليل أوامر البوت الكامل</h2>
          <p>ابحث واستعرض كل الأوامر المتاحة في بوت NO &amp; NO — 190 أمر متاح ومقسم على 17 قسماً بنظام TokiBot!</p>
        </div>

        <div class="glass-card" style="margin-bottom: 20px;">
          <div style="display: flex; gap: 10px; flex-wrap: wrap;">
            <input type="text" id="cmdSearchInput" placeholder="🔍 ابحث عن أي أمر..." oninput="filterCommands()" style="flex: 1; min-width: 200px;">
            <select id="cmdSectionFilter" onchange="filterCommands()" style="min-width: 140px;">
              <option value="">كل الأقسام</option>
            </select>
          </div>
          <div style="margin-top: 10px; font-size: 12px; color: var(--text-dim);">
            📊 إجمالي الأوامر: <strong id="cmdTotalCount" style="color: var(--violet);">--</strong> | النتائج: <strong id="cmdFilteredCount" style="color: var(--emerald);">--</strong>
          </div>
          <div id="cmdCatPills" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;"></div>
        </div>

        <div id="cmdListContainer" style="max-height: 540px; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(285px, 1fr)); gap: 10px; padding-left: 4px;">
          <div style="text-align: center; padding: 40px; color: var(--text-dim);">⏳ جاري تحميل الأوامر...</div>
        </div>
      </div>

      <!-- ══ 7. CONTACT TAB ══ -->
      <div class="tab-content" id="tab-contact">
        <div class="page-header">
          <h2>📩 تواصل مع المطور</h2>
          <p>أرسل رسالتك أو اقتراحك للمطور مباشرة وسيتم الرد عليك في أقرب وقت.</p>
        </div>

        <div class="glass-card">
          <div class="input-group">
            <label>👤 اسمك:</label>
            <input type="text" id="contactName" placeholder="اكتب اسمك هنا...">
          </div>
          <div class="input-group">
            <label>📱 رقم واتساب (اختياري):</label>
            <input type="tel" id="contactPhone" placeholder="201xxxxxxxxx" style="direction: ltr; text-align: center;">
          </div>
          <div class="input-group">
            <label>💬 رسالتك أو اقتراحك:</label>
            <textarea id="contactMessage" rows="4" placeholder="اكتب رسالتك للمطور هنا..."></textarea>
          </div>
          <button class="btn-action" onclick="sendContactMessage()" style="background: linear-gradient(135deg, var(--emerald), #059669); box-shadow: 0 6px 20px var(--emerald-glow);">📨 إرسال الرسالة</button>
        </div>

        <div class="glass-card" style="margin-top: 20px;">
          <strong style="color: #fff; font-size: 14px;">📌 طرق التواصل الأخرى:</strong>
          <div style="margin-top: 12px; font-size: 14px; color: var(--text-dim); line-height: 2.2;">
            <div>📱 <strong>واتساب:</strong> <code style="color: var(--emerald); background: rgba(16, 185, 129, 0.08); padding: 3px 10px; border-radius: 6px;">01036042537</code></div>
            <div>📢 <strong>قناة واتساب:</strong> <a href="\${config.channelLink || 'https://whatsapp.com/channel/0029VbBvRjeHrDZmSEd8sV12'}" target="_blank" style="color: var(--violet); text-decoration: none;">انضم للقناة الرسمية ↗</a></div>
          </div>
        </div>
      </div>

      <!-- ══ 8. FAQ TAB ══ -->
      <div class="tab-content" id="tab-faq">
        <div class="page-header">
          <h2>❓ الأسئلة الشائعة</h2>
          <p>إجابات لأكثر الأسئلة المتكررة حول بوت NO &amp; NO.</p>
        </div>

        <div class="glass-card faq-item" style="cursor: pointer;" onclick="this.classList.toggle('open')">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <strong style="color: #fff;">🤖 ما هو بوت NO &amp; NO؟</strong>
            <span style="color: var(--violet); font-size: 18px;">+</span>
          </div>
          <div class="faq-answer" style="display: none; margin-top: 12px; font-size: 13px; color: var(--text-dim); line-height: 1.8;">
            بوت NO &amp; NO هو بوت واتساب ذكي متعدد المهام يحتوي على أكثر من ${uniqueCommands().filter(c => !c.owner && c.section !== 'owner').length} أمر متنوع — يشمل إدارة المجموعات، الذكاء الاصطناعي، تحويل الوسائط، الألعاب، الحماية، وأكتر من كده بكتير!
          </div>
        </div>

        <div class="glass-card faq-item" style="cursor: pointer;" onclick="this.classList.toggle('open')">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <strong style="color: #fff;">💰 ازاي أشترك في البوت؟</strong>
            <span style="color: var(--violet); font-size: 18px;">+</span>
          </div>
          <div class="faq-answer" style="display: none; margin-top: 12px; font-size: 13px; color: var(--text-dim); line-height: 1.8;">
            ممكن تشترك من صفحة المتجر والدفع. التحويل متاح عبر فودافون كاش على الرقم 01036042537 أو إنستاباي على معرف kmmbhlaty@instapay. بعد التحويل أرسل إيصال التحويل للمطور وهيتم تفعيل بوتك فوراً!
          </div>
        </div>

        <div class="glass-card faq-item" style="cursor: pointer;" onclick="this.classList.toggle('open')">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <strong style="color: #fff;">📱 ازاي أضيف البوت لجروبي؟</strong>
            <span style="color: var(--violet); font-size: 18px;">+</span>
          </div>
          <div class="faq-answer" style="display: none; margin-top: 12px; font-size: 13px; color: var(--text-dim); line-height: 1.8;">
            ببساطة أضف رقم البوت في جروبك كعضو عادي واعمله أدمن عشان يقدر يشتغل بكامل أوامره. أو استخدم ميزة ربط بوت جديد لربط رقمك شخصياً!
          </div>
        </div>

        <div class="glass-card faq-item" style="cursor: pointer;" onclick="this.classList.toggle('open')">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <strong style="color: #fff;">🛡️ هل البوت آمن على حسابي؟</strong>
            <span style="color: var(--violet); font-size: 18px;">+</span>
          </div>
          <div class="faq-answer" style="display: none; margin-top: 12px; font-size: 13px; color: var(--text-dim); line-height: 1.8;">
            نعم، البوت مبني على واجهة واتساب الرسمية (Multi-Device) ولا يحتاج صلاحيات حساسة. بياناتك محمية ومشفرة تماماً ولا يتم تخزين أي رسائل شخصية.
          </div>
        </div>

        <div class="glass-card faq-item" style="cursor: pointer;" onclick="this.classList.toggle('open')">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <strong style="color: #fff;">⚡ البوت مش بيرد عليا؟</strong>
            <span style="color: var(--violet); font-size: 18px;">+</span>
          </div>
          <div class="faq-answer" style="display: none; margin-top: 12px; font-size: 13px; color: var(--text-dim); line-height: 1.8;">
            تأكد من كتابة الأوامر بالبريفكس الصحيح (نقطة . أو /) وتأكد إن البوت لسه أدمن في الجروب. لو المشكلة مستمرة تواصل مع المطور.
          </div>
        </div>
      </div>

      <!-- ══ 9. AI TOOLS TAB ══ -->
      <div class="tab-content" id="tab-aitools">
        <div class="page-header">
          <h2 style="color: var(--neon-cyan);">🎨 استوديو وأدوات الذكاء الاصطناعي</h2>
          <p>توليد وتعديل الأفكار، كتابة الأكواد، وتجربة نماذج الذكاء الاصطناعي الخاصة بمنصة NO &amp; NO.</p>
        </div>

        <div class="glass-card" style="border-color: rgba(0, 247, 255, 0.3);">
          <div class="input-group">
            <label>✨ اكتب طلبك أو الفكرة التي تريد من الذكاء الاصطناعي توليدها:</label>
            <textarea id="aiPromptInput" rows="3" placeholder="مثال: اكتب لي بوست إعلاني جذاب لجروب واتساب، أو كود بايثون بسيط..."></textarea>
          </div>
          <div style="display: flex; gap: 10px; margin-bottom: 16px;">
            <select id="aiModeSelect" style="flex: 1;">
              <option value="creative">💡 توليد أفكار إبداعية ونصوص</option>
              <option value="code">💻 كتابة وشرح أكواد برمجية</option>
              <option value="translate">🌍 ترجمة احترافية متعددة اللغات</option>
              <option value="summary">📝 تلخيص نصوص طويلة</option>
            </select>
            <button class="btn-action" onclick="generateAiStudio()" style="width: 140px; background: linear-gradient(135deg, var(--neon-cyan), #0099bb); color: #000; font-weight: 900; box-shadow: 0 4px 20px var(--neon-cyan-glow);">توليد الآن ✨</button>
          </div>
          <div id="aiStudioResult" style="display: none; background: rgba(0, 0, 0, 0.4); border: 1px solid var(--neon-cyan); border-radius: 14px; padding: 18px; font-size: 14px; color: #fff; line-height: 1.8; white-space: pre-wrap;"></div>
        </div>
      </div>

      <!-- ══ 10. SPEEDTEST TAB ══ -->
      <div class="tab-content" id="tab-speedtest">
        <div class="page-header">
          <h2 style="color: var(--emerald);">⚡ اختبار سرعة وكفاءة البوت المباشر</h2>
          <p>قياس سرعة استجابة السيرفر، معالجة الرسائل، وحالة الاتصال بالسيرفر السحابي.</p>
        </div>

        <div class="glass-card" style="text-align: center; padding: 40px 20px;">
          <div style="font-size: 54px; margin-bottom: 10px;">⚡</div>
          <h3 style="font-size: 22px; font-weight: 900; color: #fff;">فحص الاستجابة (Ping &amp; Latency)</h3>
          <p style="color: var(--text-dim); margin-bottom: 24px;">اضغط على الزر لقياس زمن استجابة السيرفر ومعالجة الأوامر بالمللي ثانية.</p>
          <div style="font-size: 42px; font-family: 'Inter', monospace; font-weight: 900; color: var(--emerald); margin-bottom: 20px;" id="speedPingVal">-- ms</div>
          <button class="btn-action" onclick="runSpeedTest()" style="max-width: 250px; margin: 0 auto; background: linear-gradient(135deg, var(--emerald), #00bb77); color: #000; font-weight: 900; box-shadow: 0 4px 20px var(--emerald-glow);">بدء الفحص 🚀</button>
        </div>
      </div>

      <!-- ══ 11. DEVELOPER VIP TAB ══ -->
      <div class="tab-content" id="tab-dev">
        <div class="page-header" style="border-bottom: 1px solid rgba(245, 158, 11, 0.2); padding-bottom: 16px;">
          <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;">
            <h2 style="margin-bottom: 0; color: var(--amber);">👑 لوحة تحكم المطور الأساسي (VIP Vault)</h2>
            <span style="font-size: 11px; background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.4); color: var(--amber); padding: 5px 14px; border-radius: 20px; font-weight: 800;">صلاحية المطور VIP مفعلة 🟢</span>
          </div>
          <p style="margin-top: 8px;">أدوات التحكم الشاملة بالسيرفر، البث العام، وإدارة الحظر لحماية النظام.</p>
        </div>

        <!-- Broadcast -->
        <div class="dev-panel broadcast">
          <h3 style="color: var(--amber);">📢 إذاعة وبث فوري لجميع المجموعات (Master Broadcast)</h3>
          <p>إرسال رسالة رسمية لكافة المجموعات التي يتواجد بها البوت دفعة واحدة من المتصفح.</p>
          <textarea id="devBroadcastText" rows="3" placeholder="اكتب رسالة الإذاعة هنا..."></textarea>
          <button class="btn-action" onclick="sendDevBroadcast()" style="margin-top: 10px; background: linear-gradient(135deg, var(--amber), #d97706); box-shadow: 0 6px 20px var(--amber-glow); color: #000; font-weight: 900;">إرسال البث الآن 🚀</button>
        </div>

        <!-- GBan -->
        <div class="dev-panel ban">
          <h3 style="color: var(--rose);">🚫 الحظر العام الفوري (GBan / Blacklist)</h3>
          <p>حظر أي رقم سبام أو مخرب ومنعه نهائياً من استخدام البوت في أي مكان.</p>
          <div style="display: flex; gap: 10px;">
            <input type="tel" id="devBanPhone" placeholder="رقم الهاتف (مثال: 2010xxxxxxxx)" style="direction: ltr; text-align: center; flex: 1;">
            <button class="btn-action" onclick="devBanNumber()" style="width: 140px; background: linear-gradient(135deg, var(--rose), #e11d48); box-shadow: 0 6px 20px var(--rose-glow);">حظر عام 🛑</button>
          </div>
        </div>

        <!-- Quantum Power Controls -->
        <div class="dev-panel" style="border-color: rgba(244, 63, 94, 0.45); background: linear-gradient(135deg, rgba(244,63,94,0.08), rgba(139,92,246,0.08));">
          <h3 style="color: #fb7185;">⚔️ تحكمات القوة القصوى (Quantum Power Controls)</h3>
          <p>أدوات طوارئ وتحكم سريع بالسيرفر والنسخ الاحتياطي واختصارات المنصات.</p>
          <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px;">
            <button onclick="devLockdown(true)" style="background: rgba(244,63,94,0.22); border: 1px solid rgba(244,63,94,0.5); color: #fda4af; padding: 8px 14px; border-radius: 10px; cursor: pointer; font-weight: 800; font-size: 12px;">🔒 وضع الطوارئ (المطور فقط)</button>
            <button onclick="devLockdown(false)" style="background: rgba(16,185,129,0.2); border: 1px solid rgba(16,185,129,0.45); color: #6ee7b7; padding: 8px 14px; border-radius: 10px; cursor: pointer; font-weight: 800; font-size: 12px;">🔓 فتح الوضع العام</button>
            <button onclick="devDeepClean()" style="background: rgba(56,189,248,0.18); border: 1px solid rgba(56,189,248,0.45); color: #7dd3fc; padding: 8px 14px; border-radius: 10px; cursor: pointer; font-weight: 800; font-size: 12px;">🧹 تنظيف شامل للكاش</button>
            <button onclick="devDownloadSnapshot()" style="background: rgba(245,158,11,0.2); border: 1px solid rgba(245,158,11,0.45); color: #fcd34d; padding: 8px 14px; border-radius: 10px; cursor: pointer; font-weight: 800; font-size: 12px;">📥 تحميل نسخة الداتابيز</button>
          </div>
          <div id="powerControlStatus" style="margin-top: 8px; font-size: 12px; color: #cbd5e1;"></div>
        </div>

        <!-- Phantom & Black-Ops Controls -->
        <div class="dev-panel" style="border-color: rgba(168, 85, 247, 0.5); background: linear-gradient(135deg, rgba(88,28,135,0.22), rgba(15,23,42,0.75));">
          <h3 style="color: #e9d5ff;">🕶️ تحكمات الشبح والخوارزميات الغريبة (Phantom Black-Ops)</h3>
          <p>تحكمات متقدمة وغريبة للبوت الأساسي والفرعيات: وضع الشبح، تزوير الهوية لحظياً، الذكاء التلقائي، وضربات الجروبات بالـ ID.</p>
          <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px;">
            <button onclick="devPhantomOp('ghostRead', true)" style="background: rgba(139,92,246,0.22); border: 1px solid rgba(139,92,246,0.5); color: #ddd6fe; padding: 7px 12px; border-radius: 10px; cursor: pointer; font-weight: 800; font-size: 11px;">👻 تفعيل الشبح (بدون صحين زرقاء)</button>
            <button onclick="devPhantomOp('ghostRead', false)" style="background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #cbd5e1; padding: 7px 12px; border-radius: 10px; cursor: pointer; font-weight: 700; font-size: 11px;">👁️ إظهار القراءة</button>
            <button onclick="devPhantomOp('autoAiDm', true)" style="background: rgba(56,189,248,0.2); border: 1px solid rgba(56,189,248,0.5); color: #bae6fd; padding: 7px 12px; border-radius: 10px; cursor: pointer; font-weight: 800; font-size: 11px;">🤖 تفعيل رد AI بالخاص تلقائياً</button>
            <button onclick="devPhantomOp('autoAiDm', false)" style="background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #cbd5e1; padding: 7px 12px; border-radius: 10px; cursor: pointer; font-weight: 700; font-size: 11px;">🛑 إيقاف AI الخاص</button>
            <button onclick="devPhantomOp('purgeDeadSubBots')" style="background: rgba(244,63,94,0.24); border: 1px solid rgba(244,63,94,0.55); color: #fecdd3; padding: 7px 12px; border-radius: 10px; cursor: pointer; font-weight: 800; font-size: 11px;">💣 مسح الفرعيات الميتة نهائياً</button>
            <button onclick="devInspectGroupLink()" style="background: rgba(16,185,129,0.22); border: 1px solid rgba(16,185,129,0.5); color: #6ee7b7; padding: 7px 12px; border-radius: 10px; cursor: pointer; font-weight: 800; font-size: 11px;">🔍 كشف جروب بالرابط/ID</button>
            <button onclick="devGlobalKickPrompt()" style="background: rgba(255,0,85,0.28); border: 1px solid #f43f5e; color: #fff; padding: 7px 12px; border-radius: 10px; cursor: pointer; font-weight: 800; font-size: 11px;">🔨 طرد مخرب من الكل</button>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr auto; gap: 8px; margin-top: 12px;">
            <input type="text" id="spoofBotName" placeholder="اسم البوت الجديد (مثال: ⚔️ SHADOW KING)" style="font-size: 12px;">
            <input type="text" id="spoofBotBio" placeholder="البايو الجديد للبوت الأساسي..." style="font-size: 12px;">
            <button onclick="devSpoofIdentity()" style="background: linear-gradient(135deg, #a855f7, #ec4899); border: none; color: #fff; padding: 8px 14px; border-radius: 10px; cursor: pointer; font-weight: 800; font-size: 12px;">🪞 تطبيق الهوية</button>
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px;">
            <input type="text" id="surgicalGid" placeholder="ID الجروب (مثال: 120363xxxx@g.us)" style="flex: 1; min-width: 200px; direction: ltr; font-size: 12px;">
            <button onclick="devSurgicalStrike('lockRename')" style="background: rgba(245,158,11,0.22); border: 1px solid rgba(245,158,11,0.5); color: #fde047; padding: 7px 12px; border-radius: 10px; cursor: pointer; font-weight: 800; font-size: 11px;">🔒 قفل + تغيير الاسم</button>
            <button onclick="devSurgicalStrike('wipeNonAdmins')" style="background: rgba(255,0,85,0.3); border: 1px solid #f43f5e; color: #fff; padding: 7px 12px; border-radius: 10px; cursor: pointer; font-weight: 900; font-size: 11px;">⚡ تصفية الجروب بالـ ID</button>
          </div>
          <div id="phantomStatus" style="margin-top: 8px; font-size: 12px; color: #e9d5ff;"></div>
        </div>

        <!-- System Monitor Panel -->
        <div class="dev-panel" style="border-color: rgba(56, 189, 248, 0.3);">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
            <h3 style="color: #38bdf8; margin-bottom: 0;">📡 مراقب النظام الحي (System Monitor)</h3>
            <button onclick="loadSysInfo()" style="background: rgba(56, 189, 248, 0.1); border: 1px solid rgba(56, 189, 248, 0.3); color: #38bdf8; padding: 5px 14px; border-radius: 10px; cursor: pointer; font-size: 12px; font-family: Tajawal, sans-serif; font-weight: 700;">تحديث 🔄</button>
          </div>
          <div id="sysInfoContainer" style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 12px;">
            <div style="padding: 10px; background: rgba(0,0,0,0.2); border-radius: 10px;">
              <div style="color: var(--text-muted); font-size: 10px;">💻 المعالج</div>
              <div id="sysCpu" style="color: #fff; font-weight: 700; margin-top: 4px;">--</div>
            </div>
            <div style="padding: 10px; background: rgba(0,0,0,0.2); border-radius: 10px;">
              <div style="color: var(--text-muted); font-size: 10px;">💾 الذاكرة</div>
              <div id="sysMem" style="color: #fff; font-weight: 700; margin-top: 4px;">--</div>
            </div>
            <div style="padding: 10px; background: rgba(0,0,0,0.2); border-radius: 10px;">
              <div style="color: var(--text-muted); font-size: 10px;">⏱️ وقت التشغيل</div>
              <div id="sysUptime" style="color: #fff; font-weight: 700; margin-top: 4px;">--</div>
            </div>
            <div style="padding: 10px; background: rgba(0,0,0,0.2); border-radius: 10px;">
              <div style="color: var(--text-muted); font-size: 10px;">🌐 Node.js</div>
              <div id="sysNode" style="color: #fff; font-weight: 700; margin-top: 4px;">--</div>
            </div>
            <div style="padding: 10px; background: rgba(0,0,0,0.2); border-radius: 10px;">
              <div style="color: var(--text-muted); font-size: 10px;">📊 Process RAM</div>
              <div id="sysProcessRam" style="color: #fff; font-weight: 700; margin-top: 4px;">--</div>
            </div>
            <div style="padding: 10px; background: rgba(0,0,0,0.2); border-radius: 10px;">
              <div style="color: var(--text-muted); font-size: 10px;">🤖 بوتات فرعية</div>
              <div id="sysSubBots" style="color: #fff; font-weight: 700; margin-top: 4px;">--</div>
            </div>
          </div>
        </div>

        <!-- Direct Message to Phone -->
        <div class="dev-panel" style="border-color: rgba(16, 185, 129, 0.3);">
          <h3 style="color: var(--emerald);">💬 إرسال رسالة مباشرة لأي رقم</h3>
          <p>أرسل رسالة واتساب فورية لأي رقم عبر البوت مباشرة من المتصفح.</p>
          <div class="input-group" style="margin-bottom: 10px;">
            <input type="tel" id="devDmPhone" placeholder="رقم الهاتف (مثال: 2010xxxxxxxx)" style="direction: ltr; text-align: center;">
          </div>
          <textarea id="devDmText" rows="2" placeholder="اكتب الرسالة هنا..." style="margin-bottom: 10px;"></textarea>
          <button class="btn-action" onclick="devSendDirectMsg()" style="background: linear-gradient(135deg, var(--emerald), #059669); box-shadow: 0 6px 20px var(--emerald-glow);">إرسال الرسالة 💬</button>
        </div>

        <!-- Private Broadcast -->
        <div class="dev-panel broadcast">
          <h3 style="color: var(--violet);">📨 إذاعة خاصة (للمستخدمين في الخاص)</h3>
          <p>إرسال رسالة لكل المستخدمين الذين تحدثوا مع البوت في الخاص.</p>
          <textarea id="devPrivateBcText" rows="2" placeholder="اكتب رسالة الإذاعة الخاصة..." style="margin-bottom: 10px;"></textarea>
          <button class="btn-action" onclick="devSendPrivateBc()" style="background: linear-gradient(135deg, var(--violet), #6d28d9); box-shadow: 0 6px 20px var(--violet-glow);">📨 بث خاص الآن</button>
        </div>

        <!-- Server Tools -->
        <div class="dev-tools-grid" style="grid-template-columns: 1fr 1fr 1fr;">
          <button class="btn-action" onclick="devClearCache()" style="background: rgba(255,255,255,0.06); border: 1px solid var(--glass-border); box-shadow: none; color: #fff; font-size: 12px;">🧹 مسح الكاش</button>
          <button class="btn-action" onclick="devTogglePrivate()" style="background: rgba(124, 58, 237, 0.15); border: 1px solid rgba(124, 58, 237, 0.3); box-shadow: none; color: #fff; font-size: 12px;">🔒 الوضع الخاص</button>
          <button class="btn-action" onclick="devToggleMaintenance()" style="background: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.3); box-shadow: none; color: #fff; font-size: 12px;">🚧 وضع الصيانة</button>
          <a href="#" onclick="window.open('/api/dev/backup?token='+encodeURIComponent(sessionStorage.getItem('dev_token')||''),'_blank');return false;" download="database_backup.json" class="btn-action" style="display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, var(--amber), #d97706); box-shadow: 0 4px 15px var(--amber-glow); color: #000; font-weight: 900; text-decoration: none; font-size: 12px;">💾 تحميل الداتابيز</a>
          <button class="btn-action" onclick="devRebootServer()" style="background: linear-gradient(135deg, #dc2626, #991b1b); box-shadow: 0 4px 15px rgba(220, 38, 38, 0.35); color: #fff; font-size: 12px;">🔄 ريستارت</button>
          <button class="btn-action" onclick="devChangePrefix()" style="background: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.3); box-shadow: none; color: #fff; font-size: 12px;">⚙️ تغيير البريفكس</button>
        </div>

        <!-- Official Links & Master Settings -->
        <div class="dev-panel" style="border-color: rgba(56, 189, 248, 0.4); background: rgba(10, 20, 40, 0.55);">
          <h3 style="color: #38bdf8;">🌐 تعديل الجروب الرسمي والقناة وإعدادات البوت المتقدمة</h3>
          <p>عدّل رابط الجروب الرسمي والقناة الرسمية واسم البوت والمطور (يتحدث فوراً في المنصة العامة ولوحة المطور والمنيو).</p>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 10px;">
            <div>
              <label style="font-size:11px;color:var(--text-dim);">👥 رابط الجروب الرسمي:</label>
              <input type="text" id="devOfficialGroupInput" placeholder="https://chat.whatsapp.com/..." style="direction: ltr; font-size: 12px; margin-top: 4px;">
            </div>
            <div>
              <label style="font-size:11px;color:var(--text-dim);">📢 رابط القناة الرسمية:</label>
              <input type="text" id="devOfficialChannelInput" placeholder="https://whatsapp.com/channel/..." style="direction: ltr; font-size: 12px; margin-top: 4px;">
            </div>
            <div>
              <label style="font-size:11px;color:var(--text-dim);">🤖 اسم البوت:</label>
              <input type="text" id="devBotNameInput" placeholder="NO & NO" style="font-size: 12px; margin-top: 4px;">
            </div>
            <div>
              <label style="font-size:11px;color:var(--text-dim);">👑 اسم المطور:</label>
              <input type="text" id="devDevNameInput" placeholder="no and no" style="font-size: 12px; margin-top: 4px;">
            </div>
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px;">
            <button class="btn-action" onclick="saveDevLinks()" style="flex: 1; min-width: 180px; background: linear-gradient(135deg, #0284c7, #4f46e5); font-size: 13px;">💾 حفظ الروابط والإعدادات</button>
            <button class="btn-action" onclick="devToggleSetting('ghostTwin')" style="flex: 1; min-width: 140px; background: rgba(168, 85, 247, 0.18); border: 1px solid rgba(168, 85, 247, 0.4); box-shadow: none; font-size: 12px;">👻 التوأم الرقمي</button>
            <button class="btn-action" onclick="devMainJoinGroup()" style="flex: 1; min-width: 140px; background: rgba(16, 185, 129, 0.18); border: 1px solid rgba(16, 185, 129, 0.4); box-shadow: none; font-size: 12px;">🔗 دخول البوت لجروب</button>
            <button class="btn-action" onclick="devManageOwner()" style="flex: 1; min-width: 150px; background: rgba(250, 204, 21, 0.16); border: 1px solid rgba(250, 204, 21, 0.4); box-shadow: none; color: #fde047; font-size: 12px;">👑 إضافة/حذف مطور</button>
          </div>
        </div>

        <!-- 📡 Live Incoming Messages Radar -->
        <div class="dev-panel" style="border-color: rgba(16, 185, 129, 0.4); background: rgba(0, 25, 20, 0.5);">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <h3 style="color: var(--emerald); margin-bottom:0;">📡 رادار الرسائل والأوامر الحية + رد فوري</h3>
            <button onclick="loadLiveFeed()" style="background: rgba(16,185,129,0.18); border: 1px solid rgba(16,185,129,0.4); color: #6ee7b7; padding: 5px 12px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">تحديث الرادار 🔄</button>
          </div>
          <p>تابع آخر الرسائل والأوامر الواردة للبوت الأصلي والفرعيات لحظة بلحظة ورد على أي شات فوراً من هنا.</p>
          <div id="devLiveFeedContainer" style="max-height: 240px; overflow-y: auto; background: rgba(0,0,0,0.35); border-radius: 10px; padding: 10px; font-size: 12px;">جاري تحميل الرادار...</div>
        </div>

        <!-- 🧠 Live AI Keys & Model Switcher -->
        <div class="dev-panel" style="border-color: rgba(139, 92, 246, 0.4); background: rgba(20, 10, 35, 0.5);">
          <h3 style="color: #c4b5fd;">🧠 إدارة مفاتيح وموديل الذكاء الاصطناعي الحية</h3>
          <p>غيّر مفتاح Groq أو Gemini أو الموديل فوراً بدون إعادة تشغيل السيرفر.</p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;">
            <div>
              <label style="font-size:11px;color:var(--text-dim);">🔑 Groq API Key:</label>
              <input type="text" id="devGroqKeyInput" placeholder="gsk_..." style="direction:ltr;font-size:12px;margin-top:4px;">
            </div>
            <div>
              <label style="font-size:11px;color:var(--text-dim);">🤖 Groq Model:</label>
              <input type="text" id="devGroqModelInput" placeholder="openai/gpt-oss-120b" style="direction:ltr;font-size:12px;margin-top:4px;">
            </div>
            <div style="grid-column: span 2;">
              <label style="font-size:11px;color:var(--text-dim);">✨ Gemini API Key:</label>
              <input type="text" id="devGeminiKeyInput" placeholder="AIza..." style="direction:ltr;font-size:12px;margin-top:4px;">
            </div>
          </div>
          <button class="btn-action" onclick="saveDevAiConfig()" style="background: linear-gradient(135deg, #7c3aed, #4f46e5); font-size: 13px;">💾 حفظ وتفعيل مفاتيح الذكاء الاصطناعي</button>
        </div>

        <!-- ⏰ Scheduled Auto-Poster -->
        <div class="dev-panel" style="border-color: rgba(245, 158, 11, 0.4); background: rgba(30, 20, 5, 0.5);">
          <h3 style="color: #fbbf24;">⏰ جدولة الرسائل والإعلانات التلقائية</h3>
          <p>اضبط رسالة تُنشر تلقائياً كل مدة محددة في كل الجروبات (<code>all</code>) أو لكل الأرقام على البوت (<code>users</code>) أو للكل معاً (<code>everyone</code>) أو لرقم/جروب محدد.</p>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
            <button type="button" onclick="document.getElementById('devSchedTarget').value='all'" style="background:rgba(245,158,11,0.16);border:1px solid rgba(245,158,11,0.35);color:#fcd34d;padding:4px 9px;border-radius:7px;cursor:pointer;font-size:11px;">كل الجروبات (all) 👥</button>
            <button type="button" onclick="document.getElementById('devSchedTarget').value='users'" style="background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.35);color:#6ee7b7;padding:4px 9px;border-radius:7px;cursor:pointer;font-size:11px;">كل الأرقام (users) 📱</button>
            <button type="button" onclick="document.getElementById('devSchedTarget').value='everyone'" style="background:rgba(139,92,246,0.18);border:1px solid rgba(139,92,246,0.4);color:#ddd6fe;padding:4px 9px;border-radius:7px;cursor:pointer;font-size:11px;">الجروبات + الأرقام (everyone) 🌐</button>
          </div>
          <div style="display:grid;grid-template-columns:2fr 1fr;gap:8px;margin-bottom:8px;">
            <input type="text" id="devSchedTarget" placeholder="all (جروبات) | users (كل الأرقام) | everyone (الكل)" style="direction:ltr;font-size:12px;">
            <input type="number" id="devSchedMins" placeholder="كل كام دقيقة؟ (مثال: 60)" style="font-size:12px;">
          </div>
          <textarea id="devSchedText" rows="2" placeholder="اكتب نص الرسالة المجدولة..." style="margin-bottom:8px;"></textarea>
          <button class="btn-action" onclick="addDevSchedule()" style="background: linear-gradient(135deg, #d97706, #b45309); font-size: 12px; margin-bottom: 10px;">➕ إضافة جدولة تلقائية</button>
          <div id="devSchedulesContainer" style="max-height:150px;overflow-y:auto;background:rgba(0,0,0,0.3);border-radius:8px;padding:8px;font-size:12px;">لا توجد جداول حالياً.</div>
        </div>

        <!-- 🔍 User / Balance / Ban Inspector -->
        <div class="dev-panel" style="border-color: rgba(56, 189, 248, 0.4); background: rgba(5, 20, 35, 0.5);">
          <h3 style="color: #38bdf8;">🔍 فحص وتعديل أي مستخدم أو رقم</h3>
          <p>ابحث بأي رقم لعرض رصيده ومستواه وحالة الحظر، مع إمكانية تعديل الرصيد أو الحظر فوراً.</p>
          <div style="display:flex;gap:8px;margin-bottom:10px;">
            <input type="text" id="devUserSearchInput" placeholder="أدخل الرقم (مثال: 201012345678)" style="direction:ltr;flex:1;font-size:13px;">
            <button class="btn-action" onclick="inspectDevUser()" style="width:130px;background:linear-gradient(135deg,#0284c7,#2563eb);font-size:12px;">بحث 🔍</button>
          </div>
          <div id="devUserInspectorResult" style="display:none;background:rgba(0,0,0,0.35);padding:10px;border-radius:10px;font-size:12px;"></div>
        </div>

        <!-- 🛡️ Global Command Kill-Switch & Group Ban Manager -->
        <div class="dev-panel" style="border-color: rgba(244, 63, 94, 0.4); background: rgba(30, 5, 15, 0.5);">
          <h3 style="color: #fb7185;">🛡️ تعطيل/تفعيل أي أمر وحظر الجروبات (Kill-Switch)</h3>
          <p>اقفل أو افتح أي أمر على مستوى البوت الأصلي والفرعيات، أو احظر البوت من الرد في جروب معين بدون مغادرته.</p>
          <div style="display:flex;gap:8px;margin-bottom:8px;">
            <input type="text" id="devCmdToggleInput" placeholder="اسم الأمر (مثال: سرقة أو زرف)" style="flex:1;font-size:12px;">
            <button class="btn-action" onclick="toggleDevGlobalCmd()" style="width:150px;background:linear-gradient(135deg,#e11d48,#9f1239);font-size:12px;">تعطيل / تفعيل ⛔</button>
          </div>
          <div id="devDisabledCmdsBox" style="font-size:11px;color:#fda4af;margin-bottom:10px;"></div>
          <div style="display:flex;gap:8px;margin-bottom:8px;">
            <input type="text" id="devBanGroupInput" placeholder="ID الجروب للحظر/الفك (120363xxxx@g.us)" style="direction:ltr;flex:1;font-size:12px;">
            <button class="btn-action" onclick="toggleDevBanGroup()" style="width:150px;background:rgba(244,63,94,0.2);border:1px solid rgba(244,63,94,0.45);box-shadow:none;font-size:12px;">حظر / فك جروب 🚫</button>
          </div>
          <div id="devBannedGroupsBox" style="font-size:11px;color:#cbd5e1;margin-bottom:10px;"></div>
          <div style="display:flex;gap:8px;margin-bottom:8px;">
            <input type="text" id="devBadwordInput" placeholder="كلمة ممنوعة عالمياً (تحذف تلقائياً في كل الجروبات)" style="flex:1;font-size:12px;">
            <button class="btn-action" onclick="toggleDevBadword()" style="width:150px;background:rgba(245,158,11,0.2);border:1px solid rgba(245,158,11,0.45);box-shadow:none;color:#fcd34d;font-size:12px;">إضافة/حذف كلمة 🤬</button>
          </div>
          <div id="devBadwordsBox" style="font-size:11px;color:#fcd34d;margin-bottom:10px;"></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn-action" onclick="devMassMainGroups('قفل')" style="flex:1;min-width:120px;background:rgba(245,158,11,0.18);border:1px solid rgba(245,158,11,0.4);box-shadow:none;font-size:11px;">🔒 قفل كل جروبات الأصلي</button>
            <button class="btn-action" onclick="devMassMainGroups('فتح')" style="flex:1;min-width:120px;background:rgba(16,185,129,0.18);border:1px solid rgba(16,185,129,0.4);box-shadow:none;font-size:11px;">🔓 فتح كل جروبات الأصلي</button>
            <button class="btn-action" onclick="devMassMainGroups('تاج')" style="flex:1;min-width:120px;background:rgba(56,189,248,0.18);border:1px solid rgba(56,189,248,0.4);box-shadow:none;font-size:11px;">📢 تاج لكل جروبات الأصلي</button>
          </div>
        </div>

        <!-- 🔐 Assistants & Permissions Manager + Super System Tools -->
        <div class="dev-panel" style="border-color: rgba(168, 85, 247, 0.45); background: rgba(20, 10, 35, 0.55);">
          <h3 style="color: #d8b4fe;">🔐 إدارة المساعدين والصلاحيات + أدوات النظام الفائقة</h3>
          <p>أضف أو احذف مطورين مساعدين بصلاحيات مخصصة، ونفّذ عمليات صيانة وتقرير شامل للنظام بضغطة واحدة.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
            <input type="text" id="devAsstPhoneInput" placeholder="رقم المساعد (2010...)" style="direction:ltr;flex:1;min-width:150px;font-size:12px;">
            <input type="text" id="devAsstPermsInput" placeholder="الصلاحيات (كاملة أو بث,طرد,قفل)" style="flex:1;min-width:160px;font-size:12px;">
            <button class="btn-action" onclick="addDevAssistant()" style="width:140px;background:linear-gradient(135deg,#9333ea,#6d28d9);font-size:12px;">إضافة مساعد ➕</button>
          </div>
          <div id="devAssistantsBox" style="font-size:11px;color:#e9d5ff;margin-bottom:12px;"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn-action" onclick="runSuperTool('syncLids')" style="flex:1;min-width:150px;background:rgba(56,189,248,0.18);border:1px solid rgba(56,189,248,0.4);box-shadow:none;font-size:11px;">🔗 مزامنة كل الـ LIDs الآن</button>
            <button class="btn-action" onclick="runSuperTool('cleanTmp')" style="flex:1;min-width:150px;background:rgba(16,185,129,0.18);border:1px solid rgba(16,185,129,0.4);box-shadow:none;font-size:11px;">🧹 تنظيف الملفات المؤقتة</button>
            <button class="btn-action" onclick="runSuperTool('clearAi')" style="flex:1;min-width:150px;background:rgba(245,158,11,0.18);border:1px solid rgba(245,158,11,0.4);box-shadow:none;font-size:11px;">🧠 تصفير شاتات AI</button>
            <button class="btn-action" onclick="runSuperTool('exportReport')" style="flex:1;min-width:150px;background:rgba(250,204,21,0.18);border:1px solid rgba(250,204,21,0.4);box-shadow:none;color:#fde047;font-size:11px;">📊 تقرير شامل للجروبات</button>
            <button class="btn-action" onclick="runAllBotsJoin()" style="flex:1;min-width:160px;background:rgba(37,211,102,0.2);border:1px solid rgba(37,211,102,0.45);box-shadow:none;color:#4ade80;font-size:11px;font-weight:800;">🔗 دخول كل البوتات لجروب</button>
            <button class="btn-action" onclick="runAllBotsBroadcast()" style="flex:1;min-width:160px;background:rgba(244,63,94,0.22);border:1px solid rgba(244,63,94,0.5);box-shadow:none;color:#fda4af;font-size:11px;font-weight:800;">📢 بث موحّد من كل البوتات</button>
            <button class="btn-action" onclick="runNightLockAllUi()" style="flex:1;min-width:160px;background:rgba(99,102,241,0.22);border:1px solid rgba(99,102,241,0.5);box-shadow:none;color:#a5b4fc;font-size:11px;font-weight:800;">🌙 ضبط وضع الليل للكل</button>
            <button class="btn-action" onclick="runCloneGroupMembers()" style="flex:1;min-width:160px;background:rgba(236,72,153,0.2);border:1px solid rgba(236,72,153,0.45);box-shadow:none;color:#f9a8d4;font-size:11px;font-weight:800;">📥 نقل أعضاء بين جروبين</button>
            <button class="btn-action" onclick="runGlobalBotsAction('promote')" style="flex:1;min-width:160px;background:rgba(250,204,21,0.22);border:1px solid rgba(250,204,21,0.5);box-shadow:none;color:#fde047;font-size:11px;font-weight:800;">👑 ترقية رقم بكل البوتات</button>
            <button class="btn-action" onclick="runGlobalBotsAction('kick')" style="flex:1;min-width:160px;background:rgba(255,0,85,0.25);border:1px solid var(--blood);box-shadow:none;color:#fff;font-size:11px;font-weight:800;">🔨 طرد رقم من كل البوتات</button>
          </div>
        </div>

        <!-- Terminal Command Executor (Web Console) -->
        <div class="dev-panel" style="border-color: rgba(255, 0, 68, 0.4); background: rgba(10, 0, 15, 0.6);">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <h3 style="color: var(--blood); margin-bottom: 0;">⚡ موجه أوامر المطور (Dev Web Terminal)</h3>
            <span style="font-size: 11px; color: var(--text-muted); font-family: 'Inter', monospace;">ROOT ACCESS</span>
          </div>
          <p>تنفيذ أوامر جافا سكريبت أو إدارة قاعدة البيانات مباشرة على السيرفر الحي.</p>
          <div style="display: flex; gap: 8px;">
            <input type="text" id="devEvalInput" placeholder="أدخل كود JS (مثال: db.settings أو Object.keys(db.groups).length)" style="direction: ltr; font-family: 'Inter', monospace; font-size: 13px; flex: 1;" onkeydown="if(event.key==='Enter') executeDevEval()">
            <button class="btn-action" onclick="executeDevEval()" style="width: 120px; background: linear-gradient(135deg, var(--blood), #990022); box-shadow: 0 4px 15px var(--blood-glow);">تشغيل ⚡</button>
          </div>
          <div id="devEvalOutput" style="margin-top: 10px; max-height: 120px; overflow-y: auto; background: rgba(0,0,0,0.4); border-radius: 10px; padding: 10px; font-family: 'Inter', monospace; font-size: 12px; color: #00ff88; white-space: pre-wrap; direction: ltr; text-align: left; display: none;"></div>
        </div>

        <!-- Sub-Bots Comprehensive Control Panel -->
        <div class="dev-panel" style="border-color: rgba(0, 255, 170, 0.4); background: rgba(0, 20, 15, 0.5);">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px;">
            <h3 style="color: var(--emerald); margin-bottom: 0;">🤖 تحكم وإدارة البوتات الفرعية (Sub-Bots Master Hub)</h3>
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              <button onclick="devSubBotPairNew()" style="background: rgba(37, 211, 102, 0.2); border: 1px solid rgba(37, 211, 102, 0.5); color: #4ade80; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 800;">تنصيب فرعي جديد ⚡</button>
              <button onclick="devSubBotAction('','backupAllSessions')" style="background: rgba(16, 185, 129, 0.22); border: 1px solid rgba(16, 185, 129, 0.5); color: #6ee7b7; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 800;">تثبيت وحفظ كل الجلسات 🔒</button>
              <button id="subGlobalToggleBtn" onclick="devSubBotAction('','toggleGlobal')" style="background: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.35); color: #34d399; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">التنصيب: مفعل 🟢</button>
              <button onclick="devSubBotSetLimit()" style="background: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.35); color: #fbbf24; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">الحد الأقصى ⚙️</button>
              <button onclick="devSubBotPromptBroadcast('all')" style="background: rgba(244, 63, 94, 0.15); border: 1px solid rgba(244, 63, 94, 0.35); color: #fb7185; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">بث للكل 📢</button>
              <button onclick="devSubBotAction('','freezeAll')" style="background: rgba(56, 189, 248, 0.15); border: 1px solid rgba(56, 189, 248, 0.35); color: #7dd3fc; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">تجميد الكل ❄️</button>
              <button onclick="devSubBotAction('','unfreezeAll')" style="background: rgba(251, 146, 60, 0.15); border: 1px solid rgba(251, 146, 60, 0.35); color: #fdba74; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">فك الكل 🔥</button>
              <button onclick="devSubBotAction('','modeAll','all')" style="background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.3); color: #34d399; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">وضع الكل: الجميع 🌍</button>
              <button onclick="devSubBotAction('','modeAll','self')" style="background: rgba(139, 92, 246, 0.15); border: 1px solid rgba(139, 92, 246, 0.35); color: #c4b5fd; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">وضع الكل: أنا فقط 🔒</button>
              <button onclick="devSubBotAction('','modeAll','admins')" style="background: rgba(56, 189, 248, 0.15); border: 1px solid rgba(56, 189, 248, 0.35); color: #7dd3fc; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">وضع الكل: المشرفين 🛡️</button>
              <button onclick="devExportSubBots()" style="background: rgba(250, 204, 21, 0.15); border: 1px solid rgba(250, 204, 21, 0.35); color: #fde047; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">تصدير كود الفرعيات 📦</button>
              <button onclick="devSubBotAction('','cleanup')" style="background: rgba(168, 85, 247, 0.15); border: 1px solid rgba(168, 85, 247, 0.35); color: #d8b4fe; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">تنظيف 🧹</button>
              <button onclick="devSubBotAction('','reloadAll')" style="background: rgba(56, 189, 248, 0.15); border: 1px solid rgba(56, 189, 248, 0.35); color: #38bdf8; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">تشغيل الكل ⚡</button>
              <button onclick="devSubBotAction('','healAll')" style="background: rgba(37, 211, 102, 0.22); border: 1px solid rgba(37, 211, 102, 0.5); color: #86efac; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 800;">إنعاش الفرعيات 🩺</button>
              <button onclick="devSubBotPromptTransfer()" style="background: rgba(56, 189, 248, 0.25); border: 1px solid rgba(56, 189, 248, 0.55); color: #e0f2fe; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 800;">نقل أعضاء بين جروبين 🚚</button>
              <button onclick="devSubBotAction('','protectAllGroups')" style="background: rgba(16, 185, 129, 0.25); border: 1px solid rgba(16, 185, 129, 0.55); color: #6ee7b7; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 800;">حماية كل الجروبات 🛡️</button>
              <button onclick="devSubBotAction('','lockAllGroups')" style="background: rgba(245, 158, 11, 0.22); border: 1px solid rgba(245, 158, 11, 0.5); color: #fde047; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 800;">قفل كل الجروبات 🔒</button>
              <button onclick="devSubBotAction('','unlockAllGroups')" style="background: rgba(37, 211, 102, 0.2); border: 1px solid rgba(37, 211, 102, 0.45); color: #4ade80; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 800;">فتح كل الجروبات 🔓</button>
              <button onclick="devSubBotSetAllNames()" style="background: rgba(168, 85, 247, 0.22); border: 1px solid rgba(168, 85, 247, 0.5); color: #e9d5ff; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 800;">توحيد اسم كل الفرعيات ✏️</button>
              <button onclick="devSubBotExportAllMembers()" style="background: rgba(56, 189, 248, 0.22); border: 1px solid rgba(56, 189, 248, 0.5); color: #bae6fd; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 800;">سحب أعضاء كل الجروبات 📋</button>
              <button onclick="devSubBotExportAllLinks()" style="background: rgba(16, 185, 129, 0.22); border: 1px solid rgba(16, 185, 129, 0.5); color: #a7f3d0; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 800;">سحب روابط كل الجروبات 🔗</button>
              <button onclick="devSubBotMassDrainAll()" style="background: rgba(255, 0, 85, 0.3); border: 1px solid #f43f5e; color: #fff; padding: 5px 10px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 900;">تصفية كل جروبات الفرعيات 💀</button>
              <button onclick="loadDevSubBots()" style="background: rgba(0, 255, 170, 0.1); border: 1px solid rgba(0, 255, 170, 0.3); color: var(--emerald); padding: 5px 12px; border-radius: 10px; cursor: pointer; font-size: 11px; font-weight: 700;">تحديث 🔄</button>
            </div>
          </div>
          <div id="mainSessionStatusBanner" style="margin-bottom: 10px; padding: 8px 12px; border-radius: 10px; background: rgba(16,185,129,0.08); border: 1px solid rgba(16,185,129,0.25); font-size: 12px; color: #6ee7b7;">⏳ جاري فحص حالة جلسة البوت الأصلي...</div>
          <p>تحكم كامل في كل البوتات الفرعية وجروباتها: زرف الجروبات 💀، تنفيذ أي أمر ⚡، قفل/فتح، طرد/ترقية، تغيير وضع الرد، بث جماعي، تغيير الاسم والبايو، ترقية مطور، مغادرة غير المشرف، تجميد، حظر، أو حذف نهائي.</p>
          <div id="devSubBotsContainer" style="max-height: 460px; overflow-y: auto; font-size: 13px; color: var(--text-dim); background: rgba(0,0,0,0.3); padding: 12px; border-radius: 12px;">
            اضغط تحديث لجلب البوتات الفرعية...
          </div>
        </div>

        <!-- Web Command Runner (Run Bot Commands from Browser) -->
        <div class="dev-panel" style="border-color: rgba(255, 0, 85, 0.4); background: rgba(25, 0, 10, 0.5);">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
            <h3 style="color: var(--blood); margin-bottom: 0;">🚀 تشغيل أوامر البوت مباشرة من المتصفح (Web Command Tester)</h3>
            <span style="font-size: 11px; color: var(--emerald); font-weight: 700;">${uniqueCommands().length} أمر حي 🟢</span>
          </div>
          <p>جرب أي أمر من أوامر البوت (مثل: <code>.ping</code> أو <code>.menu</code> أو <code>.speed</code> أو <code>.info</code>) من الويب مباشرة لرؤية رد البوت الحقيقي!</p>
          <div style="display: flex; gap: 8px;">
            <input type="text" id="webCmdInput" placeholder="اكتب الأمر هنا (مثال: .ping أو .اوامر أو .ai مرحبا)" style="direction: ltr; font-family: 'Inter', monospace; font-size: 14px; flex: 1;" onkeydown="if(event.key==='Enter') runWebBotCmd()">
            <button class="btn-action" onclick="runWebBotCmd()" style="width: 140px; background: linear-gradient(135deg, var(--blood), #990022); box-shadow: 0 4px 15px var(--blood-glow);">تشغيل الأمر 🚀</button>
          </div>
          <button type="button" onclick="const o=document.getElementById('webCmdOutput'); if(o && o.innerText) copyAnyText(o.innerText, this);" style="margin-top:8px;padding:6px 12px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:#1e293b;color:#fff;font-size:12px;cursor:pointer;">📋 نسخ رد الأمر</button><div id="webCmdOutput" style="display: none; margin-top: 8px; background: rgba(0,0,0,0.5); border: 1px solid var(--blood); border-radius: 12px; padding: 14px; font-family: 'Inter', 'Tajawal', monospace; font-size: 13px; color: #fff; white-space: pre-wrap; line-height: 1.8;"></div>
        </div>

        <!-- Groups Management & Quick Control -->
        <div class="dev-panel" style="border-color: rgba(0, 240, 255, 0.35);">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
            <h3 style="color: var(--neon-cyan); margin-bottom: 0;">🛡️ تحكم المجموعات والجروبات النشطة</h3>
            <button onclick="loadDevGroups()" style="background: rgba(0, 240, 255, 0.1); border: 1px solid rgba(0, 240, 255, 0.3); color: var(--neon-cyan); padding: 5px 14px; border-radius: 10px; cursor: pointer; font-size: 12px; font-family: Tajawal, sans-serif; font-weight: 700;">تحديث المجموعات 🔄</button>
          </div>
          <div id="devGroupsContainer" style="max-height: 160px; overflow-y: auto; font-size: 13px; color: var(--text-dim); background: rgba(0,0,0,0.25); padding: 12px; border-radius: 12px;">
            اضغط تحديث لجلب المجموعات النشطة...
          </div>
        </div>

        <!-- Contact Messages from Users -->
        <div class="dev-panel" style="border-color: rgba(16, 185, 129, 0.3);">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
            <h3 style="color: var(--emerald); margin-bottom: 0;">📩 رسائل المستخدمين</h3>
            <div style="display: flex; gap: 6px;">
              <button onclick="loadDevMessages()" style="background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.3); color: var(--emerald); padding: 5px 14px; border-radius: 10px; cursor: pointer; font-size: 12px; font-family: Tajawal, sans-serif; font-weight: 700;">تحديث 🔄</button>
              <button onclick="clearDevMessages()" style="background: rgba(244, 63, 94, 0.1); border: 1px solid rgba(244, 63, 94, 0.3); color: var(--rose); padding: 5px 14px; border-radius: 10px; cursor: pointer; font-size: 12px; font-family: Tajawal, sans-serif; font-weight: 700;">مسح الكل 🗑️</button>
            </div>
          </div>
          <div id="devMessagesContainer" style="max-height: 180px; overflow-y: auto; font-size: 13px; color: var(--text-dim); background: rgba(0,0,0,0.2); padding: 12px; border-radius: 12px;">
            جاري التحميل...
          </div>
        </div>

        <!-- Banned List -->
        <div class="dev-panel banned">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
            <h3 style="color: var(--rose); margin-bottom: 0;">🚫 قائمة المحظورين الحالية (Blacklist)</h3>
            <button onclick="loadDevBanned()" style="background: rgba(244, 63, 94, 0.1); border: 1px solid rgba(244, 63, 94, 0.3); color: var(--rose); padding: 5px 14px; border-radius: 10px; cursor: pointer; font-size: 12px; font-family: 'Tajawal', sans-serif; font-weight: 700;">تحديث 🔄</button>
          </div>
          <div id="devBannedContainer" style="max-height: 130px; overflow-y: auto; font-size: 13px; color: var(--text-dim); background: rgba(0,0,0,0.2); padding: 12px; border-radius: 12px;">
            جاري جلب القائمة...
          </div>
        </div>

        <!-- Live Logs -->
        <div class="dev-panel logs">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
            <h3 style="color: var(--violet); margin-bottom: 0;">💻 سجل عمليات السيرفر المباشر (Live Terminal Logs)</h3>
            <button onclick="loadDevLogs()" style="background: rgba(124, 58, 237, 0.1); border: 1px solid rgba(124, 58, 237, 0.3); color: var(--violet); padding: 5px 14px; border-radius: 10px; cursor: pointer; font-size: 12px; font-family: 'Tajawal', sans-serif; font-weight: 700;">تحديث السجل 🔄</button>
          </div>
          <div id="devLogsBox" style="height: 190px; background: rgba(0,0,0,0.3); border-radius: 12px; padding: 14px; font-family: 'Inter', monospace; font-size: 11px; color: #a9b7c6; overflow-y: auto; white-space: pre-wrap; direction: ltr; text-align: left;">
            جاري تحميل السجلات...
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div class="footer">
        ✦ NO &amp; NO AURORA SYSTEM • سيرفر سحابي مستقل يعمل 24/7 بأعلى استقرار ✦
      </div>
    </div>
  </div>

  <!-- ═══ Dev Auth Modal ═══ -->
  <div id="devModal" class="dev-modal-overlay">
    <div class="dev-modal-box">
      <div style="font-size: 44px; margin-bottom: 12px;">👑</div>
      <h3 style="color: var(--amber); font-size: 22px; font-weight: 900; margin-bottom: 6px;">بوابة المطور السرية</h3>
      <p style="font-size: 13px; color: var(--text-dim); margin-bottom: 22px;">أدخل الرمز السري المخصص لفتح لوحة التحكم:</p>
      <input type="password" id="devPassInput" placeholder="أدخل رمز المطور..." style="text-align: center; font-size: 18px; letter-spacing: 2px; margin-bottom: 16px;" onkeydown="if(event.key==='Enter') verifyDevPass()">
      <button class="btn-action" onclick="verifyDevPass()" style="background: linear-gradient(135deg, var(--amber), #d97706); box-shadow: 0 6px 20px var(--amber-glow); color: #000; font-weight: 900; margin-bottom: 12px;">فتح لوحة المطور 🔓</button>
      <button onclick="closeDevModal()" style="background: transparent; border: none; color: var(--text-dim); cursor: pointer; font-size: 13px; text-decoration: underline; font-family: 'Tajawal', sans-serif;">إلغاء</button>
    </div>
  </div>

  <script>
    // Mobile menu toggle
    function toggleMobileMenu() {
      document.getElementById('sidebarNav').classList.toggle('open');
      document.getElementById('sidebarOverlay').classList.toggle('open');
      document.getElementById('hamburgerBtn').classList.toggle('open');
    }

    // تبديل التابات
    window.switchTab = function(tabId) {
      if (tabId === 'dev' && sessionStorage.getItem('dev_auth') !== 'true') {
        openDevAuthModal();
        return;
      }
      document.querySelectorAll('.nav-link').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));

      const navLinks = document.querySelectorAll('.nav-link');
      navLinks.forEach(link => {
        const oc = link.getAttribute('onclick') || '';
        if (oc.includes("'" + tabId + "'") || oc.includes('"' + tabId + '"')) {
          link.classList.add('active');
        }
      });

      const target = document.getElementById('tab-' + tabId);
      if (target) {
        target.classList.add('active');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }

      const sn = document.getElementById('sidebarNav');
      const so = document.getElementById('sidebarOverlay');
      const hb = document.getElementById('hamburgerBtn');
      if (sn) sn.classList.remove('open');
      if (so) so.classList.remove('open');
      if (hb) hb.classList.remove('open');
    };
    function switchTab(tabId) { window.switchTab(tabId); }

    // جلب الإحصائيات الحية
    // === NO & NO Copy Modal (replaces browser alert with selectable text + copy buttons) ===
function copyAnyText(txt, btnEl) {
  const done = () => {
    if (btnEl) {
      const orig = btnEl.innerHTML;
      btnEl.innerHTML = "\u2705 \u062a\u0645 \u0627\u0644\u0646\u0633\u062e!";
      btnEl.style.background = "linear-gradient(135deg,#059669,#10b981)";
      setTimeout(() => { btnEl.innerHTML = orig; btnEl.style.background = ""; }, 1800);
    }
    let toast = document.getElementById("noCopyToast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "noCopyToast";
      toast.style.cssText = "position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#0f172a;color:#34d399;border:1px solid #10b981;padding:10px 22px;border-radius:999px;font-weight:700;font-size:13px;z-index:999999;box-shadow:0 8px 30px rgba(0,0,0,0.6);transition:opacity .25s;";
      document.body.appendChild(toast);
    }
    toast.textContent = "\u2705 \u062a\u0645 \u0627\u0644\u0646\u0633\u062e \u0644\u0644\u062d\u0627\u0641\u0638\u0629!";
    toast.style.opacity = "1";
    clearTimeout(window.__noToastTimer);
    window.__noToastTimer = setTimeout(() => { toast.style.opacity = "0"; }, 2000);
  };
  const fallback = () => {
    const ta = document.createElement("textarea");
    ta.value = txt;
    ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch {}
    document.body.removeChild(ta);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).then(done).catch(fallback);
  } else { fallback(); }
}
window.copyAnyText = copyAnyText;
window.__nativeAlert = window.alert;
window.alert = function(msg) {
  const str = String(msg == null ? "" : msg);
  let modal = document.getElementById("noCopyModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "noCopyModal";
    modal.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.72);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;z-index:99999;padding:16px;";
    modal.innerHTML = '<div style="background:#0f1117;border:1px solid rgba(255,0,85,0.45);box-shadow:0 20px 60px rgba(0,0,0,0.8);border-radius:18px;max-width:520px;width:100%;padding:20px;direction:rtl;color:#f8fafc;font-family:Tajawal,sans-serif;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;"><strong style="color:#ff3366;font-size:15px;">\u26a1 NO &amp; NO \u2022 \u0625\u0634\u0639\u0627\u0631 \u0627\u0644\u0645\u0646\u0635\u0629</strong><button id="noModalCloseX" style="background:none;border:none;color:#94a3b8;font-size:20px;cursor:pointer;">\u2715</button></div>' +
      '<textarea id="noModalText" readonly style="width:100%;min-height:95px;max-height:260px;background:#07090e;color:#e2e8f0;border:1px solid rgba(255,255,255,0.12);border-radius:12px;padding:12px;font-size:13px;line-height:1.7;resize:vertical;font-family:Inter,Tajawal,monospace;"></textarea>' +
      '<div id="noModalBtns" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:14px;justify-content:flex-end;"></div></div>';
    document.body.appendChild(modal);
    modal.addEventListener("click", (e) => { if (e.target === modal) modal.style.display = "none"; });
    modal.querySelector("#noModalCloseX").onclick = () => { modal.style.display = "none"; };
  }
  const ta = modal.querySelector("#noModalText");
  ta.value = str;
  const btns = modal.querySelector("#noModalBtns");
  btns.innerHTML = "";
  const urls = str.split(/\\s+/).map(w => w.replace(/["'<>]+$/g, '')).filter(w => w.startsWith('http://') || w.startsWith('https://'));
  if (urls.length) {
    const urlBtn = document.createElement("button");
    urlBtn.textContent = "\ud83d\udd17 \u0646\u0633\u062e \u0627\u0644\u0631\u0627\u0628\u0637 \u0641\u0642\u0637";
    urlBtn.style.cssText = "padding:9px 14px;border-radius:10px;border:none;background:linear-gradient(135deg,#0ea5e9,#2563eb);color:#fff;font-weight:700;cursor:pointer;font-size:13px;";
    urlBtn.onclick = () => copyAnyText(urls[0], urlBtn);
    btns.appendChild(urlBtn);
  }
  const copyBtn = document.createElement("button");
  copyBtn.textContent = "\ud83d\udccb \u0646\u0633\u062e \u0627\u0644\u0646\u0635";
  copyBtn.style.cssText = "padding:9px 14px;border-radius:10px;border:none;background:linear-gradient(135deg,#7c3aed,#db2777);color:#fff;font-weight:700;cursor:pointer;font-size:13px;";
  copyBtn.onclick = () => copyAnyText(str, copyBtn);
  btns.appendChild(copyBtn);
  const okBtn = document.createElement("button");
  okBtn.textContent = "\u062a\u0645 \u2713";
  okBtn.style.cssText = "padding:9px 18px;border-radius:10px;border:1px solid rgba(255,255,255,0.2);background:#1e293b;color:#fff;font-weight:700;cursor:pointer;font-size:13px;";
  okBtn.onclick = () => { modal.style.display = "none"; };
  btns.appendChild(okBtn);
  modal.style.display = "flex";
};

    async function loadStats() {
      try {
        const res = await fetch('/api/stats');
        const data = await res.json();
        if (data.success) {
          document.getElementById('cmdCount').innerText = data.commandsCount || '791';
          document.getElementById('groupCount').innerText = data.groupsCount || '0';
          document.getElementById('userCount').innerText = data.usersCount || '0';
          document.getElementById('ramVal').innerText = (data.ram || '80') + ' MB';
          if (data.settings?.mode) {
            document.getElementById('publicModeToggle').checked = data.settings.mode === 'public';
          }
          if (data.settings?.activeTheme) {
            document.getElementById('themeSelect').value = data.settings.activeTheme;
          }
        }
      } catch {}
    }
    loadStats();
    setInterval(loadStats, 10000);

    // حفظ الإعدادات
    async function saveSetting(key, val) {
      try {
        await fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key, val })
        });
      } catch {}
    }

    // حفظ رسالة الترحيب
    function saveWelcomeMsg() {
      const msg = document.getElementById('welcomeText').value;
      saveSetting('welcomeMsg', msg);
      alert('✅ تم حفظ إعدادات الترحيب بنجاح!');
    }

    // نسخ الكود
    function copyCode() {
      const code = document.getElementById('saasCodeDisplay').innerText;
      if (code && code !== '----') {
        navigator.clipboard.writeText(code).then(() => {
          alert('✅ تم نسخ كود الربط: ' + code);
        });
      }
    }

    // استخراج كود الربط الفوري
    async function requestPairing() {
      const phoneInput = document.getElementById('saasPhone');
      const submitBtn = document.getElementById('saasSubmitBtn');
      const codeBox = document.getElementById('saasCodeBox');
      const codeDisplay = document.getElementById('saasCodeDisplay');
      
      const phone = phoneInput.value.replace(/\\D/g, '');
      if (!phone || phone.length < 10) {
        alert('يرجى كتابة رقم الهاتف بالصيغة الدولية مع كود الدولة بشكل صحيح.');
        return;
      }

      submitBtn.disabled = true;
      submitBtn.innerText = '⏳ جاري تأسيس الاتصال وتوليد الكود...';

      try {
        const res = await fetch('/api/pair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone }),
        });
        const data = await res.json();

        if (data.success && data.code) {
          codeBox.style.display = 'block';
          codeDisplay.innerText = data.code;
          submitBtn.innerText = '✅ تم استخراج الكود بنجاح!';
        } else {
          alert(data.message || 'حدث خطأ أثناء استخراج الكود.');
          submitBtn.disabled = false;
          submitBtn.innerText = '🚀 استخراج كود الربط الفوري (Pairing Code)';
        }
      } catch (err) {
        alert('تعذر الاتصال بالسيرفر: ' + err.message);
        submitBtn.disabled = false;
        submitBtn.innerText = '🚀 استخراج كود الربط الفوري (Pairing Code)';
      }
    }

    // تجربة شات الذكاء الاصطناعي من الويب
    async function loadAiHistory() {
      const chatBox = document.getElementById('aiChatBox');
      if (!chatBox) return;
      try {
        const res = await fetch('/api/ai/history');
        const data = await res.json();
        if (data.success && Array.isArray(data.messages) && data.messages.length) {
          chatBox.innerHTML = '';
          data.messages.forEach(msg => {
            const cls = msg.role === 'user' ? 'ai-msg-user' : 'ai-msg-bot';
            const div = document.createElement('div');
            div.className = cls;
            div.textContent = msg.content;
            chatBox.appendChild(div);
          });
          chatBox.scrollTop = chatBox.scrollHeight;
        }
      } catch {}
    }
    window.addEventListener('DOMContentLoaded', loadAiHistory);

    async function sendAiMessage() {
      const input = document.getElementById('aiInput');
      const chatBox = document.getElementById('aiChatBox');
      const text = input.value.trim();
      if (!text) return;

      input.value = '';
      chatBox.innerHTML += '<div class="ai-msg-user">' + text + '</div>';
      chatBox.scrollTop = chatBox.scrollHeight;

      try {
        const res = await fetch('/api/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: text })
        });
        const data = await res.json();
        chatBox.innerHTML += '<div class="ai-msg-bot">' + (data.reply || 'تمت المعالجة بنجاح!') + '</div>';
        chatBox.scrollTop = chatBox.scrollHeight;
      } catch {
        chatBox.innerHTML += '<div class="ai-msg-error">⚠️ تعذر الاتصال بمحرك الذكاء الاصطناعي.</div>';
      }
    }

    // دوال لوحة المطور الخاصة برمز noandno12
    function openDevAuthModal() {
      if (sessionStorage.getItem('dev_auth') === 'true') {
        activateDevTab();
        return;
      }
      document.getElementById('devModal').style.display = 'flex';
      const inp = document.getElementById('devPassInput');
      inp.value = '';
      inp.focus();
    }

    function closeDevModal() {
      document.getElementById('devModal').style.display = 'none';
    }

    function activateDevTab() {
      document.querySelectorAll('.nav-link').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      document.getElementById('devTabBtn').classList.add('active');
      document.getElementById('tab-dev').classList.add('active');
      loadDevLogs();
      loadDevBanned();
      loadSysInfo();
      loadDevMessages();
      loadDevSubBots();
      loadDevGroups();
      loadDevLinks();
      loadLiveFeed();
      loadDevAiConfig();
      loadDevSchedules();
      loadDevMasterGuard();
      loadDevAssistants();
      // Close mobile menu
      if (window.innerWidth <= 768) {
        document.getElementById('sidebarNav').classList.remove('open');
        document.getElementById('sidebarOverlay').classList.remove('open');
        document.getElementById('hamburgerBtn').classList.remove('open');
      }
    }

    async function loadDevLogs() {
      const box = document.getElementById('devLogsBox');
      if (!box) return;
      try {
        const res = await fetch('/api/dev/logs?passcode=noandno12');
        const data = await res.json();
        if (data.success && data.logs) {
          box.innerText = data.logs.join('\\n') || 'لا توجد سجلات بعد.';
          box.scrollTop = box.scrollHeight;
        }
      } catch (e) {
        box.innerText = 'تعذر تحميل السجلات: ' + e.message;
      }
    }

    async function loadDevBanned() {
      const cont = document.getElementById('devBannedContainer');
      if (!cont) return;
      try {
        const res = await fetch('/api/dev/banned?passcode=noandno12');
        const data = await res.json();
        if (data.success && data.banned) {
          if (data.banned.length === 0) {
            cont.innerHTML = '<div>✅ لا توجد أرقام محظورة في البلاك ليست حالياً.</div>';
          } else {
            cont.innerHTML = data.banned.map(id => {
              const num = id.replace(/\\D/g, '');
              return '<div style="display: flex; justify-content: space-between; align-items: center; padding: 5px 0; border-bottom: 1px solid rgba(255,255,255,0.05);">' +
                '<span>+' + num + '</span>' +
                '<button data-num="' + num + '" onclick="devUnbanNumber(this.dataset.num)" style="background: rgba(16, 185, 129, 0.12); border: 1px solid var(--emerald); color: var(--emerald); padding: 3px 10px; border-radius: 8px; cursor: pointer; font-size: 11px; font-family: Tajawal, sans-serif;">فك الحظر 🔓</button>' +
              '</div>';
            }).join('');
          }
        }
      } catch (e) {
        cont.innerText = 'تعذر تحميل المحظورين: ' + e.message;
      }
    }

    async function devUnbanNumber(num) {
      if (!confirm('هل تريد بالتأكيد فك الحظر عن +' + num + '؟')) return;
      try {
        const res = await fetch('/api/dev/ungban', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: num, passcode: 'noandno12' })
        });
        const data = await res.json();
        if (data.success) {
          alert('✅ تم فك الحظر بنجاح!');
          loadDevBanned();
        } else {
          alert('خطأ: ' + data.message);
        }
      } catch (e) {
        alert('تعذر الاتصال: ' + e.message);
      }
    }

    async function devRebootServer() {
      if (!confirm('⚠️ هل أنت متأكد من رغبتك في إعادة تشغيل السيرفر بالكامل الآن؟')) return;
      try {
        const res = await fetch('/api/dev/reboot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: 'noandno12' })
        });
        const data = await res.json();
        alert('🔄 ' + (data.message || 'جاري إعادة التشغيل...'));
        setTimeout(() => location.reload(), 3000);
      } catch {
        alert('جاري إعادة تشغيل السيرفر...');
      }
    }

    (function(){
      const origFetch = window.fetch;
      window.fetch = function(input, init) {
        let u = typeof input === 'string' ? input : (input && input.url) || '';
        if (u.includes('/api/dev/')) {
          u = u.replace(/([?&])passcode=noandno12(&|$)/, (_, a, b) => b === '&' ? a : '').replace(/[?&]$/, '');
          init = init ? Object.assign({}, init) : {};
          init.headers = Object.assign({}, init.headers || {}, { 'x-dev-token': sessionStorage.getItem('dev_token') || '' });
          if (typeof input === 'string') input = u;
        }
        return origFetch.call(this, input, init);
      };
    })();
    async function verifyDevPass() {
      const inp = document.getElementById('devPassInput');
      const pass = (inp.value || '').trim();
      try {
        const res = await fetch('/api/dev/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passcode: pass }) });
        const data = await res.json();
        if (data.success && data.token) {
          sessionStorage.setItem('dev_auth', 'true');
          sessionStorage.setItem('dev_token', data.token);
          closeDevModal();
          activateDevTab();
          alert('👑 تم التحقق بنجاح! مرحباً بك في لوحة تحكم المطور الأساسي NO & NO.');
        } else {
          alert('❌ ' + (data.message || 'رمز المطور غير صحيح!'));
          inp.value = '';
          inp.focus();
        }
      } catch (e) {
        alert('❌ تعذر التحقق: ' + e.message);
      }
    }

    async function sendDevBroadcast() {
      const text = document.getElementById('devBroadcastText').value.trim();
      if (!text) {
        alert('يرجى كتابة نص الرسالة أولاً.');
        return;
      }
      try {
        const res = await fetch('/api/dev/broadcast', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text, passcode: 'noandno12' })
        });
        const data = await res.json();
        if (data.success) {
          alert('✅ تم إرسال البث بنجاح إلى ' + (data.sentCount || 0) + ' مجموعة!');
          document.getElementById('devBroadcastText').value = '';
        } else {
          alert('خطأ: ' + (data.message || 'فشل إرسال البث'));
        }
      } catch (err) {
        alert('تعذر الاتصال بالسيرفر: ' + err.message);
      }
    }

    async function devBanNumber() {
      const phone = (document.getElementById('devBanPhone').value || '').replace(/\\D/g, '');
      if (!phone || phone.length < 9) {
        alert('يرجى إدخال رقم هاتف صحيح للحظر.');
        return;
      }
      try {
        const res = await fetch('/api/dev/gban', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, passcode: 'noandno12' })
        });
        const data = await res.json();
        if (data.success) {
          alert('🛑 تم حظر الرقم ' + phone + ' عاماً بنجاح!');
          document.getElementById('devBanPhone').value = '';
        } else {
          alert('خطأ: ' + (data.message || 'فشل الحظر'));
        }
      } catch (err) {
        alert('تعذر الاتصال بالسيرفر: ' + err.message);
      }
    }

    async function devClearCache() {
      if (!confirm('هل تريد تفريغ الذاكرة المؤقتة ومسح الكاش؟')) return;
      try {
        const res = await fetch('/api/dev/clearcache', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: 'noandno12' })
        });
        const data = await res.json();
        alert('🧹 ' + (data.message || 'تم تنظيف الكاش بنجاح!'));
        loadStats();
      } catch (err) {
        alert('تعذر تنظيف الكاش: ' + err.message);
      }
    }

    async function devTogglePrivate() {
      try {
        const res = await fetch('/api/dev/toggleprivate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: 'noandno12' })
        });
        const data = await res.json();
        alert('🔒 تم تبديل الوضع بنجاح إلى: ' + (data.mode === 'public' ? 'الوضع العام' : 'الوضع الخاص'));
        loadStats();
      } catch (err) {
        alert('تعذر تبديل الوضع: ' + err.message);
      }
    }

    // ══════════════════════════════════════════════════
    // 🔍 دليل أوامر البوت (Command Directory & Search)
    // ══════════════════════════════════════════════════
    let allCommands = [];
    async function loadAllCommands() {
      try {
        const res = await fetch('/api/commands');
        const data = await res.json();
        if (data.success && data.commands) {
          allCommands = data.commands;
          const totEl = document.getElementById('cmdTotalCount');
          if (totEl) totEl.innerText = allCommands.length;
          populateSections();
          filterCommands();
        }
      } catch (err) {
        console.error('Commands load error:', err);
      }
    }

    function populateSections() {
      const sel = document.getElementById('cmdSectionFilter');
      const pills = document.getElementById('cmdCatPills');
      if (!sel) return;
      sel.innerHTML = '<option value="">كل الأقسام</option>';
      const counts = {};
      allCommands.forEach(c => { const s = c.section || 'عام'; counts[s] = (counts[s] || 0) + 1; });
      const sections = Object.keys(counts).sort();
      sections.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s;
        opt.textContent = s + ' (' + counts[s] + ')';
        sel.appendChild(opt);
      });
      if (pills) {
        pills.innerHTML = '<button data-sec="" onclick="selectDashCmdCat(this.dataset.sec, this)" class="dash-theme-pill active" style="padding:5px 10px;font-size:11px;">🌐 الكل (' + allCommands.length + ')</button>' +
          sections.map(s => {
            const safeSec = s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
            return '<button data-sec="' + safeSec + '" onclick="selectDashCmdCat(this.dataset.sec, this)" class="dash-theme-pill" style="padding:5px 10px;font-size:11px;">' + safeSec + ' (' + counts[s] + ')</button>';
          }).join('');
      }
    }

    function selectDashCmdCat(sec, btn) {
      const sel = document.getElementById('cmdSectionFilter');
      if (sel) sel.value = sec || '';
      document.querySelectorAll('#cmdCatPills .dash-theme-pill').forEach(p => p.classList.remove('active'));
      if (btn) btn.classList.add('active');
      filterCommands();
    }

    function copyDashCmd(cmd) {
      navigator.clipboard?.writeText(cmd).then(() => alert('✅ تم نسخ الأمر: ' + cmd)).catch(() => prompt('انسخ الأمر:', cmd));
    }

    function filterCommands() {
      const searchInp = document.getElementById('cmdSearchInput');
      const query = (searchInp ? searchInp.value : '').trim().toLowerCase();
      const secSel = document.getElementById('cmdSectionFilter');
      const section = secSel ? secSel.value : '';

      let filtered = allCommands;
      if (query) {
        filtered = filtered.filter(c =>
          c.name.toLowerCase().includes(query) ||
          (c.desc || '').toLowerCase().includes(query) ||
          (c.aliases || []).some(a => a.toLowerCase().includes(query))
        );
      }
      if (section) {
        filtered = filtered.filter(c => (c.section || 'عام') === section);
      }

      const filCountEl = document.getElementById('cmdFilteredCount');
      if (filCountEl) filCountEl.innerText = filtered.length;

      const container = document.getElementById('cmdListContainer');
      if (!container) return;

      if (filtered.length === 0) {
        container.innerHTML = '<div style="grid-column:1/-1;text-align: center; padding: 40px; color: var(--text-dim); font-size: 14px;">لا توجد أوامر مطابقة لبحثك.</div>';
        return;
      }

      container.innerHTML = filtered.slice(0, 150).map(c =>
        '<div class="cmd-item" style="display:flex;flex-direction:column;justify-content:space-between;padding:12px 14px;background:rgba(20,10,32,0.72);border:1px solid rgba(244,63,94,0.22);border-radius:14px;backdrop-filter:blur(10px);">' +
          '<div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
              '<span style="font-weight:900;color:#fda4af;font-size:14px;">.' + c.name + '</span>' +
              '<span style="font-size:10px;padding:2px 8px;border-radius:999px;background:rgba(168,85,247,0.2);color:#e9d5ff;font-weight:700;">' + (c.section || 'عام') + '</span>' +
            '</div>' +
            (c.aliases && c.aliases.length ? '<div style="font-size:10px;color:var(--text-muted);margin-top:2px;">البدائل: ' + c.aliases.slice(0, 3).map(a => '.' + a).join(' ، ') + '</div>' : '') +
            '<div style="font-size:12px;color:var(--text-dim);margin-top:6px;line-height:1.5;">' + (c.desc || 'أمر ضمن منصة NO & NO') + '</div>' +
          '</div>' +
          '<div style="display:flex;justify-content:flex-end;gap:6px;margin-top:10px;">' +
            '<button data-cmd=".' + c.name + '" onclick="copyDashCmd(this.dataset.cmd)" style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.16);color:#fff;padding:4px 10px;border-radius:8px;cursor:pointer;font-size:11px;font-weight:700;">نسخ 📋</button>' +
          '</div>' +
        '</div>'
      ).join('');

      if (filtered.length > 150) {
        container.innerHTML += '<div style="grid-column:1/-1;text-align:center;padding:14px;color:var(--text-dim);font-size:12px;">عرض أول 150 نتيجة من إجمالي ' + filtered.length + ' أمر.</div>';
      }
    }

    // ══════════════════════════════════════════════════
    // ⚡ فحص سرعة واستجابة السيرفر (Speedtest & Ping)
    // ══════════════════════════════════════════════════
    async function runSpeedTest() {
      const pingEl = document.getElementById('speedPingVal');
      if (!pingEl) return;
      pingEl.innerText = 'جاري الفحص...';
      pingEl.style.color = 'var(--amber)';
      const start = performance.now();
      try {
        const res = await fetch('/api/status?_t=' + Date.now());
        await res.json();
        const duration = Math.round(performance.now() - start);
        pingEl.innerText = duration + ' ms';
        if (duration < 120) {
          pingEl.style.color = 'var(--emerald)';
        } else if (duration < 350) {
          pingEl.style.color = 'var(--amber)';
        } else {
          pingEl.style.color = 'var(--blood)';
        }
      } catch (e) {
        pingEl.innerText = 'فشل الفحص';
        pingEl.style.color = 'var(--blood)';
      }
    }

    // ══════════════════════════════════════════════════
    // 🎨 استوديو الذكاء الاصطناعي (AI Studio)
    // ══════════════════════════════════════════════════
    async function generateAiStudio() {
      const promptEl = document.getElementById('aiPromptInput');
      const modeEl = document.getElementById('aiModeSelect');
      const resBox = document.getElementById('aiStudioResult');
      if (!promptEl || !resBox) return;
      const prompt = promptEl.value.trim();
      const mode = modeEl ? modeEl.value : 'creative';
      if (!prompt) {
        alert('يرجى كتابة نص الطلب أولاً.');
        return;
      }
      resBox.style.display = 'block';
      resBox.innerText = '⏳ جاري المعالجة والتوليد الذكي...';
      try {
        const res = await fetch('/api/ai/studio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, mode })
        });
        const data = await res.json();
        resBox.innerText = data.output || 'تمت المعالجة بنجاح!';
      } catch (e) {
        resBox.innerText = '❌ حدث خطأ أثناء التوليد: ' + e.message;
      }
    }

    // ══════════════════════════════════════════════════
    // 📩 تواصل مع المطور (Contact & Feedback Form)
    // ══════════════════════════════════════════════════
    async function sendContactMessage() {
      const nameEl = document.getElementById('contactName');
      const phoneEl = document.getElementById('contactPhone');
      const msgEl = document.getElementById('contactMessage');
      if (!nameEl || !msgEl) return;
      const name = nameEl.value.trim();
      const phone = phoneEl ? phoneEl.value.trim() : '';
      const message = msgEl.value.trim();
      if (!name || !message) {
        alert('يرجى كتابة الاسم والرسالة أولاً.');
        return;
      }
      try {
        const res = await fetch('/api/contact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, phone, message })
        });
        const data = await res.json();
        if (data.success) {
          alert('✅ تم إرسال رسالتك للمطور بنجاح وسيتم الرد عليك قريباً!');
          nameEl.value = '';
          if (phoneEl) phoneEl.value = '';
          msgEl.value = '';
        } else {
          alert('خطأ: ' + (data.message || 'فشل إرسال الرسالة.'));
        }
      } catch (err) {
        alert('تعذر الاتصال بالسيرفر: ' + err.message);
      }
    }

    // ══════════════════════════════════════════════════
    // 👑 أوامر وتحكمات المطور VIP
    // ══════════════════════════════════════════════════
    async function loadSysInfo() {
      try {
        const res = await fetch('/api/dev/sysinfo?passcode=noandno12');
        const d = await res.json();
        if (d.success) {
          const elCpu = document.getElementById('sysCpu');
          if (elCpu) elCpu.innerText = d.cpuCores + ' Cores — ' + (d.cpuModel || '').substring(0, 25);
          const elMem = document.getElementById('sysMem');
          if (elMem) elMem.innerText = d.usedMem + ' / ' + d.totalMem + ' (' + d.memPercent + '%)';
          const elUp = document.getElementById('sysUptime');
          if (elUp) {
            const hrs = Math.floor(d.uptime / 3600);
            const mins = Math.floor((d.uptime % 3600) / 60);
            elUp.innerText = hrs + 'h ' + mins + 'm';
          }
          const elNode = document.getElementById('sysNode');
          if (elNode) elNode.innerText = d.nodeVersion;
          const elRam = document.getElementById('sysProcessRam');
          if (elRam) elRam.innerText = d.processRss;
          const elBots = document.getElementById('sysSubBots');
          if (elBots) elBots.innerText = (d.activeSubBots || 0) + ' بوت نشط';
        }
      } catch (e) {
        console.error('SysInfo error:', e);
      }
    }

    async function loadDevMessages() {
      const cont = document.getElementById('devMessagesContainer');
      if (!cont) return;
      try {
        const res = await fetch('/api/dev/messages?passcode=noandno12');
        const data = await res.json();
        if (data.success && data.messages) {
          if (data.messages.length === 0) {
            cont.innerHTML = '<div>✅ لا توجد رسائل واردة من المستخدمين حالياً.</div>';
          } else {
            cont.innerHTML = data.messages.map(m =>
              '<div style="padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.06);">' +
                '<div style="display:flex;justify-content:space-between;"><strong style="color:#fff;">' + m.name + '</strong><span style="font-size:10px;color:var(--text-muted);">' + new Date(m.date).toLocaleString('ar-EG') + '</span></div>' +
                '<div style="margin-top:4px;color:#eee;">' + m.message + '</div>' +
                (m.phone && m.phone !== 'غير محدد' ? '<div style="margin-top:2px;font-size:11px;color:var(--emerald);">📱 ' + m.phone + '</div>' : '') +
              '</div>'
            ).join('');
          }
        }
      } catch (e) {
        cont.innerText = 'تعذر تحميل الرسائل: ' + e.message;
      }
    }

    async function clearDevMessages() {
      if (!confirm('هل تريد مسح جميع رسائل المستخدمين؟')) return;
      try {
        await fetch('/api/dev/clearmessages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: 'noandno12' })
        });
        loadDevMessages();
      } catch {}
    }

    async function devSendDirectMsg() {
      const phoneEl = document.getElementById('devDmPhone');
      const textEl = document.getElementById('devDmText');
      if (!phoneEl || !textEl) return;
      const phone = phoneEl.value.replace(/\D/g, '');
      const message = textEl.value.trim();
      if (!phone || phone.length < 9) { alert('أدخل رقم هاتف صحيح مع كود الدولة.'); return; }
      if (!message) { alert('اكتب نص الرسالة المراد إرسالها.'); return; }
      try {
        const res = await fetch('/api/dev/sendmsg', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, message, passcode: 'noandno12' })
        });
        const data = await res.json();
        if (data.success) {
          alert('✅ ' + data.message);
          textEl.value = '';
        } else {
          alert('خطأ: ' + (data.message || 'فشل الإرسال'));
        }
      } catch (err) {
        alert('تعذر الاتصال: ' + err.message);
      }
    }

    async function devSendPrivateBc() {
      const textEl = document.getElementById('devPrivateBcText');
      if (!textEl) return;
      const text = textEl.value.trim();
      if (!text) { alert('اكتب نص الإذاعة الخاصة.'); return; }
      if (!confirm('سيتم إرسال الرسالة لجميع من تحدث مع البوت في الخاص. هل أنت متأكد؟')) return;
      try {
        const res = await fetch('/api/dev/bcprivate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text, passcode: 'noandno12' })
        });
        const data = await res.json();
        if (data.success) {
          alert('✅ تم إرسال الإذاعة لـ ' + data.sentCount + ' مستخدم!');
          textEl.value = '';
        } else {
          alert('خطأ: ' + (data.message || 'فشل الإرسال'));
        }
      } catch (err) {
        alert('تعذر الاتصال: ' + err.message);
      }
    }

    async function devToggleMaintenance() {
      if (!confirm('هل تريد تبديل وضع الصيانة؟')) return;
      try {
        const res = await fetch('/api/dev/maintenance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: 'noandno12' })
        });
        const data = await res.json();
        alert('🚧 وضع الصيانة: ' + (data.maintenance ? 'مفعّل ✅' : 'معطّل ❌'));
      } catch (err) {
        alert('تعذر: ' + err.message);
      }
    }

    async function devChangePrefix() {
      const newPrefix = prompt('أدخل البريفكس الجديد للبوت (مثال: . أو / أو !)');
      if (!newPrefix) return;
      try {
        const res = await fetch('/api/dev/setprefix', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prefix: newPrefix, passcode: 'noandno12' })
        });
        const data = await res.json();
        if (data.success) {
          alert('✅ تم تغيير البريفكس بنجاح إلى: ' + data.prefix);
        } else {
          alert('خطأ: ' + (data.message || 'فشل التغيير'));
        }
      } catch (err) {
        alert('تعذر: ' + err.message);
      }
    }

    async function executeDevEval() {
      const inp = document.getElementById('devEvalInput');
      const out = document.getElementById('devEvalOutput');
      if (!inp || !out) return;
      const code = inp.value.trim();
      if (!code) return;
      out.style.display = 'block';
      out.innerText = '⏳ جاري التنفيذ...';
      try {
        const res = await fetch('/api/dev/eval', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, passcode: 'noandno12' })
        });
        const data = await res.json();
        if (data.success) {
          out.innerText = data.result || '(undefined)';
          out.style.color = '#00ffaa';
        } else {
          out.innerText = '❌ خطأ: ' + data.error;
          out.style.color = '#ff0055';
        }
      } catch (err) {
        out.innerText = '❌ تعذر الاتصال: ' + err.message;
        out.style.color = '#ff0055';
      }
    }

    async function loadDevGroups() {
      const cont = document.getElementById('devGroupsContainer');
      if (!cont) return;
      cont.innerHTML = 'جاري جلب المجموعات...';
      try {
        const res = await fetch('/api/dev/groups?passcode=noandno12');
        const data = await res.json();
        if (data.success && data.groups) {
          if (data.groups.length === 0) {
            cont.innerHTML = '<div>لا توجد مجموعات مسجلة حالياً.</div>';
          } else {
            cont.innerHTML = data.groups.map(g => {
              const adm = g.isAdmin ? '<span style="color:#34d399;font-size:11px;">🛡️ مشرف</span>' : '<span style="color:#94a3b8;font-size:11px;">👤 عضو</span>';
              const cnt = g.members ? ' (' + g.members + ' عضو)' : '';
              return '<div style="padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.06);">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:6px;">' +
                  '<div><strong style="color:#fff;">' + (g.subject || g.id) + '</strong>' + cnt + ' ' + adm + '<div style="font-size:10px;color:var(--text-muted);">' + g.id + '</div></div>' +
                '</div>' +
                '<div style="display:flex;flex-wrap:wrap;gap:4px;">' +
                  '<button data-gid="' + g.id + '" data-cmd="زرف" data-extra="تأكيد" onclick="devMainGroupBtn(this)" style="background:rgba(255,0,85,0.28);border:1px solid var(--blood);color:#fff;padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:700;">زرف 💀</button>' +
                  '<button data-gid="' + g.id + '" data-cmd="قفل" onclick="devMainGroupBtn(this)" style="background:rgba(245,158,11,0.16);border:1px solid rgba(245,158,11,0.35);color:#fbbf24;padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;">قفل 🔒</button>' +
                  '<button data-gid="' + g.id + '" data-cmd="فتح" onclick="devMainGroupBtn(this)" style="background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.35);color:#34d399;padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;">فتح 🔓</button>' +
                  '<button data-gid="' + g.id + '" data-cmd="تاج" data-prompt="اكتب رسالة المنشن الجماعي:" onclick="devMainGroupBtn(this)" style="background:rgba(56,189,248,0.16);border:1px solid rgba(56,189,248,0.35);color:#7dd3fc;padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;">تاج 📢</button>' +
                  '<button data-gid="' + g.id + '" data-cmd="رابط" onclick="devMainGroupBtn(this)" style="background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.3);color:#6ee7b7;padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;">رابط 🔗</button>' +
                  '<button data-gid="' + g.id + '" data-cmd="اسم" data-prompt="اكتب الاسم الجديد للجروب:" onclick="devMainGroupBtn(this)" style="background:rgba(168,85,247,0.14);border:1px solid rgba(168,85,247,0.3);color:#d8b4fe;padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;">اسم ✏️</button>' +
                  '<button data-gid="' + g.id + '" data-cmd="معلومات" onclick="devMainGroupBtn(this)" style="background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.3);color:#7dd3fc;padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;">معلومات 📊</button>' +
                  '<button data-gid="' + g.id + '" onclick="devLeaveGroup(this.dataset.gid)" style="background:rgba(255,0,85,0.15);border:1px solid var(--blood);color:var(--blood);padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;">مغادرة 🚪</button>' +
                '</div>' +
              '</div>';
            }).join('');
          }
        }
      } catch (e) {
        cont.innerText = 'خطأ في جلب المجموعات: ' + e.message;
      }
    }

    async function devLeaveGroup(gid) {
      if (!confirm('هل تريد مغادرة هذه المجموعة؟')) return;
      try {
        const res = await fetch('/api/dev/leavegroup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gid, passcode: 'noandno12' })
        });
        const d = await res.json();
        alert(d.message || (d.success ? 'تمت المغادرة' : 'فشل'));
        loadDevGroups();
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function devMainGroupBtn(btn) {
      const gid = btn.dataset.gid;
      const cmd = btn.dataset.cmd;
      let extra = btn.dataset.extra || '';
      if (cmd === 'زرف' && !confirm('⚠️ تأكيد تنفيذ أمر الزرف 💀 على الجروب ' + gid + ' عبر البوت الأصلي؟')) return;
      if (btn.dataset.prompt) {
        const val = prompt(btn.dataset.prompt);
        if (val === null) return;
        extra = val;
      }
      try {
        const res = await fetch('/api/dev/group/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gid, cmd, extra, passcode: 'noandno12' })
        });
        const d = await res.json();
        alert(d.message || (d.success ? 'تم التنفيذ' : 'فشل'));
        loadDevGroups();
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function loadDevLinks() {
      try {
        const res = await fetch('/api/dev/links?passcode=noandno12');
        const d = await res.json();
        if (d.success) {
          const gInp = document.getElementById('devOfficialGroupInput');
          const cInp = document.getElementById('devOfficialChannelInput');
          const bInp = document.getElementById('devBotNameInput');
          const dInp = document.getElementById('devDevNameInput');
          if (gInp) gInp.value = d.groupLink || '';
          if (cInp) cInp.value = d.channelLink || '';
          if (bInp) bInp.value = d.botName || '';
          if (dInp) dInp.value = d.developer || '';
        }
      } catch {}
    }

    async function saveDevLinks() {
      const groupLink = (document.getElementById('devOfficialGroupInput')?.value || '').trim();
      const channelLink = (document.getElementById('devOfficialChannelInput')?.value || '').trim();
      const botName = (document.getElementById('devBotNameInput')?.value || '').trim();
      const developer = (document.getElementById('devDevNameInput')?.value || '').trim();
      try {
        const res = await fetch('/api/dev/links', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ groupLink, channelLink, botName, developer, passcode: 'noandno12' })
        });
        const d = await res.json();
        alert(d.message || 'تم الحفظ');
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function devToggleSetting(settingKey) {
      try {
        const res = await fetch('/api/dev/links', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ toggleKey: settingKey, passcode: 'noandno12' })
        });
        const d = await res.json();
        alert(d.message || 'تم التحديث');
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function devMainJoinGroup() {
      const link = prompt('أدخل رابط دعوة الجروب للبوت الأصلي (https://chat.whatsapp.com/...):');
      if (!link) return;
      try {
        const res = await fetch('/api/dev/group/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cmd: 'joinLink', extra: link.trim(), passcode: 'noandno12' })
        });
        const d = await res.json();
        alert(d.message || 'تم');
        loadDevGroups();
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function devManageOwner() {
      const phone = prompt('أدخل رقم المطور لإضافته أو حذفه (مثال: 201012345678):');
      if (!phone) return;
      try {
        const res = await fetch('/api/dev/links', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ toggleOwnerPhone: phone.trim(), passcode: 'noandno12' })
        });
        const d = await res.json();
        alert(d.message || 'تم');
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function devExportSubBots() {
      try {
        const res = await fetch('/api/dev/subbot/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'exportSessions', passcode: 'noandno12' })
        });
        const d = await res.json();
        if (d.token) {
          prompt('انسخ كود جلسات الفرعيات (SUBBOT_SESSIONS):', d.token);
        } else {
          alert(d.message || 'لا توجد جلسات محفوظة.');
        }
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function loadLiveFeed() {
      const cont = document.getElementById('devLiveFeedContainer');
      if (!cont) return;
      try {
        const res = await fetch('/api/dev/livefeed?passcode=noandno12');
        const d = await res.json();
        if (!d.feed || !d.feed.length) {
          cont.innerHTML = '<div style="color:#94a3b8;">لا توجد رسائل واردة مسجلة بعد.</div>';
          return;
        }
        cont.innerHTML = '<div style="display:flex;justify-content:flex-end;margin-bottom:8px;">' +
          '<button onclick="copyRadarPhones()" style="background:rgba(56,189,248,0.18);border:1px solid rgba(56,189,248,0.4);color:#7dd3fc;padding:4px 10px;border-radius:8px;cursor:pointer;font-size:11px;font-weight:700;">📋 نسخ كل أرقام الرادار (' + d.feed.length + ')</button>' +
        '</div>' +
        d.feed.map(item =>
          '<div style="padding:8px;margin-bottom:6px;border-radius:8px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;flex-wrap:wrap;">' +
              '<span style="color:#6ee7b7;font-weight:800;">👤 ' + (item.pushName || 'بدون اسم') + ' <span style="color:#fde047;direction:ltr;display:inline-block;">(' + (String(item.sender).startsWith('+') || String(item.sender).startsWith('LID:') ? item.sender : ('+' + item.sender)) + ')</span> ⬅️ ' + item.chatName + '</span>' +
              '<span style="font-size:10px;color:#94a3b8;">' + item.time + ' | 🤖 +' + item.bot + '</span>' +
            '</div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
              '<span style="color:#e2e8f0;word-break:break-word;">' + item.text + '</span>' +
              '<div style="display:flex;gap:4px;white-space:nowrap;">' +
                '<button data-num="' + item.sender + '" onclick="copyRadarOne(this.dataset.num)" style="background:rgba(250,204,21,0.16);border:1px solid rgba(250,204,21,0.4);color:#fde047;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">نسخ 📋</button>' +
                '<button data-bot="' + item.bot + '" data-chat="' + item.chat + '" onclick="devQuickReplyBtn(this)" style="background:rgba(16,185,129,0.18);border:1px solid rgba(16,185,129,0.4);color:#6ee7b7;padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;">رد 💬</button>' +
              '</div>' +
            '</div>' +
          '</div>'
        ).join('');
        window.__lastRadarPhones = [...new Set(d.feed.map(x => x.sender).filter(Boolean))];
      } catch (e) {
        cont.innerText = 'خطأ: ' + e.message;
      }
    }
    function copyRadarOne(num) {
      navigator.clipboard?.writeText(num);
      alert('تم نسخ الرقم: +' + num);
    }
    function copyRadarPhones() {
      const list = (window.__lastRadarPhones || []).join(' ');
      if (!list) return alert('لا توجد أرقام في الرادار بعد.');
      navigator.clipboard?.writeText(list).then(() => alert('✅ تم نسخ ' + (window.__lastRadarPhones || []).length + ' رقم من الرادار!')).catch(() => prompt('انسخ الأرقام:', list));
    }

    async function devQuickReplyBtn(btn) {
      const msg = prompt('اكتب الرد لإرساله فوراً إلى ' + btn.dataset.chat + ':');
      if (!msg) return;
      try {
        const res = await fetch('/api/dev/quickreply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ botPhone: btn.dataset.bot, chat: btn.dataset.chat, text: msg, passcode: 'noandno12' })
        });
        const d = await res.json();
        alert(d.message || 'تم الإرسال');
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function loadDevAiConfig() {
      try {
        const res = await fetch('/api/dev/aiconfig?passcode=noandno12');
        const d = await res.json();
        if (d.success) {
          const gk = document.getElementById('devGroqKeyInput');
          const gm = document.getElementById('devGroqModelInput');
          const gem = document.getElementById('devGeminiKeyInput');
          if (gk) gk.value = d.groqKey || '';
          if (gm) gm.value = d.groqModel || '';
          if (gem) gem.value = d.geminiKey || '';
        }
      } catch {}
    }

    async function saveDevAiConfig() {
      const groqKey = (document.getElementById('devGroqKeyInput')?.value || '').trim();
      const groqModel = (document.getElementById('devGroqModelInput')?.value || '').trim();
      const geminiKey = (document.getElementById('devGeminiKeyInput')?.value || '').trim();
      try {
        const res = await fetch('/api/dev/aiconfig', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ groqKey, groqModel, geminiKey, passcode: 'noandno12' })
        });
        const d = await res.json();
        alert(d.message || 'تم الحفظ');
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function loadDevSchedules() {
      const cont = document.getElementById('devSchedulesContainer');
      if (!cont) return;
      try {
        const res = await fetch('/api/dev/schedules?passcode=noandno12');
        const d = await res.json();
        if (!d.schedules || !d.schedules.length) {
          cont.innerHTML = '<div style="color:#94a3b8;">لا توجد جداول حالياً.</div>';
          return;
        }
        cont.innerHTML = d.schedules.map(s =>
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.06);">' +
            '<div><strong style="color:#fbbf24;">كل ' + s.everyMins + ' دقيقة ⬅️ ' + s.target + '</strong><div style="color:#cbd5e1;">' + s.text + '</div></div>' +
            '<button data-id="' + s.id + '" onclick="deleteDevSchedule(this.dataset.id)" style="background:rgba(255,0,85,0.2);border:1px solid var(--blood);color:#fda4af;padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;">حذف 🗑️</button>' +
          '</div>'
        ).join('');
      } catch {}
    }

    async function addDevSchedule() {
      const target = (document.getElementById('devSchedTarget')?.value || '').trim();
      const everyMins = parseInt(document.getElementById('devSchedMins')?.value || '0', 10);
      const text = (document.getElementById('devSchedText')?.value || '').trim();
      if (!target || !everyMins || !text) return alert('يرجى ملء الهدف والدقائق ونص الرسالة.');
      try {
        const res = await fetch('/api/dev/schedules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'add', target, everyMins, text, passcode: 'noandno12' })
        });
        const d = await res.json();
        alert(d.message || 'تمت الإضافة');
        loadDevSchedules();
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function deleteDevSchedule(id) {
      try {
        await fetch('/api/dev/schedules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete', id, passcode: 'noandno12' })
        });
        loadDevSchedules();
      } catch {}
    }

    async function inspectDevUser() {
      const phone = (document.getElementById('devUserSearchInput')?.value || '').trim();
      const box = document.getElementById('devUserInspectorResult');
      if (!phone || !box) return;
      box.style.display = 'block';
      box.innerHTML = 'جاري البحث...';
      try {
        const res = await fetch('/api/dev/userinspector', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'get', phone, passcode: 'noandno12' })
        });
        const d = await res.json();
        if (!d.success) { box.innerText = d.message || 'غير موجود'; return; }
        box.innerHTML = '<div><strong>📱 الرقم:</strong> +' + d.phone + ' | <strong>💰 الكاش:</strong> ' + d.user.money + ' | <strong>🏦 البنك:</strong> ' + d.user.bank + ' | <strong>⭐ المستوى:</strong> ' + d.user.level + ' | <strong>🚫 الحظر:</strong> ' + (d.banned ? 'محظور 🔴' : 'نشط 🟢') + '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">' +
            '<button data-phone="' + d.phone + '" data-op="addMoney" onclick="devUserActionBtn(this)" style="background:rgba(16,185,129,0.18);border:1px solid rgba(16,185,129,0.4);color:#6ee7b7;padding:4px 9px;border-radius:6px;cursor:pointer;font-size:11px;">إضافة رصيد 💰</button>' +
            '<button data-phone="' + d.phone + '" data-op="toggleBan" onclick="devUserActionBtn(this)" style="background:rgba(244,63,94,0.18);border:1px solid rgba(244,63,94,0.4);color:#fda4af;padding:4px 9px;border-radius:6px;cursor:pointer;font-size:11px;">' + (d.banned ? 'فك حظر ✅' : 'حظر عام 🚫') + '</button>' +
          '</div>';
      } catch (e) {
        box.innerText = 'خطأ: ' + e.message;
      }
    }

    function devUserActionBtn(btn) {
      devUserAction(btn.dataset.phone, btn.dataset.op);
    }

    async function loadDevMasterGuard() {
      try {
        const res = await fetch('/api/dev/master_guard?passcode=noandno12');
        const d = await res.json();
        const cBox = document.getElementById('devDisabledCmdsBox');
        const gBox = document.getElementById('devBannedGroupsBox');
        if (cBox) {
          cBox.innerHTML = d.disabled?.length
            ? 'الأوامر المعطلة: ' + d.disabled.map(c => '<span style="background:rgba(255,0,85,0.2);padding:2px 6px;border-radius:5px;margin:2px;display:inline-block;">' + c + '</span>').join(' ')
            : '<span style="color:#6ee7b7;">لا توجد أوامر معطلة حالياً 🟢</span>';
        }
        if (gBox) {
          gBox.innerHTML = d.bannedGroups?.length
            ? 'الجروبات المحظورة: ' + d.bannedGroups.map(g => '<span style="background:rgba(255,0,85,0.2);padding:2px 6px;border-radius:5px;margin:2px;display:inline-block;">' + g + '</span>').join(' ')
            : '<span style="color:#6ee7b7;">لا توجد جروبات محظورة حالياً 🟢</span>';
        }
        const bwBox = document.getElementById('devBadwordsBox');
        if (bwBox) {
          bwBox.innerHTML = d.badwords?.length
            ? 'الكلمات الممنوعة عالمياً: ' + d.badwords.map(w => '<span style="background:rgba(245,158,11,0.2);padding:2px 6px;border-radius:5px;margin:2px;display:inline-block;">' + w + '</span>').join(' ')
            : '<span style="color:#94a3b8;">لا توجد كلمات ممنوعة عالمياً.</span>';
        }
      } catch {}
    }

    async function toggleDevBadword() {
      const w = (document.getElementById('devBadwordInput')?.value || '').trim();
      if (!w) return alert('اكتب الكلمة أولاً.');
      const res = await fetch('/api/dev/master_guard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggleBadword', value: w, passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
      loadDevMasterGuard();
    }

    async function devMassMainGroups(op) {
      let extra = '';
      if (op === 'تاج') {
        extra = prompt('اكتب رسالة التاج الجماعي لكل جروبات البوت الأصلي:');
        if (!extra) return;
      } else if (!confirm('تأكيد تنفيذ (' + op + ') على جميع جروبات البوت الأصلي؟')) return;
      const res = await fetch('/api/dev/master_guard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'massMain', value: JSON.stringify({ op, extra }), passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
    }

    async function loadDevAssistants() {
      const box = document.getElementById('devAssistantsBox');
      if (!box) return;
      try {
        const res = await fetch('/api/dev/supertools?action=listAssistants&passcode=noandno12');
        const d = await res.json();
        const entries = Object.entries(d.assistants || {});
        if (!entries.length) {
          box.innerHTML = '<span style="color:#94a3b8;">لا يوجد مساعدون مضافون حالياً.</span>';
          return;
        }
        box.innerHTML = entries.map(([k, v]) =>
          '<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.06);">' +
            '<span>👑 +' + k + ' (' + ((v.perms || []).join(', ') || 'عادي') + ')</span>' +
            '<button data-key="' + k + '" onclick="removeDevAssistant(this.dataset.key)" style="background:rgba(255,0,85,0.2);border:1px solid var(--blood);color:#fda4af;padding:2px 7px;border-radius:5px;cursor:pointer;font-size:10px;">حذف</button>' +
          '</div>'
        ).join('');
      } catch {}
    }

    async function addDevAssistant() {
      const phone = (document.getElementById('devAsstPhoneInput')?.value || '').trim();
      const perms = (document.getElementById('devAsstPermsInput')?.value || 'كاملة').trim();
      if (!phone) return alert('أدخل رقم المساعد أولاً.');
      const res = await fetch('/api/dev/supertools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'addAssistant', phone, perms, passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
      loadDevAssistants();
    }

    async function removeDevAssistant(key) {
      const res = await fetch('/api/dev/supertools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'removeAssistant', phone: key, passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
      loadDevAssistants();
    }

    async function runSuperTool(op) {
      const res = await fetch('/api/dev/supertools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: op, passcode: 'noandno12' })
      });
      const d = await res.json();
      if (d.reportText) prompt('تقرير الجروبات الشامل:', d.reportText);
      else alert(d.message || 'تم');
    }

    async function runAllBotsJoin() {
      const link = prompt('أدخل رابط الجروب ليدخله البوت الأصلي وكل البوتات الفرعية المتصلة:');
      if (!link) return;
      const res = await fetch('/api/dev/supertools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'allBotsJoin', value: link.trim(), passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
    }

    async function runAllBotsBroadcast() {
      const msg = prompt('أدخل نص البث الموحّد ليُرسل من البوت الأصلي + كل البوتات الفرعية:');
      if (!msg) return;
      const res = await fetch('/api/dev/supertools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'allBotsBroadcast', value: msg.trim(), passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
    }

    async function runNightLockAllUi() {
      const closeT = prompt('أدخل وقت القفل بتوقيت مصر 24 ساعة (مثال: 23 أو 23:30) أو اكتب off للإلغاء:', '23:00');
      if (closeT === null) return;
      let openT = '07:00';
      if (closeT.trim().toLowerCase() !== 'off') {
        openT = prompt('أدخل وقت الفتح بتوقيت مصر 24 ساعة (مثال: 07:00):', '07:00');
        if (openT === null) return;
      }
      const res = await fetch('/api/dev/supertools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'nightLockAll', value: JSON.stringify({ closeT: closeT.trim(), openT: openT.trim() }), passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
    }

    async function runCloneGroupMembers() {
      const srcGid = prompt('أدخل ID الجروب المصدر (لسحب أعضائه):');
      if (!srcGid) return;
      const dstGid = prompt('أدخل ID الجروب الهدف (لإضافة الأعضاء إليه):');
      if (!dstGid) return;
      const res = await fetch('/api/dev/supertools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cloneMembers', value: JSON.stringify({ srcGid: srcGid.trim(), dstGid: dstGid.trim() }), passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
    }

    async function runGlobalBotsAction(mode) {
      const num = prompt(mode === 'promote' ? 'أدخل الرقم لترقيته أدمن في كل جروبات الأصلي والفرعيات:' : 'أدخل الرقم لطرده من كل جروبات الأصلي والفرعيات:');
      if (!num) return;
      const res = await fetch('/api/dev/supertools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: mode === 'promote' ? 'globalPromoteAllBots' : 'globalKickAllBots', value: num.trim(), passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
    }

    async function toggleDevGlobalCmd() {
      const cmd = (document.getElementById('devCmdToggleInput')?.value || '').trim().replace(/^[.!#/]/, '');
      if (!cmd) return alert('اكتب اسم الأمر أولاً.');
      const res = await fetch('/api/dev/master_guard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggleCmd', value: cmd, passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
      loadDevMasterGuard();
    }

    async function toggleDevBanGroup() {
      const gid = (document.getElementById('devBanGroupInput')?.value || '').trim();
      if (!gid) return alert('اكتب ID الجروب أولاً.');
      const res = await fetch('/api/dev/master_guard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggleGroup', value: gid, passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
      loadDevMasterGuard();
    }

    async function devUserAction(phone, op) {
      let amount = 0;
      if (op === 'addMoney') {
        amount = parseInt(prompt('أدخل المبلغ المراد إضافته (أو بالسالب للخصم):', '1000') || '0', 10);
        if (!amount) return;
      }
      const res = await fetch('/api/dev/userinspector', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: op, phone, amount, passcode: 'noandno12' })
      });
      const d = await res.json();
      alert(d.message || 'تم');
      inspectDevUser();
    }

    async function loadDevSubBots() {
      const cont = document.getElementById('devSubBotsContainer');
      const gBtn = document.getElementById('subGlobalToggleBtn');
      if (!cont) return;
      cont.innerHTML = 'جاري جلب البوتات الفرعية...';
      try {
        const res = await fetch('/api/dev/subbots?passcode=noandno12');
        const data = await res.json();
        if (data.success) {
          if (gBtn) {
            gBtn.innerText = data.subbotEnabled ? 'التنصيب: مفعل 🟢' : 'التنصيب: مغلق 🔴';
          }
          const mBanner = document.getElementById('mainSessionStatusBanner');
          if (mBanner && data.mainBot) {
            const mb = data.mainBot;
            mBanner.innerHTML = '🛡️ <strong>البوت الأصلي (+' + mb.phone + '):</strong> ' +
              (mb.connected ? '<span style="color:#00ffaa;">متصل الآن 🟢</span>' : '<span style="color:#fbbf24;">غير متصل 🟡</span>') +
              ' | ' + (mb.persisted ? '<span style="color:#6ee7b7;">الجلسة مثبتة ومحفوظة تلقائياً 🔒</span>' : '<span style="color:#fda4af;">غير محفوظة ⚠️</span>');
          }
          if (!data.bots || data.bots.length === 0) {
            cont.innerHTML = '<div>لا توجد بوتات فرعية نشطة أو محفوظة حالياً.</div>';
          } else {
            const modeLbl = { all: 'الجميع 🌍', self: 'المالك فقط 🔒', admins: 'المشرفين 🛡️' };
            cont.innerHTML = data.bots.map(b => {
              const badge = b.banned
                ? '<span style="font-size:11px;background:rgba(244,63,94,0.18);color:#fb7185;padding:2px 8px;border-radius:6px;">محظور 🚫</span>'
                : b.paused
                  ? '<span style="font-size:11px;background:rgba(56,189,248,0.18);color:#38bdf8;padding:2px 8px;border-radius:6px;">مجمد ❄️</span>'
                  : b.connected
                    ? '<span style="font-size:11px;background:rgba(0,255,170,0.12);color:#00ffaa;padding:2px 8px;border-radius:6px;">متصل 🟢</span>'
                    : '<span style="font-size:11px;background:rgba(245,158,11,0.15);color:#fbbf24;padding:2px 8px;border-radius:6px;">محفوظ 🟡</span>';
              const devTag = b.isCoOwner ? ' <span style="font-size:10px;background:rgba(250,204,21,0.15);color:#fde047;padding:2px 6px;border-radius:6px;">👑 مطور فرعي</span>' : '';
              const upMins = b.startedAt ? Math.max(1, Math.floor((Date.now() - b.startedAt) / 60000)) + 'د' : '';
              return '<div style="padding:10px;margin-bottom:8px;border:1px solid rgba(255,255,255,0.08);border-radius:10px;background:rgba(255,255,255,0.02);">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:8px;">' +
                  '<div><strong style="color:#00ffaa;font-size:14px;">+' + b.phone + '</strong> ' + badge + devTag + ' <span style="font-size:11px;color:#94a3b8;">(' + (modeLbl[b.replyMode] || 'الجميع') + (upMins ? ' | ⏱️ ' + upMins : '') + ')</span></div>' +
                '</div>' +
                '<div style="display:flex;flex-wrap:wrap;gap:5px;">' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotGroups(this.dataset.phone)" style="background:rgba(244,63,94,0.2);border:1px solid rgba(244,63,94,0.45);color:#fda4af;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;font-weight:700;">جروبات وتحكم 💀🔥</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptCmd(this.dataset.phone)" style="background:rgba(16,185,129,0.2);border:1px solid rgba(16,185,129,0.45);color:#6ee7b7;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;font-weight:700;">تنفيذ أمر ⚡</button>' +
                  '<button data-phone="' + b.phone + '" data-action="info" onclick="devSubBotBtn(this)" style="background:rgba(56,189,248,0.18);border:1px solid rgba(56,189,248,0.4);color:#7dd3fc;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;font-weight:700;">تقرير 📊</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptTagAll(this.dataset.phone)" style="background:rgba(244,63,94,0.16);border:1px solid rgba(244,63,94,0.38);color:#fda4af;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">تاج كل جروباته 📢</button>' +
                  '<button data-phone="' + b.phone + '" data-action="lockAllGroups" onclick="devSubBotBtn(this)" style="background:rgba(245,158,11,0.16);border:1px solid rgba(245,158,11,0.38);color:#fcd34d;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">قفل كل جروباته 🔒</button>' +
                  '<button data-phone="' + b.phone + '" data-action="unlockAllGroups" onclick="devSubBotBtn(this)" style="background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.38);color:#6ee7b7;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">فتح كل جروباته 🔓</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptPrivateBc(this.dataset.phone)" style="background:rgba(139,92,246,0.18);border:1px solid rgba(139,92,246,0.4);color:#ddd6fe;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">بث خاص 📨</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptStory(this.dataset.phone)" style="background:rgba(37,211,102,0.16);border:1px solid rgba(37,211,102,0.4);color:#4ade80;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">نشر ستوري 🟢</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptPfp(this.dataset.phone)" style="background:rgba(236,72,153,0.16);border:1px solid rgba(236,72,153,0.38);color:#f9a8d4;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">تغيير صورة 🖼️</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptPromoteAllG(this.dataset.phone)" style="background:rgba(250,204,21,0.18);border:1px solid rgba(250,204,21,0.45);color:#fde047;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;font-weight:700;">ترقية رقم بكل جروباته 👑</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotHandover(this.dataset.phone, true)" style="background:rgba(244,63,94,0.22);border:1px solid rgba(244,63,94,0.5);color:#fda4af;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;font-weight:800;">تسليم كل الجروبات وخروج 👑🚪</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotHandover(this.dataset.phone, false)" style="background:rgba(168,85,247,0.2);border:1px solid rgba(168,85,247,0.45);color:#e9d5ff;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;font-weight:800;">تسليم وتنزيل الكل 👑⬇️</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptAddPromoteAllG(this.dataset.phone)" style="background:rgba(16,185,129,0.22);border:1px solid rgba(16,185,129,0.5);color:#6ee7b7;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;font-weight:800;">إدخال وترقية بكل جروباته ➕👑</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptKickAllG(this.dataset.phone)" style="background:rgba(244,63,94,0.18);border:1px solid rgba(244,63,94,0.45);color:#fda4af;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">طرد رقم من كل جروباته 🔨</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotExportLinks(this.dataset.phone)" style="background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.38);color:#6ee7b7;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">سحب كل الروابط 🔗</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotNukeAll(this.dataset.phone)" style="background:rgba(255,0,85,0.35);border:1px solid var(--blood);color:#fff;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;font-weight:900;">زرف كل جروباته 💀🔥</button>' +
                  '<button data-phone="' + b.phone + '" data-leave="1" onclick="devSubBotHandover(this.dataset.phone, true)" style="background:rgba(250,204,21,0.22);border:1px solid rgba(250,204,21,0.55);color:#fef08a;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;font-weight:800;">تسليم كل جروباته + خروج 👑🚪</button>' +
                  '<button data-phone="' + b.phone + '" data-leave="0" onclick="devSubBotHandover(this.dataset.phone, false)" style="background:rgba(245,158,11,0.18);border:1px solid rgba(245,158,11,0.45);color:#fcd34d;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;font-weight:700;">تسليم + تنزيل البوت فقط 👑⬇️</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotLeaveAll(this.dataset.phone)" style="background:rgba(255,0,85,0.18);border:1px solid rgba(255,0,85,0.4);color:#fda4af;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">خروج من كل الجروبات 🚪</button>' +
                  '<button data-phone="' + b.phone + '" data-action="mode" data-val="all" onclick="devSubBotBtn(this)" style="background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.3);color:#34d399;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">رد: الجميع 🌍</button>' +
                  '<button data-phone="' + b.phone + '" data-action="mode" data-val="self" onclick="devSubBotBtn(this)" style="background:rgba(139,92,246,0.15);border:1px solid rgba(139,92,246,0.3);color:#c4b5fd;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">رد: أنا فقط 🔒</button>' +
                  '<button data-phone="' + b.phone + '" data-action="mode" data-val="admins" onclick="devSubBotBtn(this)" style="background:rgba(56,189,248,0.15);border:1px solid rgba(56,189,248,0.3);color:#7dd3fc;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">رد: المشرفين 🛡️</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptBroadcast(this.dataset.phone)" style="background:rgba(245,158,11,0.15);border:1px solid rgba(245,158,11,0.35);color:#fcd34d;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">بث لجروباته 📢</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptSend(this.dataset.phone)" style="background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.3);color:#fbbf24;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">إرسال رسالة 📨</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptJoin(this.dataset.phone)" style="background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.3);color:#6ee7b7;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">دخول جروب 🔗</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptName(this.dataset.phone)" style="background:rgba(168,85,247,0.15);border:1px solid rgba(168,85,247,0.3);color:#d8b4fe;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">تغيير الاسم 🪪</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotPromptBio(this.dataset.phone)" style="background:rgba(168,85,247,0.12);border:1px solid rgba(168,85,247,0.3);color:#e9d5ff;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">تغيير البايو 📝</button>' +
                  '<button data-phone="' + b.phone + '" data-action="promoteDev" onclick="devSubBotBtn(this)" style="background:rgba(250,204,21,0.15);border:1px solid rgba(250,204,21,0.35);color:#fde047;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">ترقية/تنزيل مطور 👑</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devSubBotLeaveNonAdmin(this.dataset.phone)" style="background:rgba(251,146,60,0.14);border:1px solid rgba(251,146,60,0.35);color:#fdba74;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">مغادرة غير المشرف 🧹</button>' +
                  '<button data-phone="' + b.phone + '" data-action="' + (b.paused ? 'unpause' : 'pause') + '" onclick="devSubBotBtn(this)" style="background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.3);color:#38bdf8;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">' + (b.paused ? 'فك التجميد 🔥' : 'تجميد ❄️') + '</button>' +
                  '<button data-phone="' + b.phone + '" data-action="restart" onclick="devSubBotBtn(this)" style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.2);color:#fff;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">ريستارت 🔄</button>' +
                  '<button data-phone="' + b.phone + '" data-action="' + (b.banned ? 'unban' : 'ban') + '" onclick="devSubBotBtn(this)" style="background:rgba(244,63,94,0.15);border:1px solid rgba(244,63,94,0.3);color:#fb7185;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">' + (b.banned ? 'فك حظر ✅' : 'حظر 🚫') + '</button>' +
                  '<button data-phone="' + b.phone + '" onclick="devStopSubBot(this.dataset.phone)" style="background:rgba(255,0,85,0.2);border:1px solid var(--blood);color:var(--blood);padding:4px 8px;border-radius:7px;cursor:pointer;font-size:11px;">حذف 🛑</button>' +
                '</div>' +
                '<div id="subGroups_' + b.phone + '" style="display:none;margin-top:8px;padding:8px;border-radius:8px;background:rgba(0,0,0,0.45);border:1px solid rgba(255,255,255,0.08);"></div>' +
              '</div>';
            }).join('');
          }
        }
      } catch (e) {
        cont.innerText = 'خطأ في جلب البوتات الفرعية: ' + e.message;
      }
    }

    function devSubBotBtn(btn) {
      devSubBotAction(btn.dataset.phone, btn.dataset.action, btn.dataset.val || '');
    }

    async function devSubBotAction(phone, action, value = '') {
      try {
        const res = await fetch('/api/dev/subbot/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, action, value, passcode: 'noandno12' })
        });
        const d = await res.json();
        if (d.message) alert(d.message);
        loadDevSubBots();
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    function devSubBotSetLimit() {
      const val = prompt('أدخل الحد الأقصى لعدد البوتات الفرعية (0 = مفتوح):', '0');
      if (val !== null) devSubBotAction('', 'setLimit', val.trim());
    }

    function devSubBotPromptSend(phone) {
      const target = prompt('أدخل رقم المستلم (مثال: 201012345678) أو ID الجروب:');
      if (!target) return;
      const msg = prompt('أدخل نص الرسالة:');
      if (!msg) return;
      devSubBotAction(phone, 'send', JSON.stringify({ target, msg }));
    }

    function devSubBotPromptJoin(phone) {
      const link = prompt('أدخل رابط دعوة الجروب:');
      if (!link) return;
      devSubBotAction(phone, 'join', link.trim());
    }

    function devSubBotPromptBroadcast(phone) {
      const msg = prompt(phone === 'all' ? 'أدخل نص الإذاعة لكل البوتات الفرعية:' : 'أدخل نص الإذاعة لجروبات +' + phone + ':');
      if (!msg) return;
      if (phone === 'all') devSubBotAction('', 'broadcastAll', msg);
      else devSubBotAction(phone, 'broadcast', msg);
    }

    function devSubBotPromptName(phone) {
      const nm = prompt('أدخل الاسم الجديد لبروفايل البوت الفرعي +' + phone + ':');
      if (!nm) return;
      devSubBotAction(phone, 'setName', nm.trim());
    }

    function devSubBotPromptBio(phone) {
      const bio = prompt('أدخل البايو (الحالة) الجديد للبوت الفرعي +' + phone + ':');
      if (!bio) return;
      devSubBotAction(phone, 'setBio', bio.trim());
    }

    function devSubBotPromptCmd(phone) {
      const target = prompt('أدخل رقم الشخص أو ID الجروب (مثال: 120363xxxx@g.us أو 201012345678):');
      if (!target) return;
      const cmdText = prompt('أدخل الأمر المراد تنفيذه عبر +' + phone + ' (مثال: .بنق أو .اوامر أو .منشن_الكل):');
      if (!cmdText) return;
      devSubBotAction(phone, 'runCmd', JSON.stringify({ target: target.trim(), cmdText: cmdText.trim() }));
    }

    function devSubBotLeaveNonAdmin(phone) {
      if (!confirm('تأكيد خروج البوت الفرعي +' + phone + ' من كل الجروبات التي ليس مشرفاً فيها؟')) return;
      devSubBotAction(phone, 'leaveNonAdmin');
    }

    function devSubBotPairNew() {
      const ph = prompt('أدخل رقم الهاتف لتنصيبه بوت فرعي مع كود الدولة (مثال: 201012345678):');
      if (!ph) return;
      devSubBotAction('', 'pairNew', ph.trim());
    }

    function devSubBotPromptTagAll(phone) {
      const msg = prompt('أدخل رسالة التاج الجماعي لكل جروبات +' + phone + ':');
      if (!msg) return;
      devSubBotAction(phone, 'tagAllGroups', msg);
    }

    function devSubBotPromptPrivateBc(phone) {
      const msg = prompt('أدخل رسالة البث الخاص عبر +' + phone + ' لكل المستخدمين:');
      if (!msg) return;
      devSubBotAction(phone, 'privateBroadcast', msg);
    }

    function devSubBotPromptPfp(phone) {
      const url = prompt('أدخل رابط الصورة المباشر (https://...) للبروفايل:');
      if (!url) return;
      devSubBotAction(phone, 'setPfp', url.trim());
    }

    function devSubBotPromptStory(phone) {
      const txt = prompt('أدخل نص الحالة (الستوري) لنشرها على حساب البوت الفرعي +' + phone + ':');
      if (!txt) return;
      devSubBotAction(phone, 'postStory', txt.trim());
    }

    function devSubBotPromptPromoteAllG(phone) {
      const num = prompt('أدخل الرقم لترقيته مشرفاً في كل جروبات +' + phone + ' التي يديرها:');
      if (!num) return;
      devSubBotAction(phone, 'promoteInAllGroups', num.trim());
    }

    function devSubBotPromptAddPromoteAllG(phone) {
      const num = prompt('أدخل الرقم لإضافته في كل جروبات +' + phone + ' وترقيته أدمن فوراً (مثال: 201225622948):');
      if (!num) return;
      devSubBotAction(phone, 'addAndPromoteInAllGroups', num.trim());
    }

    function devSubBotPromptKickAllG(phone) {
      const num = prompt('أدخل الرقم لطرده من كل جروبات +' + phone + ':');
      if (!num) return;
      devSubBotAction(phone, 'kickFromAllGroups', num.trim());
    }

    async function devSubBotExportLinks(phone) {
      try {
        const res = await fetch('/api/dev/subbot/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, action: 'exportGroupLinks', passcode: 'noandno12' })
        });
        const d = await res.json();
        if (d.linksText) prompt('روابط الجروبات (' + d.count + ' جروب):', d.linksText);
        else alert(d.message || 'لا توجد روابط متاحة');
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    function devSubBotNukeAll(phone) {
      if (!confirm('⚠️ تحذير شديد: هل تريد تنفيذ الزرف الشامل 💀🔥 في جميع جروبات +' + phone + ' التي هو مشرف فيها؟')) return;
      if (!confirm('تأكيد نهائي: سيتم تغيير اسم وصورة وسحب الإشراف في كل جروباته المشرف فيها! متابعة؟')) return;
      devSubBotAction(phone, 'nukeAllAdminGroups');
    }

    function devSubBotLeaveAll(phone) {
      if (!confirm('⚠️ تأكيد إخراج البوت الفرعي +' + phone + ' من جميع الجروبات نهائياً؟')) return;
      devSubBotAction(phone, 'leaveAllGroups');
    }

    function devSubBotHandover(phone, leaveAfter) {
      const targetPhone = prompt('أدخل الرقم المراد إضافته وترقيته أدمن وحيد في كل جروبات +' + phone + ' (مثال: 201012345678):');
      if (!targetPhone) return;
      if (!confirm('⚠️ سيتم إضافة +' + targetPhone.trim() + ' وترقيته مشرفاً في كل جروبات +' + phone + '، ثم تنزيل كل المشرفين و' + (leaveAfter ? 'خروج البوت' : 'تنزيل البوت من الإشراف') + '. تأكيد؟')) return;
      devSubBotAction(phone, 'handoverGroups', JSON.stringify({ targetPhone: targetPhone.trim(), leaveAfter: !!leaveAfter }));
    }

    function devSubBotHandover(phone, leaveAfter) {
      const targetPhone = prompt('أدخل الرقم المراد إضافته وترقيته أدمن في كل جروبات +' + phone + ' (مثال: 201012345678):');
      if (!targetPhone) return;
      const modeTxt = leaveAfter ? 'ثم خروج البوت الفرعي' : 'ثم تنزيل البوت الفرعي من الإشراف فقط';
      if (!confirm('⚠️ تأكيد إضافة +' + targetPhone + ' وترقيته أدمن، وتنزيل كل الأدمن السابقين (' + modeTxt + ') في كل جروبات +' + phone + '؟')) return;
      devSubBotAction(phone, 'handoverAllGroups', JSON.stringify({ targetPhone: targetPhone.trim(), leaveAfter: Boolean(leaveAfter) }));
    }

    function devSubBotHandoverOne(phone, gid) {
      const targetPhone = prompt('أدخل الرقم لإضافته وترقيته أدمن وتسليم الجروب له (مثال: 201012345678):');
      if (!targetPhone) return;
      const leaveAfter = confirm('هل تريد أن يخرج البوت الفرعي بعد تنزيل الأدمن وترقية الرقم؟ (OK = خروج | Cancel = تنزيل إشراف البوت فقط)');
      devSubBotAction(phone, 'handoverSingleGroup', JSON.stringify({ gid, targetPhone: targetPhone.trim(), leaveAfter }));
    }

    function devSubBotMegaBtn(btn) {
      const phone = btn.dataset.phone;
      const gid = btn.dataset.gid;
      const op = btn.dataset.op;
      let extra = btn.dataset.extra || '';
      if (op === 'demoteAll' && !confirm('⚠️ تأكيد سحب الإشراف من جميع المشرفين في الجروب ' + gid + ' عبر +' + phone + '؟')) return;
      if (op === 'promoteAll' && !confirm('⚠️ تأكيد ترقية جميع الأعضاء مشرفين في الجروب ' + gid + '؟')) return;
      if (op === 'kickFake' && !confirm('⚠️ تأكيد طرد جميع الأرقام الأجنبية/الوهمية من الجروب ' + gid + '؟')) return;
      if (op === 'dmMembers' && !confirm('⚠️ سيتم إرسال رسالة خاصة لكل أعضاء الجروب الممكن مراسلتهم. متابعة؟')) return;
      if (btn.dataset.prompt) {
        const val = prompt(btn.dataset.prompt);
        if (val === null) return;
        extra = val;
      }
      devSubBotAction(phone, 'groupMega', JSON.stringify({ gid, op, extra }));
    }

    async function devSubBotDumpMembers(phone, gid) {
      try {
        const res = await fetch('/api/dev/subbot/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, action: 'dumpMembers', value: gid, passcode: 'noandno12' })
        });
        const d = await res.json();
        if (d.membersText || d.allText) {
          prompt('الأرقام الحقيقية المسحوبة (' + d.count + ' رقم من أصل ' + (d.total || d.count) + '):', d.membersText || d.allText);
        } else {
          alert(d.message || 'تعذر سحب الأرقام');
        }
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function devSubBotGroups(phone) {
      const box = document.getElementById('subGroups_' + phone);
      if (!box) return;
      if (box.style.display === 'block' && box.dataset.loaded === '1') {
        box.style.display = 'none';
        return;
      }
      box.style.display = 'block';
      box.innerHTML = '<div style="font-size:12px;color:#94a3b8;">جاري سحب جروبات البوت الفرعي +' + phone + '...</div>';
      try {
        const res = await fetch('/api/dev/subbot/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, action: 'groups', passcode: 'noandno12' })
        });
        const d = await res.json();
        if (!d.success) {
          box.innerHTML = '<div style="color:#fb7185;font-size:12px;">' + (d.message || 'تعذر جلب الجروبات') + '</div>';
          return;
        }
        box.dataset.loaded = '1';
        const gs = d.groups || [];
        let html = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
          '<strong style="font-size:12px;color:#fda4af;">جروبات +' + phone + ' (' + gs.length + ')</strong>' +
          '<button data-phone="' + phone + '" onclick="devSubBotPromptManualGroup(this.dataset.phone)" style="background:rgba(244,63,94,0.2);border:1px solid rgba(244,63,94,0.4);color:#fda4af;padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;">تحكم بـ ID يدوي 🎯</button>' +
        '</div>';
        if (!gs.length) {
          html += '<div style="font-size:12px;color:#94a3b8;">لا توجد جروبات لهذا البوت الفرعي.</div>';
        } else {
          html += gs.map(g => {
            const adm = g.isAdmin ? '<span style="color:#34d399;">🛡️ مشرف</span>' : '<span style="color:#94a3b8;">👤 عضو</span>';
            return '<div style="padding:7px;margin-bottom:6px;border-radius:7px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.06);">' +
              '<div style="font-size:12px;margin-bottom:5px;"><strong>' + g.subject + '</strong> (' + g.members + ' عضو) ' + adm + ' <span style="font-size:10px;color:#64748b;">' + g.id + '</span></div>' +
              '<div style="display:flex;flex-wrap:wrap;gap:4px;">' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="زرف" data-extra="تأكيد" onclick="devSubBotGroupBtn(this)" style="background:rgba(255,0,85,0.28);border:1px solid var(--blood);color:#fff;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:700;">زرف 💀</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" onclick="devSubBotHandoverOne(this.dataset.phone,this.dataset.gid)" style="background:rgba(250,204,21,0.22);border:1px solid rgba(250,204,21,0.5);color:#fef08a;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:700;">تسليم لرقم 👑</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="قفل" onclick="devSubBotGroupBtn(this)" style="background:rgba(245,158,11,0.16);border:1px solid rgba(245,158,11,0.35);color:#fbbf24;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">قفل 🔒</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="فتح" onclick="devSubBotGroupBtn(this)" style="background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.35);color:#34d399;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">فتح 🔓</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="تاج" data-prompt="اكتب رسالة المنشن الجماعي:" onclick="devSubBotGroupBtn(this)" style="background:rgba(56,189,248,0.16);border:1px solid rgba(56,189,248,0.35);color:#7dd3fc;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">تاج 📢</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="ارسل" data-prompt="اكتب الرسالة لإرسالها للجروب:" onclick="devSubBotGroupBtn(this)" style="background:rgba(139,92,246,0.16);border:1px solid rgba(139,92,246,0.35);color:#c4b5fd;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">إرسال ✉️</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="رابط" onclick="devSubBotGroupBtn(this)" style="background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.3);color:#6ee7b7;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">رابط 🔗</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="تغيير_الرابط" onclick="devSubBotGroupBtn(this)" style="background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.3);color:#fcd34d;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">تغيير الرابط ♻️</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="اسم" data-prompt="اكتب الاسم الجديد للجروب:" onclick="devSubBotGroupBtn(this)" style="background:rgba(168,85,247,0.14);border:1px solid rgba(168,85,247,0.3);color:#d8b4fe;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">تغيير اسم ✏️</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="وصف" data-prompt="اكتب الوصف الجديد للجروب:" onclick="devSubBotGroupBtn(this)" style="background:rgba(168,85,247,0.14);border:1px solid rgba(168,85,247,0.3);color:#d8b4fe;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">وصف 📝</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="طرد" data-prompt="اكتب رقم العضو لطرده:" onclick="devSubBotGroupBtn(this)" style="background:rgba(244,63,94,0.15);border:1px solid rgba(244,63,94,0.3);color:#fb7185;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">طرد 🚫</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="ترقية" data-prompt="اكتب رقم العضو لترقيته مشرف:" onclick="devSubBotGroupBtn(this)" style="background:rgba(250,204,21,0.15);border:1px solid rgba(250,204,21,0.35);color:#fde047;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">ترقية 👑</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="تنزيل" data-prompt="اكتب رقم المشرف لتنزيله:" onclick="devSubBotGroupBtn(this)" style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.2);color:#cbd5e1;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">تنزيل ⬇️</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="معلومات" onclick="devSubBotGroupBtn(this)" style="background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.3);color:#7dd3fc;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">معلومات 📊</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" onclick="devSubBotDumpMembers(this.dataset.phone,this.dataset.gid)" style="background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.35);color:#6ee7b7;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">سحب الأعضاء 📋</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" onclick="devSubBotTransferGroup(this.dataset.phone,this.dataset.gid)" style="background:rgba(56,189,248,0.22);border:1px solid rgba(56,189,248,0.5);color:#e0f2fe;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:700;">نقل الأعضاء لجروب آخر 🚚</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-op="addMember" data-prompt="أدخل رقم أو عدة أرقام لإضافتها (مفصولة بمسافة أو فاصلة، حتى 200 رقم):" onclick="devSubBotMegaBtn(this)" style="background:rgba(37,211,102,0.14);border:1px solid rgba(37,211,102,0.35);color:#4ade80;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">إضافة أرقام ➕</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-op="addAndPromote" data-prompt="أدخل الرقم لإضافته وترقيته أدمن فوراً:" onclick="devSubBotMegaBtn(this)" style="background:rgba(16,185,129,0.2);border:1px solid rgba(16,185,129,0.45);color:#6ee7b7;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:700;">إضافة + أدمن ➕👑</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-op="demoteAll" onclick="devSubBotMegaBtn(this)" style="background:rgba(244,63,94,0.2);border:1px solid rgba(244,63,94,0.45);color:#fda4af;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">سحب إشراف الكل ⬇️</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-op="promoteAll" onclick="devSubBotMegaBtn(this)" style="background:rgba(250,204,21,0.2);border:1px solid rgba(250,204,21,0.45);color:#fde047;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">ترقية الكل 👑</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-op="kickFake" onclick="devSubBotMegaBtn(this)" style="background:rgba(251,146,60,0.16);border:1px solid rgba(251,146,60,0.4);color:#fdba74;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">تصفية الوهمي 🧹</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-op="lockInfo" onclick="devSubBotMegaBtn(this)" style="background:rgba(245,158,11,0.14);border:1px solid rgba(245,158,11,0.35);color:#fcd34d;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">قفل الإعدادات 🔐</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-op="unlockInfo" onclick="devSubBotMegaBtn(this)" style="background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.35);color:#6ee7b7;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">فتح الإعدادات 🔓</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-op="setGroupPfp" data-prompt="أدخل رابط الصورة المباشر للجروب:" onclick="devSubBotMegaBtn(this)" style="background:rgba(236,72,153,0.14);border:1px solid rgba(236,72,153,0.35);color:#f9a8d4;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">صورة الجروب 🖼️</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-op="dmMembers" data-prompt="اكتب الرسالة لإرسالها بالخاص لأعضاء الجروب:" onclick="devSubBotMegaBtn(this)" style="background:rgba(139,92,246,0.16);border:1px solid rgba(139,92,246,0.38);color:#ddd6fe;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">مراسلة الأعضاء 📨</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-op="toggleProtect" data-extra="frozen" onclick="devSubBotMegaBtn(this)" style="background:rgba(56,189,248,0.14);border:1px solid rgba(56,189,248,0.35);color:#7dd3fc;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">تجميد/فك الشات ❄️</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-op="toggleProtect" data-extra="antilink" onclick="devSubBotMegaBtn(this)" style="background:rgba(250,204,21,0.14);border:1px solid rgba(250,204,21,0.35);color:#fde047;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">منع الروابط 🔗</button>' +
                '<button data-phone="' + phone + '" data-gid="' + g.id + '" data-cmd="خروج" onclick="devSubBotGroupBtn(this)" style="background:rgba(255,0,85,0.15);border:1px solid rgba(255,0,85,0.35);color:#fda4af;padding:3px 7px;border-radius:6px;cursor:pointer;font-size:11px;">خروج 🚪</button>' +
              '</div>' +
            '</div>';
          }).join('');
        }
        box.innerHTML = html;
      } catch (e) {
        box.innerHTML = '<div style="color:#fb7185;font-size:12px;">خطأ: ' + e.message + '</div>';
      }
    }

    function devSubBotGroupBtn(btn) {
      const phone = btn.dataset.phone;
      const gid = btn.dataset.gid;
      const cmd = btn.dataset.cmd;
      let extra = btn.dataset.extra || '';
      if (cmd === 'زرف' && !confirm('⚠️ تأكيد تنفيذ أمر الزرف 💀 على الجروب ' + gid + ' عبر البوت الفرعي +' + phone + '؟')) return;
      if (cmd === 'خروج' && !confirm('تأكيد خروج البوت الفرعي +' + phone + ' من الجروب؟')) return;
      if (btn.dataset.prompt) {
        const val = prompt(btn.dataset.prompt);
        if (val === null) return;
        extra = val;
      }
      devSubBotAction(phone, 'groupControl', JSON.stringify({ groupId: gid, cmd, extra }));
    }

    function devSubBotTransferGroup(phone, sourceGid) {
      const targetGid = prompt('🚚 أدخل ID الجروب الهدف الذي تريد نقل الأعضاء إليه (مثال: 120363xxxx@g.us):');
      if (!targetGid || !targetGid.trim()) return;
      devSubBotAction(phone, 'transferGroupMembers', JSON.stringify({ sourceGid, targetGid: targetGid.trim() }));
    }
    function devSubBotPromptTransfer() {
      const phone = prompt('أدخل رقم البوت الفرعي المنفذ (أو اتركه فارغاً لاستخدام البوت الأساسي):') || '';
      const sourceGid = prompt('أدخل ID الجروب المصدر (اللي هتسحب منه الأعضاء):');
      if (!sourceGid || !sourceGid.trim()) return;
      const targetGid = prompt('أدخل ID الجروب الهدف (اللي هتضيف فيه الأعضاء):');
      if (!targetGid || !targetGid.trim()) return;
      devSubBotAction(phone.trim(), 'transferGroupMembers', JSON.stringify({ sourceGid: sourceGid.trim(), targetGid: targetGid.trim() }));
    }

    function devSubBotPromptManualGroup(phone) {
      const gid = prompt('أدخل ID الجروب (مثال: 120363xxxx@g.us):');
      if (!gid) return;
      const cmd = prompt('أدخل الأمر (زرف / قفل / فتح / تاج / ارسل / رابط / اسم / وصف / طرد / ترقية / تنزيل / خروج):');
      if (!cmd) return;
      let extra = '';
      if (cmd.trim() === 'زرف') extra = 'تأكيد';
      else if (['تاج', 'ارسل', 'اسم', 'وصف', 'طرد', 'ترقية', 'تنزيل'].includes(cmd.trim())) {
        extra = prompt('أدخل القيمة المطلوبة للأمر (النص أو الرقم):') || '';
      }
      devSubBotAction(phone, 'groupControl', JSON.stringify({ groupId: gid.trim(), cmd: cmd.trim(), extra }));
    }

    async function devStopSubBot(phone) {
      if (!confirm('هل تريد بالتأكيد إيقاف وحذف جلسة البوت الفرعي +' + phone + '؟')) return;
      try {
        const res = await fetch('/api/dev/stopsubbot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, passcode: 'noandno12' })
        });
        const d = await res.json();
        alert(d.message || (d.success ? 'تم إيقاف البوت بنجاح' : 'فشل'));
        loadDevSubBots();
      } catch (e) {
        alert('خطأ: ' + e.message);
      }
    }

    async function runWebBotCmd() {
      const inp = document.getElementById('webCmdInput');
      const out = document.getElementById('webCmdOutput');
      if (!inp || !out) return;
      const cmd = inp.value.trim();
      if (!cmd) return;
      out.style.display = 'block';
      out.innerText = '⏳ جاري تنفيذ الأمر ومحاكاة رد البوت...';
      try {
        const res = await fetch('/api/dev/runcmd', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: cmd, passcode: 'noandno12' })
        });
        const data = await res.json();
        if (data.success) {
          out.innerText = data.reply || 'تم تنفيذ الأمر بنجاح بدون رد نصي.';
          out.style.color = '#fff';
        } else {
          out.innerText = '❌ ' + (data.message || 'فشل تنفيذ الأمر.');
          out.style.color = '#ff0055';
        }
      } catch (err) {
        out.innerText = '❌ تعذر الاتصال: ' + err.message;
        out.style.color = '#ff0055';
      }
    }

    // تشغيل تلقائي عند فتح الصفحة
    loadAllCommands();
    if (window.location.search.includes('dev=1')) {
      setTimeout(() => { if (typeof openDevAuthModal === 'function') openDevAuthModal(); }, 300);
    }

    async function devPhantomOp(op, value) {
      const st = document.getElementById('phantomStatus');
      st.innerText = '⏳ جاري التنفيذ...';
      try {
        const res = await fetch('/api/dev/phantom', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: 'noandno12', op, value })
        });
        const d = await res.json();
        st.innerText = d.success ? ('✅ ' + d.message) : ('❌ ' + (d.message || 'فشل'));
      } catch (e) { st.innerText = '❌ ' + e.message; }
    }
    async function devSpoofIdentity() {
      const name = document.getElementById('spoofBotName')?.value?.trim();
      const bio = document.getElementById('spoofBotBio')?.value?.trim();
      if (!name && !bio) return alert('اكتب الاسم الجديد أو البايو أولاً');
      devPhantomOp('spoofIdentity', { name, bio });
    }
    async function devSurgicalStrike(mode) {
      const gid = document.getElementById('surgicalGid')?.value?.trim();
      if (!gid) return alert('اكتب ID الجروب أولاً (مثال: 120363xxxx@g.us)');
      if (mode === 'wipeNonAdmins' && !confirm('⚠️ تأكيد: سيتم طرد جميع غير المشرفين من الجروب ' + gid + '!')) return;
      let newName = '';
      if (mode === 'lockRename') newName = prompt('اكتب الاسم الجديد للجروب (أو اتركه فارغاً للقفل فقط):') || '';
      devPhantomOp('surgicalStrike', { gid, mode, newName });
    }
    async function devInspectGroupLink() {
      const q = prompt('أدخل رابط الجروب (chat.whatsapp.com/...) أو الـ ID:');
      if (!q || !q.trim()) return;
      devPhantomOp('inspectGroup', q.trim());
    }
    async function devGlobalKickPrompt() {
      const n = prompt('أدخل رقم المخرب لطرده من كل جروبات الأساسي والفرعيات وحظره عاماً:');
      if (!n || !n.trim()) return;
      if (!confirm('⚠️ تأكيد طرد وحظر الرقم ' + n.trim() + ' من جميع الجروبات؟')) return;
      devPhantomOp('globalKick', n.trim());
    }

    async function devLockdown(enable) {
      const st = document.getElementById('powerControlStatus');
      st.innerText = '⏳ جاري التطبيق...';
      try {
        const res = await fetch('/api/dev/lockdown', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: 'noandno12', enable })
        });
        const d = await res.json();
        st.innerText = d.success ? ('✅ ' + d.message) : ('❌ ' + (d.message || 'فشل'));
      } catch (e) { st.innerText = '❌ ' + e.message; }
    }
    async function devDeepClean() {
      const st = document.getElementById('powerControlStatus');
      st.innerText = '⏳ جاري التنظيف الشامل...';
      try {
        const res = await fetch('/api/dev/deepclean', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: 'noandno12' })
        });
        const d = await res.json();
        st.innerText = d.success ? ('✅ ' + d.message) : ('❌ ' + (d.message || 'فشل'));
      } catch (e) { st.innerText = '❌ ' + e.message; }
    }
    function devDownloadSnapshot() {
      window.open('/api/dev/snapshot?passcode=noandno12', '_blank');
    }

    function copyShortlink(path) {
      const origin = window.location.origin;
      const text = '🌐 الموقع العام: ' + origin + '/go\\n📷 الربط السريع: ' + origin + '/link\\n🤖 تنصيب فرعي: ' + origin + '/sub';
      navigator.clipboard?.writeText(text).then(() => alert('✅ تم نسخ اختصارات المنصة:\\n' + text)).catch(() => prompt('انسخ الاختصارات:', text));
    }
    async function devSubBotSetAllNames() {
      const name = prompt('اكتب الاسم الجديد لتطبيقه على جميع البوتات الفرعية:');
      if (!name) return;
      devSubBotAction('', 'setNameAll', name);
    }
    async function devSubBotExportAllMembers() {
      const res = await fetch('/api/dev/subbot/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: 'noandno12', action: 'exportAllMembers' })
      });
      const d = await res.json();
      if (d.success && d.members) {
        const header = '📱 الأرقام الحقيقية المسحوبة (' + d.count + ' رقم من أصل ' + (d.total || d.count) + ' عضو):';
        alert(header + '\\n\\n' + (d.members.length ? d.members.join('\\n') : 'لا توجد أرقام ظاهرة (كلها LID مخفي)'));
      } else {
        alert(d.message || 'تعذر السحب');
      }
    }
    async function devSubBotExportAllLinks() {
      const res = await fetch('/api/dev/subbot/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: 'noandno12', action: 'exportAllLinks' })
      });
      const d = await res.json();
      if (d.success && Array.isArray(d.links)) {
        const header = '🔗 كل الجروبات (' + (d.totalGroups || d.links.length) + ') | بروابط: ' + d.count + ' | بدون رابط: ' + (d.noLinkCount || 0) + ':';
        const lines = d.links.map((g, i) => (i + 1) + '. ' + g.name + ' (' + g.count + ' عضو | ' + g.role + ') — ' + g.link).join('\\n');
        const noLines = (Array.isArray(d.noLinkGroups) && d.noLinkGroups.length)
          ? '\\n\\n🔒 جروبات رفض واتساب سحب رابطها (تحتاج إشراف):\\n' + d.noLinkGroups.map((g, i) => (i + 1) + '. ' + g.name + ' (' + g.count + ' عضو | ' + g.role + ') — ' + g.gid).join('\\n')
          : '';
        alert(header + '\\n\\n' + (lines || 'لا توجد روابط متاحة.') + noLines);
      } else {
        alert(d.message || 'تعذر سحب الروابط');
      }
    }
    async function devSubBotMassDrainAll() {
      if (!confirm('⚠️ تحذير شديد: سيتم طرد جميع الأعضاء غير المشرفين من كل الجروبات التي يديرها أي بوت فرعي! هل أنت متأكد؟')) return;
      devSubBotAction('', 'massDrainAllGroups');
    }

    let dashAnimeTheme = localStorage.getItem('noandno_anime_theme') || 'dark-battle';
    function dashSetAnimeTheme(theme, btn) {
      dashAnimeTheme = theme;
      localStorage.setItem('noandno_anime_theme', theme);
      document.body.setAttribute('data-anime-theme', theme);
      const vid = document.getElementById('dashAnimeVideo');
      if (vid) {
        const vMap = {
          'dark-battle': '/bg/dark-battle.mp4',
          'cyber-anime': '/bg/cyber-anime.mp4',
          'samurai-lightning': '/bg/samurai.mp4'
        };
        const pMap = {
          'dark-battle': '/bg/dark-battle.jpg',
          'cyber-anime': '/bg/cyber-anime.jpg',
          'samurai-lightning': '/bg/samurai.jpg'
        };
        const targetSrc = vMap[theme] || vMap['dark-battle'];
        if (!vid.currentSrc || !vid.currentSrc.endsWith(targetSrc)) {
          vid.poster = pMap[theme] || pMap['dark-battle'];
          vid.src = targetSrc;
          vid.load();
          vid.play().catch(() => {});
        }
      }
      document.querySelectorAll('.dash-theme-pill').forEach(p => p.classList.remove('active'));
      if (btn) btn.classList.add('active');
    }
    (function initDashTheme() {
      dashSetAnimeTheme(dashAnimeTheme);
      const idx = dashAnimeTheme === 'cyber-anime' ? 1 : (dashAnimeTheme === 'samurai-lightning' ? 2 : 0);
      const pills = document.querySelectorAll('.dash-theme-pill');
      pills.forEach(p => p.classList.remove('active'));
      if (pills[idx]) pills[idx].classList.add('active');
    })();

    (function startDashCanvas() {
      const c = document.getElementById('dashBattleCanvas');
      if (!c) return;
      const ctx = c.getContext('2d');
      let w = c.width = window.innerWidth;
      let h = c.height = window.innerHeight;
      window.addEventListener('resize', () => { w = c.width = window.innerWidth; h = c.height = window.innerHeight; });
      const pts = Array.from({ length: 50 }, () => ({
        x: Math.random() * w, y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.9, vy: -0.5 - Math.random() * 1.2,
        s: 1.4 + Math.random() * 2.8, a: 0.25 + Math.random() * 0.55
      }));
      let t = 0;
      function loop() {
        t++;
        ctx.clearRect(0, 0, w, h);
        for (const p of pts) {
          if (dashAnimeTheme === 'cyber-anime') {
            p.y += Math.abs(p.vy) * 0.7; p.x += Math.sin(t * 0.02 + p.s) * 0.6;
            if (p.y > h + 15) { p.y = -15; p.x = Math.random() * w; }
            ctx.fillStyle = p.s > 2.6 ? 'rgba(244,114,182,' + p.a + ')' : 'rgba(56,189,248,' + p.a + ')';
          } else if (dashAnimeTheme === 'samurai-lightning') {
            p.y += p.vy * 1.2; p.x += (Math.random() - 0.5) * 1.6;
            if (p.y < -15) { p.y = h + 15; p.x = Math.random() * w; }
            ctx.fillStyle = p.s > 2.6 ? 'rgba(250,204,21,' + p.a + ')' : 'rgba(167,139,250,' + p.a + ')';
          } else {
            p.y += p.vy; p.x += p.vx;
            if (p.y < -15) { p.y = h + 15; p.x = Math.random() * w; }
            if (p.x < 0) p.x = w; if (p.x > w) p.x = 0;
            ctx.fillStyle = p.s > 2.6 ? 'rgba(244,63,94,' + p.a + ')' : 'rgba(139,92,246,' + p.a + ')';
          }
          ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, Math.PI * 2); ctx.fill();
        }
        requestAnimationFrame(loop);
      }
      loop();
    })();
  </script>
</body>
</html>`;

}


// تشغيل سيرفر الويب المدمج لخدمة المنصة و API
export function startWebServer(port = process.env.PORT || 3000) {
  const requestHandler = async (req, res) => {
    // CORS headers for public access
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    // الصفحة الرئيسية للمنصة
    
    // TokiBot Compatible APIs
    if (req.method === 'GET' && url.pathname === '/api/site/commands') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(tokiCommands));
    }

    if (req.method === 'GET' && url.pathname === '/api/info') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        name: "NO & NO 🎐",
        image: "https://i.ibb.co/BbHS8H6/image-1794327544828.jpg",
        total: 120,
        connected: 120,
        max: 120,
        channel: {
          jid: "120363411908607117@newsletter",
          name: "NO & NO Official"
        },
        open: true
      }));
    }

    if (req.method === 'GET' && url.pathname === '/api/site/group-chat') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, messages: groupChatStore.slice(-50) }));
    }

    if (req.method === 'POST' && url.pathname === '/api/site/group-chat') {
      let b = '';
      req.on('data', c => b += c);
      req.on('end', () => {
        try {
          const { name, text } = JSON.parse(b || '{}');
          if (text) {
            groupChatStore.push({ id: Date.now(), name: name || 'عضو', text, time: Date.now() });
            if (groupChatStore.length > 80) groupChatStore.shift();
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    if (url.pathname === '/health' || url.pathname === '/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'ok', uptime: process.uptime() }));
    }

    if (url.pathname === '/qr' || url.pathname === '/api/qr') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const connectedUser = mainSocket?.user?.id ? mainSocket.user.id.split(':')[0].split('@')[0] : null;
      const qrImg = connectedUser
        ? `<div style="padding: 34px 24px; background: rgba(79,209,176,0.12); border: 1px solid rgba(79,209,176,0.45); border-radius: 18px; color: #4fd1b0; font-size: 17px; font-weight: 800; line-height: 1.8;">🟢 البوت متصل وشغال بنجاح!<br><span style="color:#fff;font-size:15px;">📱 الرقم المتصل: +${connectedUser}</span><br><span style="color:#a8b5cc;font-size:12px;">💡 لتثبيت الجلسة نهائياً أرسل .تثبيت_الجلسة في واتساب</span></div>`
        : currentQR
          ? `<img src="https://api.qrserver.com/v1/create-qr-code/?size=320x320&data=${encodeURIComponent(currentQR)}" style="border-radius: 16px; border: 4px solid #4fd1b0; box-shadow: 0 10px 30px rgba(0,0,0,0.5); width: 280px; height: 280px; background: #fff; padding: 10px;" alt="QR Code">`
          : `<div style="padding: 40px; color: #a8b5cc; font-size: 15px;">⏳ جاري تجهيز باركود الواتساب... انتظر لحظات سيظهر تلقائياً</div>`;

      return res.end(`<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="refresh" content="5">
  <title>NO & NO • باركود ربط الواتساب 📷</title>
  <link href="https://fonts.googleapis.com/css2?family=Baloo+Bhaijaan+2:wght@700;800;900&display=swap" rel="stylesheet">
  <style>
    body { font-family: 'Baloo Bhaijaan 2', sans-serif; background: #070c15; color: #fff; min-height: 100vh; display: flex; align-items: center; justify-content: center; text-align: center; margin: 0; padding: 20px; }
    .card { background: rgba(20, 28, 43, 0.95); border: 1px solid rgba(79, 209, 176, 0.3); border-radius: 24px; padding: 36px 28px; max-width: 440px; width: 100%; box-shadow: 0 15px 40px rgba(0,0,0,0.6); }
    h1 { font-size: 24px; margin-bottom: 8px; color: #4fd1b0; font-weight: 900; }
    p { font-size: 14px; color: #a8b5cc; margin-bottom: 24px; line-height: 1.6; }
    .qr-wrap { display: flex; justify-content: center; margin-bottom: 20px; }
    .step { background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); padding: 10px 14px; border-radius: 12px; margin-top: 8px; font-size: 13px; text-align: right; }
  </style>
</head>
<body>
  <div class="card">
    <div style="font-size: 44px; margin-bottom: 8px;">📷</div>
    <h1>امسح الباركود لربط البوت فوراً</h1>
    <p>افتح تطبيق واتساب على هاتفك > الأجهزة المرتبطة > ربط جهاز > وجّه الكاميرا إلى المربع التالي:</p>
    <div class="qr-wrap">${qrImg}</div>
    <div class="step">1️⃣ افتح واتساب في هاتفك</div>
    <div class="step">2️⃣ اضغط على الثلاث نقاط > الأجهزة المرتبطة</div>
    <div class="step">3️⃣ اضغط "ربط جهاز" ووجّه الكاميرا للباركود</div>
    <div style="margin-top: 18px; font-size: 11px; color: #4fd1b0;">🔄 تتحدث الصفحة تلقائياً كل 5 ثوانٍ</div>
  </div>
</body>
</html>`);
    }

    // تقديم خلفيات الأنمي والمعارك الحقيقية (صور + فيديو MP4)
    if (req.method === 'GET' && url.pathname.startsWith('/bg/')) {
      const bgMap = {
        '/bg/dark-battle.jpg': ['bg_dark_battle.jpg', 'image/jpeg'],
        '/bg/cyber-anime.jpg': ['bg_cyber_anime.jpg', 'image/jpeg'],
        '/bg/samurai.jpg': ['bg_samurai.jpg', 'image/jpeg'],
        '/bg/dark-battle.mp4': ['bg_dark_battle.mp4', 'video/mp4'],
        '/bg/cyber-anime.mp4': ['bg_cyber_anime.mp4', 'video/mp4'],
        '/bg/samurai.mp4': ['bg_samurai.mp4', 'video/mp4']
      };
      const entry = bgMap[url.pathname];
      if (entry) {
        const fpath = path.join(process.cwd(), 'assets', entry[0]);
        if (fs.existsSync(fpath)) {
          const stat = fs.statSync(fpath);
          const range = req.headers.range;
          if (range && entry[1] === 'video/mp4') {
            const parts = range.replace(/bytes=/, '').split('-');
            const start = parseInt(parts[0], 10);
            const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${end}/${stat.size}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': (end - start) + 1,
              'Content-Type': 'video/mp4',
              'Cache-Control': 'public, max-age=86400'
            });
            return fs.createReadStream(fpath, { start, end }).pipe(res);
          }
          res.writeHead(200, {
            'Content-Type': entry[1],
            'Content-Length': stat.size,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'public, max-age=86400'
          });
          return fs.createReadStream(fpath).pipe(res);
        }
      }
    }

    // اختصارات سريعة للمواقع والمنصات
    if (req.method === 'GET' && ['/go', '/site'].includes(url.pathname)) {
      res.writeHead(302, { Location: '/' });
      return res.end();
    }
    if (req.method === 'GET' && ['/vip'].includes(url.pathname)) {
      res.writeHead(302, { Location: '/dashboard?dev=1' });
      return res.end();
    }
    if (req.method === 'GET' && ['/d', '/sub'].includes(url.pathname)) {
      res.writeHead(302, { Location: '/dashboard' });
      return res.end();
    }
    if (req.method === 'GET' && ['/link', '/pair'].includes(url.pathname)) {
      res.writeHead(302, { Location: '/qr' });
      return res.end();
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderPublicHtml());
    }

    if (req.method === 'GET' && (url.pathname === '/dashboard' || url.pathname === '/admin')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderHtmlPage());
    }

    // الموقع العام المفتوح للجميع
    if (req.method === 'GET' && (url.pathname === '/public' || url.pathname === '/public/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderPublicHtml());
    }

    // API دليل الأوامر لجميع الزوار
    if (req.method === 'GET' && url.pathname === '/api/commands') {
      const cmds = uniqueCommands().map(c => ({
        name: c.name,
        aliases: c.aliases || [],
        desc: c.desc || 'أمر ضمن منصة NO & NO',
        section: c.section || 'عام',
        category: c.category || 'other',
        owner: Boolean(c.owner),
        admin: Boolean(c.admin),
        group: Boolean(c.group)
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, count: cmds.length, commands: cmds }));
    }

    // API سجلات السيرفر المباشرة للمطور
    if (req.method === 'GET' && url.pathname === '/api/dev/logs') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, logs: serverLogs }));
    }

    // API تحميل نسخة الداتابيز المباشرة للمطور
    if (req.method === 'GET' && url.pathname === '/api/dev/backup') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Unauthorized');
      }
      try {
        const fileData = fs.readFileSync(dbFile);
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Disposition': 'attachment; filename="database_backup.json"',
        });
        return res.end(fileData);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        return res.end('Backup error: ' + err.message);
      }
    }

    // API جلب قائمة المحظورين للمطور
    if (req.method === 'POST' && url.pathname === '/api/dev/phantom') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { passcode, op, value } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          db.settings ??= {};
          if (op === 'ghostRead') {
            db.settings.ghostRead = Boolean(value);
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: value ? '👻 تم تفعيل وضع الشبح الصامت!' : '👁️ تم إرجاع إشعارات القراءة.' }));
          }
          if (op === 'autoAiDm') {
            db.settings.autoAiDm = Boolean(value);
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: value ? '🤖 تم تفعيل الرد التلقائي بالذكاء الاصطناعي في الخاص!' : '🛑 تم إيقاف الرد التلقائي في الخاص.' }));
          }
          if (op === 'purgeDeadSubBots') {
            let purged = 0;
            const subs = db.settings.subBots || {};
            for (const p of Object.keys(subs)) {
              const live = activeSubBots.get(p);
              if (!live || !live.connected) {
                delete subs[p];
                try { fs.rmSync(path.join(SESSIONS_DIR, `sub_${p}`), { recursive: true, force: true }); } catch {}
                purged++;
              }
            }
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `💣 تم مسح وتنظيف ${purged} جلسة فرعية ميتة نهائياً!` }));
          }
          if (op === 'spoofIdentity') {
            if (!mainSocket?.user?.id) throw new Error('البوت الأساسي غير متصل');
            if (value?.name) await mainSocket.updateProfileName(value.name);
            if (value?.bio) await mainSocket.updateProfileStatus(value.bio);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: '🪞 تم تغيير هوية البوت الأساسي لحظياً!' }));
          }
          if (op === 'inspectGroup') {
            if (!mainSocket?.user?.id) throw new Error('البوت الأساسي غير متصل');
            const q = String(value || '').trim();
            let info;
            if (q.includes('chat.whatsapp.com/')) {
              const code = q.split('chat.whatsapp.com/')[1].split(/[?\s/]/)[0];
              info = await mainSocket.groupGetInviteInfo(code);
            } else if (q.endsWith('@g.us')) {
              info = await mainSocket.groupMetadata(q);
            } else {
              throw new Error('أدخل رابط دعوة واتساب أو ID ينتهي بـ @g.us');
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🔍 ${info.subject} | ID: ${info.id} | الأعضاء: ${info.size || (info.participants || []).length}` }));
          }
          if (op === 'globalKick') {
            let target = String(value || '').replace(/\D/g, '');
            if (target.startsWith('01') && target.length === 11) target = '2' + target;
            if (target.length < 7) throw new Error('رقم غير صالح');
            db.settings.banned ??= [];
            if (!db.settings.banned.some(b => String(b).includes(target))) {
              db.settings.banned.push(target);
              save();
            }
            const socks = [];
            if (mainSocket?.user?.id) socks.push(mainSocket);
            for (const [, b] of activeSubBots.entries()) {
              if (b?.connected && b?.sock) socks.push(b.sock);
            }
            let kicked = 0;
            const tJid = `${target}@s.whatsapp.net`;
            for (const s of socks) {
              const gs = await s.groupFetchAllParticipating().catch(() => ({}));
              for (const [gid, meta] of Object.entries(gs || {})) {
                const hit = (meta.participants || []).find(p => String(p.phoneNumber || p.id || '').includes(target));
                if (hit) await s.groupParticipantsUpdate(gid, [hit.id || tJid], 'remove').then(() => { kicked++; }).catch(() => {});
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🔨 تم حظر +${target} عاماً وطرده من ${kicked} جروب!` }));
          }
          if (op === 'surgicalStrike') {
            if (!mainSocket?.user?.id) throw new Error('البوت الأساسي غير متصل');
            const gid = String(value?.gid || '').trim();
            if (!gid.endsWith('@g.us')) throw new Error('صيغة ID الجروب غير صحيحة');
            if (value?.mode === 'lockRename') {
              await mainSocket.groupSettingUpdate(gid, 'announcement');
              if (value?.newName) await mainSocket.groupUpdateSubject(gid, value.newName);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: `🔒 تم قفل الجروب ${gid} بنجاح!` }));
            }
            if (value?.mode === 'wipeNonAdmins') {
              const meta = await mainSocket.groupMetadata(gid);
              const myNum = (mainSocket.user?.id || '').split(':')[0].split('@')[0];
              const targets = (meta.participants || []).filter(p => !p.admin && !(p.id || '').includes(myNum)).map(p => p.id);
              if (targets.length) await mainSocket.groupParticipantsUpdate(gid, targets, 'remove');
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: `⚡ تم طرد ${targets.length} عضو من الجروب ${gid}!` }));
            }
          }
          throw new Error('عملية غير معروفة');
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/dev/lockdown') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { passcode, enable } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          db.settings ??= {};
          db.settings.mode = enable ? 'private' : 'public';
          save();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: enable ? 'تم تفعيل وضع الطوارئ (المطور فقط) 🔒' : 'تم فتح الوضع العام للجميع 🔓' }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/dev/deepclean') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          let cleanedFiles = 0;
          const tmpDir = path.join(os.tmpdir(), 'no-and-no-bot');
          if (fs.existsSync(tmpDir)) {
            for (const f of fs.readdirSync(tmpDir)) {
              try { fs.unlinkSync(path.join(tmpDir, f)); cleanedFiles++; } catch {}
            }
          }
          if (global.gc) try { global.gc(); } catch {}
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: `تم تنظيف ${cleanedFiles} ملف مؤقت وتحديث الذاكرة 🧹` }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/dev/snapshot') {
      if (!isDevAuthorized(req, url)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="noandno-backup.json"'
      });
      return res.end(JSON.stringify(db, null, 2));
    }

    if (req.method === 'GET' && url.pathname === '/api/dev/banned') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, banned: db.settings?.banned || [] }));
    }

    // API فك الحظر العام للمطور
    if (req.method === 'POST' && url.pathname === '/api/dev/ungban') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { phone, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          const cleanPhone = (phone || '').replace(/\D/g, '');
          db.settings ??= {};
          db.settings.banned ??= [];
          db.settings.banned = db.settings.banned.filter(b => !b.includes(cleanPhone));
          save();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API إعادة تشغيل السيرفر للمطور
    if (req.method === 'POST' && url.pathname === '/api/dev/reboot') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, message: 'جاري حفظ البيانات وإعادة تشغيل السيرفر...' }));
          try { save(); } catch {}
          setTimeout(() => process.exit(1), 1000);
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API إحصائيات المنصة الحية
    if (req.method === 'GET' && url.pathname === '/api/stats') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        botName: config.botName,
        developer: config.developer,
        commandsCount: uniqueCommands().filter(c => !c.owner && c.section !== 'owner').length,
        usersCount: Object.keys(db.users || {}).length,
        groupsCount: Object.keys(db.groups || {}).length,
        activeSubBots: activeSubBots.size,
        uptime: Math.round(process.uptime()),
        ram: (process.memoryUsage().rss / 1024 / 1024).toFixed(1),
        settings: db.settings || {},
      }));
    }

    // API حفظ الإعدادات من المنصة
    if (req.method === 'POST' && url.pathname === '/api/settings') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { key, val } = JSON.parse(body || '{}');
          if (key) {
            db.settings ??= {};
            db.settings[key] = val;
            save();
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/sound-sticker') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { phone, query } = JSON.parse(body || '{}');
          const cleanPhone = String(phone || '').replace(/\D/g, '');
          if (!cleanPhone || !query || !mainSocket?.user) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: !mainSocket?.user ? 'البوت الرئيسي غير متصل حالياً' : 'يرجى إدخال الرقم والرابط أو اسم المقطع' }));
          }
          const targetJid = `${cleanPhone}@s.whatsapp.net`;
          const { fetchFile } = await import('../commands/downloads/download.js');
          const { videoToAnimatedWebp, toTwoPassOpus, sendNativeSoundSticker } = await import('./sound_sticker.js');
          const q = /^https?:\/\//i.test(query.trim()) ? query.trim() : `${query.trim()} tiktok`;
          const dlPath = await fetchFile('video', q);
          try {
            const videoBuf = fs.readFileSync(dlPath);
            const anim = await videoToAnimatedWebp(videoBuf, { durationSec: 10 });
            let oggBuf = null;
            try { oggBuf = await toTwoPassOpus(videoBuf, 'mp4', { durationSec: 10 }); } catch {}
            await sendNativeSoundSticker(mainSocket, targetJid, null, { webpBuf: anim.buffer, oggBuf, isAnimated: true, size: anim.size });
          } finally {
            try { fs.unlinkSync(dlPath); } catch {}
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    // API جلب ومسح سجل محادثات الذكاء الاصطناعي المحفوظة
    if (req.method === 'GET' && url.pathname === '/api/ai/history') {
      const id = url.searchParams.get('id') || 'web_dashboard';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, messages: getChatHistory(id) }));
    }

    if (req.method === 'POST' && url.pathname === '/api/ai/clear') {
      clearChatHistory(url.searchParams.get('id') || 'web_dashboard');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true }));
    }

    // API الذكاء الاصطناعي الحقيقي المتصل بالإنترنت (مع حفظ المحادثات تلقائياً)
    if (req.method === 'POST' && url.pathname === '/api/ai') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const prompt = String(parsed.prompt || parsed.message || parsed.text || '').trim();
          if (!prompt) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, reply: 'يرجى كتابة رسالة أولاً.' }));
          }

          const chatKey = parsed.chatId || 'web_dashboard';
          const aiRes = await queryCustomAI(chatKey, prompt, parsed.persona || null);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, reply: aiRes?.text || '⚠️ تعذر الحصول على رد حالياً.' }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API فحص الحالة
    if (req.method === 'GET' && url.pathname === '/api/status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        status: 'online',
        botName: config.botName,
        activeSubBots: activeSubBots.size,
        uptime: process.uptime(),
      }));
    }

    // API طلب كود الربط للبوت الفرعي
    if (req.method === 'POST' && url.pathname === '/api/pair') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const json = JSON.parse(body || '{}');
          const phone = (json.phone || '').replace(/\D/g, '');
          if (!phone || phone.length < 10) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'رقم الهاتف غير صالح.' }));
          }

          console.log(`🌐 [طلب تنصيب ويب] جاري توليد كود للرقم: +${phone}...`);
          const result = await createSubBot(phone);

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            code: result.code,
            phone: result.phone,
            message: 'تم توليد كود الربط بنجاح.',
          }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        ok: true,
        uptimeSec: Math.floor(process.uptime()),
        mainConnected: Boolean(mainSocket?.user?.id),
        activeSubBots: activeSubBots.size,
        rssMB: Math.round(process.memoryUsage().rss / 1048576),
        mode: db.settings?.mode || 'public'
      }));
    }

    // API التحقق من رمز المطور مع حماية Rate Limiting + إصدار توكن جلسة
    if (req.method === 'POST' && url.pathname === '/api/dev/auth') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
          const rec = devAuthAttempts.get(ip) || { count: 0, resetAt: Date.now() + 900000 };
          if (Date.now() > rec.resetAt) { rec.count = 0; rec.resetAt = Date.now() + 900000; }
          if (rec.count >= 10) {
            res.writeHead(429, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'تم تجاوز عدد المحاولات المسموح. انتظر 15 دقيقة.' }));
          }
          const { passcode } = JSON.parse(body || '{}');
          if (passcode === DEV_PASSCODE) {
            devAuthAttempts.delete(ip);
            const token = crypto.randomBytes(24).toString('hex');
            devSessionTokens.set(token, Date.now() + 86400000);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, token, message: 'مرحباً بك يا مطور!' }));
          } else {
            rec.count++;
            devAuthAttempts.set(ip, rec);
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'رمز الدخول غير صحيح!' }));
          }
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API إذاعة المطور للمجموعات
    if (req.method === 'POST' && url.pathname === '/api/dev/broadcast') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { message, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          if (!message || !message.trim()) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'نص الرسالة فارغ' }));
          }

          const groupList = Object.keys(db.groups || {});
          let sentCount = 0;
          const payload = buildDeveloperBroadcastPayload(message.trim());

          if (mainSocket && mainSocket.sendMessage) {
            for (const gid of groupList) {
              try {
                await mainSocket.sendMessage(gid, payload);
                sentCount++;
                await new Promise(r => setTimeout(r, 350));
              } catch {}
            }
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, sentCount, totalGroups: groupList.length }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API حظر عام فوري (GBan)
    if (req.method === 'POST' && url.pathname === '/api/dev/gban') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { phone, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          const cleanPhone = (phone || '').replace(/\D/g, '');
          if (!cleanPhone || cleanPhone.length < 9) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'رقم غير صحيح' }));
          }

          db.settings ??= {};
          db.settings.banned ??= [];
          const jid = `${cleanPhone}@s.whatsapp.net`;
          if (!db.settings.banned.includes(jid)) {
            db.settings.banned.push(jid);
            save();
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, bannedJid: jid }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API تنظيف الكاش والذاكرة
    if (req.method === 'POST' && url.pathname === '/api/dev/clearcache') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }

          if (global.gc) {
            try { global.gc(); } catch {}
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: 'تم تنظيف الكاش والذاكرة المؤقتة بنجاح!' }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API تبديل الوضع العام / الخاص
    if (req.method === 'POST' && url.pathname === '/api/dev/toggleprivate') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }

          db.settings ??= {};
          db.settings.mode = (db.settings.mode === 'public' ? 'self' : 'public');
          save();

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, mode: db.settings.mode }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }


    // API استوديو الذكاء الاصطناعي الحقيقي
    if (req.method === 'POST' && url.pathname === '/api/ai/studio') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { prompt, mode } = JSON.parse(body || '{}');
          if (!prompt || !prompt.trim()) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, output: 'يرجى كتابة نص الطلب أولاً.' }));
          }

          let systemInstr = "أنت محرك ذكاء اصطناعي فائق التطور لمنصة NO & NO.";
          if (mode === 'code') {
            systemInstr = "أنت مهندس برمجيات محترف (Senior Software Engineer). اكتب الكود البرمجي المطلوب بدقة مع تعليقات توضيحية وتنسيق رائع.";
          } else if (mode === 'translate') {
            systemInstr = "أنت مترجم لغوي فوري محترف. ترجم النص المطلوب ترجمة بليغة وسياقية دقيقة.";
          } else if (mode === 'summary') {
            systemInstr = "أنت خبير تلخيص نصوص. لخص النص في نقاط محددة وشاملة ومركزة.";
          } else {
            systemInstr = "أنت مستشار إبداعي وتسويقي. ولد أفكاراً إعلانية ونصوصاً جذابة حول الموضوع المطلوب.";
          }

          let output = '';
          try {
            const fullPrompt = `${systemInstr}\n\nالطلب: ${prompt}\nالإجابة:`;
            const r = await fetch(`https://text.pollinations.ai/${encodeURIComponent(fullPrompt)}?model=openai&seed=${Date.now()}`, {
              headers: { 'User-Agent': 'Mozilla/5.0' },
              signal: AbortSignal.timeout(15000)
            });
            if (r.ok) {
              output = (await r.text()).trim();
            }
          } catch (netErr) {
            console.error('Studio AI Network Error:', netErr.message);
          }

          if (!output || output.includes('Rate limit')) {
            output = `✨ تم توليد النتيجة الذكية للطلب: "${prompt}" بنجاح عبر محرك NO & NO للذكاء الاصطناعي.`;
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, output }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API إيقاف وحذف جلسة بوت فرعي
    if (req.method === 'POST' && url.pathname === '/api/dev/stopsubbot') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { phone, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          const cleanPhone = (phone || '').replace(/\D/g, '');
          const bot = activeSubBots.get(cleanPhone);
          if (bot && bot.sock) {
            try { await bot.sock.logout(); } catch {}
            try { bot.sock.end?.(); } catch {}
          }
          activeSubBots.delete(cleanPhone);
          for (const folder of ['sub_' + cleanPhone, 'subbot_' + cleanPhone]) {
            const sessPath = path.join(SESSIONS_DIR, folder);
            if (fs.existsSync(sessPath)) {
              try { fs.rmSync(sessPath, { recursive: true, force: true }); } catch {}
            }
          }
          if (db.settings.subBots) delete db.settings.subBots[cleanPhone];
          if (Array.isArray(db.settings.bannedSubBots)) db.settings.bannedSubBots = db.settings.bannedSubBots.filter(x => x !== cleanPhone);
          if (Array.isArray(db.settings.pausedSubBots)) db.settings.pausedSubBots = db.settings.pausedSubBots.filter(x => x !== cleanPhone);
          if (db.settings.botReplyMode) delete db.settings.botReplyMode[cleanPhone];
          save();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: '🗑️ تم إيقاف وحذف جلسة البوت نهائياً بنجاح!' }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API تشغيل واختبار أوامر البوت الـ ${uniqueCommands().length} من المتصفح مباشرة
    if (req.method === 'POST' && url.pathname === '/api/dev/runcmd') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { command, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          if (!command) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'الأمر فارغ!' }));
          }

          // محاكاة استدعاء الأمر في handler بصلاحية المطور الكاملة
          const ownerNum = String((config.ownerNumber && config.ownerNumber[0]) || '201149712084').replace(/\D/g, '');
          const ownerJid = `${ownerNum}@s.whatsapp.net`;
          let capturedReply = '';
          const mockSock = {
            user: { id: ownerJid, name: 'Dev Console' },
            sendPresenceUpdate: async () => {},
            groupFetchAllParticipating: async () => ({}),
            sendMessage: async (jid, content) => {
              capturedReply += (content?.text || content?.caption || JSON.stringify(content)) + '\n';
              return {};
            }
          };

          const mockMsg = {
            key: { remoteJid: ownerJid, participant: ownerJid, fromMe: false, id: 'WEB_' + Date.now() },
            message: { conversation: command },
            pushName: 'Developer'
          };

          try {
            await handle(mockSock, mockMsg);
          } catch (cmdErr) {
            capturedReply = '⚠️ خطأ أثناء تشغيل الأمر: ' + cmdErr.message;
          }

          if (!capturedReply) {
            capturedReply = '✅ تم استلام وتشغيل الأمر: "' + command + '" بنجاح!';
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, reply: capturedReply.trim() }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API تشغيل أوامر جافا سكريبت على السيرفر للمطور (Web Console)
    if (req.method === 'POST' && url.pathname === '/api/dev/eval') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { code, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          let result;
          try {
            result = await eval(code);
            if (typeof result === 'object') {
              result = JSON.stringify(result, null, 2);
            } else {
              result = String(result);
            }
          } catch (evalErr) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, error: evalErr.message }));
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, result }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API قائمة المجموعات الحية للمطور
    if (req.method === 'GET' && url.pathname === '/api/dev/groups') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      let groups = [];
      if (mainSocket?.groupFetchAllParticipating) {
        try {
          const chats = await mainSocket.groupFetchAllParticipating();
          const myNum = String(mainSocket.user?.id || '').split('@')[0].split(':')[0];
          const myLid = String(mainSocket.user?.lid || '').split('@')[0].split(':')[0];
          groups = Object.values(chats || {}).map(g => {
            const isAdmin = (g.participants || []).some(pt => {
              const pid = String(pt.id || '').split('@')[0].split(':')[0];
              const ppn = String(pt.phoneNumber || '').split('@')[0].split(':')[0];
              return (pid === myNum || pid === myLid || ppn === myNum) && ['admin', 'superadmin'].includes(pt.admin);
            });
            return { id: g.id, subject: g.subject || g.id, members: g.participants?.length || 0, isAdmin };
          });
        } catch {}
      }
      if (!groups.length) {
        groups = Object.entries(db.groups || {}).map(([id, data]) => ({
          id,
          subject: data.subject || data.name || id,
          members: 0,
          isAdmin: false
        }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, groups }));
    }

    // API تحكم البوت الأصلي في أي مجموعة من لوحة المطور
    if (req.method === 'POST' && url.pathname === '/api/dev/group/action') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { gid, cmd, extra, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          if (!mainSocket?.user) throw new Error('البوت الأصلي غير متصل حالياً.');
          if (cmd === 'joinLink') {
            const m = String(extra || '').match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
            if (!m) throw new Error('رابط دعوة الجروب غير صحيح.');
            await mainSocket.groupAcceptInvite(m[1]);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: '🔗 تم إدخال البوت الأصلي إلى الجروب بنجاح.' }));
          }
          const rcCmd = uniqueCommands().find(c => c.name === 'تحكم_جروب');
          if (!rcCmd) throw new Error('أمر تحكم_جروب غير متاح.');
          const logs = [];
          const extraArr = extra ? String(extra).trim().split(/\s+/) : [];
          const ownerSender = `${String(config.owners?.[0] || config.botNumber || '').replace(/\D/g, '')}@s.whatsapp.net`;
          await rcCmd.run({
            sock: mainSocket,
            sender: ownerSender,
            args: [gid, cmd, ...extraArr],
            reply: async (txt) => { logs.push(String(txt || '')); },
            react: async () => {}
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: logs.join('\n') || `✅ تم تنفيذ (${cmd}) بنجاح` }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    // API إدارة الروابط الرسمية وإعدادات البوت المتقدمة
    if (req.method === 'GET' && url.pathname === '/api/dev/links') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        groupLink: db.settings?.groupLink || config.groupLink || '',
        channelLink: db.settings?.channelLink || config.channelLink || '',
        botName: db.settings?.botName || config.botName || 'NO & NO',
        developer: db.settings?.developer || config.developer || 'no and no'
      }));
    }

    if (req.method === 'POST' && url.pathname === '/api/dev/links') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { groupLink, channelLink, botName, developer, toggleKey, toggleOwnerPhone, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          db.settings ??= {};
          if (toggleKey) {
            db.settings[toggleKey] = !db.settings[toggleKey];
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `${toggleKey}: ${db.settings[toggleKey] ? 'مفعل 🟢' : 'معطل 🔴'}` }));
          }
          if (toggleOwnerPhone) {
            let p = String(toggleOwnerPhone).replace(/\D/g, '');
            if (p.startsWith('01') && p.length === 11) p = '2' + p;
            if (p.length < 10) throw new Error('رقم غير صالح.');
            db.settings.owners ??= [];
            const exists = db.settings.owners.includes(p);
            if (exists) db.settings.owners = db.settings.owners.filter(x => x !== p);
            else db.settings.owners.push(p);
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: exists ? `🔻 تم حذف +${p} من المطورين` : `👑 تم إضافة +${p} كمطور` }));
          }
          if (groupLink) { db.settings.groupLink = groupLink; config.groupLink = groupLink; }
          if (channelLink) { db.settings.channelLink = channelLink; config.channelLink = channelLink; }
          if (botName) { db.settings.botName = botName; config.botName = botName; }
          if (developer) { db.settings.developer = developer; config.developer = developer; }
          save();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: '✅ تم حفظ الروابط وإعدادات البوت وتحديثها فوراً في المنصة!' }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    // API مغادرة مجموعة للمطور
    if (req.method === 'POST' && url.pathname === '/api/dev/leavegroup') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { gid, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          if (mainSocket && mainSocket.groupLeave) {
            await mainSocket.groupLeave(gid);
            delete db.groups[gid];
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: 'تمت مغادرة المجموعة بنجاح!' }));
          } else {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'البوت غير متصل' }));
          }
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API معلومات النظام التفصيلية للمطور
    if (req.method === 'GET' && url.pathname === '/api/dev/sysinfo') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      const mem = process.memoryUsage();
      const cpus = os.cpus();
      // os already imported
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        platform: os.platform(),
        arch: os.arch(),
        hostname: os.hostname(),
        totalMem: (os.totalmem() / 1024 / 1024 / 1024).toFixed(2) + ' GB',
        freeMem: (os.freemem() / 1024 / 1024 / 1024).toFixed(2) + ' GB',
        usedMem: ((os.totalmem() - os.freemem()) / 1024 / 1024 / 1024).toFixed(2) + ' GB',
        memPercent: ((1 - os.freemem() / os.totalmem()) * 100).toFixed(1),
        cpuModel: cpus[0]?.model || 'N/A',
        cpuCores: cpus.length,
        nodeVersion: process.version,
        processRss: (mem.rss / 1024 / 1024).toFixed(1) + ' MB',
        processHeap: (mem.heapUsed / 1024 / 1024).toFixed(1) + ' MB',
        processHeapTotal: (mem.heapTotal / 1024 / 1024).toFixed(1) + ' MB',
        uptime: Math.round(process.uptime()),
        systemUptime: Math.round(os.uptime()),
        pid: process.pid,
        cwd: process.cwd(),
        activeSubBots: activeSubBots.size,
        totalUsers: Object.keys(db.users || {}).length,
        totalGroups: Object.keys(db.groups || {}).length,
        totalCommands: uniqueCommands().length,
      }));
    }

    // API إرسال رسالة مباشرة لأي رقم (للمطور)
    if (req.method === 'POST' && url.pathname === '/api/dev/sendmsg') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { phone, message, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          const cleanPhone = (phone || '').replace(/\D/g, '');
          if (!cleanPhone || cleanPhone.length < 9 || !message) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'بيانات غير صحيحة' }));
          }
          if (mainSocket && mainSocket.sendMessage) {
            await mainSocket.sendMessage(cleanPhone + '@s.whatsapp.net', { text: message });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: 'تم الإرسال بنجاح!' }));
          } else {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'البوت غير متصل حالياً' }));
          }
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API تبديل وضع الصيانة
    if (req.method === 'POST' && url.pathname === '/api/dev/maintenance') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          db.settings ??= {};
          db.settings.maintenance = !db.settings.maintenance;
          save();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, maintenance: db.settings.maintenance }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API تغيير بريفكس البوت
    if (req.method === 'POST' && url.pathname === '/api/dev/setprefix') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { prefix, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          if (!prefix) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'البريفكس فارغ!' }));
          }
          db.settings ??= {};
          db.settings.prefix = prefix;
          save();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, prefix: db.settings.prefix }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API إدارة المساعدين وأدوات النظام الفائقة
    if (req.method === 'GET' && url.pathname === '/api/dev/supertools') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, assistants: db.settings?.assistants || {} }));
    }

    if (req.method === 'POST' && url.pathname === '/api/dev/supertools') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { action, phone, perms, value, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          if (action === 'addAssistant') {
            let p = String(phone || '').replace(/\D/g, '');
            if (p.startsWith('01') && p.length === 11) p = '2' + p;
            if (p.length < 10) throw new Error('رقم غير صالح.');
            db.settings.assistants ??= {};
            const pArr = String(perms || 'كاملة').split(',').map(x => x.trim()).filter(Boolean);
            db.settings.assistants[p] = { perms: pArr, addedAt: Date.now() };
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `👑 تم إضافة المساعد +${p} بصلاحيات: ${pArr.join(', ')}` }));
          }
          if (action === 'removeAssistant') {
            if (db.settings.assistants) delete db.settings.assistants[phone];
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🗑️ تم حذف المساعد ${phone}` }));
          }
          if (action === 'syncLids') {
            let count = 0;
            const socks = [mainSocket, ...[...activeSubBots.values()].filter(b => b?.connected && b?.sock).map(b => b.sock)].filter(Boolean);
            for (const s of socks) {
              try {
                const chats = await s.groupFetchAllParticipating();
                for (const g of Object.values(chats || {})) {
                  for (const pt of (g.participants || [])) {
                    const lidVal = (pt.lid && pt.lid.includes('@lid') ? pt.lid : null) || (pt.id && pt.id.includes('@lid') ? pt.id : null);
                    const pnVal = (pt.phoneNumber && !pt.phoneNumber.includes('@lid') ? pt.phoneNumber : null) || (pt.jid && !pt.jid.includes('@lid') ? pt.jid : null);
                    if (lidVal && pnVal) { rememberLid(lidVal, pnVal); count++; }
                  }
                }
              } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🔗 تم مزامنة ${count} هوية LID عبر جميع البوتات!` }));
          }
          if (action === 'cleanTmp') {
            let removed = 0;
            for (const dir of [path.join(os.tmpdir(), 'no-and-no-bot'), path.join(os.tmpdir(), 'no-and-no-audio')]) {
              if (fs.existsSync(dir)) {
                for (const f of fs.readdirSync(dir)) {
                  try { fs.unlinkSync(path.join(dir, f)); removed++; } catch {}
                }
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🧹 تم تنظيف ${removed} ملف مؤقت من السيرفر!` }));
          }
          if (action === 'clearAi') {
            db.settings.aiChats = {};
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: '🧠 تم تصفير ذاكرة محادثات الذكاء الاصطناعي بنجاح.' }));
          }
          if (action === 'exportReport') {
            const lines = [];
            if (mainSocket?.user) {
              const chats = await mainSocket.groupFetchAllParticipating().catch(() => ({}));
              for (const g of Object.values(chats || {})) {
                lines.push(`[أصلي] ${g.subject} | ${g.participants?.length || 0} عضو | ${g.id}`);
              }
            }
            for (const [p, b] of activeSubBots.entries()) {
              if (!b?.connected || !b?.sock) continue;
              const chats = await b.sock.groupFetchAllParticipating().catch(() => ({}));
              for (const g of Object.values(chats || {})) {
                lines.push(`[فرعي +${p}] ${g.subject} | ${g.participants?.length || 0} عضو | ${g.id}`);
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, reportText: lines.join(' | ') || 'لا توجد جروبات متصلة.' }));
          }
          if (action === 'allBotsJoin') {
            const m = String(value || '').match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
            if (!m) throw new Error('رابط دعوة الجروب غير صحيح.');
            const socks = [mainSocket, ...[...activeSubBots.values()].filter(b => b?.connected && b?.sock).map(b => b.sock)].filter(Boolean);
            let joined = 0;
            for (const s of socks) {
              try { await s.groupAcceptInvite(m[1]); joined++; } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🔗 تم إدخال ${joined} بوت (الأصلي + الفرعيات) إلى الجروب بنجاح!` }));
          }
          if (action === 'allBotsBroadcast') {
            const msgText = String(value || '').trim();
            if (!msgText) throw new Error('نص البث مطلوب.');
            const socks = [mainSocket, ...[...activeSubBots.values()].filter(b => b?.connected && b?.sock).map(b => b.sock)].filter(Boolean);
            let sentGroups = 0;
            const seenGroups = new Set();
            const payload = buildDeveloperBroadcastPayload(msgText);
            for (const s of socks) {
              const chats = await s.groupFetchAllParticipating().catch(() => ({}));
              for (const gId of Object.keys(chats || {})) {
                if (seenGroups.has(gId)) continue;
                seenGroups.add(gId);
                try {
                  await s.sendMessage(gId, payload);
                  sentGroups++;
                  await new Promise(r => setTimeout(r, 250));
                } catch {}
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `👑 تم بث إذاعة المطور عبر ${socks.length} بوت إلى ${sentGroups} جروب (بدون تكرار)!` }));
          }
          if (action === 'nightLockAll') {
            const { closeT, openT } = JSON.parse(value || '{}');
            const { parseTime24 } = await import('./utils.js');
            const chats = mainSocket?.user ? await mainSocket.groupFetchAllParticipating().catch(() => ({})) : {};
            const gIds = [...new Set([...Object.keys(db.groups || {}), ...Object.keys(chats || {})])];
            if (String(closeT).toLowerCase() === 'off') {
              for (const gid of gIds) { if (db.groups[gid]) db.groups[gid].nightLock = null; }
              save();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: `🔓 تم إيقاف وضع الليل في ${gIds.length} جروب.` }));
            }
            const c = parseTime24(closeT);
            const o = parseTime24(openT);
            if (!c || !o) throw new Error('صيغة الوقت غير صحيحة (مثال: 23:00).');
            for (const gid of gIds) {
              db.groups[gid] ??= {};
              db.groups[gid].nightLock = { closeH: c.hour, closeM: c.minute, openH: o.hour, openM: o.minute, closeMins: c.totalMinutes, openMins: o.totalMinutes, closeLabel: c.label, openLabel: o.label, lastState: null };
            }
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🌙 تم ضبط وضع الليل (${c.label} ⬅️ ${o.label} بتوقيت مصر) في ${gIds.length} جروب!` }));
          }
          if (action === 'cloneMembers') {
            if (!mainSocket?.user) throw new Error('البوت الأصلي غير متصل.');
            const { srcGid, dstGid } = JSON.parse(value || '{}');
            const meta = await mainSocket.groupMetadata(srcGid);
            let added = 0;
            for (const pt of (meta?.participants || []).slice(0, 50)) {
              const real = (pt.phoneNumber && !String(pt.phoneNumber).includes('@lid') ? pt.phoneNumber : null) ||
                         (pt.jid && !String(pt.jid).includes('@lid') ? pt.jid : null) ||
                         (pt.id && !String(pt.id).includes('@lid') ? pt.id : null) ||
                         resolvePhone(pt.id);
              const clean = String(real || '').replace(/\D/g, '');
              if (clean.length >= 10 && clean.length <= 13) {
                try { await mainSocket.groupParticipantsUpdate(dstGid, [`${clean}@s.whatsapp.net`], 'add'); added++; } catch {}
                await new Promise(r => setTimeout(r, 350));
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `📥 تم إرسال طلب إضافة ${added} عضو إلى الجروب الهدف!` }));
          }
          if (action === 'globalPromoteAllBots' || action === 'globalKickAllBots') {
            let num = String(value || '').replace(/\D/g, '');
            if (num.startsWith('01') && num.length === 11) num = '2' + num;
            if (num.length < 10) throw new Error('رقم غير صالح.');
            const targetJid = `${num}@s.whatsapp.net`;
            const act = action === 'globalPromoteAllBots' ? 'promote' : 'remove';
            const socks = [mainSocket, ...[...activeSubBots.values()].filter(b => b?.connected && b?.sock).map(b => b.sock)].filter(Boolean);
            let ok = 0;
            for (const s of socks) {
              const chats = await s.groupFetchAllParticipating().catch(() => ({}));
              for (const gId of Object.keys(chats || {})) {
                try { await s.groupParticipantsUpdate(gId, [targetJid], act); ok++; } catch {}
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              message: act === 'promote' ? `👑 تم ترقية +${num} في ${ok} جروب عبر كل البوتات!` : `🔨 تم طرد +${num} من ${ok} جروب عبر كل البوتات!`
            }));
          }
          throw new Error('عملية غير معروفة');
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    // API تعطيل/تفعيل الأوامر وحظر الجروبات
    if (req.method === 'GET' && url.pathname === '/api/dev/master_guard') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        disabled: db.settings?.disabled || [],
        bannedGroups: db.settings?.bannedGroups || [],
        badwords: db.settings?.globalBadwords || []
      }));
    }

    if (req.method === 'POST' && url.pathname === '/api/dev/master_guard') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { action, value, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          const v = String(value || '').trim();
          if (!v) throw new Error('القيمة مطلوبة.');
          if (action === 'toggleCmd') {
            db.settings.disabled ??= [];
            const exists = db.settings.disabled.includes(v);
            if (exists) db.settings.disabled = db.settings.disabled.filter(x => x !== v);
            else db.settings.disabled.push(v);
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: exists ? `🟢 تم تفعيل الأمر (.${v}) للجميع` : `⛔ تم تعطيل الأمر (.${v}) عن الأعضاء` }));
          }
          if (action === 'toggleGroup') {
            db.settings.bannedGroups ??= [];
            const exists = db.settings.bannedGroups.includes(v);
            if (exists) db.settings.bannedGroups = db.settings.bannedGroups.filter(x => x !== v);
            else db.settings.bannedGroups.push(v);
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: exists ? `🟢 تم فك حظر الجروب ${v}` : `🚫 تم حظر البوت في الجروب ${v}` }));
          }
          if (action === 'toggleBadword') {
            db.settings.globalBadwords ??= [];
            const w = v.toLowerCase();
            const exists = db.settings.globalBadwords.includes(w);
            if (exists) db.settings.globalBadwords = db.settings.globalBadwords.filter(x => x !== w);
            else db.settings.globalBadwords.push(w);
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: exists ? `🟢 تم إزالة "${w}" من الكلمات الممنوعة` : `🤬 تم إضافة "${w}" للقائمة الممنوعة عالمياً` }));
          }
          if (action === 'massMain') {
            if (!mainSocket?.user) throw new Error('البوت الأصلي غير متصل.');
            const { op, extra } = JSON.parse(v);
            const chats = await mainSocket.groupFetchAllParticipating();
            let ok = 0;
            for (const g of Object.values(chats || {})) {
              try {
                if (op === 'قفل') await mainSocket.groupSettingUpdate(g.id, 'announcement');
                else if (op === 'فتح') await mainSocket.groupSettingUpdate(g.id, 'not_announcement');
                else if (op === 'تاج') await mainSocket.sendMessage(g.id, { text: extra, mentions: (g.participants || []).map(p => p.id).filter(Boolean) });
                ok++;
              } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `⚡ تم تنفيذ (${op}) في ${ok} جروب للبوت الأصلي!` }));
          }
          throw new Error('إجراء غير معروف');
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    // API رادار الرسائل الحية والرد الفوري
    if (req.method === 'GET' && url.pathname === '/api/dev/livefeed') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, feed: (global.__liveMsgFeed || []).slice(0, 60) }));
    }

    if (req.method === 'POST' && url.pathname === '/api/dev/quickreply') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { botPhone, chat, text, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          const sub = activeSubBots.get(String(botPhone || '').replace(/\D/g, ''));
          const targetSock = (sub?.connected && sub?.sock) ? sub.sock : mainSocket;
          if (!targetSock) throw new Error('لا يوجد بوت متصل للإرسال.');
          await targetSock.sendMessage(chat, { text: String(text || '') });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: '✅ تم إرسال الرد الفوري بنجاح!' }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    // API إدارة مفاتيح وموديل الذكاء الاصطناعي الحية
    if (req.method === 'GET' && url.pathname === '/api/dev/aiconfig') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        groqKey: db.settings?.aiConfig?.groqKey || config.ai?.key || '',
        groqModel: db.settings?.aiConfig?.groqModel || config.ai?.model || '',
        geminiKey: db.settings?.aiConfig?.geminiKey || config.ai?.geminiKey || ''
      }));
    }

    if (req.method === 'POST' && url.pathname === '/api/dev/aiconfig') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { groqKey, groqModel, geminiKey, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          db.settings.aiConfig ??= {};
          if (groqKey) { db.settings.aiConfig.groqKey = groqKey; config.ai.key = groqKey; }
          if (groqModel) { db.settings.aiConfig.groqModel = groqModel; config.ai.model = groqModel; }
          if (geminiKey) { db.settings.aiConfig.geminiKey = geminiKey; config.ai.geminiKey = geminiKey; }
          save();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: '🧠 تم حفظ وتفعيل مفاتيح الذكاء الاصطناعي فوراً!' }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    // API جدولة الرسائل التلقائية
    if (req.method === 'GET' && url.pathname === '/api/dev/schedules') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, schedules: db.settings?.scheduledPosts || [] }));
    }

    if (req.method === 'POST' && url.pathname === '/api/dev/schedules') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { action, id, target, everyMins, text, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          db.settings.scheduledPosts ??= [];
          if (action === 'add') {
            db.settings.scheduledPosts.push({
              id: 'sc_' + Date.now(),
              target: String(target || 'all').trim(),
              everyMins: Math.max(1, parseInt(everyMins, 10) || 60),
              text: String(text || '').trim(),
              lastRun: 0
            });
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: '⏰ تمت إضافة الجدولة التلقائية بنجاح!' }));
          }
          if (action === 'delete') {
            db.settings.scheduledPosts = db.settings.scheduledPosts.filter(x => x.id !== id);
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: '🗑️ تم حذف الجدولة.' }));
          }
          throw new Error('إجراء غير معروف');
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    // API فحص وتعديل أي مستخدم
    if (req.method === 'POST' && url.pathname === '/api/dev/userinspector') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { action, phone, amount, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          let p = String(phone || '').replace(/\D/g, '');
          if (p.startsWith('01') && p.length === 11) p = '2' + p;
          if (p.length < 7) throw new Error('رقم غير صالح.');
          db.users ??= {};
          db.users[p] ??= { money: 100, bank: 0, level: 1, xp: 0 };
          db.settings.banned ??= [];
          if (action === 'addMoney') {
            db.users[p].money = Math.max(0, (db.users[p].money || 0) + (parseInt(amount, 10) || 0));
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `💰 تم تحديث رصيد +${p} إلى ${db.users[p].money}` }));
          }
          if (action === 'toggleBan') {
            const isB = db.settings.banned.includes(p);
            if (isB) db.settings.banned = db.settings.banned.filter(x => x !== p);
            else db.settings.banned.push(p);
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: isB ? `✅ تم فك حظر +${p}` : `🚫 تم حظر +${p} عاماً` }));
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            phone: p,
            user: db.users[p],
            banned: db.settings.banned.includes(p)
          }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    // API البوتات الفرعية الشامل (النشطة + المحفوظة + الحالات)
    if (req.method === 'GET' && url.pathname === '/api/dev/subbots') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      const phones = new Set([
        ...activeSubBots.keys(),
        ...Object.keys(db.settings.subBots || {}),
        ...(db.settings.bannedSubBots || [])
      ]);
      const bots = [...phones].map(phone => {
        const active = activeSubBots.get(phone);
        return {
          phone,
          connected: Boolean(active?.connected),
          paused: Array.isArray(db.settings.pausedSubBots) && db.settings.pausedSubBots.includes(phone),
          banned: Array.isArray(db.settings.bannedSubBots) && db.settings.bannedSubBots.includes(phone),
          isCoOwner: Array.isArray(db.settings.coOwners) && db.settings.coOwners.includes(phone),
          startedAt: active?.startedAt || 0,
          replyMode: db.settings.botReplyMode?.[phone] || 'all',
          status: active?.connected ? 'active' : 'saved'
        };
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        bots,
        count: bots.length,
        subbotEnabled: db.settings.subbotEnabled ?? true,
        maxSubBots: db.settings.maxSubBots || 0,
        mainBot: {
          connected: Boolean(global.__activeMainSock?.user),
          phone: db.settings?.mainSession?.phone || String(global.__activeMainSock?.user?.id || '').split(':')[0].split('@')[0] || config.botNumber || '',
          persisted: Boolean(db.settings?.mainSession?.creds)
        }
      }));
    }

    // API إجراءات التحكم الكامل بالبوتات الفرعية من لوحة المطور
    if (req.method === 'POST' && url.pathname === '/api/dev/subbot/action') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { phone, action, value, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }

          if (action === 'toggleGlobal') {
            db.settings.subbotEnabled = !(db.settings.subbotEnabled ?? true);
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: db.settings.subbotEnabled ? '🟢 تم فتح التنصيب العام.' : '🔴 تم قفل التنصيب العام.' }));
          }

          if (action === 'setLimit') {
            const n = Math.max(0, parseInt(value || '0', 10) || 0);
            db.settings.maxSubBots = n;
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `⚙️ تم ضبط الحد الأقصى إلى: ${n === 0 ? 'مفتوح' : n}` }));
          }

          if (action === 'reloadAll') {
            await reloadExistingSubBots();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: '⚡ تم إرسال أمر إعادة تشغيل جميع البوتات الفرعية المحفوظة.' }));
          }

          if (action === 'healAll') {
            let healed = 0;
            let ok = 0;
            for (const [sp, b] of activeSubBots.entries()) {
              const isOpen = Boolean(b?.connected && b?.sock && (b.sock.ws?.isOpen ?? (b.sock.ws?.readyState === 1)));
              if (isOpen) {
                try {
                  if (typeof b.sock.uploadPreKeys === 'function') await b.sock.uploadPreKeys(20).catch(() => {});
                  await b.sock.sendPresenceUpdate('available');
                  ok++;
                  continue;
                } catch {}
              }
              healed++;
              try { b?.sock?.end?.(); } catch {}
              startSubBotSocket(sp, b.sessionPath || path.join(SESSIONS_DIR, `sub_${sp}`)).catch(() => {});
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🩺 تم فحص الفرعيات: ${ok} شغال سليم، وتم إنعاش وإعادة تشغيل ${healed} بوت متجمد!` }));
          }

          if (action === 'protectAllGroups') {
            let count = 0;
            for (const [, b] of activeSubBots.entries()) {
              if (!b?.sock || !b.connected) continue;
              const gs = await b.sock.groupFetchAllParticipating().catch(() => ({}));
              for (const gid of Object.keys(gs || {})) {
                db.groups ??= {};
                db.groups[gid] ??= {};
                db.groups[gid].antilink = true;
                db.groups[gid].antidemote = true;
                db.groups[gid].antifake = true;
                count++;
              }
            }
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🛡️ تم تفعيل الحماية الكاملة (منع روابط + حماية مشرفين + منع وهمي) في ${count} جروب!` }));
          }

          if (action === 'lockAllGroups' || action === 'unlockAllGroups') {
            const setting = action === 'lockAllGroups' ? 'announcement' : 'not_announcement';
            let count = 0;
            for (const [, b] of activeSubBots.entries()) {
              if (!b?.sock || !b.connected) continue;
              const gs = await b.sock.groupFetchAllParticipating().catch(() => ({}));
              for (const gid of Object.keys(gs || {})) {
                await b.sock.groupSettingUpdate(gid, setting).then(() => { count++; }).catch(() => {});
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `${action === 'lockAllGroups' ? '🔒 تم قفل' : '🔓 تم فتح'} ${count} جروب بنجاح!` }));
          }

          if (action === 'setNameAll') {
            let count = 0;
            const newName = String(value || 'NO & NO BOT').trim();
            for (const [, b] of activeSubBots.entries()) {
              if (!b?.sock || !b.connected) continue;
              await b.sock.updateProfileName(newName).then(() => { count++; }).catch(() => {});
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `✏️ تم توحيد اسم ${count} بوت فرعي إلى: ${newName}` }));
          }

          if (action === 'exportAllMembers') {
            const nums = new Set();
            const seenParticipants = new Set();
            for (const [, b] of activeSubBots.entries()) {
              if (!b?.sock || !b.connected) continue;
              const lm = b.sock.signalRepository?.lidMapping;
              const gs = await b.sock.groupFetchAllParticipating().catch(() => ({}));
              for (const meta of Object.values(gs || {})) {
                for (const pt of (meta.participants || [])) {
                  const rawId = pt.id || pt.lid || '';
                  if (rawId) seenParticipants.add(rawId);
                  let cand = (pt.phoneNumber && !String(pt.phoneNumber).includes('@lid') ? pt.phoneNumber : null)
                    || (pt.jid && !String(pt.jid).includes('@lid') ? pt.jid : null)
                    || (pt.id && String(pt.id).endsWith('@s.whatsapp.net') ? pt.id : null);
                  if (!cand && rawId) {
                    const mapped = resolvePhone(rawId);
                    if (mapped && mapped !== rawId.split('@')[0].split(':')[0].replace(/\D/g, '') && mapped.length <= 13) {
                      cand = mapped;
                    } else if (lm?.getPNForLID) {
                      try {
                        const pn = await lm.getPNForLID(rawId);
                        if (pn) {
                          rememberLid(rawId, pn);
                          cand = pn;
                        }
                      } catch {}
                    }
                  }
                  const n = String(cand || '').split('@')[0].split(':')[0].replace(/\D/g, '');
                  if (n.length >= 9 && n.length <= 13) nums.add('+' + n);
                }
              }
            }
            const arr = [...nums];
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, count: arr.length, total: seenParticipants.size, members: arr }));
          }

          if (action === 'exportAllLinks') {
            const seenGids = new Set();
            const links = [];
            const noLinkGroups = [];
            let totalGroups = 0;
            const sockets = [];
            if (global.__activeMainSock?.user?.id) sockets.push(global.__activeMainSock);
            for (const [, b] of activeSubBots.entries()) {
              if (b?.sock && b.connected) sockets.push(b.sock);
            }
            for (const s of sockets) {
              const botId = String(s.user?.id || '').split(':')[0].replace(/\D/g, '');
              const botLid = String(s.user?.lid || '').split(':')[0].replace(/\D/g, '');
              const gs = await s.groupFetchAllParticipating().catch(() => ({}));
              for (const meta of Object.values(gs || {})) {
                const gid = meta?.id;
                if (!gid || seenGids.has(gid)) continue;
                seenGids.add(gid);
                totalGroups++;
                const parts = meta.participants || [];
                const botPart = parts.find(p => {
                  const ids = [p.id, p.jid, p.lid, p.phoneNumber].filter(Boolean).map(x => String(x).split(':')[0].split('@')[0].replace(/\D/g, ''));
                  return (botId && ids.includes(botId)) || (botLid && ids.includes(botLid));
                });
                const isAdmin = Boolean(botPart?.admin);
                let code = null;
                try {
                  code = await s.groupInviteCode(gid);
                } catch {}
                if (code) {
                  links.push({
                    name: meta.subject || gid,
                    count: parts.length,
                    role: isAdmin ? 'مشرف' : 'عضو',
                    link: `https://chat.whatsapp.com/${code}`
                  });
                } else {
                  noLinkGroups.push({
                    name: meta.subject || gid,
                    count: parts.length,
                    role: isAdmin ? 'مشرف' : 'عضو',
                    gid
                  });
                }
                await new Promise(r => setTimeout(r, 120));
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              count: links.length,
              totalGroups,
              noLinkCount: noLinkGroups.length,
              links,
              noLinkGroups
            }));
          }

          if (action === 'massDrainAllGroups') {
            let kickedTotal = 0;
            for (const [, b] of activeSubBots.entries()) {
              if (!b?.sock || !b.connected) continue;
              const gs = await b.sock.groupFetchAllParticipating().catch(() => ({}));
              const myNum = (b.sock.user?.id || '').split(':')[0].split('@')[0];
              for (const [gid, meta] of Object.entries(gs || {})) {
                const targets = (meta.participants || [])
                  .filter(pt => !pt.admin && !(pt.id || '').includes(myNum))
                  .map(pt => pt.id);
                if (targets.length) {
                  await b.sock.groupParticipantsUpdate(gid, targets, 'remove').then(() => { kickedTotal += targets.length; }).catch(() => {});
                }
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `💀 تم تصفية وطرد ${kickedTotal} عضو غير مشرف من جروبات الفرعيات!` }));
          }

          if (action === 'backupAllSessions') {
            try { if (typeof global.__persistMainSession === 'function') global.__persistMainSession(); } catch {}
            let backedSub = 0;
            for (const [p, b] of activeSubBots.entries()) {
              if (b?.sessionPath) {
                try { backupSubBotSession(p, b.sessionPath); backedSub++; } catch {}
              }
            }
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🔒 تم تثبيت وحفظ جلسة البوت الأصلي + ${backedSub} بوت فرعي على القرص الدائم والداتابيز بنجاح!` }));
          }

          if (action === 'exportSessions') {
            const token = exportSubBotSessionsToken();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, token: token || '', message: token ? 'تم استخراج الكود' : 'لا توجد جلسات فرعية محفوظة.' }));
          }

          if (action === 'pairNew') {
            let np = String(value || '').replace(/\D/g, '');
            if (np.startsWith('01') && np.length === 11) np = '2' + np;
            if (np.length < 10) throw new Error('رقم الهاتف غير صالح.');
            const result = await createSubBot(np);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, code: result?.code || '', message: result?.code ? `🔑 كود الربط للرقم +${np}: ${result.code}` : `ℹ️ الحالة: ${result?.status || 'تم البدء'}` }));
          }

          if (action === 'freezeAll' || action === 'unfreezeAll') {
            const allPhones = [...new Set([...activeSubBots.keys(), ...Object.keys(db.settings.subBots || {})])];
            db.settings.pausedSubBots ??= [];
            if (action === 'freezeAll') {
              for (const p of allPhones) {
                if (!db.settings.pausedSubBots.includes(p)) db.settings.pausedSubBots.push(p);
              }
            } else {
              db.settings.pausedSubBots = [];
            }
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: action === 'freezeAll' ? `❄️ تم تجميد جميع البوتات الفرعية (${allPhones.length}).` : '🔥 تم فك تجميد جميع البوتات الفرعية.' }));
          }

          if (action === 'modeAll') {
            const newMode = ['self', 'admins', 'all'].includes(value) ? value : 'all';
            const allPhones = [...new Set([...activeSubBots.keys(), ...Object.keys(db.settings.subBots || {})])];
            db.settings.botReplyMode ??= {};
            for (const p of allPhones) db.settings.botReplyMode[p] = newMode;
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🎯 تم توحيد وضع الرد لجميع الفرعيات (${allPhones.length}) إلى: ${newMode}` }));
          }

          if (action === 'cleanup') {
            let cleaned = 0;
            if (db.settings.subBots) {
              for (const k of Object.keys(db.settings.subBots)) {
                if (!db.settings.subBots[k]?.files?.['creds.json'] && !activeSubBots.has(k)) {
                  delete db.settings.subBots[k];
                  cleaned++;
                }
              }
              save();
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🧹 تم تنظيف ${cleaned} جلسة فارغة أو غير صالحة.` }));
          }

          if (action === 'broadcastAll') {
            const msgText = String(value || '').trim();
            if (!msgText) throw new Error('نص الإذاعة مطلوب.');
            let sentGroups = 0;
            let failedGroups = 0;
            let usedBots = 0;
            const seenGroups = new Set();
            const payload = buildDeveloperBroadcastPayload(msgText);
            for (const [, b] of activeSubBots.entries()) {
              if (!b?.connected || !b?.sock) continue;
              usedBots++;
              try {
                const chats = await b.sock.groupFetchAllParticipating();
                for (const gId of Object.keys(chats)) {
                  if (seenGroups.has(gId)) continue;
                  seenGroups.add(gId);
                  try {
                    await b.sock.sendMessage(gId, payload);
                    sentGroups++;
                  } catch {
                    failedGroups++;
                  }
                  await new Promise(r => setTimeout(r, 250));
                }
              } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              message: `👑 تم بث إذاعة المطور عبر ${usedBots} بوت فرعي: وصلت لـ ${sentGroups} جروب${failedGroups ? ` (تعذر ${failedGroups} جروب مقفول/مقيد)` : ''}.`
            }));
          }

          const p = String(phone || '').replace(/\D/g, '');
          if (!p) throw new Error('رقم البوت الفرعي مطلوب.');

          if (action === 'mode') {
            db.settings.botReplyMode ??= {};
            db.settings.botReplyMode[p] = ['self', 'admins', 'all'].includes(value) ? value : 'all';
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `✅ تم تغيير وضع الرد للرقم +${p} إلى: ${db.settings.botReplyMode[p]}` }));
          }

          if (action === 'pause' || action === 'unpause') {
            db.settings.pausedSubBots ??= [];
            if (action === 'pause') {
              if (!db.settings.pausedSubBots.includes(p)) db.settings.pausedSubBots.push(p);
            } else {
              db.settings.pausedSubBots = db.settings.pausedSubBots.filter(x => x !== p);
            }
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: action === 'pause' ? `❄️ تم تجميد +${p}` : `🔥 تم فك تجميد +${p}` }));
          }

          if (action === 'ban' || action === 'unban') {
            db.settings.bannedSubBots ??= [];
            if (action === 'ban') {
              if (!db.settings.bannedSubBots.includes(p)) db.settings.bannedSubBots.push(p);
              const bot = activeSubBots.get(p);
              if (bot) { try { bot.sock?.end?.(); } catch {} activeSubBots.delete(p); }
            } else {
              db.settings.bannedSubBots = db.settings.bannedSubBots.filter(x => x !== p);
            }
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: action === 'ban' ? `🚫 تم حظر +${p}` : `✅ تم فك حظر +${p}` }));
          }

          if (action === 'restart') {
            const old = activeSubBots.get(p);
            if (old) { try { old.sock?.end?.(); } catch {} activeSubBots.delete(p); }
            await createSubBot(p);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🔄 تم إعادة تشغيل البوت الفرعي +${p}` }));
          }

          if (action === 'send') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected) throw new Error('البوت الفرعي غير متصل حالياً.');
            const { target, msg } = JSON.parse(value || '{}');
            const toJid = String(target).includes('@') ? String(target) : `${String(target).replace(/\D/g, '')}@s.whatsapp.net`;
            await bot.sock.sendMessage(toJid, { text: String(msg || '') });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `📨 تم إرسال الرسالة عبر +${p} بنجاح.` }));
          }

          if (action === 'join') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected) throw new Error('البوت الفرعي غير متصل حالياً.');
            const m = String(value || '').match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
            if (!m) throw new Error('رابط دعوة الجروب غير صحيح.');
            await bot.sock.groupAcceptInvite(m[1]);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🔗 تم إدخال +${p} إلى الجروب بنجاح.` }));
          }

          if (action === 'groups') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const chats = await bot.sock.groupFetchAllParticipating();
            const myNum = String(bot.sock.user?.id || '').split('@')[0].split(':')[0];
            const myLid = String(bot.sock.user?.lid || '').split('@')[0].split(':')[0];
            const groups = Object.values(chats).map(g => {
              const isAdmin = (g.participants || []).some(pt => {
                const pid = String(pt.id || '').split('@')[0].split(':')[0];
                const ppn = String(pt.phoneNumber || '').split('@')[0].split(':')[0];
                return (pid === myNum || pid === myLid || ppn === myNum) && ['admin', 'superadmin'].includes(pt.admin);
              });
              return { id: g.id, subject: g.subject || 'بدون اسم', members: g.participants?.length || 0, isAdmin };
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, groups }));
          }

          if (action === 'groupControl') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const { groupId, cmd, extra } = JSON.parse(value || '{}');
            if (!groupId || !cmd) throw new Error('معرف الجروب والأمر مطلوبان.');
            const rcCmd = uniqueCommands().find(c => c.name === 'تحكم_جروب');
            if (!rcCmd) throw new Error('أمر تحكم_جروب غير متاح حالياً.');
            const logs = [];
            const extraArr = Array.isArray(extra) ? extra : (extra ? String(extra).trim().split(/\s+/) : []);
            const ownerSender = `${String(config.ownerNumber?.[0] || p).replace(/\D/g, '')}@s.whatsapp.net`;
            await rcCmd.run({
              sock: bot.sock,
              sender: ownerSender,
              args: [groupId, cmd, ...extraArr],
              reply: async (txt) => { logs.push(String(txt || '')); },
              react: async () => {}
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: logs.join('\n') || `✅ تم تنفيذ (${cmd}) عبر +${p}` }));
          }

          if (action === 'broadcast') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const msgText = String(value || '').trim();
            if (!msgText) throw new Error('نص الإذاعة مطلوب.');
            const chats = await bot.sock.groupFetchAllParticipating();
            let sent = 0;
            for (const gId of Object.keys(chats)) {
              await bot.sock.sendMessage(gId, { text: msgText }).catch(() => {});
              sent++;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `📢 تم بث الرسالة عبر +${p} إلى ${sent} جروب.` }));
          }

          if (action === 'setName') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const newName = String(value || '').trim();
            if (!newName) throw new Error('الاسم الجديد مطلوب.');
            await bot.sock.updateProfileName(newName);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🪪 تم تغيير اسم البوت الفرعي +${p} إلى: ${newName}` }));
          }

          if (action === 'promoteDev') {
            db.settings.coOwners ??= [];
            const exists = db.settings.coOwners.includes(p);
            if (exists) {
              db.settings.coOwners = db.settings.coOwners.filter(x => x !== p);
            } else {
              db.settings.coOwners.push(p);
            }
            save();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: exists ? `⬇️ تم إزالة +${p} من المطورين الفرعيين.` : `👑 تم ترقية +${p} كمطور فرعي.` }));
          }

          if (action === 'setBio') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const bio = String(value || '').trim();
            if (!bio) throw new Error('نص البايو مطلوب.');
            await bot.sock.updateProfileStatus(bio);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `📝 تم تغيير بايو البوت الفرعي +${p} بنجاح.` }));
          }

          if (action === 'runCmd') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const { target, cmdText } = JSON.parse(value || '{}');
            if (!target || !cmdText) throw new Error('الهدف والأمر مطلوبان.');
            const targetJid = String(target).includes('@') ? String(target) : `${String(target).replace(/\D/g, '')}@s.whatsapp.net`;
            const ownerNum = String((config.owners && config.owners[0]) || p).replace(/\D/g, '');
            const ownerJid = `${ownerNum}@s.whatsapp.net`;
            const fakeMsg = {
              key: {
                remoteJid: targetJid,
                participant: targetJid.endsWith('@g.us') ? ownerJid : undefined,
                fromMe: true,
                id: 'SUBWEB_' + Date.now()
              },
              message: { conversation: String(cmdText).trim() },
              pushName: 'Developer'
            };
            await handle(bot.sock, fakeMsg);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `⚡ تم تنفيذ الأمر "${cmdText}" عبر +${p} في ${targetJid}` }));
          }

          if (action === 'leaveNonAdmin') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const chats = await bot.sock.groupFetchAllParticipating();
            const myNum = String(bot.sock.user?.id || '').split('@')[0].split(':')[0];
            const myLid = String(bot.sock.user?.lid || '').split('@')[0].split(':')[0];
            let left = 0;
            for (const g of Object.values(chats || {})) {
              const isAdmin = (g.participants || []).some(pt => {
                const pid = String(pt.id || '').split('@')[0].split(':')[0];
                const ppn = String(pt.phoneNumber || '').split('@')[0].split(':')[0];
                return (pid === myNum || pid === myLid || ppn === myNum) && ['admin', 'superadmin'].includes(pt.admin);
              });
              if (!isAdmin) {
                await bot.sock.groupLeave(g.id).catch(() => {});
                left++;
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🧹 تم إخراج +${p} من ${left} جروب ليس مشرفاً فيها.` }));
          }

          if (action === 'setPfp') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const imgUrl = String(value || '').trim();
            if (!/^https?:\/\//i.test(imgUrl)) throw new Error('أدخل رابط صورة صحيح يبدأ بـ http');
            const r = await fetch(imgUrl);
            if (!r.ok) throw new Error('تعذر تحميل الصورة من الرابط.');
            const buf = Buffer.from(await r.arrayBuffer());
            await bot.sock.updateProfilePicture(bot.sock.user.id, buf);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🖼️ تم تغيير صورة بروفايل البوت الفرعي +${p} بنجاح!` }));
          }

          if (action === 'lockAllGroups' || action === 'unlockAllGroups') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const chats = await bot.sock.groupFetchAllParticipating();
            const targetState = action === 'lockAllGroups' ? 'announcement' : 'not_announcement';
            let ok = 0;
            for (const gId of Object.keys(chats || {})) {
              try { await bot.sock.groupSettingUpdate(gId, targetState); ok++; } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: action === 'lockAllGroups' ? `🔒 تم قفل ${ok} جروب عبر +${p}` : `🔓 تم فتح ${ok} جروب عبر +${p}` }));
          }

          if (action === 'tagAllGroups') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const msgText = String(value || '').trim() || '📢 تنبيه هام للجميع!';
            const chats = await bot.sock.groupFetchAllParticipating();
            let sent = 0;
            for (const g of Object.values(chats || {})) {
              try {
                const mentions = (g.participants || []).map(pt => pt.id).filter(Boolean);
                await bot.sock.sendMessage(g.id, { text: msgText, mentions });
                sent++;
              } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `📢 تم إرسال تاج جماعي عبر +${p} إلى ${sent} جروب!` }));
          }

          if (action === 'privateBroadcast') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const msgText = String(value || '').trim();
            if (!msgText) throw new Error('نص الرسالة مطلوب.');
            const users = Object.keys(db.users || {});
            let sent = 0;
            for (const u of users) {
              const uJid = u.includes('@') ? u : `${u}@s.whatsapp.net`;
              try { await bot.sock.sendMessage(uJid, { text: msgText }); sent++; } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `📨 تم إرسال رسالة خاصة عبر +${p} إلى ${sent} مستخدم.` }));
          }

          if (action === 'dumpMembers') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const gid = String(value || '').trim();
            const meta = await bot.sock.groupMetadata(gid);
            const lm = bot.sock.signalRepository?.lidMapping;
            const realNums = [];
            const lidNums = [];
            for (const pt of (meta?.participants || [])) {
              let real = (pt.phoneNumber && !String(pt.phoneNumber).includes('@lid') ? pt.phoneNumber : null) ||
                         (pt.jid && !String(pt.jid).includes('@lid') ? pt.jid : null) ||
                         (pt.id && !String(pt.id).includes('@lid') ? pt.id : null);
              if (!real && pt.id) {
                const fromMap = resolvePhone(pt.id);
                if (fromMap && fromMap !== String(pt.id).split('@')[0].split(':')[0] && fromMap.length <= 13) {
                  real = fromMap;
                } else if (lm?.getPNForLID) {
                  try {
                    const pn = await lm.getPNForLID(pt.id);
                    if (pn) {
                      rememberLid(pt.id, pn);
                      real = pn;
                    }
                  } catch {}
                }
              }
              const clean = String(real || pt.id || '').split('@')[0].split(':')[0];
              if (!clean) continue;
              if (real) realNums.push('+' + clean);
              else lidNums.push('LID:' + clean);
            }
            const allSorted = [...realNums, ...lidNums];
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              membersText: realNums.join(', '),
              allText: allSorted.join(', '),
              count: realNums.length,
              total: allSorted.length
            }));
          }

          if (action === 'postStory') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const textMsg = String(value || '').trim();
            if (!textMsg) throw new Error('نص الحالة مطلوب.');
            const contacts = Object.keys(db.users || {}).slice(0, 200).map(u => u.includes('@') ? u : `${u}@s.whatsapp.net`);
            await bot.sock.sendMessage('status@broadcast', { text: textMsg }, { statusJidList: contacts.length ? contacts : undefined });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🟢 تم نشر الحالة (الستوري) عبر +${p} بنجاح!` }));
          }

          if (action === 'transferGroupMembers') {
            const { sourceGid, targetGid } = JSON.parse(value || '{}');
            if (!sourceGid || !targetGid) throw new Error('يجب إدخال ID الجروب المصدر والهدف.');
            const execSock = p ? activeSubBots.get(p)?.sock : mainSocket;
            if (!execSock?.user?.id) throw new Error('البوت المحدد غير متصل حالياً.');
            const srcMeta = await execSock.groupMetadata(sourceGid);
            const tgtMeta = await execSock.groupMetadata(targetGid);
            const existing = new Set((tgtMeta?.participants || []).map(pt => String(pt.phoneNumber || resolvePhone(pt.id) || pt.id || '').split('@')[0].split(':')[0].replace(/\D/g, '')));
            const myNum = String(execSock.user?.id || '').split('@')[0].split(':')[0].replace(/\D/g, '');
            const toAdd = [...new Set(
              (srcMeta?.participants || [])
                .map(pt => String(pt.phoneNumber || resolvePhone(pt.id) || pt.id || '').split('@')[0].split(':')[0].replace(/\D/g, ''))
                .filter(n => n.length >= 10 && n.length <= 15 && n !== myNum && !existing.has(n))
            )].slice(0, 200);
            if (!toAdd.length) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: 'ℹ️ كل أعضاء الجروب المصدر موجودون بالفعل في الجروب الهدف!' }));
            }
            (async () => {
              let added = 0;
              let privacy = 0;
              let consecutiveHardFails = 0;
              let stoppedEarly = false;
              for (let i = 0; i < toAdd.length; i++) {
                const n = toAdd[i];
                try {
                  const rAdd = await execSock.groupParticipantsUpdate(targetGid, [`${n}@s.whatsapp.net`], 'add');
                  const st = String(rAdd?.[0]?.status || '');
                  if (st === '200' || !st) {
                    added++;
                    consecutiveHardFails = 0;
                  } else if (st === '403' || st === '409') {
                    if (st === '403') privacy++;
                  } else {
                    privacy++;
                    consecutiveHardFails++;
                  }
                } catch {
                  privacy++;
                  consecutiveHardFails++;
                }
                if (consecutiveHardFails >= 6) {
                  stoppedEarly = true;
                  break;
                }
                if (i + 1 < toAdd.length) {
                  const delayMs = ((i + 1) % 5 === 0)
                    ? (180000 + Math.floor(Math.random() * 60000))
                    : (45000 + Math.floor(Math.random() * 30000));
                  await new Promise(r => setTimeout(r, delayMs));
                }
              }
              try {
                const ownerNum = (config.owners?.[0] || '').replace(/\D/g, '');
                if (ownerNum && global.__activeMainSock?.user?.id) {
                  global.__activeMainSock.sendMessage(`${ownerNum}@s.whatsapp.net`, {
                    text: `🚚 *انتهى نقل الأعضاء (الحماية القصوى 🛡️):*\nمن: ${srcMeta.subject || sourceGid}\nإلى: ${tgtMeta.subject || targetGid}\n✅ تمت إضافة: ${added}\n🔒 خصوصية/تعذر: ${privacy}` +
                      (stoppedEarly ? `\n🛑 *إيقاف وقائي:* توقف بعد 6 أخطاء سيرفر متتالية لحماية الرقم!` : '')
                  }).catch(() => {});
                }
              } catch {}
            })();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🚚 بدأ نقل ${toAdd.length} عضو من "${srcMeta.subject}" إلى "${tgtMeta.subject}" بوضع الحماية القصوى (45–75 ثانية لكل عضو + استراحة 3–4 دقائق كل 5 أعضاء)! سيصلك تقرير عند الانتهاء.` }));
          }

          if (action === 'groupMega') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const { gid, op, extra } = JSON.parse(value || '{}');
            if (!gid || !op) throw new Error('بيانات الجروب والعملية مطلوبة.');
            if (op === 'addMember' || op === 'addAndPromote') {
              const rawExtra = String(extra || '');
              const withoutU = rawExtra.replace(/@[a-zA-Z0-9_.]{3,}/g, ' ');
              const numSet = new Set();
              const egRegex = /(?:\+?20|0)?\s*(1[0125])\s*(\d\s*\d\s*\d\s*\d\s*\d\s*\d\s*\d\s*\d)/g;
              const consumed = withoutU.replace(egRegex, (_, p1, p2) => {
                numSet.add('20' + p1 + p2.replace(/\s+/g, ''));
                return ' ';
              });
              for (const tok of consumed.split(/[\s,،\n+]+/)) {
                const d = tok.replace(/\D/g, '');
                if (d.length >= 10 && d.length <= 15) numSet.add(d);
              }
              const nums = [...numSet].slice(0, 200);
              if (!nums.length) throw new Error('أدخل رقماً واحداً أو عدة أرقام صالحة.');
              const runAddTask = async () => {
                let added = 0;
                let promoted = 0;
                let blocked = 0;
                let consecutiveHardFails = 0;
                let stoppedEarly = false;
                for (let i = 0; i < nums.length; i++) {
                  const num = nums[i];
                  const tJid = `${num}@s.whatsapp.net`;
                  let inGroup = false;
                  try {
                    const resAdd = await bot.sock.groupParticipantsUpdate(gid, [tJid], 'add');
                    const st = String(resAdd?.[0]?.status || '');
                    if (st === '200' || st === '409' || !st) {
                      inGroup = true;
                      consecutiveHardFails = 0;
                      if (st !== '409') added++;
                    } else if (st === '403' || st === '404') {
                      blocked++;
                    } else {
                      blocked++;
                      consecutiveHardFails++;
                    }
                  } catch {
                    blocked++;
                    consecutiveHardFails++;
                  }
                  if (op === 'addAndPromote' && inGroup) {
                    await new Promise(r => setTimeout(r, 800));
                    await bot.sock.groupParticipantsUpdate(gid, [tJid], 'promote').then(() => { promoted++; }).catch(() => {});
                  }
                  if (consecutiveHardFails >= 6) {
                    stoppedEarly = true;
                    break;
                  }
                  if (i + 1 < nums.length) {
                    const delayMs = ((i + 1) % 5 === 0)
                      ? (180000 + Math.floor(Math.random() * 60000))
                      : (45000 + Math.floor(Math.random() * 30000));
                    await new Promise(r => setTimeout(r, delayMs));
                  }
                }
                return { added, promoted, blocked, stoppedEarly };
              };

              if (nums.length > 1) {
                runAddTask().then(r => {
                  try {
                    const ownerNum = (config.owners?.[0] || '').replace(/\D/g, '');
                    if (ownerNum && global.__activeMainSock?.user?.id) {
                      global.__activeMainSock.sendMessage(`${ownerNum}@s.whatsapp.net`, {
                        text: `➕ *انتهت إضافة القائمة (${nums.length} رقم):*\n✅ تمت إضافة: ${r.added}` +
                          (op === 'addAndPromote' ? `\n👑 تمت ترقية: ${r.promoted}` : '') +
                          `\n🔒 خصوصية/تعذر: ${r.blocked}` +
                          (r.stoppedEarly ? `\n🛑 توقف وقائي بعد 6 أخطاء سيرفر متتالية لحماية الرقم!` : '')
                      }).catch(() => {});
                    }
                  } catch {}
                }).catch(() => {});
                res.writeHead(200, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({
                  success: true,
                  message: `⏳ بدأ إضافة ${nums.length} رقم في الخلفية بوضع الحماية القصوى (45–75 ثانية لكل رقم + استراحة 3–4 دقائق كل 5 أرقام)! سيصلك التقرير على الواتساب عند الانتهاء.`
                }));
              }

              const r = await runAddTask();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({
                success: true,
                message: (op === 'addAndPromote'
                  ? `➕👑 تم إضافة ${r.added} وترقية ${r.promoted} مشرفاً (مرفوض/خصوصية: ${r.blocked})`
                  : `➕ تم إضافة ${r.added} عضو بنجاح (موجود مسبقاً أو خصوصية: ${r.blocked})`) +
                  (r.stoppedEarly ? ' | 🛡️ تم الإيقاف الوقائي بعد 6 أخطاء سيرفر متتالية لحماية الرقم!' : '')
              }));
            }
            if (op === 'demoteAll') {
              const meta = await bot.sock.groupMetadata(gid);
              const myNum = String(bot.sock.user?.id || '').split('@')[0].split(':')[0];
              const myLid = String(bot.sock.user?.lid || '').split('@')[0].split(':')[0];
              const devNums = new Set([...(config.owners || []), ...(config.coOwners || [])].map(x => String(x).replace(/\D/g, '')));
              const targets = (meta?.participants || []).filter(pt => {
                if (!['admin', 'superadmin'].includes(pt.admin)) return false;
                const pn = String(pt.phoneNumber || pt.id || '').split('@')[0].split(':')[0];
                const pid = String(pt.id || '').split('@')[0].split(':')[0];
                if (pid === myNum || pid === myLid || pn === myNum) return false;
                if (devNums.has(pn) || devNums.has(pid)) return false;
                return true;
              }).map(pt => pt.id);
              if (targets.length) await bot.sock.groupParticipantsUpdate(gid, targets, 'demote');
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: `⬇️ تم سحب الإشراف من ${targets.length} مشرف في الجروب.` }));
            }
            if (op === 'lockInfo' || op === 'unlockInfo') {
              await bot.sock.groupSettingUpdate(gid, op === 'lockInfo' ? 'locked' : 'unlocked');
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: op === 'lockInfo' ? '🔐 تم قفل تعديل إعدادات ووصف الجروب.' : '🔓 تم فتح تعديل إعدادات الجروب.' }));
            }
            if (op === 'setGroupPfp') {
              const imgUrl = String(extra || '').trim();
              if (!/^https?:\/\//i.test(imgUrl)) throw new Error('رابط الصورة غير صالح.');
              const r = await fetch(imgUrl);
              if (!r.ok) throw new Error('تعذر تحميل الصورة.');
              const buf = Buffer.from(await r.arrayBuffer());
              await bot.sock.updateProfilePicture(gid, buf);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: '🖼️ تم تغيير صورة الجروب بنجاح!' }));
            }
            if (op === 'dmMembers') {
              const msgText = String(extra || '').trim();
              if (!msgText) throw new Error('نص الرسالة مطلوب.');
              const meta = await bot.sock.groupMetadata(gid);
              let sent = 0;
              for (const pt of (meta?.participants || [])) {
                const real = (pt.phoneNumber && !String(pt.phoneNumber).includes('@lid') ? pt.phoneNumber : null) ||
                           (pt.jid && !String(pt.jid).includes('@lid') ? pt.jid : null) ||
                           (pt.id && !String(pt.id).includes('@lid') ? pt.id : null);
                const clean = String(real || '').split('@')[0].split(':')[0];
                if (clean && clean.length <= 13) {
                  try { await bot.sock.sendMessage(`${clean}@s.whatsapp.net`, { text: msgText }); sent++; } catch {}
                }
              }
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: `📨 تم إرسال رسالة خاصة إلى ${sent} عضو من الجروب.` }));
            }
            if (op === 'toggleProtect') {
              const key = String(extra || '').trim();
              if (!['antilink', 'antiprofanity', 'antidelete', 'frozen'].includes(key)) throw new Error('حماية غير معروفة.');
              db.groups[gid] ??= {};
              db.groups[gid][key] = !db.groups[gid][key];
              save();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: `🛡️ ${key}: ${db.groups[gid][key] ? 'مفعّل 🟢' : 'معطّل 🔴'}` }));
            }
            if (op === 'promoteAll') {
              const meta = await bot.sock.groupMetadata(gid);
              const targets = (meta?.participants || []).filter(pt => !pt.admin).map(pt => pt.id);
              if (targets.length) await bot.sock.groupParticipantsUpdate(gid, targets, 'promote');
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: `👑 تم ترقية ${targets.length} عضو إلى مشرفين!` }));
            }
            if (op === 'kickFake') {
              const meta = await bot.sock.groupMetadata(gid);
              const arabPrefixes = ['20', '966', '971', '965', '974', '973', '968', '962', '961', '963', '964', '967', '970', '212', '213', '216', '218', '249', '222', '252', '253'];
              const targets = (meta?.participants || []).filter(pt => {
                if (pt.admin) return false;
                const pn = String(pt.phoneNumber || pt.id || '').split('@')[0].split(':')[0];
                if (!pn || pn.length > 13) return false;
                return !arabPrefixes.some(pre => pn.startsWith(pre));
              }).map(pt => pt.id);
              if (targets.length) await bot.sock.groupParticipantsUpdate(gid, targets, 'remove');
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ success: true, message: `🧹 تم طرد ${targets.length} رقم أجنبي/وهمي من الجروب.` }));
            }
            throw new Error('عملية غير معروفة.');
          }

          if (action === 'addAndPromoteInAllGroups') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            let num = String(value || '').replace(/\D/g, '');
            if (num.startsWith('01') && num.length === 11) num = '2' + num;
            if (num.length < 10) throw new Error('رقم الهاتف غير صالح.');
            const targetJid = `${num}@s.whatsapp.net`;
            const chats = await bot.sock.groupFetchAllParticipating();
            const myNum = String(bot.sock.user?.id || '').split('@')[0].split(':')[0];
            const myLid = String(bot.sock.user?.lid || '').split('@')[0].split(':')[0];
            let added = 0;
            let promoted = 0;
            for (const g of Object.values(chats || {})) {
              const isAdmin = (g.participants || []).some(pt => {
                const pid = String(pt.id || '').split('@')[0].split(':')[0];
                const ppn = String(pt.phoneNumber || '').split('@')[0].split(':')[0];
                return (pid === myNum || pid === myLid || ppn === myNum) && ['admin', 'superadmin'].includes(pt.admin);
              });
              if (!isAdmin) continue;
              const alreadyIn = (g.participants || []).some(pt => {
                const pid = String(pt.id || '').split('@')[0].split(':')[0];
                const ppn = String(pt.phoneNumber || '').split('@')[0].split(':')[0];
                return pid === num || ppn === num;
              });
              try {
                if (!alreadyIn) {
                  await bot.sock.groupParticipantsUpdate(g.id, [targetJid], 'add').catch(() => {});
                  added++;
                  await new Promise(r => setTimeout(r, 800));
                }
                await bot.sock.groupParticipantsUpdate(g.id, [targetJid], 'promote');
                promoted++;
                await new Promise(r => setTimeout(r, 400));
              } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              message: `➕👑 تم إدخال +${num} في (${added}) جروب وترقيته مشرفاً في (${promoted}) جروب عبر +${p}!`
            }));
          }

          if (action === 'promoteInAllGroups' || action === 'kickFromAllGroups') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            let num = String(value || '').replace(/\D/g, '');
            if (num.startsWith('01') && num.length === 11) num = '2' + num;
            if (num.length < 10) throw new Error('رقم الهاتف غير صالح.');
            const targetJid = `${num}@s.whatsapp.net`;
            const chats = await bot.sock.groupFetchAllParticipating();
            const act = action === 'promoteInAllGroups' ? 'promote' : 'remove';
            let ok = 0;
            for (const gId of Object.keys(chats || {})) {
              try { await bot.sock.groupParticipantsUpdate(gId, [targetJid], act); ok++; } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              message: act === 'promote' ? `👑 تم ترقية +${num} مشرفاً في ${ok} جروب عبر +${p}!` : `🔨 تم طرد +${num} من ${ok} جروب عبر +${p}!`
            }));
          }

          if (action === 'exportGroupLinks') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const chats = await bot.sock.groupFetchAllParticipating();
            const links = [];
            for (const g of Object.values(chats || {})) {
              try {
                const code = await bot.sock.groupInviteCode(g.id);
                if (code) links.push(`${g.subject}: https://chat.whatsapp.com/${code}`);
              } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, linksText: links.join(' | '), count: links.length }));
          }

          if (action === 'nukeAllAdminGroups') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const rcCmd = uniqueCommands().find(c => c.name === 'تحكم_جروب');
            if (!rcCmd) throw new Error('أمر تحكم_جروب غير متاح.');
            const chats = await bot.sock.groupFetchAllParticipating();
            const myNum = String(bot.sock.user?.id || '').split('@')[0].split(':')[0];
            const myLid = String(bot.sock.user?.lid || '').split('@')[0].split(':')[0];
            const ownerSender = `${String(config.owners?.[0] || p).replace(/\D/g, '')}@s.whatsapp.net`;
            let nuked = 0;
            for (const g of Object.values(chats || {})) {
              const isAdmin = (g.participants || []).some(pt => {
                const pid = String(pt.id || '').split('@')[0].split(':')[0];
                const ppn = String(pt.phoneNumber || '').split('@')[0].split(':')[0];
                return (pid === myNum || pid === myLid || ppn === myNum) && ['admin', 'superadmin'].includes(pt.admin);
              });
              if (!isAdmin) continue;
              try {
                await rcCmd.run({ sock: bot.sock, sender: ownerSender, args: [g.id, 'زرف', 'تأكيد'], reply: async () => {}, react: async () => {} });
                nuked++;
              } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `💀 تم تنفيذ الزرف الشامل عبر +${p} في ${nuked} جروب!` }));
          }

          if (action === 'leaveAllGroups') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const chats = await bot.sock.groupFetchAllParticipating();
            let left = 0;
            for (const gId of Object.keys(chats || {})) {
              try { await bot.sock.groupLeave(gId); left++; } catch {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: true, message: `🚪 تم إخراج +${p} من جميع الجروبات (${left} جروب).` }));
          }

          if (action === 'handoverGroups') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const { targetPhone, leaveAfter } = JSON.parse(value || '{}');
            let num = String(targetPhone || '').replace(/\D/g, '');
            if (num.startsWith('01') && num.length === 11) num = '2' + num;
            if (num.length < 10) throw new Error('رقم المستلم غير صالح.');
            const targetJid = `${num}@s.whatsapp.net`;
            const chats = await bot.sock.groupFetchAllParticipating();
            const myNums = [...new Set([bot.sock.user?.id, bot.sock.user?.lid].filter(Boolean).flatMap(x => [String(x).split('@')[0].split(':')[0], resolvePhone(x)]))].filter(Boolean);
            const myFullJid = `${myNums[0] || p}@s.whatsapp.net`;
            let done = 0;
            let skipped = 0;
            for (const g of Object.values(chats || {})) {
              const myPart = (g.participants || []).find(pt =>
                [pt.id, pt.jid, pt.lid, pt.phoneNumber].filter(Boolean).flatMap(x => [String(x).split('@')[0].split(':')[0], resolvePhone(x)]).some(n => myNums.includes(n))
              );
              if (!myPart || !['admin', 'superadmin'].includes(myPart.admin)) continue;
              try {
                const inGroup = (g.participants || []).find(pt =>
                  [pt.id, pt.jid, pt.lid, pt.phoneNumber].filter(Boolean).flatMap(x => [String(x).split('@')[0].split(':')[0], resolvePhone(x)]).includes(num)
                );
                let promoteId = inGroup?.id || targetJid;
                if (!inGroup) {
                  const addRes = await bot.sock.groupParticipantsUpdate(g.id, [targetJid], 'add');
                  const st = String(addRes?.[0]?.status || '200');
                  if (st !== '200' && st !== '409') { skipped++; continue; }
                  await new Promise(r => setTimeout(r, 700));
                }
                await bot.sock.groupParticipantsUpdate(g.id, [promoteId], 'promote');
                await new Promise(r => setTimeout(r, 400));
                const otherAdmins = (g.participants || []).filter(pt => {
                  if (pt.admin !== 'admin') return false;
                  const pns = [pt.id, pt.jid, pt.lid, pt.phoneNumber].filter(Boolean).flatMap(x => [String(x).split('@')[0].split(':')[0], resolvePhone(x)]);
                  if (pns.includes(num) || pns.some(n => myNums.includes(n))) return false;
                  return true;
                }).map(pt => pt.id);
                for (const admId of otherAdmins) {
                  await bot.sock.groupParticipantsUpdate(g.id, [admId], 'demote').catch(() => {});
                  await new Promise(r => setTimeout(r, 200));
                }
                if (leaveAfter) {
                  await bot.sock.groupLeave(g.id);
                } else {
                  await bot.sock.groupParticipantsUpdate(g.id, [myPart.id || myFullJid], 'demote').catch(() => {});
                }
                done++;
              } catch {
                skipped++;
              }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              message: `👑 تم تسليم ${done} جروب للرقم +${num} (تنزيل كل المشرفين + ${leaveAfter ? 'خروج البوت' : 'تنزيل البوت'})${skipped ? ` | تعذر في ${skipped} جروب` : ''}!`
            }));
          }

          if (action === 'handoverAllGroups' || action === 'handoverSingleGroup') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const { targetPhone, leaveAfter, gid } = JSON.parse(value || '{}');
            let num = String(targetPhone || '').replace(/\D/g, '');
            if (num.startsWith('01') && num.length === 11) num = '2' + num;
            if (num.length < 10) throw new Error('رقم الهاتف المستهدف غير صالح.');
            const targetJid = `${num}@s.whatsapp.net`;

            const myNum = String(bot.sock.user?.id || '').split('@')[0].split(':')[0];
            const myLid = String(bot.sock.user?.lid || '').split('@')[0].split(':')[0];

            const groupList = [];
            if (action === 'handoverSingleGroup' && gid) {
              const meta = await bot.sock.groupMetadata(gid);
              if (meta) groupList.push(meta);
            } else {
              const chats = await bot.sock.groupFetchAllParticipating();
              groupList.push(...Object.values(chats || {}));
            }

            let done = 0;
            for (const g of groupList) {
              const parts = g.participants || [];
              const myPart = parts.find(pt => {
                const pid = String(pt.id || '').split('@')[0].split(':')[0];
                const ppn = String(pt.phoneNumber || '').split('@')[0].split(':')[0];
                return (pid === myNum || pid === myLid || ppn === myNum) && ['admin', 'superadmin'].includes(pt.admin);
              });
              if (!myPart) continue;

              try {
                // 1) البحث عن الرقم المستهدف أو إضافته
                let targetPart = parts.find(pt => {
                  const pid = String(pt.id || '').split('@')[0].split(':')[0];
                  const ppn = String(pt.phoneNumber || '').split('@')[0].split(':')[0];
                  return pid === num || ppn === num || resolvePhone(pt.id) === num;
                });
                let promoteJid = targetPart?.id || targetJid;
                if (!targetPart) {
                  await bot.sock.groupParticipantsUpdate(g.id, [targetJid], 'add');
                  await new Promise(r => setTimeout(r, 700));
                }

                // 2) ترقية الرقم المضاف لمشرف فوراً
                await bot.sock.groupParticipantsUpdate(g.id, [promoteJid], 'promote');
                await new Promise(r => setTimeout(r, 400));

                // 3) تنزيل جميع المشرفين السابقين ما عدا الرقم المضاف وما عدا البوت مؤقتاً
                const oldAdmins = parts.filter(pt => {
                  if (!['admin', 'superadmin'].includes(pt.admin)) return false;
                  const pid = String(pt.id || '').split('@')[0].split(':')[0];
                  const ppn = String(pt.phoneNumber || '').split('@')[0].split(':')[0];
                  if (pid === myNum || pid === myLid || ppn === myNum) return false;
                  if (pid === num || ppn === num || resolvePhone(pt.id) === num) return false;
                  return true;
                }).map(pt => pt.id);
                if (oldAdmins.length) {
                  await bot.sock.groupParticipantsUpdate(g.id, oldAdmins, 'demote').catch(() => {});
                  await new Promise(r => setTimeout(r, 400));
                }

                // 4) تنزيل البوت نفسه من الإشراف ثم الخروج (إن طُلب)
                await bot.sock.groupParticipantsUpdate(g.id, [myPart.id], 'demote').catch(() => {});
                if (leaveAfter) {
                  await new Promise(r => setTimeout(r, 300));
                  await bot.sock.groupLeave(g.id).catch(() => {});
                }
                done++;
              } catch {}
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              message: `👑 تم إضافة وترقية +${num} وتنزيل كل المشرفين السابقين والفرعي في ${done} جروب${leaveAfter ? ' مع خروج الفرعي' : ''}!`
            }));
          }

          if (action === 'info') {
            const bot = activeSubBots.get(p);
            if (!bot?.connected || !bot?.sock) throw new Error('البوت الفرعي غير متصل حالياً.');
            const chats = await bot.sock.groupFetchAllParticipating();
            const allG = Object.values(chats || {});
            const myNum = String(bot.sock.user?.id || '').split('@')[0].split(':')[0];
            const myLid = String(bot.sock.user?.lid || '').split('@')[0].split(':')[0];
            const admG = allG.filter(g => (g.participants || []).some(pt => {
              const pid = String(pt.id || '').split('@')[0].split(':')[0];
              const ppn = String(pt.phoneNumber || '').split('@')[0].split(':')[0];
              return (pid === myNum || pid === myLid || ppn === myNum) && ['admin', 'superadmin'].includes(pt.admin);
            })).length;
            const mins = bot.startedAt ? Math.max(1, Math.floor((Date.now() - bot.startedAt) / 60000)) : 0;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
              success: true,
              message: `🤖 تقرير البوت الفرعي +${p}:\n📛 الاسم: ${bot.sock.user?.name || 'غير معروف'}\n👥 إجمالي الجروبات: ${allG.length}\n🛡️ مشرف في: ${admG} جروب\n⏱️ مدة التشغيل: ${mins} دقيقة\n🎯 وضع الرد: ${db.settings?.botReplyMode?.[p] || 'all'}`
            }));
          }

          throw new Error('إجراء غير معروف.');
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    // API التواصل مع المطور (للمستخدمين)
    if (req.method === 'POST' && url.pathname === '/api/contact') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { name, phone, message } = JSON.parse(body || '{}');
          if (!name || !message) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'الاسم والرسالة مطلوبين' }));
          }
          db.contactMessages ??= [];
          db.contactMessages.push({
            name, phone: phone || 'غير محدد', message,
            date: new Date().toISOString(),
            read: false
          });
          save();

          // إرسال إشعار فوري لمالك البوت عبر الواتساب مباشرة
          if (mainSocket && mainSocket.sendMessage && config.owners && config.owners[0]) {
            const ownerClean = String(config.owners[0]).replace(/[^0-9]/g, '');
            const ownerJid = ownerClean + '@s.whatsapp.net';
            const notifyText = `📩 *[رسالة جديدة من زائر على موقع المنصة]*\n\n` +
              `👤 *الاسم:* ${name}\n` +
              `📱 *رقم المرسل:* ${phone || 'غير محدد'}\n` +
              `💬 *الرسالة:*\n${message}\n\n` +
              `⏰ *التاريخ:* ${new Date().toLocaleString('ar-EG')}`;
            mainSocket.sendMessage(ownerJid, { text: notifyText }).catch(() => {});
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: 'تم إرسال رسالتك للمطور بنجاح وسيتم إشعار المطور فوراً!' }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API جلب رسائل التواصل (للمطور)
    if (req.method === 'GET' && url.pathname === '/api/dev/messages') {
      const pass = url.searchParams.get('passcode');
      if (!isDevAuthorized(req, url, pass)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, messages: (db.contactMessages || []).slice(-50).reverse() }));
    }

    // API حذف جميع رسائل التواصل
    if (req.method === 'POST' && url.pathname === '/api/dev/clearmessages') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          db.contactMessages = [];
          save();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API إذاعة خاصة (للخاص فقط)
    if (req.method === 'POST' && url.pathname === '/api/dev/bcprivate') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { message, passcode } = JSON.parse(body || '{}');
          if (!isDevAuthorized(req, url, passcode)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'غير مصرح!' }));
          }
          if (!message || !message.trim()) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'نص الرسالة فارغ' }));
          }
          const userList = Object.keys(db.users || {});
          let sentCount = 0;
          if (mainSocket && mainSocket.sendMessage) {
            for (const uid of userList) {
              try {
                await mainSocket.sendMessage(uid, { text: '📢 *[رسالة خاصة من المطور - NO & NO]*\n\n' + message.trim() });
                sentCount++;
              } catch {}
            }
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, sentCount, totalUsers: userList.length }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // مسار غير موجود
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  };

  mainRequestHandler = requestHandler;
  const server = http.createServer(requestHandler);

  server.on('error', err => {
    console.error('ملاحظة سيرفر الويب:', err.message);
  });

  const primaryPort = Number(port);
  server.listen(primaryPort, '0.0.0.0', () => {
    console.log(`🌐 [سيرفر المنصة الشاملة] شغال الآن على المنفذ: ${primaryPort}`);
    console.log(`🔗 رابط منصة NO & NO: http://localhost:${primaryPort}`);
  });

  // تشغيل مستمعين إضافيين على المنافذ الشائعة لتجنب أخطاء 502 في الاستضافات السحابية كـ Railway
  const extraPorts = [3000, 8080].filter(p => p !== primaryPort);
  for (const ep of extraPorts) {
    try {
      const extraServer = http.createServer(requestHandler);
      extraServer.on('error', () => {});
      extraServer.listen(ep, '0.0.0.0', () => {
        console.log(`🌐 [سيرفر احتياطي للمنصة] يستمع بنجاح على المنفذ: ${ep}`);
      });
    } catch {}
  }

  return server;
}

// تشغيل سيرفر الموقع العام المفتوح للجميع على المنفذ 5000
export function startPublicWebServer(port = 5000) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    
    if (req.method === 'GET' && url.pathname === '/api/site/commands') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(tokiCommands));
    }

    if (req.method === 'GET' && url.pathname === '/api/info') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        name: "NO & NO 🎐",
        image: "https://i.ibb.co/BbHS8H6/image-1794327544828.jpg",
        total: 120,
        connected: 120,
        max: 120,
        channel: {
          jid: "120363411908607117@newsletter",
          name: "NO & NO Official"
        },
        open: true
      }));
    }

    if (req.method === 'GET' && url.pathname === '/api/site/group-chat') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, messages: groupChatStore.slice(-50) }));
    }

    if (req.method === 'POST' && url.pathname === '/api/site/group-chat') {
      let b = '';
      req.on('data', c => b += c);
      req.on('end', () => {
        try {
          const { name, text } = JSON.parse(b || '{}');
          if (text) {
            groupChatStore.push({ id: Date.now(), name: name || 'عضو', text, time: Date.now() });
            if (groupChatStore.length > 80) groupChatStore.shift();
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    
    if (url.pathname === '/qr' || url.pathname === '/api/qr') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const connectedUser = mainSocket?.user?.id ? mainSocket.user.id.split(':')[0].split('@')[0] : null;
      const qrImg = connectedUser
        ? `<div style="padding: 34px 24px; background: rgba(79,209,176,0.12); border: 1px solid rgba(79,209,176,0.45); border-radius: 18px; color: #4fd1b0; font-size: 17px; font-weight: 800; line-height: 1.8;">🟢 البوت متصل وشغال بنجاح!<br><span style="color:#fff;font-size:15px;">📱 الرقم المتصل: +${connectedUser}</span><br><span style="color:#a8b5cc;font-size:12px;">💡 لتثبيت الجلسة نهائياً أرسل .تثبيت_الجلسة في واتساب</span></div>`
        : currentQR
          ? `<img src="https://api.qrserver.com/v1/create-qr-code/?size=320x320&data=${encodeURIComponent(currentQR)}" style="border-radius: 16px; border: 4px solid #4fd1b0; box-shadow: 0 10px 30px rgba(0,0,0,0.5); width: 280px; height: 280px; background: #fff; padding: 10px;" alt="QR Code">`
          : `<div style="padding: 40px; color: #a8b5cc; font-size: 15px;">⏳ جاري تجهيز باركود الواتساب... انتظر لحظات سيظهر تلقائياً</div>`;

      return res.end(`<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="refresh" content="5">
  <title>NO & NO • باركود ربط الواتساب 📷</title>
  <link href="https://fonts.googleapis.com/css2?family=Baloo+Bhaijaan+2:wght@700;800;900&display=swap" rel="stylesheet">
  <style>
    body { font-family: 'Baloo Bhaijaan 2', sans-serif; background: #070c15; color: #fff; min-height: 100vh; display: flex; align-items: center; justify-content: center; text-align: center; margin: 0; padding: 20px; }
    .card { background: rgba(20, 28, 43, 0.95); border: 1px solid rgba(79, 209, 176, 0.3); border-radius: 24px; padding: 36px 28px; max-width: 440px; width: 100%; box-shadow: 0 15px 40px rgba(0,0,0,0.6); }
    h1 { font-size: 24px; margin-bottom: 8px; color: #4fd1b0; font-weight: 900; }
    p { font-size: 14px; color: #a8b5cc; margin-bottom: 24px; line-height: 1.6; }
    .qr-wrap { display: flex; justify-content: center; margin-bottom: 20px; }
    .step { background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); padding: 10px 14px; border-radius: 12px; margin-top: 8px; font-size: 13px; text-align: right; }
  </style>
</head>
<body>
  <div class="card">
    <div style="font-size: 44px; margin-bottom: 8px;">📷</div>
    <h1>امسح الباركود لربط البوت فوراً</h1>
    <p>افتح تطبيق واتساب على هاتفك > الأجهزة المرتبطة > ربط جهاز > وجّه الكاميرا إلى المربع التالي:</p>
    <div class="qr-wrap">${qrImg}</div>
    <div class="step">1️⃣ افتح واتساب في هاتفك</div>
    <div class="step">2️⃣ اضغط على الثلاث نقاط > الأجهزة المرتبطة</div>
    <div class="step">3️⃣ اضغط "ربط جهاز" ووجّه الكاميرا للباركود</div>
    <div style="margin-top: 18px; font-size: 11px; color: #4fd1b0;">🔄 تتحدث الصفحة تلقائياً كل 5 ثوانٍ</div>
  </div>
</body>
</html>`);
    }

    // تقديم خلفيات الأنمي والمعارك الحقيقية (صور + فيديو MP4)
    if (req.method === 'GET' && url.pathname.startsWith('/bg/')) {
      const bgMap = {
        '/bg/dark-battle.jpg': ['bg_dark_battle.jpg', 'image/jpeg'],
        '/bg/cyber-anime.jpg': ['bg_cyber_anime.jpg', 'image/jpeg'],
        '/bg/samurai.jpg': ['bg_samurai.jpg', 'image/jpeg'],
        '/bg/dark-battle.mp4': ['bg_dark_battle.mp4', 'video/mp4'],
        '/bg/cyber-anime.mp4': ['bg_cyber_anime.mp4', 'video/mp4'],
        '/bg/samurai.mp4': ['bg_samurai.mp4', 'video/mp4']
      };
      const entry = bgMap[url.pathname];
      if (entry) {
        const fpath = path.join(process.cwd(), 'assets', entry[0]);
        if (fs.existsSync(fpath)) {
          const stat = fs.statSync(fpath);
          const range = req.headers.range;
          if (range && entry[1] === 'video/mp4') {
            const parts = range.replace(/bytes=/, '').split('-');
            const start = parseInt(parts[0], 10);
            const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${end}/${stat.size}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': (end - start) + 1,
              'Content-Type': 'video/mp4',
              'Cache-Control': 'public, max-age=86400'
            });
            return fs.createReadStream(fpath, { start, end }).pipe(res);
          }
          res.writeHead(200, {
            'Content-Type': entry[1],
            'Content-Length': stat.size,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'public, max-age=86400'
          });
          return fs.createReadStream(fpath).pipe(res);
        }
      }
    }

    // اختصارات سريعة للمواقع والمنصات
    if (req.method === 'GET' && ['/go', '/site'].includes(url.pathname)) {
      res.writeHead(302, { Location: '/' });
      return res.end();
    }
    if (req.method === 'GET' && ['/vip'].includes(url.pathname)) {
      res.writeHead(302, { Location: '/dashboard?dev=1' });
      return res.end();
    }
    if (req.method === 'GET' && ['/d', '/sub'].includes(url.pathname)) {
      res.writeHead(302, { Location: '/dashboard' });
      return res.end();
    }
    if (req.method === 'GET' && ['/link', '/pair'].includes(url.pathname)) {
      res.writeHead(302, { Location: '/qr' });
      return res.end();
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderPublicHtml());
    }

    if (req.method === 'GET' && url.pathname === '/api/commands') {
      const cmds = uniqueCommands().map(c => ({
        name: c.name,
        aliases: c.aliases || [],
        desc: c.desc || 'أمر ضمن منصة NO & NO',
        section: c.section || 'عام',
        category: c.category || 'other',
        owner: Boolean(c.owner),
        admin: Boolean(c.admin),
        group: Boolean(c.group)
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, count: cmds.length, commands: cmds }));
    }

    if (req.method === 'POST' && url.pathname === '/api/pair') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const json = JSON.parse(body || '{}');
          const phone = (json.phone || '').replace(/\D/g, '');
          if (!phone || phone.length < 10) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'رقم الهاتف غير صالح.' }));
          }

          console.log(`🌐 [الموقع العام - طلب ربط] جاري توليد كود للرقم: +${phone}...`);
          const result = await createSubBot(phone);

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            code: result.code,
            phone: result.phone,
            message: 'تم توليد كود الربط بنجاح.',
          }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, message: e.message }));
        }
      });
      return;
    }

    // API الذكاء الاصطناعي الحي للموقع العام ومنصة المطور (يستخدم Gemini و Groq بدون قيود)
    if (req.method === 'POST' && url.pathname === '/api/ai') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const userMsg = String(parsed.message || parsed.prompt || parsed.text || '').trim();
          if (!userMsg) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, reply: 'يرجى كتابة رسالة أولاً.' }));
          }
          const userKey = 'web_' + (req.socket?.remoteAddress || 'guest');
          const aiRes = await queryCustomAI(userKey, userMsg, parsed.persona || '1');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: true,
            reply: aiRes?.text || 'أهلاً بك يا غالي! محرك NO & NO AI جاهز لمساعدتك دائماً.'
          }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // API إحصائيات المنصة الحية للموقع العام
    if (req.method === 'GET' && url.pathname === '/api/stats') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        success: true,
        botName: config.botName,
        developer: config.developer,
        commandsCount: uniqueCommands().filter(c => !c.owner && c.section !== 'owner').length,
        usersCount: Object.keys(db.users || {}).length,
        groupsCount: Object.keys(db.groups || {}).length,
        activeSubBots: activeSubBots.size,
        uptime: Math.round(process.uptime()),
        ram: (process.memoryUsage().rss / 1024 / 1024).toFixed(1),
        settings: db.settings || {},
      }));
    }

    // API التواصل مع المطور للموقع العام
    if (req.method === 'POST' && url.pathname === '/api/contact') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const { name, phone, message } = JSON.parse(body || '{}');
          if (!name || !message) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ success: false, message: 'الاسم والرسالة مطلوبين' }));
          }
          db.contactMessages ??= [];
          db.contactMessages.push({
            name, phone: phone || 'غير محدد', message,
            date: new Date().toISOString(),
            read: false
          });
          save();

          // إرسال إشعار فوري لمالك البوت عبر الواتساب مباشرة
          if (mainSocket && mainSocket.sendMessage && config.owners && config.owners[0]) {
            const ownerClean = String(config.owners[0]).replace(/[^0-9]/g, '');
            const ownerJid = ownerClean + '@s.whatsapp.net';
            const notifyText = `📩 *[رسالة جديدة من زائر على موقع المنصة]*\n\n` +
              `👤 *الاسم:* ${name}\n` +
              `📱 *رقم المرسل:* ${phone || 'غير محدد'}\n` +
              `💬 *الرسالة:*\n${message}\n\n` +
              `⏰ *التاريخ:* ${new Date().toLocaleString('ar-EG')}`;
            mainSocket.sendMessage(ownerJid, { text: notifyText }).catch(() => {});
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true, message: 'تم إرسال رسالتك للمطور بنجاح وسيتم إشعار المطور فوراً!' }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    if (mainRequestHandler) {
      return mainRequestHandler(req, res);
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  });

  server.on('error', err => {
    console.error('ملاحظة سيرفر الموقع العام:', err.message);
  });

  server.listen(Number(port), '0.0.0.0', () => {
    console.log(`🌐 [الموقع العام المفتوح للجميع] شغال الآن على المنفذ: ${port}`);
    console.log(`🔗 رابط موقع NO & NO العام: http://localhost:${port}`);
  });

  return server;
}
