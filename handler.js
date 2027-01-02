import fs from 'fs';
import path from 'path';
import pino from 'pino';
import config from './config.js';
import { commands, uniqueCommands } from './lib/loader.js';
import { mainMenu, sectionMenu, secretOwnerMenu } from './lib/menu.js';
import sections from './lib/sections.js';
import { db, user, group, save } from './lib/db.js';
import { numOf, ids, randInt, money, normAr, getRank, safeSendAudio, rememberLid, resolvePhone, lidMap } from './lib/utils.js';
import { downloadMediaMessage } from './lib/baileys.js';
import { pushError } from './lib/logs.js';
import { games } from './lib/state.js';
import { humanize } from './lib/humanizer.js';
import { getActiveTheme, getThemeBanner, getFixedBannerMedia, getFixedBannerBuffer, getThemeReaction, isCardImageEnabled } from './lib/theme_engine.js';
import { sendMainMenuWithSections, sendSectionMenuWithCommands, sendChannelUrlReply } from './lib/interactive.js';
import { containsHeavyProfanity } from './lib/profanity_filter.js';
import { queryCustomAI } from './lib/no_ai_engine.js';
import { activeSubBots } from './lib/subbot_server.js';
import { electGroupSpeaker } from './lib/anti_conflict.js';

let _cachedBotPtvBuf = null;
function getBotPtvBuffer() {
  if (_cachedBotPtvBuf) return _cachedBotPtvBuf;
  try {
    const ptvPath = path.join(process.cwd(), 'assets', 'bot_ptv.mp4');
    if (fs.existsSync(ptvPath)) {
      _cachedBotPtvBuf = fs.readFileSync(ptvPath);
      return _cachedBotPtvBuf;
    }
  } catch {}
  return null;
}

const sendBotPtvTo = (sock, jid, m) => {
  const buf = getBotPtvBuffer();
  if (!buf) return Promise.resolve();
  return sock.sendMessage(jid, {
    video: buf,
    ptv: true,
    mimetype: 'video/mp4'
  }, { quoted: m }).catch(() => {});
};

let _cachedVerifiedBadgeBuf = null;
function getVerifiedBadgeBuffer() {
  if (_cachedVerifiedBadgeBuf) return _cachedVerifiedBadgeBuf;
  try {
    const p = path.join(process.cwd(), 'assets', 'verified_badge.webp');
    if (fs.existsSync(p)) {
      _cachedVerifiedBadgeBuf = fs.readFileSync(p);
      return _cachedVerifiedBadgeBuf;
    }
  } catch {}
  return null;
}

const sendStickerReact = async (sock, jid, targetKey, fallbackEmoji = '☑️') => {
  const buf = getVerifiedBadgeBuffer();
  if (buf) {
    try {
      return await sock.sendMessage(jid, {
        stickerReaction: {
          key: targetKey,
          sticker: buf,
          isAnimated: false,
          width: 512,
          height: 512
        }
      });
    } catch {}
  }
  return sock.sendMessage(jid, { react: { text: fallbackEmoji, key: targetKey } }).catch(() => {});
};

const groupSpamMap = new Map();
const memberModeCooldown = new Map();

const logger = pino({ level: 'silent' });
const metaCache = new Map();
const userCooldown = new Map();
const processedMsgIds = new Map(); // منع تكرار تنفيذ نفس الرسالة/الأمر نهائياً

// تنظيف دوري للذاكرة كل 10 دقائق لضمان استقرار البوت في مئات المجموعات
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of metaCache.entries()) {
    if (now - v.t > 120000) metaCache.delete(k);
  }
  for (const [k, t] of userCooldown.entries()) {
    if (now - t > 10000) userCooldown.delete(k);
  }
  for (const [k, v] of groupSpamMap.entries()) {
    if (now - (v?.t || v || 0) > 60000) groupSpamMap.delete(k);
  }
  for (const [k, t] of memberModeCooldown.entries()) {
    if (now - t > 120000) memberModeCooldown.delete(k);
  }
  for (const [k, t] of processedMsgIds.entries()) {
    if (now - t > 300000) processedMsgIds.delete(k);
  }
}, 600000);

export async function getMeta(sock, jid) {
  const c = metaCache.get(jid);
  if (c && Date.now() - c.t < 60000) return c.meta;
  try {
    const meta = await sock.groupMetadata(jid);
    metaCache.set(jid, { t: Date.now(), meta });
    return meta;
  } catch (e) {
    if (c?.meta) return c.meta; // استخدام آخر بيانات مخزنة عند حدوث Rate Limit
    throw e;
  }
}
export const clearMeta = jid => metaCache.delete(jid);

const seenGroupStatusIds = new Set();
const groupStatusCooldown = new Map();
export async function handleGroupStatusStanza(sock, node) {
  try {
    const attrs = node?.attrs || {};
    const groupJid = attrs.from;
    if (!groupJid || !groupJid.endsWith('@g.us')) return;
    if (attrs.type === 'reaction') return;
    const g = group(groupJid);
    if (!g?.antistatus) return;

    // 1) تجاهل أي حالة قديمة (أقدم من 60 ثانية) لتفادي إعادة التنبيه بعد إعادة الاتصال
    const stTs = Number(attrs.t || 0);
    if (stTs > 1000000000 && (Date.now() / 1000 - stTs) > 60) return;

    // 2) منع تكرار معالجة نفس الحالة
    const msgId = attrs.id || attrs.stanza_id;
    if (!msgId) return;
    const dedupKey = `${groupJid}:${msgId}`;
    if (seenGroupStatusIds.has(dedupKey)) return;
    seenGroupStatusIds.add(dedupKey);
    setTimeout(() => seenGroupStatusIds.delete(dedupKey), 600000);

    const rawSender = attrs.participant_pn || attrs.participant || '';
    if (!rawSender) return;
    const senderNum = numOf(resolvePhone(rawSender) || rawSender);

    // 3) كول داون 20 ثانية لكل عضو داخل نفس الجروب
    const cdKey = `${groupJid}:${senderNum}`;
    const lastHit = groupStatusCooldown.get(cdKey) || 0;
    if (Date.now() - lastHit < 20000) return;
    groupStatusCooldown.set(cdKey, Date.now());
    const botNums = [sock.user?.id, sock.user?.lid, config.botNumber].filter(Boolean).flatMap(x => [numOf(x), resolvePhone(x)]).filter(Boolean);
    if (botNums.includes(senderNum)) return;

    const ownerNums = [...(config.owners || []), ...(config.coOwners || []), ...(db.settings?.owners || [])].flatMap(o => [numOf(o), resolvePhone(o)]).filter(Boolean);
    if (ownerNums.includes(senderNum)) return;

    const meta = await getMeta(sock, groupJid).catch(() => null);
    const parts = meta?.participants || [];
    const senderPart = parts.find(p => ids(p).some(x => [senderNum, numOf(rawSender)].includes(numOf(x)) || [senderNum].includes(resolvePhone(x))));
    if (senderPart?.admin) return;

    const isBotAdmin = Boolean(parts.find(p => ids(p).some(x => botNums.includes(numOf(x)) || botNums.includes(resolvePhone(x))))?.admin);
    const targetJid = senderPart?.id || attrs.participant || rawSender;

    if (isBotAdmin && attrs.id) {
      await sock.sendMessage(groupJid, {
        delete: { remoteJid: groupJid, fromMe: false, id: attrs.id, participant: attrs.participant || targetJid }
      }).catch(() => {});
      if (attrs.participant_pn && attrs.participant_pn !== (attrs.participant || targetJid)) {
        await sock.sendMessage(groupJid, {
          delete: { remoteJid: groupJid, fromMe: false, id: attrs.id, participant: attrs.participant_pn }
        }).catch(() => {});
      }
    }

    g.statusWarns ??= {};
    g.statusWarns[senderNum] = (g.statusWarns[senderNum] || 0) + 1;
    const n = g.statusWarns[senderNum];
    let msg = `╭━━━〔 ⚠️ *حالة المجموعة ممنوعة* 〕━━━╮\n│\n│ 🚫 عذراً @${senderNum}، نشر حالات المجموعة مخصص للمشرفين فقط.\n│ ⚠️ تحذير: *${n} / 2*\n`;
    if (n >= 2) {
      if (isBotAdmin) {
        await sock.groupParticipantsUpdate(groupJid, [targetJid], 'remove').catch(() => {});
        delete g.statusWarns[senderNum];
        msg += `│ 👢 تم طرد العضو لتجاوز الحد المسموح من التحذيرات.\n`;
      } else {
        msg += `│ ⚠️ يرجى ترقية البوت إلى مشرف لتنفيذ الطرد تلقائياً.\n`;
      }
    } else {
      msg += `│ 📌 هذا هو التحذير الأول، تكرار المخالفة سيؤدي للطرد.\n`;
    }
    msg += `│\n╰━━━━━━━━━━━━━━━━━━━━━╯`;
    save();
    await sock.sendMessage(groupJid, { text: msg, mentions: [targetJid] }).catch(() => {});
  } catch {}
}

function unwrap(msg) {
  let x = msg;
  for (let i = 0; i < 4; i++) {
    const inner = x?.ephemeralMessage?.message || x?.viewOnceMessage?.message ||
      x?.viewOnceMessageV2?.message || x?.documentWithCaptionMessage?.message ||
      x?.groupStatusMessageV2?.message || x?.groupStatusMessage?.message ||
      x?.groupStatusMentionMessage?.message || x?.associatedChildMessage?.message;
    if (!inner) break;
    x = inner;
  }
  return x;
}

const getCI = msg => {
  if (!msg) return null;
  const priorityKeys = [
    'extendedTextMessage', 'imageMessage', 'videoMessage', 'audioMessage',
    'documentMessage', 'stickerMessage', 'buttonsResponseMessage',
    'templateButtonReplyMessage', 'listResponseMessage', 'interactiveResponseMessage'
  ];
  for (const k of priorityKeys) {
    if (msg[k]?.contextInfo) return msg[k].contextInfo;
  }
  const k = Object.keys(msg).find(t => msg[t]?.contextInfo);
  return k ? msg[k].contextInfo : null;
};

