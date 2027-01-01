// ══════════════════════════════════════════════════════════════
// 🕵️ نظام تخزين الرسائل وكاشف المحذوف وصائد السرية (Message Store)
// ══════════════════════════════════════════════════════════════

import pino from 'pino';
import { db } from './db.js';
import { numOf, resolvePhone, getEgyptNow } from './utils.js';

// تخزين آخر 2500 رسالة في الذاكرة للبحث والمسح السريع
const messageCache = new Map();
const deletedCache = new Map();
const deletedMsgIds = new Set();
const MAX_CACHE_SIZE = 2500;

export function markMessageDeleted(id) {
  if (!id) return;
  deletedMsgIds.add(id);
  messageCache.delete(id);
  if (deletedMsgIds.size > 5000) {
    const oldest = deletedMsgIds.values().next().value;
    deletedMsgIds.delete(oldest);
  }
}

export function saveMessage(m, mediaBuffer = null, mimeType = '') {
  if (!m?.key?.id) return;
  const id = m.key.id;
  const jid = m.key.remoteJid;
  const participant = m.key.participant || m.key.participantPn || (m.key.fromMe ? null : jid);
  const inner = m.message?.ephemeralMessage?.message || m.message;
  const text = inner?.conversation ||
    inner?.extendedTextMessage?.text ||
    inner?.imageMessage?.caption ||
    inner?.videoMessage?.caption || '';

  const entry = {
    id,
    jid,
    participant,
    fromMe: Boolean(m.key.fromMe),
    pushName: m.pushName || 'عضو',
    text,
    message: inner,
    media: mediaBuffer,
    mime: mimeType,
    timestamp: Date.now(),
    key: m.key,
    isViewOnce: Boolean(
      m.message?.viewOnceMessage ||
      m.message?.viewOnceMessageV2 ||
      m.message?.viewOnceMessageV2Extension
    )
  };

  messageCache.set(id, entry);
  if (messageCache.size > MAX_CACHE_SIZE) {
    const oldestKey = messageCache.keys().next().value;
    messageCache.delete(oldestKey);
  }
}

export function getStoredMessage(id) {
  return messageCache.get(id) || null;
}

export function getDeletedMessages(jid, limit = 5) {
  return (deletedCache.get(jid) || []).slice(0, limit);
}

export async function handleAntiDeleteAndCache(sock, m, downloadMediaFn) {
  if (!m?.message) return false;
  const inner = m.message?.ephemeralMessage?.message || m.message;
  const protoMsg = inner?.protocolMessage;

  if (protoMsg && (protoMsg.type === 0 || protoMsg.type === 5)) {
    const deletedId = protoMsg.key?.id;
    const jid = m.key.remoteJid;
    const old = deletedId ? getStoredMessage(deletedId) : null;
    if (deletedId) markMessageDeleted(deletedId);
    if (deletedId && jid?.endsWith('@g.us')) {
      const g = db.groups[jid] || {};
      // لا يعمل تلقائياً — يُفعّل يدوياً فقط بأمر .كاشف_المحذوف تشغيل
      if (g.antidelete === true) {
        if (old && !old.fromMe) {
          const senderJid = old.participant || m.key.participant || '';
          const realNum = resolvePhone(senderJid);
          const senderNum = (realNum && realNum.length <= 13) ? realNum : numOf(senderJid);
          const timeStr = getEgyptNow(new Date(old.timestamp)).time24;

          const list = deletedCache.get(jid) || [];
          list.unshift({ senderNum, text: old.text || (old.mime ? `[وسائط: ${old.mime}]` : '[رسالة]'), timeStr });
          if (list.length > 15) list.length = 15;
          deletedCache.set(jid, list);

          let alert = `╭━━━〔 🕵️ *كاشف الرسائل المحذوفة* 〕━━━╮\n│\n` +
            `│ 👤 العضو: @${senderNum}\n` +
            `│ 🕒 الوقت: ${timeStr} (توقيت مصر)\n` +
            `│ 🗑️ قام بحذف الرسالة التالية:\n`;
          if (old.text) alert += `│ 💬 "${old.text}"\n`;
          alert += `│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;

          const mentions = [senderJid].filter(Boolean);
          if (old.media && old.mime?.startsWith('image/')) {
            await sock.sendMessage(jid, { image: old.media, caption: alert, mentions }).catch(() => {});
          } else if (old.media && old.mime?.startsWith('video/')) {
            await sock.sendMessage(jid, { video: old.media, caption: alert, mentions }).catch(() => {});
          } else if (old.media && old.mime?.startsWith('audio/')) {
            await sock.sendMessage(jid, { text: alert, mentions }).catch(() => {});
            await sock.sendMessage(jid, { audio: old.media, mimetype: old.mime, ptt: true }).catch(() => {});
          } else if (old.media && old.mime === 'image/webp') {
            await sock.sendMessage(jid, { text: alert, mentions }).catch(() => {});
            await sock.sendMessage(jid, { sticker: old.media }).catch(() => {});
          } else {
            await sock.sendMessage(jid, { text: alert, mentions }).catch(() => {});
          }
        }
      }
    }
    return true;
  }

  const isVO = Boolean(m.message?.viewOnceMessage || m.message?.viewOnceMessageV2 || m.message?.viewOnceMessageV2Extension);
  if (!isVO) {
    saveMessage(m);
    if (!m.key.fromMe && downloadMediaFn && m.key.remoteJid?.endsWith('@g.us')) {
      const mediaNode = inner?.imageMessage || inner?.videoMessage || inner?.audioMessage || inner?.stickerMessage;
      const fileLen = Number(mediaNode?.fileLength || 0);
      if (mediaNode && fileLen <= 5 * 1024 * 1024) {
        downloadMediaFn(m, 'buffer', {}, { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage })
          .then(buf => {
            if (buf) saveMessage(m, buf, mediaNode.mimetype || (inner?.stickerMessage ? 'image/webp' : 'application/octet-stream'));
          })
          .catch(() => {});
      }
    }
  }
  return false;
}

export function getRecentGroupMessages(jid, count = 100) {
  const msgs = [];
  const entries = Array.from(messageCache.values());
  const cleanTarget = String(jid || '').split('@')[0];
  for (let i = entries.length - 1; i >= 0; i--) {
    const item = entries[i];
    if (!item?.id || deletedMsgIds.has(item.id)) continue;
    const itemJid = String(item.jid || '').split('@')[0];
    if (cleanTarget && itemJid === cleanTarget) {
      msgs.push(item);
      if (msgs.length >= count) break;
    }
  }
  return msgs;
}

export const clearMessageStore = () => messageCache.clear();
