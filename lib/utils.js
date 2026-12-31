import fs from 'fs';
import path from 'path';

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const rand = a => a[Math.floor(Math.random() * a.length)];
export const randInt = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;

// خريطة تحويل معرفات LID إلى أرقام الهواتف الدولية الحقيقية للمستخدمين مع حفظ دائم على القرص
const LID_MAP_FILE = path.join(process.cwd(), 'database', 'lid_map.json');
export const lidToPhoneMap = new Map();

export function loadLidMap() {
  try {
    if (fs.existsSync(LID_MAP_FILE)) {
      const data = JSON.parse(fs.readFileSync(LID_MAP_FILE, 'utf8') || '{}');
      for (const [k, v] of Object.entries(data)) {
        if (k && v) lidToPhoneMap.set(String(k), String(v));
      }
    }
  } catch {}
  // بذور معرفات المطور الأساسية
  if (!lidToPhoneMap.has('201924162879501')) lidToPhoneMap.set('201924162879501', '201225622948');
  if (!lidToPhoneMap.has('279981150236798')) lidToPhoneMap.set('279981150236798', '201225622948');
}

export function saveLidMap() {
  try {
    const dir = path.dirname(LID_MAP_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const obj = {};
    for (const [k, v] of lidToPhoneMap.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(LID_MAP_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch {}
}

loadLidMap();

export const rememberLid = (lid, phone) => {
  if (!lid || !phone) return;
  const lNum = String(lid).split('@')[0].split(':')[0].replace(/\D/g, '');
  const pNum = String(phone).split('@')[0].split(':')[0].replace(/\D/g, '');
  // نحفظ تحويل الـ LID (الذي يكون عادة 14 أو 15 رقماً) إلى رقم الهاتف الحقيقي (أقل أو يساوي 13 رقماً)
  if (lNum && pNum && lNum !== pNum && lNum.length >= 14 && pNum.length <= 13) {
    if (lidToPhoneMap.get(lNum) !== pNum) {
      lidToPhoneMap.set(lNum, pNum);
      saveLidMap();
    }
  }
};

export const resolvePhone = j => {
  const str = String(j || '');
  const rawNum = str.split('@')[0].split(':')[0].replace(/\D/g, '');
  if (lidToPhoneMap.has(rawNum)) {
    return lidToPhoneMap.get(rawNum);
  }
  return rawNum;
};

export const numOf = j => {
  const str = String(j || '');
  const rawNum = str.split('@')[0].split(':')[0].replace(/\D/g, '');
  if (lidToPhoneMap.has(rawNum)) {
    return lidToPhoneMap.get(rawNum);
  }
  return rawNum;
};

export const lidMap = lidToPhoneMap;

export const ids = p => [p.id, p.jid, p.lid, p.phoneNumber].filter(Boolean);
export const money = n => Math.floor(Number(n) || 0).toLocaleString('en-US');
export const isUrl = s => /^https?:\/\/\S+$/i.test(s || '');
export const bar = (v, max, len = 10) => {
  const f = Math.max(0, Math.min(len, Math.round((v / max) * len)));
  return '█'.repeat(f) + '░'.repeat(len - f);
};

export const getRank = lv => {
  if (lv >= 50) return '⚡ إلهي (Immortal)';
  if (lv >= 35) return '👑 أسطوري (Master)';
  if (lv >= 20) return '💎 ألماسي (Diamond)';
  if (lv >= 10) return '🥇 فارس (Gold)';
  if (lv >= 5) return '🥈 محارب (Silver)';
  return '🥉 مبتدئ (Bronze)';
};

export function parseToggle(a) {
  a = String(a || '').toLowerCase();
  if (['on', 'تشغيل', 'تفعيل', 'فتح', '1', 'نعم'].includes(a)) return true;
  if (['off', 'ايقاف', 'إيقاف', 'تعطيل', 'قفل', '0', 'لا'].includes(a)) return false;
  return null;
}

export function fmtDur(ms) {
  let s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60); s %= 60;
  const out = [];
  if (d) out.push(`${d} يوم`);
  if (h) out.push(`${h} ساعة`);
  if (m) out.push(`${m} دقيقة`);
  if (s || !out.length) out.push(`${s} ثانية`);
  return out.join(' و');
}

const egyptFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

export function getEgyptNow(date = new Date()) {
  const parts = {};
  for (const p of egyptFmt.formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  const hour = parseInt(parts.hour, 10) % 24;
  const minute = parseInt(parts.minute, 10);
  const second = parseInt(parts.second, 10);
  const pad = n => String(n).padStart(2, '0');
  return {
    year: parseInt(parts.year, 10),
    month: parseInt(parts.month, 10),
    day: parseInt(parts.day, 10),
    hour,
    minute,
    second,
    totalMinutes: hour * 60 + minute,
    time24: `${pad(hour)}:${pad(minute)}`,
    dateKey: `${parts.year}-${parts.month}-${parts.day}`
  };
}

export function parseTime24(raw = '') {
  const norm = String(raw)
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .trim();
  const m = norm.match(/^(\d{1,2})(?::(\d{1,2}))?$/);
  if (!m) return null;
  const hour = parseInt(m[1], 10);
  const minute = m[2] !== undefined ? parseInt(m[2], 10) : 0;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const pad = n => String(n).padStart(2, '0');
  return { hour, minute, totalMinutes: hour * 60 + minute, label: `${pad(hour)}:${pad(minute)}` };
}

export function isWithinTimeWindow(nowMins, closeMins, openMins) {
  if (closeMins === openMins) return false;
  if (closeMins > openMins) return nowMins >= closeMins || nowMins < openMins;
  return nowMins >= closeMins && nowMins < openMins;
}

// توحيد النص العربي للمقارنة
export const normAr = s => String(s).toLowerCase()
  .replace(/[\u064B-\u0652\u0640]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/\s+/g, ' ').trim();

export async function getBuffer(url, max = 95 * 1024 * 1024) {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, redirect: 'follow' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const len = Number(r.headers.get('content-length') || 0);
  if (len > max) throw new Error('الملف كبير جدًا (أكتر من 95MB)');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > max) throw new Error('الملف كبير جدًا (أكتر من 95MB)');
  return { buffer: buf, mime: (r.headers.get('content-type') || '').split(';')[0], headers: r.headers };
}

export async function getJson(url, opts) {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, ...opts });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

import { spawn } from 'child_process';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';

export function getFfmpegPath() {
  return ffmpegInstaller?.path || 'ffmpeg';
}

// تحويل أي ملف صوتي أو فيديو إلى OGG Opus نقي متوافق 100% مع مشغل واتساب Voice Note
export async function toOpusAudio(buffer) {
  return new Promise((resolve, reject) => {
    try {
      const ffmpegBin = getFfmpegPath();
      const ffmpeg = spawn(ffmpegBin, [
        '-i', 'pipe:0',
        '-vn',
        '-c:a', 'libopus',
        '-b:a', '48k',
        '-vbr', 'on',
        '-ac', '1',
        '-ar', '48000',
        '-f', 'opus',
        'pipe:1',
      ]);
      const chunks = [];
      ffmpeg.stdout.on('data', c => chunks.push(c));
      ffmpeg.on('close', code => {
        if (code === 0 && chunks.length > 0) resolve(Buffer.concat(chunks));
        else reject(new Error('ffmpeg failed with code ' + code));
      });
      ffmpeg.on('error', reject);
      ffmpeg.stdin.end(buffer);
    } catch (e) {
      reject(e);
    }
  });
}

// دالة ذكية لإرسال أي صوت بشكل موثوق بدون خطأ "المقطع الصوتي غير متوفر بسبب وجود خلل"
export async function safeSendAudio(sock, jid, buffer, opts = {}, quoted = null) {
  const isPttRequested = opts.ptt ?? true;
  let audioBuffer = buffer;
  let mimetype = 'audio/ogg; codecs=opus';
  let ptt = false;

  // فحص صيغة الـ Buffer عبر البايتات السحرية (Magic Bytes)
  const isOgg = buffer.length > 4 && buffer.slice(0, 4).toString('ascii') === 'OggS';
  const isMp3 = buffer.length > 3 && (buffer.slice(0, 3).toString('ascii') === 'ID3' || (buffer[0] === 0xFF && (buffer[1] & 0xE0) === 0xE0));

  if (isOgg) {
    mimetype = 'audio/ogg; codecs=opus';
    ptt = isPttRequested;
  } else if (isPttRequested) {
    try {
      const opus = await toOpusAudio(buffer);
      if (opus && opus.length > 50) {
        audioBuffer = opus;
        mimetype = 'audio/ogg; codecs=opus';
        ptt = true;
      }
    } catch {
      // إذا فشل التحويل إلى Opus، يتم الإرسال بصيغة الملف الأصلية لتجنب خطأ تشفير واتساب
      mimetype = isMp3 ? 'audio/mpeg' : 'audio/mp4';
      ptt = false;
    }
  } else {
    mimetype = isMp3 ? 'audio/mpeg' : 'audio/mp4';
    ptt = false;
  }

  const quoteOpt = (quoted && !quoted.key?.fromMe) ? { quoted } : {};
  return sock.sendMessage(jid, {
    audio: audioBuffer,
    mimetype,
    ptt,
    ...opts,
  }, quoteOpt);
}

/**
 * تنفيذ إجراءات الأعضاء في المجموعات (ترقية / تنزيل / طرد) بدقة عالية مع دعم LID و Phone JID
 * وفحص حالة الرد الفعلية من سيرفر واتساب بدلاً من الافتراض
 */
export async function execGroupParticipantAction(sock, jid, target, action, partOf = null, meta = null) {
  if (!target) return { ok: false, error: 'لم يتم تحديد العضو.' };

  // استخدام بيانات المجموعة المخبّأة إن وُجدت للسرعة، ولا نجلب من السيرفر إلا عند الحاجة
  let freshMeta = meta?.participants?.length ? meta : null;
  if (!freshMeta) {
    try {
      freshMeta = await sock.groupMetadata(jid);
    } catch {
      freshMeta = meta;
    }
  }

  // فحص صلاحية البوت أولاً من بيانات المجموعة الحديثة
  if (freshMeta?.participants) {
    const botIds = [sock.user?.id, sock.user?.lid].filter(Boolean).flatMap(x => [numOf(x), resolvePhone(x)]).filter(Boolean);
    const botPart = freshMeta.participants.find(x => {
      const xNums = ids(x).flatMap(id => [numOf(id), resolvePhone(id)]).filter(Boolean);
      return xNums.some(n => botIds.includes(n));
    });
    if (botPart && !botPart.admin) {
      return { ok: false, status: '403', error: 'يجب ترقية البوت لمشرف (أدمن) في المجموعة أولاً قبل تنفيذ هذا الأمر!' };
    }
  }

  let p = null;
  if (freshMeta?.participants) {
    const tNums = [numOf(target), resolvePhone(target)].filter(Boolean);
    p = freshMeta.participants.find(x => {
      if (x.id === target || x.lid === target || x.jid === target || x.phoneNumber === target) return true;
      const xNums = ids(x).flatMap(id => [numOf(id), resolvePhone(id)]).filter(Boolean);
      return xNums.some(n => tNums.includes(n));
    }) || null;
  }
  if (!p && typeof partOf === 'function') {
    p = partOf(target);
  }

  if (p) {
    if (p.admin === 'superadmin' && (action === 'demote' || action === 'remove')) {
      return { ok: false, status: '403', error: 'لا يمكن تنزيل أو طرد منشئ المجموعة الأصلي (صاحب الجروب)!' };
    }
    if (action === 'demote' && !p.admin) {
      return { ok: false, status: '400', error: 'هذا العضو ليس مشرفاً في المجموعة بالفعل!' };
    }
    if (action === 'promote' && p.admin) {
      return { ok: false, status: '400', error: 'هذا العضو مشرف في المجموعة بالفعل!' };
    }
  }

  const rawCandidates = [];
  if (p) {
    if (p.id) rawCandidates.push(p.id);
    if (freshMeta?.addressingMode === 'lid') {
      if (p.lid) rawCandidates.push(p.lid);
      if (p.jid) rawCandidates.push(p.jid);
      if (p.phoneNumber) rawCandidates.push(p.phoneNumber);
    } else {
      if (p.jid) rawCandidates.push(p.jid);
      if (p.phoneNumber) rawCandidates.push(p.phoneNumber);
      if (p.lid) rawCandidates.push(p.lid);
    }
  }
  rawCandidates.push(target);

  // إزالة التكرار وضمان صيغة JID صالحة
  const candidates = [...new Set(rawCandidates.filter(Boolean).map(c => c.includes('@') ? c : c + '@s.whatsapp.net'))];

  let lastStatus = null;
  for (const cand of candidates) {
    try {
      const res = await sock.groupParticipantsUpdate(jid, [cand], action);
      const item = Array.isArray(res) ? res[0] : null;
      if (!item) {
        lastStatus = 'no_response';
        continue;
      }
      const status = String(item.status || '');
      lastStatus = status;
      if (status === '200') {
        return { ok: true, jid: item.jid || cand };
      }
      if (status === '403' || status === '401') {
        return { ok: false, status, error: 'صلاحية مرفوضة: تأكد أن البوت مشرف (أدمن)، وأنه لا يمكن تنزيل أو طرد منشئ المجموعة الأصلي.' };
      }
      if (status === '406' || status === '409') {
        return { ok: false, status, error: 'واتساب رفض تنفيذ الإجراء (تأكد من صلاحيات البوت ورتبة العضو).' };
      }
    } catch (e) {
      const msg = String(e?.message || e);
      if (msg.includes('403') || msg.includes('not-authorized')) {
        return { ok: false, status: '403', error: 'صلاحية مرفوضة: يجب أن يكون البوت مشرفاً في المجموعة.' };
      }
    }
  }

  return {
    ok: false,
    status: lastStatus,
    error: `فشل تنفيذ الإجراء على العضو (كود واتساب: ${lastStatus || 'غير متاح'}). تأكد أن البوت مشرف وأن العضو داخل المجموعة.`
  };
}