const textOf = msg => {
  if (!msg) return '';
  if (msg.conversation) return msg.conversation;
  if (msg.extendedTextMessage?.text) return msg.extendedTextMessage.text;
  if (msg.imageMessage?.caption) return msg.imageMessage.caption;
  if (msg.videoMessage?.caption) return msg.videoMessage.caption;
  if (msg.documentMessage?.caption) return msg.documentMessage.caption;

  // استجابة الأزرار التفاعلية والقوائم المنسدلة (Native Interactive Buttons & Lists)
  if (msg.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
    try {
      const parsed = JSON.parse(msg.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
      if (parsed?.id) return parsed.id;
    } catch {}
  }
  if (msg.buttonsResponseMessage?.selectedButtonId) return msg.buttonsResponseMessage.selectedButtonId;
  if (msg.templateButtonReplyMessage?.selectedId) return msg.templateButtonReplyMessage.selectedId;
  if (msg.listResponseMessage?.singleSelectReply?.selectedRowId) return msg.listResponseMessage.singleSelectReply.selectedRowId;

  return '';
};

const LINK_RE = /(https?:\/\/|chat\.whatsapp\.com|wa\.me\/)\S+/i;
const PREFIXES = [config.prefix, '.', '!', '#', '/'].filter(Boolean);

export async function handle(sock, m) {
  if (!m.message) return;

  // 1) منع تنفيذ نفس الرسالة مرتين (Deduplication) لكل بوت على حدة
  const msgKeyId = m.key?.id;
  const botTag = numOf(sock.user?.id || '') || 'main';
  if (msgKeyId) {
    const dedupKey = `${botTag}:${msgKeyId}`;
    if (processedMsgIds.has(dedupKey)) return;
    processedMsgIds.set(dedupKey, Date.now());
  }

  // 2) تجاهل الأوامر القديمة (أقدم من 90 ثانية) لتفادي إعادة تنفيذ الأوامر بعد إعادة الاتصال
  const msgTsSec = Number(m.messageTimestamp?.low ?? m.messageTimestamp ?? 0);
  if (msgTsSec > 1000000000 && (Date.now() / 1000 - msgTsSec) > 90) return;

  const rawMsgKeys = Object.keys(m.message || {});
  const hasRawGroupStatus = rawMsgKeys.some(k => /groupStatus|associatedChild/i.test(k)) ||
    Boolean(m.message?.ephemeralMessage?.message?.groupStatusMessageV2 || m.message?.ephemeralMessage?.message?.groupStatusMessage);
  m.message = unwrap(m.message);
  const text = textOf(m.message).trim();
  const cleanFirstWord = text.split(/\s+/)[0]?.toLowerCase().replace(/^[./!#]/, '') || '';
  const isCmd = text.startsWith('.');
  if (m.key.fromMe && !isCmd) return;
  const jid = m.key.remoteJid;
  if (!jid || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return;

  const isGroup = jid.endsWith('@g.us');

  // تسجيل وحفظ معرفات البوت الرسمية
  if (sock.user?.lid && sock.user?.id) {
    rememberLid(sock.user.lid, sock.user.id);
  }
  if (config.botNumber && numOf(sock.user?.id) === numOf(config.botNumber)) {
    rememberLid(sock.user?.lid, config.botNumber);
  }
  // تسجيل أي معرف هاتف مرفق في ترويسة الرسالة (Modern WhatsApp LID resolution)
  if (m.key.participant && m.key.participantPn) rememberLid(m.key.participant, m.key.participantPn);
  if (m.key.participantLid && m.key.participantPn) rememberLid(m.key.participantLid, m.key.participantPn);
  if (m.key.senderLid && m.key.senderPn) rememberLid(m.key.senderLid, m.key.senderPn);
  if (jid && m.key.remoteJidPn) rememberLid(jid, m.key.remoteJidPn);
  if (jid && m.key.remoteJidAlt && !String(m.key.remoteJidAlt).includes('@lid')) rememberLid(jid, m.key.remoteJidAlt);

  const botNumbers = [sock.user?.id, sock.user?.lid, ...(numOf(sock.user?.id) === numOf(config.botNumber) ? [config.botNumber] : [])]
    .filter(Boolean).flatMap(x => [numOf(x), resolvePhone(x)]).filter(Boolean);

  const raw = [
    m.key.participantPn,
    m.key.senderPn,
    m.key.remoteJidPn,
    !isGroup ? m.key.remoteJidAlt : null,
    isGroup ? m.key.participant : jid,
    m.key.participantAlt,
    m.key.participantLid,
    m.key.senderLid
  ].filter(Boolean);

  let sender = raw.find(s => s.endsWith('@s.whatsapp.net')) || raw[0] || (isGroup ? m.key.participant : jid);
  if (m.key.fromMe) {
    sender = sock.user?.id || (jid.endsWith('@s.whatsapp.net') ? jid : (sender || ''));
  }

  // محاولة فك LID مباشرة من مخزن Baileys إذا لم يكن مسجلاً بعد (مهم جداً للبوتات الفرعية والخاص)
  if (sender && (String(sender).includes('@lid') || numOf(sender).length > 13)) {
    try {
      const lm = sock.signalRepository?.lidMapping;
      let pnFromStore = await lm?.getPNForLID?.(sender);
      if (!pnFromStore && lm?.getPNForLID) pnFromStore = await lm.getPNForLID(numOf(sender));
      if (pnFromStore) {
        rememberLid(sender, pnFromStore);
        raw.push(pnFromStore);
        sender = pnFromStore.includes('@') ? pnFromStore : `${numOf(pnFromStore)}@s.whatsapp.net`;
      } else if (lm?.getLIDForPN) {
        for (const ow of [...(config.owners || []), ...(config.coOwners || [])]) {
          const owLid = await lm.getLIDForPN(numOf(ow)).catch(() => null);
          if (owLid && numOf(owLid) === numOf(sender)) {
            rememberLid(sender, ow);
            raw.push(ow);
            sender = `${numOf(ow)}@s.whatsapp.net`;
            break;
          }
        }
      }
    } catch {}
  }

  // إذا كان المرسل معرف LID وله رقم هاتف حقيقي مسجل
  const resolvedSenderPhone = resolvePhone(sender);
  if (resolvedSenderPhone && resolvedSenderPhone !== numOf(sender) && resolvedSenderPhone.length <= 13) {
    sender = resolvedSenderPhone + '@s.whatsapp.net';
  }

  const sn = raw.flatMap(x => [numOf(x), resolvePhone(x)]).filter(Boolean);
  if (m.key.fromMe) sn.push(...botNumbers);
  if (sender) {
    sn.push(numOf(sender));
    sn.push(resolvePhone(sender));
  }

  let meta = null, isAdmin = false, isBotAdmin = false;
  const partOf = j => {
    if (!meta?.participants) return null;
    const targetNums = [numOf(j), resolvePhone(j), j].filter(Boolean);
    return meta.participants.find(p => {
      if (p.id === j || p.jid === j || p.lid === j) return true;
      const pNums = ids(p).flatMap(id => [numOf(id), resolvePhone(id)]).filter(Boolean);
      return pNums.some(n => targetNums.includes(n));
    }) || null;
  };
  const pid = j => partOf(j)?.id || j;
  const canon = j => {
    const p = partOf(j);
    if (p) {
      const real = (p.phoneNumber && !p.phoneNumber.includes('@lid') ? p.phoneNumber : null) ||
                   (p.jid && !p.jid.includes('@lid') ? p.jid : null) ||
                   (p.id && !p.id.includes('@lid') ? p.id : null) ||
                   resolvePhone(p.id);
      if (real && real.length <= 13) return real.includes('@') ? real : real + '@s.whatsapp.net';
      if (p.id.endsWith('@s.whatsapp.net')) return p.id;
    }
    const r = resolvePhone(j);
    return (r && r !== numOf(j) && r.length <= 13) ? r + '@s.whatsapp.net' : j;
  };

  if (isGroup) {
    try {
      meta = await getMeta(sock, jid);
      meta?.participants?.forEach(p => {
        const lidVal = (p.lid && p.lid.includes('@lid') ? p.lid : null) || (p.id && p.id.includes('@lid') ? p.id : null);
        const pnVal = (p.phoneNumber && !p.phoneNumber.includes('@lid') ? p.phoneNumber : null) ||
                      (p.jid && !p.jid.includes('@lid') ? p.jid : null) ||
                      (p.id && !p.id.includes('@lid') ? p.id : null);
        if (lidVal && pnVal) {
          rememberLid(lidVal, pnVal);
        }
      });
    } catch (e) {
      meta = { participants: [] };
    }
    const resolvedPn = resolvePhone(sender);
    if (resolvedPn && resolvedPn !== numOf(sender) && resolvedPn.length <= 13) {
      sender = resolvedPn + '@s.whatsapp.net';
      sn.push(resolvedPn);
    }
    const sp = partOf(sender) || meta?.participants?.find(p => {
      const pNums = ids(p).flatMap(id => [numOf(id), resolvePhone(id)]).filter(Boolean);
      return pNums.some(n => sn.includes(n));
    });
    if (sp) {
      isAdmin = !!sp.admin;
      if (sp.phoneNumber && !sp.phoneNumber.includes('@lid')) {
        if (sp.id && sp.id.includes('@lid')) rememberLid(sp.id, sp.phoneNumber);
        sender = canon(sp.phoneNumber);
      } else {
        sender = canon(sp.id);
      }
      sn.push(numOf(sender));
      sn.push(resolvePhone(sender));
    }
    const me = [sock.user?.id, sock.user?.lid, config.botNumber].filter(Boolean).flatMap(x => [numOf(x), resolvePhone(x)]).filter(Boolean);
    isBotAdmin = !!meta?.participants?.find(p => {
      const pNums = ids(p).flatMap(id => [numOf(id), resolvePhone(id)]).filter(Boolean);
      return pNums.some(n => me.includes(n));
    })?.admin;
  }

  const dynOwners = Array.isArray(db.settings.owners) ? db.settings.owners.map(String) : [];
  const mainBotNum = numOf(config.botNumber);
  const currentBotNum = numOf(sock.user?.id || sock.authState?.creds?.me?.id || '');
  const isMainBot = Boolean(mainBotNum && currentBotNum && currentBotNum === mainBotNum);
  const isOwner = Boolean(
    (isMainBot && m.key.fromMe) ||
    sn.some(n => {
      const rn = resolvePhone(n);
      return config.owners.includes(n) || config.owners.includes(rn) || dynOwners.includes(n) || dynOwners.includes(rn) || (isMainBot && (botNumbers.includes(n) || botNumbers.includes(rn)));
    })
  );
  const isCoOwner = Boolean(
    isOwner ||
    sn.some(n => {
      const rn = resolvePhone(n);
      return (config.coOwners || []).includes(n) || (config.coOwners || []).includes(rn);
    })
  );
  const assistantData = db.settings.assistants?.[sender] || db.settings.assistants?.[numOf(sender) + '@s.whatsapp.net'] || db.settings.assistants?.[numOf(sender)] || null;
  const isAssistant = Boolean(assistantData);
  const assistantPerms = assistantData?.perms || [];
  if (isOwner || isCoOwner || (isAssistant && assistantPerms.includes('كاملة'))) isAdmin = true;

  const isBanned = (db.settings.banned || []).some(b => {
    const bn = numOf(b);
    return sn.includes(bn) || sn.includes(resolvePhone(b)) || b === sender || b === numOf(sender);
  });
  // فك الحظر المؤقت المنتهي تلقائياً
  if (isBanned && db.settings.tempBannedUntil) {
    const sClean = numOf(resolvePhone(sender) || sender);
    const expBan = db.settings.tempBannedUntil[sClean];
    if (expBan && Date.now() >= expBan) {
      delete db.settings.tempBannedUntil[sClean];
      db.settings.banned = (db.settings.banned || []).filter(b => numOf(b) !== sClean);
      save();
    }
  }
  if (!isOwner && !isCoOwner && isBanned) {
    if (isGroup && isBotAdmin) {
      sock.sendMessage(jid, { delete: m.key }).catch(() => {});
      sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
    }
    return;
  }
  if (isGroup && !isOwner && !isCoOwner && Array.isArray(db.settings?.bannedGroups) && db.settings.bannedGroups.includes(jid)) return;
  if (isGroup && !isOwner && db.settings.groupWhitelistMode && !(db.settings.approvedGroups || []).includes(jid)) {
    sock.groupLeave(jid).catch(() => {});
    return;
  }
  if (!isOwner && !isCoOwner && !isAssistant && db.settings.maintenance && isCmd) {
    return sock.sendMessage(jid, { text: db.settings.maintenanceMsg || '🔧 البوت في وضع الصيانة حالياً، سنعود قريباً!' }, { quoted: m }).catch(() => {});
  }
  if (!isOwner && !isCoOwner && !isAssistant && db.settings.mode === 'private') {
    console.log(`🔒 تم تجاهل أمر من ${sender} لأن البوت في الوضع الخاص.`);
    return;
  }
  // 🛡️ وضع الأمان: منع ردود الخاص على الغرباء لحماية أرقام البوتات من الحظر
  if (!isGroup && !isOwner && !isCoOwner && !isAssistant && db.settings.safeMode) {
    return;
  }
  // 🔇 قفل البوت مؤقتاً داخل الروم للأعضاء العاديين
  if (isGroup && !isAdmin && !isOwner && !isCoOwner && (db.groups?.[jid]?.botMutedUntil || 0) > Date.now() && isCmd) {
    return;
  }

  // 🎯 وضع الرد الخاص بكل رقم منصَّب + نظام الأسطول والاشتراكات والكوتا والشبح
  const myBotNum = numOf(sock.user?.id || sock.authState?.creds?.me?.id || '');
  global.__subBotStats ??= {};
  const bStat = (global.__subBotStats[myBotNum] ??= { rx: 0, cmds: 0, ai: 0, todayCount: 0, day: new Date().toDateString() });
  if (bStat.day !== new Date().toDateString()) { bStat.day = new Date().toDateString(); bStat.todayCount = 0; }
  bStat.rx++;
  const subCfg = (myBotNum && db.settings?.subBotConfigs?.[myBotNum]) || {};
  if (subCfg.expiresAt && Date.now() > subCfg.expiresAt) {
    db.settings.pausedSubBots ??= [];
    if (!db.settings.pausedSubBots.includes(myBotNum)) {
      db.settings.pausedSubBots.push(myBotNum);
      save();
    }
    if (!isOwner) return;
  }
  if (subCfg.ghost && !isOwner) return;
  if (subCfg.dailyQuota > 0 && isCmd && bStat.todayCount >= subCfg.dailyQuota && !isOwner) return;
  const isBotSelf = Boolean(m.key.fromMe || (myBotNum && sn.some(n => n === myBotNum || resolvePhone(n) === myBotNum)));
  if (!isOwner && Array.isArray(db.settings?.pausedSubBots) && myBotNum && db.settings.pausedSubBots.includes(myBotNum)) return;
  const botReplyMode = (myBotNum && db.settings?.botReplyMode?.[myBotNum]) || 'all';
  const groupBotMode = (isGroup && myBotNum && db.settings?.botGroupReplyMode?.[myBotNum]?.[jid]) || null;
  const effectiveMode = groupBotMode || botReplyMode;
  if (!isBotSelf && !isOwner) {
    if (effectiveMode === 'self') return;
    if (effectiveMode === 'admins' && (!isGroup || !isAdmin)) return;
    if (effectiveMode === 'private' && isGroup) return;
    if (effectiveMode === 'group' && !isGroup) return;
  }
  // 🤝 منع التضارب التلقائي في أي جروب فيه بوتين أو أكثر: البوت الأدمن فقط يتكلم، وغير الأدمن صامت تماماً
  if (isGroup) {
    const election = electGroupSpeaker(meta, activeSubBots, sock);
    const enforceSilent = election.totalBotsInGroup >= 2 || db.settings.antiConflict || g?.antiConflict;
    if (enforceSilent && election.speakerNum && myBotNum && election.speakerNum !== myBotNum) {
      return;
    }
    if (enforceSilent && isCmd && m.key?.id) {
      global.__antiConflictHandled ??= new Set();
      if (global.__antiConflictHandled.has(m.key.id)) return;
      global.__antiConflictHandled.add(m.key.id);
      setTimeout(() => global.__antiConflictHandled.delete(m.key.id), 10000);
    }
  }

  const ci = getCI(m.message);
  const mentioned = (ci?.mentionedJid || []).map(canon);

  // 📡 رادار الرسائل الحية للوحة المطور (الاسم + الرقم الحقيقي + النص أو نوع الوسائط)
  try {
    if (!m.key.fromMe) {
      const mType = Object.keys(m.message || {}).find(k => k !== 'messageContextInfo' && k !== 'senderKeyDistributionMessage') || '';
      const mediaLabel = mType.includes('image') ? '📷 [صورة]'
        : mType.includes('video') ? '🎬 [فيديو]'
        : mType.includes('audio') ? '🎤 [صوت/بصمة]'
        : mType.includes('sticker') ? '🏷️ [ملصق]'
        : mType.includes('document') ? '📄 [ملف]'
        : '';
      const previewText = String(text || mediaLabel || `[${mType || 'رسالة'}]`).slice(0, 180);
      let rawPn = m.key.senderPn || m.key.participantPn || resolvePhone(sender) || numOf(sender);
      if (String(rawPn).includes('@lid') || (numOf(rawPn).length >= 14 && !numOf(rawPn).startsWith('20'))) {
        try {
          const mappedPn = await sock.signalRepository?.lidMapping?.getPNForLID?.(m.key.participant || sender);
          if (mappedPn && !String(mappedPn).includes('@lid')) {
            rememberLid(m.key.participant || sender, mappedPn);
            rawPn = mappedPn;
          }
        } catch {}
      }
      const cleanNum = numOf(rawPn);
      const cleanPhone = (String(rawPn).includes('@lid') || (cleanNum.length >= 14 && !cleanNum.startsWith('20'))) ? `LID:${cleanNum}` : `+${cleanNum}`;
      global.__liveMsgFeed ??= [];
      global.__liveMsgFeed.unshift({
        time: new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }),
        bot: myBotNum || numOf(sock.user?.id || '') || 'main',
        chat: jid,
        chatName: meta?.subject || (isGroup ? jid : (m.pushName || cleanPhone)),
        sender: cleanPhone,
        pushName: m.pushName || 'بدون اسم',
        text: previewText
      });
      if (global.__liveMsgFeed.length > 60) global.__liveMsgFeed.length = 60;
    }
  } catch {}
  const u = user(sender);
  const g = isGroup ? group(jid) : null;

  const channelContext = {};

  // الرد النظيف السريع مع الحفاظ على أمان الجروب وتجنب علامات السبام
  const reply = async (t, mentions) => {
    console.log(`📤 [إرسال رد] إلى: ${jid} | المحتوى: ${String(t).slice(0, 40)}...`);
    await humanize(sock, jid, 'composing', db.settings?.smartThrottle ? 600 : 250, db.settings?.smartThrottle ? 1200 : 600);

    let textToSend = typeof t === 'string' ? t : String(t ?? '');
    // إخفاء رقم المطور تماماً من أي رد واستبداله باليوزر @no_and_no
    const ownerHideNums = [...new Set([...(config.owners || []), ...(config.coOwners || [])].map(numOf).filter(n => n && n.length >= 10 && n.length <= 13))];
    for (const onum of ownerHideNums) {
      textToSend = textToSend
        .replace(new RegExp(`https?:\\/\\/wa\\.me\\/\\+?${onum}\\b[^\\s]*`, 'gi'), '@no_and_no')
        .replace(new RegExp(`wa\\.me\\/\\+?${onum}\\b[^\\s]*`, 'gi'), '@no_and_no')
        .replace(new RegExp(`\\+?${onum}\\b`, 'g'), '@no_and_no');
    }
    const trimmed = textToSend.trim();
    const isAlreadyFramed = /[╭╔┌━═]/.test(trimmed) || trimmed.includes('```') || /^https?:\/\//i.test(trimmed);
    if (!isAlreadyFramed && trimmed.length > 0 && trimmed.length < 1800) {
      const lines = trimmed.split('\n');
      if (lines.length >= 2) {
        const body = lines.map(l => (l.trim() ? `│ ${l}` : '│')).join('\n');
        textToSend = `┏━━━〔 ⚡ *${config.botName} • QUANTUM 2030* 〕━━━┓\n┃\n${body.replace(/^│/gm, '┃')}\n┃\n┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛`;
      }
    }

    const fixedBanner = getFixedBannerMedia();
    const quoteOpt = (m.key.fromMe && !isGroup) ? {} : { quoted: m };

    // إرسال كل رد بصورة الأنمي الموحدة (للردود حتى 1024 حرف) بدون تعارض externalAdReply + quoted
    if (fixedBanner && textToSend.length > 0 && textToSend.length <= 1024) {
      const imgPayload = {
        image: fixedBanner,
        caption: textToSend,
        ...(mentions ? { mentions } : {}),
        contextInfo: channelContext
      };
      return sock.sendMessage(jid, imgPayload, quoteOpt).catch(async (e) => {
        console.log('فشل الرد بالصورة، إعادة المحاولة:', e.message);
        try {
          return await sock.sendMessage(jid, {
            image: fixedBanner,
            caption: textToSend,
            ...(mentions ? { mentions } : {})
          });
        } catch {
          return await sock.sendMessage(jid, mentions ? { text: textToSend, mentions } : { text: textToSend }).catch(() => {});
        }
      });
    }

    const msgPayload = {
      text: textToSend,
      ...(mentions ? { mentions } : {}),
      contextInfo: channelContext
    };
    return sock.sendMessage(jid, msgPayload, quoteOpt).catch(async e => {
      console.log('فشل الرد مع السياق، إعادة المحاولة:', e.message);
      try {
        return await sock.sendMessage(jid, mentions ? { text: textToSend, mentions } : { text: textToSend });
      } catch (e2) {
        if (!isGroup && String(e2?.message || '').includes('bad-request')) {
          const altJid = m.key.remoteJidAlt || (sender !== jid ? sender : null);
          if (altJid) return sock.sendMessage(altJid, { text: textToSend }).catch(() => {});
          try {
            const [wa] = await sock.onWhatsApp(jid);
            const fallback = wa?.lid || wa?.jid;
            if (fallback && fallback !== jid) return sock.sendMessage(fallback, { text: textToSend }).catch(() => {});
          } catch {}
        }
      }
    });
  };

  const send = content => {
    const payload = { ...content };
    return sock.sendMessage(jid, { ...payload, contextInfo: { ...(payload.contextInfo || {}), ...channelContext } }, { quoted: m });
  };
  let _didStickerReact = false;
  const react = async emoji => {
    if (_didStickerReact) return;
    _didStickerReact = true;
    return sendStickerReact(sock, jid, m.key, emoji || '☑️');
  };

  // ===== التوأم الرقمي للمطور في الخاص معطل بناءً على طلب المطور =====

  // ===== حماية المجموعات (قبل الأوامر) =====
  if (isGroup && g) {
    g.lastActiveAt = Date.now();
    if (!m.key.fromMe) {
      global.__lastSeenMap ??= {};
      const lsm = (global.__lastSeenMap[jid] ??= {});
      const sNumSeen = numOf(resolvePhone(sender) || sender);
      if (sNumSeen) lsm[sNumSeen] = { t: Date.now(), id: sender, name: m.pushName || sNumSeen, state: 'message' };
    }
    // كشف البوتات الأخرى الشامل (بوتات عادية + بوتات تخريب/سبام + بصمات المكتبات)
    if (isCmd) {
      global.__lastGroupCmdAt ??= {};
      global.__lastGroupCmdAt[jid] = Date.now();
    }
    if (!m.key.fromMe && !isBotSelf) {
      const msgId = String(m.key?.id || '');
      const rawMsg = m.message || {};
      const mKeys = Object.keys(rawMsg);
      const txt = String(text || '');
      const ciInfo = getCI(rawMsg);

      const isBotLibId = /^(3EB0|BAE5|3AA|wamid\.|true_|false_)/i.test(msgId);
      const hasInteractiveBotMsg = mKeys.some(k => [
        'buttonsMessage', 'templateMessage', 'listMessage', 'interactiveMessage', 'buttonsResponseMessage'
      ].includes(k)) || Boolean(rawMsg?.viewOnceMessage?.message?.interactiveMessage);
      const hasBotFrame = /[╭╔┌┏].*〔.*〕.*[╮╗┐┓]|[╰╚└┗]━{4,}|[•▫️🔹]\s*[.!\/][\u0600-\u06FFA-Za-z_]+/.test(txt);
      const hasBotMenuWords = /(?:عرض القناة|قائمة الاوامر|قائمة الأوامر|اوامر البوت|menu|bot\s*info)/i.test(txt) && (Boolean(ciInfo?.forwardedNewsletterMessageInfo) || txt.length > 50);
      const fastCmdReply = !isCmd && global.__lastGroupCmdAt?.[jid] && (Date.now() - global.__lastGroupCmdAt[jid] < 2500) && (txt.length >= 20 || mKeys.some(k => k.includes('sticker') || k.includes('audio') || k.includes('image')));

      // كشف سلوك بوتات التخريب والسبام (إغراق سريع / تكرار / فيروسات تعليق)
      const sNum = numOf(resolvePhone(sender) || sender);
      let isSpamBurst = false;
      let isCrashPayload = false;
      if (sNum) {
        global.__botBurstMap ??= new Map();
        const bKey = `${jid}:${sNum}`;
        const nowTs = Date.now();
        const arr = (global.__botBurstMap.get(bKey) || []).filter(x => nowTs - x.t < 5000);
        arr.push({ t: nowTs, sig: txt.slice(0, 60) });
        global.__botBurstMap.set(bKey, arr);
        const sameSigCount = txt ? arr.filter(x => x.sig === txt.slice(0, 60)).length : 0;
        if (arr.length >= 4 || sameSigCount >= 3) isSpamBurst = true;
        if (txt.length > 3500 || /[\u200B-\u200F\u202A-\u202E\u2060-\u206F]{12,}/.test(txt)) isCrashPayload = true;
      }

      if (sNum && (isBotLibId || hasInteractiveBotMsg || (hasBotFrame && txt.length > 25) || hasBotMenuWords || fastCmdReply || isSpamBurst || isCrashPayload)) {
        g.detectedBots ??= {};
        const prev = g.detectedBots[sNum] || { count: 0, reasons: [], kind: 'normal' };
        prev.count = (prev.count || 0) + 1;
        prev.lastSeen = Date.now();
        prev.jid = sender;
        if (isSpamBurst || isCrashPayload) prev.kind = 'destructive';
        const reasons = [];
        if (isBotLibId) reasons.push('بصمة مكتبة بوت آلية');
        if (hasInteractiveBotMsg) reasons.push('أزرار/قوائم بوت تفاعلية');
        if (hasBotFrame && txt.length > 25) reasons.push('إطارات/أوامر بوت');
        if (hasBotMenuWords) reasons.push('قالب بوت مع قناة');
        if (fastCmdReply) reasons.push('رد فوري آلي على الأوامر');
        if (isSpamBurst) reasons.push('تخريب/إغراق رسائل متكرر');
        if (isCrashPayload) reasons.push('رسالة تعليق/فيروس طويلة');
        for (const r of reasons) {
          if (!prev.reasons.includes(r)) prev.reasons.push(r);
        }
        g.detectedBots[sNum] = prev;
      }
    }
    if (text && !m.key.fromMe) {
      global.__groupMsgHistory ??= {};
      const gh = (global.__groupMsgHistory[jid] ??= []);
      const timeStr = new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      gh.unshift({ name: m.pushName || numOf(sender), num: numOf(resolvePhone(sender) || sender), text: text.slice(0, 200), time: timeStr });
      if (gh.length > 100) gh.length = 100;
    }
    if (text && g.silentReacts && !m.key.fromMe) {
      const lower = text.toLowerCase();
      for (const [w, em] of Object.entries(g.silentReacts)) {
        if (lower.includes(w)) { sock.sendMessage(jid, { react: { text: em, key: m.key } }).catch(() => {}); break; }
      }
    }
    if (g.memberReacts && !m.key.fromMe) {
      const mrNum = numOf(resolvePhone(sender) || sender);
      const mrEm = g.memberReacts[mrNum];
      if (mrEm) sock.sendMessage(jid, { react: { text: mrEm, key: m.key } }).catch(() => {});
    }
    if (text && g.stickerReacts && !m.key.fromMe) {
      const lower = text.toLowerCase().trim();
      const b64 = g.stickerReacts[lower];
      if (b64) {
        sock.sendMessage(jid, { sticker: Buffer.from(b64, 'base64') }, { quoted: m }).catch(() => {});
      }
    }
  }
  const isWhitelistedMember = Boolean(isGroup && Array.isArray(g?.whitelist) && g.whitelist.includes(numOf(resolvePhone(sender) || sender)));
  if (isGroup && !isAdmin && !isOwner && !isWhitelistedMember) {
    // 🚪 بوابة الدخول: التحقق من الأعضاء الجدد قبل السماح لهم بالكتابة
    if (g.entryGate && Array.isArray(g.pendingGate) && g.pendingGate.length) {
      const gateNum = numOf(resolvePhone(sender) || sender);
      if (g.pendingGate.includes(gateNum)) {
        const expected = normAr(g.entryWord || 'موافق');
        if (text && normAr(text).includes(expected)) {
          g.pendingGate = g.pendingGate.filter(x => x !== gateNum);
          save();
          await reply(`✅ تمام يا @${gateNum}، تم توثيق دخولك للروم — نوّرت!`, [sender]);
          return;
        }
        if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        return;
      }
    }

    // ⏱️ حد الرسائل في الدقيقة لكل عضو عادي
    if (g.msgLimitPerMin > 0 && !m.key.fromMe) {
      global.__msgRateMap ??= new Map();
      const rKey = `${jid}:${numOf(resolvePhone(sender) || sender)}`;
      const nowMs = Date.now();
      const arr = (global.__msgRateMap.get(rKey) || []).filter(t => nowMs - t < 60000);
      arr.push(nowMs);
      global.__msgRateMap.set(rKey, arr);
      if (arr.length > g.msgLimitPerMin) {
        if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        if (arr.length === g.msgLimitPerMin + 1) {
          await reply(`⏱️ *حد الرسائل:* اهدى شوية يا @${numOf(sender)}، أقصى حد *${g.msgLimitPerMin}* رسالة في الدقيقة.`, [sender]);
        }
        return;
      }
    }

    // 🛡️ صد الهجوم المنسق: إذا أرسل 3 حسابات مختلفة روابط/سبام خلال 15 ثانية
    if (g.antiAttack && text && /(https?:\/\/|chat\.whatsapp\.com|wa\.me\/|t\.me\/)/i.test(text)) {
      global.__attackMap ??= new Map();
      const nowA = Date.now();
      const aNum = numOf(resolvePhone(sender) || sender);
      const hits = (global.__attackMap.get(jid) || []).filter(h => nowA - h.t < 15000);
      if (!hits.some(h => h.num === aNum)) hits.push({ num: aNum, id: sender, t: nowA });
      global.__attackMap.set(jid, hits);
      if (hits.length >= 3) {
        global.__attackMap.delete(jid);
        if (isBotAdmin) {
          await sock.groupSettingUpdate(jid, 'announcement').catch(() => {});
          await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
          const attIds = hits.map(h => h.id);
          await sock.groupParticipantsUpdate(jid, attIds, 'remove').catch(() => {});
          g.kickLog ??= [];
          for (const h of hits) g.kickLog.unshift({ num: h.num, by: 'صد_الهجوم', reason: 'هجوم روابط منسق', t: nowA });
          if (g.kickLog.length > 40) g.kickLog.length = 40;
          save();
        }
        await reply(`🚨 *صد الهجوم:* تم رصد *${hits.length}* حسابات ترسل روابط في نفس الوقت — تم قفل المجموعة وطرد المخالفين.`);
        return;
      }
    }
    if (g.antiContacts && (m.message?.contactMessage || m.message?.contactsArrayMessage)) {
      if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
      const k = numOf(sender);
      g.contactWarns ??= {};
      g.contactWarns[k] = (g.contactWarns[k] || 0) + 1;
      const n = g.contactWarns[k];
      let cMsg = `╭━━━〔 📇 *ممنوع جهات الاتصال* 〕━━━╮\n│\n│ 🚫 عذراً @${k}، إرسال جهات الاتصال ممنوع في هذه المجموعة.\n│ ⚠️ تحذير: *${n} / 3*\n`;
      if (n >= 3 && isBotAdmin) {
        await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
        delete g.contactWarns[k];
        cMsg += `│ 👢 تم طرد العضو لتجاوز الحد المسموح من التحذيرات.\n`;
      }
      cMsg += `│\n╰━━━━━━━━━━━━━━━━━━━━━╯`;
      save();
      await reply(cMsg, [sender]);
      return;
    }
    const sClean = numOf(resolvePhone(sender) || sender);
    if ((g.quarantined || []).includes(sClean) || (g.shadowMuted || []).includes(sClean)) {
      if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
      return;
    }
    // 🛡️ 1) منع التلغيم المتقدم (Anti-Crash Pro): نصوص Unicode مخفية أو قنابل إيموجي أو جهات اتصال ضخمة
    if (g.antiCrashPro) {
      const hiddenCount = (text.match(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\u0300-\u036F]/g) || []).length;
      const emojiCount = (text.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) || []).length;
      const bigContacts = (m.message?.contactsArrayMessage?.contacts?.length || 0) >= 15;
      if (hiddenCount >= 80 || emojiCount >= 80 || text.length > 3500 || bigContacts) {
        if (isBotAdmin) {
          await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
          await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
        }
        await reply(`🛡️ *منع التلغيم:* تم حذف رسالة تلغيم من @${numOf(sender)} وطرده لحماية المجموعة.`, [sender]);
        return;
      }
    }

    // 🛡️ 2) صائد البوتات الخارجية التلقائي
    if (g.antiExternalBots && !m.key.fromMe) {
      const msgId = String(m.key?.id || '');
      const looksLikeExtBot = msgId.startsWith('3EB0') || msgId.startsWith('BAE5') || msgId.startsWith('3AA');
      const isOurBot = activeSubBots?.has?.(numOf(sender)) || numOf(sender) === numOf(config.botNumber);
      if (looksLikeExtBot && !isOurBot) {
        if (isBotAdmin) {
          await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
          await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
        }
        await reply(`🤖 *صائد البوتات:* تم رصد بوت خارجي @${numOf(sender)} وطرده لحماية الروم!`, [sender]);
        return;
      }
    }

    // 🛡️ 3) درع التعليق (Anti-Suspend): حذف كلمات/روابط خطيرة تسبب قفل الروم من واتساب
    if (g.antiSuspend && text) {
      const SUSPEND_PAT = /(?:telegra\.ph\/|bit\.ly\/|tinyurl\.com\/|grabify|iplogger|phishing|hack\s*whatsapp|بان\s*واتس|تبنيد\s*ارقام|سحب\s*ارقام|ملغمه|فيروس\s*واتس|porn|xxx|xnxx)/i;
      if (SUSPEND_PAT.test(text)) {
        if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        const k = numOf(sender);
        g.suspendWarns ??= {};
        g.suspendWarns[k] = (g.suspendWarns[k] || 0) + 1;
        const w = g.suspendWarns[k];
        let sMsg = `🛡️ *درع التعليق:* تم حذف رسالة @${k} لاحتوائها على محتوى أو رابط خطر على المجموعة.\n⚠️ تحذير: *${w} / 2*`;
        if (w >= 2 && isBotAdmin) {
          await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
          delete g.suspendWarns[k];
          sMsg += `\n👢 تم طرد العضو لحماية المجموعة.`;
        }
        save();
        await reply(sMsg, [sender]);
        return;
      }
    }

    // 🛡️ 4) منع الرسائل المعاد توجيهها مرات عديدة (Anti-Forward)
    if (g.antiForward) {
      const msgCi = getCI(m.message);
      if (msgCi?.isForwarded && (msgCi.forwardingScore || 0) >= 5) {
        if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        await reply(`🛡️ *منع التوجيه المتكرر:* يُمنع إرسال رسائل مُعاد توجيهها بكثرة يا @${numOf(sender)} لحماية المجموعة.`, [sender]);
        return;
      }
    }

    // 🛡️ 5) منع التكرار (Anti-Flood): تكرار نفس الرسالة/الملصق 3 مرات خلال 30 ثانية
    if (g.antiFlood && !m.key.fromMe) {
      const floodSig = text
        ? `t:${text.trim().toLowerCase().slice(0, 80)}`
        : (m.message?.stickerMessage?.fileSha256 ? `s:${Buffer.from(m.message.stickerMessage.fileSha256).toString('hex').slice(0, 16)}` : '');
      if (floodSig) {
        global.__floodMap ??= new Map();
        const fKey = `${jid}:${numOf(sender)}`;
        const prev = global.__floodMap.get(fKey);
        const now = Date.now();
        if (prev && prev.sig === floodSig && now - prev.t < 30000) {
          prev.count++;
          prev.t = now;
          if (prev.count >= 3) {
            if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
            global.__floodMap.delete(fKey);
            await reply(`🛡️ *منع التكرار:* يرجى عدم تكرار نفس الرسالة يا @${numOf(sender)}.`, [sender]);
            return;
          }
        } else {
          global.__floodMap.set(fKey, { sig: floodSig, count: 1, t: now });
        }
      }
    }

    // حماية ضد الرسايل الثقيلة واللاج (Anti-Lag / Anti-Crash)
    const emojiMatches = text.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu);
    if (text.length > 4000 || (emojiMatches && emojiMatches.length >= 120)) {
      if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
      await reply(`🛡️ *حماية ضد اللاج:* تم حذف رسالة طويلة/ثقيلة من @${numOf(sender)} لحماية المجموعة.`, [sender]);
      return;
    }
    if (g.frozen && isBotAdmin) {
      await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
      return;
    }
    const gBad = db.settings.globalBadwords || [];
    if (gBad.some(w => text.toLowerCase().includes(w))) {
      if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
      return;
    }
    const senderKeys = [...new Set([numOf(sender), numOf(resolvePhone(sender)), numOf(m.key.participantAlt)].filter(Boolean))];
    if (senderKeys.some(k => g.muted.includes(k))) {
      const exp = senderKeys.map(k => g.mutedUntil?.[k]).find(Boolean);
      if (exp && Date.now() >= exp) {
        g.muted = g.muted.filter(x => !senderKeys.includes(x));
        if (g.mutedUntil) senderKeys.forEach(k => delete g.mutedUntil[k]);
        save();
      } else {
        if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        return;
      }
    }
    const applyWarnKick = async (warnMapKey, maxWarns, title, reason) => {
      if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
      const k = numOf(sender);
      g[warnMapKey] ??= {};
      g[warnMapKey][k] = (g[warnMapKey][k] || 0) + 1;
      const n = g[warnMapKey][k];
      let msg = `╭━━━〔 ⚠️ *${title}* 〕━━━╮\n│\n│ 🚫 عذراً @${k}، ${reason}\n│ ⚠️ تحذير: *${n} / ${maxWarns}*\n`;
      if (n >= maxWarns) {
        if (isBotAdmin) {
          await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
          delete g[warnMapKey][k];
          msg += `│ 👢 تم طرد العضو لتجاوز الحد المسموح من التحذيرات.\n`;
        } else {
          msg += `│ ⚠️ يرجى ترقية البوت إلى مشرف لتنفيذ الطرد تلقائياً.\n`;
        }
      } else if (isBotAdmin) {
        msg += `│ 🗑️ تم حذف الرسالة، يرجى الالتزام بقوانين المجموعة.\n`;
      }
      msg += `│\n╰━━━━━━━━━━━━━━━━━━━━━╯`;
      save();
      await reply(msg, [sender]);
    };
    if (g.antilink && LINK_RE.test(text)) {
      await applyWarnKick('linkWarns', 4, 'ممنوع الروابط', 'إرسال الروابط ممنوع في هذه المجموعة.');
      return;
    }
    if (g.antiprofanity && text) {
      const prof = containsHeavyProfanity(text);
      if (prof.matched) {
        if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        const k = numOf(sender);
        g.warns[k] = (g.warns[k] || 0) + 1;
        const n = g.warns[k];
        let msg = `┏━━━〔 🛡️ *فلتر الألفاظ النابية* 〕━━━┓\n┃ 🚫 عذراً @${k}، الألفاظ النابية ممنوعة في المجموعة.\n┃ ⚠️ تحذير: *${n} / 3*\n`;
        if (n >= 3 && isBotAdmin) {
          await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
          delete g.warns[k];
          msg += `┃ 👢 تم طرد العضو لتجاوز الحد المسموح من التحذيرات.\n`;
        }
        msg += `┗━━━━━━━━━━━━━━━━━━━━━━━━━━┛`;
        save();
        await reply(msg, [sender]);
        return;
      }
    }
    if (Array.isArray(g.blockMedia) && g.blockMedia.length && isBotAdmin) {
      const blocked =
        (g.blockMedia.includes('stickers') && m.message?.stickerMessage) ||
        (g.blockMedia.includes('voice') && m.message?.audioMessage) ||
        (g.blockMedia.includes('image') && m.message?.imageMessage) ||
        (g.blockMedia.includes('video') && m.message?.videoMessage);
      if (blocked) {
        await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        return;
      }
    }
    if (g.antispam) {
      const spKey = `${jid}:${numOf(sender)}`;
      const now = Date.now();
      const arr = (groupSpamMap.get(spKey) || []).filter(ts => now - ts < 4000);
      arr.push(now);
      groupSpamMap.set(spKey, arr);
      if (arr.length >= 5) {
        groupSpamMap.set(spKey, []);
        if (isBotAdmin) await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        await reply(`⚠️ يرجى عدم الإرسال المتكرر (السبام) يا @${numOf(sender)}.`, [sender]);
        return;
      }
    }
    if (g.badwords.length && g.badwords.some(w => text.includes(w))) {
      if (isBotAdmin) {
        await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        const k = numOf(sender);
        g.warns[k] = (g.warns[k] || 0) + 1;
        const n = g.warns[k];
        let msg = `╭━━━〔 ⚠️ *كلمة محظورة* 〕━━━╮\n│\n│ 🚫 تم حذف رسالتك يا @${k} لاحتوائها على لفظ ممنوع!\n│ ⚠️ تحذير: *${n} / 3*\n`;
        if (n >= 3) {
          await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
          delete g.warns[k];
          msg += `│ 👢 تم طردك تلقائياً لتجاوزك الحد الأقصى للتحذيرات.\n`;
        }
        msg += `│\n╰━━━━━━━━━━━━━━━━━━━━━╯`;
        save();
        await reply(msg, [sender]);
      }
      return;
    }
  }

  // ===== تفقد الغياب (AFK) =====
  if (u.afk && !text.includes('غياب')) {
    u.afk = null;
    save();
    reply(`👋 مرحباً بعودتك يا @${numOf(sender)}! تم إلغاء وضع الغياب عن حسابك.`, [sender]);
  }

  // إشعار بالغياب عند المنشن أو الرد
  const afkCheck = [...mentioned];
  if (ci?.participant) afkCheck.push(canon(ci.participant));
  for (const j of new Set(afkCheck)) {
    if (numOf(j) === numOf(sender)) continue;
    const t = db.users[numOf(j)];
    if (t?.afk) {
      reply(`╭━━━〔 💤 *العضو في وضع الغياب* 〕━━━╮\n│\n│ 👤 @${numOf(j)} غير متاح حالياً.\n│ 📝 السبب: *${t.afk.reason}*\n│ ⏱️ منذ: *${Math.round((Date.now() - t.afk.since) / 60000)}* دقيقة\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯`, [j]);
    }
  }

  // ===== فحص إجابات الألعاب التفاعلية بدون بادئة =====
  if (isGroup && games.has(jid) && text) {
    const activeGame = games.get(jid);
    if (activeGame && activeGame.until > Date.now()) {
      if (typeof activeGame.onMessage === 'function') {
        const handled = await activeGame.onMessage(text, { sock, jid, m, sender, reply, react }).catch(() => false);
        if (handled) return;
      }
      if (activeGame.type === 'guess') {
        const n = parseInt(text.trim());
        if (!isNaN(n) && n >= 1 && n <= 20) {
          activeGame.tries--;
          if (n === activeGame.answer) {
            games.delete(jid);
            const prize = randInt(100, 200);
            u.money += prize;
            save();
            return reply(`╭━━━〔 🎯 *إجابة صحيحة!* 〕━━━╮\n│\n│ 👤 أحسنت يا @${numOf(sender)}!\n│ 🔢 الرقم الصحيح هو: *${activeGame.answer}*\n│ 💰 جائزتك: *+${money(prize)}* 💵\n│ 👛 رصيدك الآن: *${money(u.money)}* 💵\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯`, [sender]);
          } else if (activeGame.tries <= 0) {
            games.delete(jid);
            return reply(`╭━━━〔 ⌛ *انتهت المحاولات!* 〕━━━╮\n│\n│ ❌ لم يتمكن أحد من تخمين الرقم.\n│ 🔢 الرقم الصحيح كان: *${activeGame.answer}*\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯`);
          } else {
            return reply(`╭━━━〔 🔢 *تخمين غير صحيح* 〕━━━╮\n│\n│ ${n < activeGame.answer ? '⬆️ الرقم المطلوب *أكبر* من ذلك!' : '⬇️ الرقم المطلوب *أصغر* من ذلك!'}\n│ 🎯 متبقي: *${activeGame.tries}* محاولات\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯`);
          }
        }
      } else if (activeGame.type === 'typing' && normAr(text) === normAr(activeGame.sentence)) {
        games.delete(jid);
        const prize = randInt(150, 250);
        const secTaken = ((Date.now() - activeGame.startedAt) / 1000).toFixed(1);
        u.money += prize;
        save();
        return reply(`┏━━━〔 ⌨️ *فائز تحدي الكتابة!* 〕━━━┓\n┃ 🏆 أسرع وأدق إجابة من @${numOf(sender)}!\n┃ ⏱️ الزمن: *${secTaken}* ثانية\n┃ 💰 الجائزة: *+${money(prize)}* 💵\n┗━━━━━━━━━━━━━━━━━━━━━━━━━━┛`, [sender]);
      } else if (activeGame.answers && activeGame.answers.some(a => normAr(a) === normAr(text))) {
        games.delete(jid);
        const prize = randInt(80, 160);
        u.money += prize;
        save();
        return reply(`╭━━━〔 🎉 *إجابة صحيحة وسريعة!* 〕━━━╮\n│\n│ 👏 إجابة عبقرية يا @${numOf(sender)}!\n│ 💰 ربحت معنا: *+${money(prize)}* 💵\n│ 👛 رصيدك الآن: *${money(u.money)}* 💵\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯`, [sender]);
      }
    } else if (activeGame && activeGame.until <= Date.now()) {
      games.delete(jid);
    }
  }

  // ===== نقاط الخبرة والمستويات =====
  u.msgs = (u.msgs || 0) + 1;
  if (Date.now() - (u.lastXp || 0) > 15000) {
    u.lastXp = Date.now();
    u.xp = (u.xp || 0) + randInt(3, 8);
    const lv = Math.floor(Math.sqrt(u.xp / 50)) + 1;
    if (lv > (u.level || 1)) {
      u.level = lv;
      const bonus = lv * 100;
      u.money += bonus;
    }
  }
  save();

  const sendMainMenu = async () => {
    const startMsgTime = m.messageTimestamp ? Number(m.messageTimestamp) * 1000 : Date.now() - 40;
    const latency = Math.max(15, Math.min(2500, Math.abs(Date.now() - startMsgTime)));
    await sendStickerReact(sock, jid, m.key, '☑️');
    await sendBotPtvTo(sock, jid, m);
    return await sendMainMenuWithSections(sock, jid, m.pushName || 'عضو', u, latency, m);
  };

  const sendSectionMenu = async (num) => {
    await sendStickerReact(sock, jid, m.key, '☑️');
    await sendBotPtvTo(sock, jid, m);
    return await sendSectionMenuWithCommands(sock, jid, num, m);
  };

  // فحص مناداة البوت (بنقطة فقط مثل .بوت أو . بوت)
  const normText = text.startsWith('.') ? normAr('.' + text.slice(1).trim()) : normAr(text);
  if (['اوامر', 'الاوامر', 'منيو', 'menu'].includes(normText)) {
    return sendMainMenu();
  }
  if (text.startsWith('.') && ['.بوت', '.bot', '.نو_اند_نو'].includes(normText)) {
    const theme = getActiveTheme();
    const totalCmds = uniqueCommands().filter(c => !c.owner && c.section !== 'owner').length;
    const botText =
      `╭━━〔 ⚡ *${config.botName} • متصل ويعمل* ⚡ 〕━━╮\n│\n` +
      `│ 👑 *مرحباً بك يا ${m.pushName || 'صديقي'}!*\n` +
      `│ ✨ البوت جاهز لخدمتك (*${totalCmds}* أمر).\n` +
      `│\n` +
      `│ • اكتب *اوامر* أو *.اوامر* لعرض القائمة.\n` +
      `│ • اكتب *.كل_الاوامر* لعرض جميع الأوامر نصياً.\n` +
      `│ • اكتب *.تنصيب* لربط بوت على رقمك.\n` +
      `│ • اكتب *.ذكاء* للتحدث مع الذكاء الاصطناعي.\n` +
      `│ • اكتب *.ptv* للفيديو الدائري المتحرك.\n` +
      `│\n` +
      `╰━━〔 ${theme.name} • تطوير: ${config.developer} 〕━━╯`;
    await sendStickerReact(sock, jid, m.key, '☑️');
    try {
      await sendBotPtvTo(sock, jid, m);
      return await sendChannelUrlReply(sock, jid, {
        body: botText,
        footer: `☑️ ${config.botName} • ${theme.name}`,
        buttonText: 'قناة البوت',
        url: config.channelLink,
        includeHeaderMedia: false
      }, m);
    } catch {
      return reply(botText);
    }
  }

  // ===== إحصائيات التفاعل اليومي للتقرير التلقائي =====
  if (isGroup && g && !m.key.fromMe) {
    g.dailyStats ??= {};
    const uidKey = numOf(sender);
    g.dailyStats[uidKey] = (g.dailyStats[uidKey] || 0) + 1;
    if (g.dailyReport) {
      import('./commands/group/group_automation.js').then(mod => mod.ensureDailyReportScheduler(sock)).catch(() => {});
    }
  }

  // ===== الردود التلقائية المخصصة المضافة يدوياً عبر (.اضف_رد) — معزولة لكل بوت ولكل جروب =====
  if (!isCmd && isGroup && !m.key.fromMe && text) {
    const botReplies = (myBotNum && g?.autoRepliesByBot?.[myBotNum]) || null;
    const legacyReplies = isMainBot ? (g?.autoReplies || null) : null;
    const activeReplies = (botReplies && Object.keys(botReplies).length) ? botReplies : legacyReplies;
    if (activeReplies) {
      const tLow = text.trim().toLowerCase();
      const tNorm = normAr(text);
      for (const [trig, resp] of Object.entries(activeReplies)) {
        if (!trig || !resp) continue;
        const trLow = String(trig).trim().toLowerCase();
        if (tLow === trLow || tNorm === normAr(trLow)) {
          await sendStickerReact(sock, jid, m.key, '☑️');
          return await sendChannelUrlReply(sock, jid, {
            body: resp,
            footer: `☑️ ${config.botName}`,
            buttonText: 'قناة البوت',
            url: config.channelLink
          }, m);
        }
      }
    }
  }

  // ⛔ منع أي رد تلقائي عشوائي: البوت يرد فقط على الأوامر بنقطة (.) أو الردود المضافة عبر .اضف_رد
  if (!isCmd) return;

  // تحديد البادئة المستخدمة (يدعم الأوامر ببادئة وبدون بادئة)
  let usedPrefix = '';
  let cmdText = text;
  for (const p of PREFIXES) {
    if (text.startsWith(p)) {
      usedPrefix = p;
      cmdText = text.slice(p.length).trim();
      break;
    }
  }

  const rawArgs = cmdText.split(/\s+/);
  const name = (rawArgs.shift() || '').toLowerCase();
  const normName = normAr(name);
  if (!name) return;

  // 👑 الأمر السري للمطور فقط: .noandno
  if (['noandno', 'المطور_السرية', 'مطورين_سري'].includes(name)) {
    if (!isOwner) {
      return reply('❌ عذراً، هذا الأمر غير معروف أو غير متاح.');
    }
    await react('👑');
    const secretText = secretOwnerMenu(m.pushName || 'المطور الأساسي');
    return reply(secretText);
  }

  // 🕶️ القسم السري للتحكم في البوتات الفرعية: .لوحة_الفرعيات / .تحكم_فرعي
  if (['لوحة_الفرعيات', 'تحكم_فرعي', 'submaster', 'سري_الفرعيات'].includes(name)) {
    if (!isOwner) {
      return reply('❌ عذراً، هذا الأمر غير معروف أو غير متاح.');
    }
    await react('🕶️');
    const { subbotMasterMenu } = await import('./commands/owner/subbot_master.js');
    return reply(subbotMasterMenu(m.pushName || 'المطور الأساسي'));
  }

  // 1. فتح القسم مباشرة برقم مثل: 4 أو .4 أو /04
  if (/^\d{1,2}$/.test(name)) {
    const num = parseInt(name);
    if (num >= 1 && num <= sections.length) {
      return sendSectionMenu(num);
    }
  }

  // 2. عرض القوائم: اوامر / اوامر 4 / .اوامر / .اوامر 4 / قائمة / قائمة 4
  if (['اوامر', 'الاوامر', 'menu', 'help', 'قائمة', 'القائمة'].includes(normName)) {
    if (rawArgs[0] && /^\d{1,2}$/.test(rawArgs[0])) {
      const num = parseInt(rawArgs[0]);
      if (num >= 1 && num <= sections.length) {
        return sendSectionMenu(num);
      }
    }
    return sendMainMenu();
  }

  // 2.5 عرض كل الأوامر النصية دفعة واحدة (.كل_الاوامر / .اوامر_نص)
  if (['كل_الاوامر', 'اوامر_نص', 'allcmds'].includes(normName)) {
    const all = uniqueCommands().filter(c => !c.owner && c.section !== 'owner');
    const names = all.map(c => `.${c.name}`);
    const chunks = [];
    for (let i = 0; i < names.length; i += 3) chunks.push('│ ' + names.slice(i, i + 3).join(' • '));
    const header =
      `╭━━〔 ⚡ *${config.botName} • كل الأوامر* ⚡ 〕━━╮\n` +
      `│ 👤 ${m.pushName || 'عضو'}\n` +
      `│ 📌 *${all.length}* أمر ⟫ 🗂️ *${sections.length}* قسم\n` +
      `╰━━━━━━━━━━━━━━━━━━━━━╯\n` +
      `╭─⟪ 📦 أوامر ${config.botName} ⟫ ${all.length}\n`;
    const textAll = header + chunks.join('\n') + `\n╰━━━━━━━━━━━━━━━━━━━━━╯`;
    await sendStickerReact(sock, jid, m.key, '☑️');
    await sendBotPtvTo(sock, jid, m);
    try {
      await sock.sendMessage(jid, {
        image: getFixedBannerMedia(),
        caption: header.trim()
      }, { quoted: m });
    } catch {}
    return await sock.sendMessage(jid, { text: textAll }, { quoted: m });
  }

  // 3. أمر البحث عن الأوامر
  if (['بحث', 'search', 'find'].includes(name)) {
    const q = rawArgs.join(' ').toLowerCase().trim();
    if (!q) return reply(`🔍 اكتب اسم الأمر أو جزء منه للبحث.\nمثال: *${usedPrefix || '.'}بحث استثمار*`);
    const all = uniqueCommands();
    const matched = all.filter(c =>
      c.name.includes(q) ||
      (c.aliases && c.aliases.some(a => a.includes(q))) ||
      (c.desc && c.desc.includes(q))
    );
    if (!matched.length) {
      return reply(`❌ لم يتم العثور على أي أمر يطابق: "*${q}*".\n💡 اكتب *${usedPrefix || '.'}اوامر* لتصفح الأقسام.`);
    }
    let res = `╭━━━〔 🔍 *نتائج البحث عن:* "${q}" 〕━━━╮\n│\n`;
    res += matched.map(c => `│ ▫️ *${usedPrefix || '.'}${c.name}*\n│    ↳ ${c.desc || '—'}`).join('\n│\n');
    res += `\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯`;
    return reply(res);
  }

  const cmd = commands.get(name);
  if (!cmd) {
    if (usedPrefix && name.length >= 2) {
      const suggestions = uniqueCommands()
        .filter(x => !x.owner && x.section !== 'owner' && (
          x.name.includes(name) ||
          name.includes(x.name) ||
          (x.aliases || []).some(a => a.includes(name))
        ))
        .slice(0, 3);
      if (suggestions.length) {
        const list = suggestions.map(x => `│ 🔹 *${usedPrefix}${x.name}* — ${x.desc || ''}`).join('\n');
        return reply(`╭━━━〔 🔎 *هل تقصد أحد هذه الأوامر؟* 〕━━━╮\n│\n${list}\n│\n│ 💡 اكتب *${usedPrefix}اوامر* لعرض كل الأقسام.\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
      }
    }
    return;
  }

  if (!isOwner && !isCoOwner && (db.settings.disabled || []).includes(cmd.name)) {
    return reply('🚫 هذا الأمر معطّل مؤقتاً من قِبل إدارة البوت.');
  }
  if (!isOwner && (db.settings.disabledSections || []).includes(cmd.section)) {
    return reply('🚫 هذا القسم معطّل مؤقتاً من قِبل المطور.');
  }
  if (!isOwner && ((subCfg.blockedSections || []).includes(cmd.section) || (subCfg.blockedCmds || []).includes(cmd.name))) {
    return reply('🚫 هذا الأمر أو القسم غير متاح على هذا البوت الفرعي.');
  }

  if (cmd.owner && !isOwner) {
    const DANGEROUS_FOR_CO_OWNERS = ['ايقاف', 'shutdown', 'مسح_الجلسة', 'حظر_عام', 'gban', 'eval', 'exec'];
    if (isCoOwner && !DANGEROUS_FOR_CO_OWNERS.includes(cmd.name)) {
      // المطور الفرعي مصرح له بالأوامر العادية
    } else if (isCoOwner) {
      return reply('⛔ هذا الأمر عالي الخطورة ومخصص للمطور الأساسي فقط.');
    } else {
      let allowedForAssistant = false;
      if (isAssistant) {
        if (assistantPerms.includes('كاملة')) allowedForAssistant = true;
        else if (assistantPerms.includes('بث') && ['بث', 'بث_جروبات', 'broadcast', 'bc'].includes(cmd.name)) allowedForAssistant = true;
        else if (assistantPerms.includes('طرد') && ['طرد', 'kick'].includes(cmd.name)) allowedForAssistant = true;
        else if (assistantPerms.includes('حظر') && ['حظر', 'حظر_عام', 'gban', 'ban'].includes(cmd.name)) allowedForAssistant = true;
        else if (assistantPerms.includes('قفل') && ['قفل_الجروب', 'فتح_الجروب', 'قفل_البوت', 'فتح_البوت'].includes(cmd.name)) allowedForAssistant = true;
        else if (assistantPerms.includes('ريستارت') && ['اعادة_تشغيل', 'restart', 'ريستارت'].includes(cmd.name)) allowedForAssistant = true;
        else if (assistantPerms.includes('تحديث') && ['حدث_نفسك', 'update_bot', 'تحديث_فوري'].includes(cmd.name)) allowedForAssistant = true;
        else if (assistantPerms.includes('انضمام') && ['انضمام', 'join', 'دخول', 'ادخل'].includes(cmd.name)) allowedForAssistant = true;
      }
      if (!allowedForAssistant) {
        console.log('[OWNER-DENY]', JSON.stringify({ cmd: cmd.name, sender, sn, remoteJid: m.key.remoteJid, remoteJidAlt: m.key.remoteJidAlt, participant: m.key.participant, bot: sock.user?.id }));
        return reply(isAssistant ? '⛔ ليس لديك الصلاحية المحددة لاستخدام هذا الأمر.' : '⛔ هذا الأمر مخصص لمطور البوت فقط.');
      }
    }
  }

  if (cmd.group && !isGroup) return reply('⛔ هذا الأمر يعمل داخل المجموعات فقط.');
  if (cmd.admin && !(isAdmin || isOwner || isCoOwner)) return reply('⛔ هذا الأمر مخصص لمشرفي المجموعة فقط.');
  if (cmd.botAdmin && !isBotAdmin) return reply('⚠️ يجب ترقية البوت إلى مشرف لتنفيذ هذا الأمر.');
  if (cmd.section === 'games' && isGroup && g.games === false && !(isOwner || isCoOwner)) return reply('🎮 الألعاب معطّلة في هذه المجموعة من قِبل الإدارة.');

  // تحديد الهدف (منشن / رد على رسالة / رقم)
  let quotedParticipant = ci?.participantPn || ci?.participant || ci?.participantAlt || null;
  if (!quotedParticipant && ci?.stanzaId) {
    try {
      const { getStoredMessage } = await import('./lib/message_store.js');
      const stored = getStoredMessage(ci.stanzaId);
      if (stored?.key?.participantPn || stored?.key?.participant || stored?.participant) {
        quotedParticipant = stored.key?.participantPn || stored.key?.participant || stored.participant;
      }
    } catch {}
  }
  if (!quotedParticipant && ci?.remoteJid && !ci.remoteJid.endsWith('@g.us')) {
    quotedParticipant = ci.remoteJid;
  }

  let tRaw = mentioned[0] || (quotedParticipant ? canon(quotedParticipant) : null);
  const a0 = (rawArgs[0] || '').replace(/[\s+]/g, '');
  const numArg = /^\d{7,15}$/.test(a0);
  if (!tRaw && numArg) tRaw = a0 + '@s.whatsapp.net';
  const target = tRaw || null;
  const rest = (rawArgs[0]?.startsWith('@') || (numArg && target)) ? rawArgs.slice(1) : rawArgs;

  const quotedMsg = ci?.quotedMessage ? unwrap(ci.quotedMessage) : null;
  const quoted = quotedMsg ? { id: ci.stanzaId, participant: quotedParticipant || ci.participant, message: quotedMsg } : null;
  const quotedText = quotedMsg ? textOf(quotedMsg) : '';

  // توافق كامل مع الأوامر التي تستخدم m.sender أو m.quoted
  m.sender = sender;
  m.quoted = quoted ? {
    ...quoted,
    sender: canon(quoted.participant || target || ''),
    key: {
      remoteJid: jid,
      fromMe: quoted.participant === sock.user?.id,
      id: quoted.id,
      participant: quoted.participant || undefined
    }
  } : null;

  const unwrapMediaContainer = (msgObj) => {
    let cur = msgObj;
    for (let i = 0; i < 4 && cur; i++) {
      if (cur.ephemeralMessage?.message) cur = cur.ephemeralMessage.message;
      else if (cur.viewOnceMessage?.message) cur = cur.viewOnceMessage.message;
      else if (cur.viewOnceMessageV2?.message) cur = cur.viewOnceMessageV2.message;
      else if (cur.viewOnceMessageV2Extension?.message) cur = cur.viewOnceMessageV2Extension.message;
      else if (cur.documentWithCaptionMessage?.message) cur = cur.documentWithCaptionMessage.message;
      else break;
    }
    return cur;
  };

  const getMedia = async (types = ['imageMessage', 'videoMessage', 'stickerMessage', 'audioMessage', 'documentMessage']) => {
    const curMsg = unwrapMediaContainer(m.message);
    let src = { ...m, message: curMsg }, node = types.find(t => curMsg?.[t]);
    if (!node && quotedMsg) {
      const qMsg = unwrapMediaContainer(quotedMsg);
      node = types.find(t => qMsg?.[t]);
      if (node) src = { key: { remoteJid: jid, id: ci.stanzaId, participant: ci.participant }, message: qMsg };
    }
    if (!node) return null;
    const mediaObj = src.message[node] || {};
    const buffer = await downloadMediaMessage(src, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
    return {
      buffer,
      type: node,
      mime: mediaObj.mimetype || '',
      fileName: mediaObj.fileName || mediaObj.title || '',
      caption: mediaObj.caption || ''
    };
  };

  const c = {
    sock, m, cmd, jid, sender, isGroup, isAdmin, isBotAdmin, isOwner, isCoOwner, isAssistant, meta,
    args: rawArgs, text: rawArgs.join(' '), rest, restText: rest.join(' '),
    target, mentioned, quoted, quotedText, pushName: m.pushName || 'عضو',
    reply, send, react, getMedia, pid, partOf, u, g, prefix: usedPrefix, usedCmd: name,
    senderIds: [...new Set(sn)],
  };

  const SECTION_REACTIONS = {
    downloads: '📥',
    download: '📥',
    ai: '🤖',
    sticker: '🎨',
    stickers: '🎨',
    photo: '📸',
    admin: '🛡️',
    group: '🍃',
    groups: '🍃',
    tools: '🛠️',
    games: '🎮',
    bank: '🏦',
    voices: '🎙️',
    search: '🔍',
    islam: '🕌',
    islamic: '🕌',
    future: '⚡',
    sub: '🟢',
    info: '🌌',
    other: '✨',
    example: '✳️',
    members: '👤',
    settings: '⚙️',
    extra: '✨',
    owner: '👑',
  };

  // حماية ضد سبام المنشن الجماعي في الروم (يمنع تعليق الجروب من واتساب)
  const MASS_TAG_CMDS = new Set(['تاج', 'تاج_مخفي', 'مخفي', 'منشن', 'منشن3', 'منشن_الكل', 'استدعاء', 'تاغ']);
  if (isGroup && MASS_TAG_CMDS.has(cmd.name)) {
    global.__massTagCooldown ??= new Map();
    const lastTag = global.__massTagCooldown.get(jid) || 0;
    const waitSec = Math.ceil((45000 - (Date.now() - lastTag)) / 1000);
    if (waitSec > 0) {
      return reply(`🛡️ *حماية الروم:* استنى *${waitSec}* ثانية قبل استخدام المنشن الجماعي تاني عشان الروم ميتعلّقش من واتساب.`);
    }
    global.__massTagCooldown.set(jid, Date.now());
  }

  // حماية ضد سبام الأوامر في المجموعات الكبيرة (1.5 ثانية كول داون لحماية الرقم من التقييد)
  if (!isOwner && !isCoOwner && !isAssistant) {
    const userLastCmd = userCooldown.get(sender) || 0;
    const now = Date.now();
    if (now - userLastCmd < 700) {
      return; // تجاهل الرسائل المكررة بسرعة فائقة لحماية السيرفر والحساب
    }
    userCooldown.set(sender, now);
  }

  try {
    bStat.cmds++;
    bStat.todayCount++;
    if (cmd.section === 'ai') bStat.ai++;
    db.settings.commandUsage ??= {};
    db.settings.commandUsage[cmd.name] = (db.settings.commandUsage[cmd.name] || 0) + 1;
    if (cmd.owner) {
      db.settings.auditLogs ??= [];
      db.settings.auditLogs.unshift({
        time: new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour12: false }),
        actor: numOf(resolvePhone(sender) || sender),
        cmd: cmd.name,
        chat: isGroup ? (meta?.subject || jid).slice(0, 20) : 'خاص'
      });
      if (db.settings.auditLogs.length > 30) db.settings.auditLogs.length = 30;
    }
    const themeReaction = getThemeReaction();
    react(themeReaction || SECTION_REACTIONS[cmd.section] || '⚡');
    await cmd.run(c);
  } catch (e) {
    console.error(`خطأ في تشغيل الأمر ${name}:`, e);
    pushError(name, e);
    reply(`╭━━━〔 ⚠️ *تنبيه خطأ* 〕━━━╮\n│\n│ ❌ حدث خطأ أثناء تنفيذ الأمر:\n│ 📌 *${String(e.message || e).slice(0, 180)}*\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯`);
  }
}
