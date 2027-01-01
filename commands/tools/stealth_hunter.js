// ══════════════════════════════════════════════════════════════
// 🕵️ مود صائد الرسائل السرية وكاشف المحذوف (Anti-ViewOnce & Anti-Delete)
// ══════════════════════════════════════════════════════════════

import { db, save } from '../../lib/db.js';
import { getDeletedMessages } from '../../lib/message_store.js';
import { getStoredMessage } from '../../lib/message_store.js';
import { downloadMediaMessage } from '../../lib/baileys.js';
import pino from 'pino';

const logger = pino({ level: 'silent' });

import zlib from 'zlib';
import { buildZipBuffer } from '../../lib/sound_sticker.js';
import { decryptDocxWithPassword } from '../../lib/docx_decrypt.js';

function parseZipEntries(buf) {
  const entries = [];
  let offset = 0;
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const flags = buf.readUInt16LE(offset + 6);
    const method = buf.readUInt16LE(offset + 8);
    let compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;

    // If bit 3 (data descriptor) is set and compSize is 0, find next signature
    if ((flags & 0x08) && compSize === 0) {
      let scan = dataStart;
      while (scan + 4 <= buf.length) {
        if (buf.readUInt32LE(scan) === 0x08074b50) {
          compSize = scan - dataStart;
          scan += 16;
          break;
        }
        if (buf.readUInt32LE(scan) === 0x04034b50 || buf.readUInt32LE(scan) === 0x02014b50) {
          compSize = scan - dataStart;
          break;
        }
        scan++;
      }
      const rawComp = buf.subarray(dataStart, dataStart + compSize);
      const data = method === 8 ? zlib.inflateRawSync(rawComp) : rawComp;
      entries.push({ name, data });
      offset = scan;
      continue;
    }

    const rawComp = buf.subarray(dataStart, dataStart + compSize);
    const data = method === 8 ? zlib.inflateRawSync(rawComp) : rawComp;
    entries.push({ name, data });
    offset = dataStart + compSize;
  }
  return entries;
}

export function unpackDocxBuffer(docxBuf, password = '') {
  let wasEncryptedToOpen = false;
  if (docxBuf?.length >= 8 && docxBuf[0] === 0xD0 && docxBuf[1] === 0xCF && docxBuf[2] === 0x11 && docxBuf[3] === 0xE0) {
    docxBuf = decryptDocxWithPassword(docxBuf, password);
    wasEncryptedToOpen = true;
  }
  const entries = parseZipEntries(docxBuf);
  const docEntry = entries.find(e => e.name === 'word/document.xml');
  if (!docEntry) throw new Error('الملف لا يحتوي على بنية Word (.docx) صالحة');

  const xml = docEntry.data.toString('utf8');
  const paragraphs = [];
  const pMatches = xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
  for (const p of pMatches) {
    const texts = [...p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map(m => m[1]);
    const line = texts
      .join('')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .trim();
    if (line) paragraphs.push(line);
  }
  const fullText = paragraphs.join('\n');

  let wasProtected = false;
  let hasPasswordHash = false;
  let unlockedBuf = docxBuf;
  const settingsEntry = entries.find(e => e.name === 'word/settings.xml');
  if (settingsEntry) {
    const sXml = settingsEntry.data.toString('utf8');
    if (/<w:(documentProtection|writeProtection|readOnlyRecommended)\b/.test(sXml)) {
      wasProtected = true;
      hasPasswordHash = /w:hash\s*=/.test(sXml);
      const cleaned = sXml
        .replace(/<w:documentProtection\b[^>]*\/>/g, '')
        .replace(/<w:documentProtection\b[\s\S]*?<\/w:documentProtection>/g, '')
        .replace(/<w:writeProtection\b[^>]*\/>/g, '')
        .replace(/<w:writeProtection\b[\s\S]*?<\/w:writeProtection>/g, '')
        .replace(/<w:readOnlyRecommended\b[^>]*\/>/g, '')
        .replace(/<w:readOnlyRecommended\b[\s\S]*?<\/w:readOnlyRecommended>/g, '');
      settingsEntry.data = Buffer.from(cleaned, 'utf8');
      unlockedBuf = buildZipBuffer(entries);
    }
  }

  return { text: fullText, paragraphsCount: paragraphs.length, wasProtected, hasPasswordHash, wasEncryptedToOpen, unlockedBuf };
}

export default [
  {
    name: 'كاشف_المحذوف',
    aliases: ['antidelete', 'كشف_الحذف'],
    desc: 'تشغيل أو إيقاف كاشف الرسائل المحذوفة في الجروب، أو فحص آخر رسالة محذوفة',
    admin: true,
    async run({ isGroup, jid, args, reply }) {
      if (!isGroup) return reply('⛔ هذا الأمر مخصص للمجموعات فقط.');
      const g = db.groups[jid] ??= {};
      const action = (args[0] || '').toLowerCase();

      if (['تشغيل', 'on', 'تفعيل'].includes(action)) {
        g.antidelete = true;
        save();
        return reply('✅ تم *تفعيل* كاشف الرسائل المحذوفة في هذه المجموعة!\nأي رسالة يحذفها عضو سيتم إظهارها فوراً.');
      } else if (['ايقاف', 'إيقاف', 'off', 'تعطيل'].includes(action)) {
        g.antidelete = false;
        save();
        return reply('🛑 تم *إيقاف* كاشف الرسائل المحذوفة في هذه المجموعة.');
      }

      const status = g.antidelete === true ? 'مفعّل 🟢' : 'معطّل 🔴';
      const recent = getDeletedMessages(jid, 5);
      const recentTxt = recent.length
        ? '\n\n🗑️ *آخر الرسائل المحذوفة المرصودة:*\n' + recent.map((r, i) => `${i + 1}. @${r.senderNum} (${r.timeStr}): "${r.text}"`).join('\n')
        : '\n\nℹ️ لم يتم رصد رسائل محذوفة في هذا الجروب منذ آخر تشغيل.';
      return reply(
        `🕵️ *كاشف الرسائل المحذوفة*\n\nالحالة الحالية: *${status}*${recentTxt}\n\nللتحكم اكتب:\n▫️ *.كاشف_المحذوف تشغيل*\n▫️ *.كاشف_المحذوف ايقاف*`,
        recent.map(r => `${r.senderNum}@s.whatsapp.net`)
      );
    }
  },

  {
    name: 'صائد_السرية',
    aliases: ['antiviewonce', 'صيد_السرية', 'صائد_الصور', 'فك_تلقائي'],
    desc: 'التحكم في فك تشفير رسائل العرض لمرة واحدة تلقائياً في الشات',
    async run({ args, isOwner, reply }) {
      db.settings ??= {};
      const action = (args[0] || '').toLowerCase();

      if (['تشغيل', 'on', 'تفعيل'].includes(action)) {
        db.settings.autoUnveilViewOnce = true;
        save();
        return reply('👁️ تم *تفعيل* فك تشفير رسائل العرض لمرة واحدة تلقائياً!\nأي شخص يرسل صورة أو فيديو View Once، سيقوم البوت بإعادة إرسالها كصورة عادية في نفس الشات فوراً.');
      } else if (['ايقاف', 'إيقاف', 'off', 'تعطيل'].includes(action)) {
        db.settings.autoUnveilViewOnce = false;
        save();
        return reply('🛑 تم *إيقاف* فك التشفير التلقائي لرسائل العرض لمرة واحدة.');
      }

      const status = db.settings.autoUnveilViewOnce ? 'مفعّل 🟢' : 'معطّل 🔴';
      return reply(`👁️ *صائد رسائل العرض لمرة واحدة (Anti-ViewOnce)*\n\nالحالة التلقائية: *${status}*\n\nللتحكم:\n▫️ *.فك_تلقائي تشغيل*\n▫️ *.فك_تلقائي ايقاف*\n\n💡 يمكنك أيضاً الرد على أي صورة لمرة واحدة بأمر: *.فك* أو *.صورة_عادية*`);
    }
  },

  {
    name: 'فك',
    aliases: ['صورة_عادية', 'عرض', 'هات_الصورة', 'فك_الصورة', 'التقاط', 'كشف_السر', 'readviewonce', 'rvo', 'فك_وورد'],
    desc: 'فك تشفير رسائل العرض لمرة واحدة (صورة/فيديو) + فك وقراءة ملفات Word (.docx) وإزالة حماية التعديل عنها',
    async run({ sock, jid, m, quoted, args, reply }) {
      const directDocMsg = m?.message?.documentMessage || m?.message?.documentWithCaptionMessage?.message?.documentMessage;
      const target = (quoted && quoted.message)
        ? { id: quoted.id, participant: quoted.participant, message: quoted.message, isDirect: false }
        : (directDocMsg ? { id: m.key?.id, participant: m.key?.participant || m.participant, message: m.message, isDirect: true } : null);

      if (!target) {
        return reply('⚠️ يرجى الرد على رسالة عرض لمرة واحدة (صورة/فيديو) أو ملف *Word (.docx)* — أو إرسال ملف الـ Word مع كتابة *.فك* في الوصف.');
      }

      try {
        // فحص الذاكرة المخزنة لجلب الرسالة الأصلية بمفاتيح التشفير الكاملة
        const stored = !target.isDirect ? getStoredMessage(target.id) : null;
        const origMsg = stored?.message || target.message;

        if (stored?.media) {
          const senderTag = (stored.participant || target.participant || '').split('@')[0];
          const caption = `🔓 *تم فك تشفير وسائط العرض لمرة واحدة بنجاح!* ✨\n\n👤 أرسلها: @${senderTag}\n👁️ تم إظهارها بشكل دائم للجميع!`;
          if (stored.mime?.startsWith('image/')) {
            return await sock.sendMessage(jid, { image: stored.media, caption, mentions: [stored.participant || target.participant].filter(Boolean) }, { quoted: m });
          } else if (stored.mime?.startsWith('video/')) {
            return await sock.sendMessage(jid, { video: stored.media, caption, mentions: [stored.participant || target.participant].filter(Boolean) }, { quoted: m });
          }
        }

        let inner = origMsg?.viewOnceMessage?.message ||
          origMsg?.viewOnceMessageV2?.message ||
          origMsg?.viewOnceMessageV2Extension?.message ||
          origMsg;

        const docMsg = inner?.documentMessage || inner?.documentWithCaptionMessage?.message?.documentMessage;
        const docName = (docMsg?.fileName || '').toLowerCase();
        const docMime = (docMsg?.mimetype || '').toLowerCase();
        const isWordDoc = Boolean(docMsg && (docName.endsWith('.docx') || docName.endsWith('.docm') || docMime.includes('wordprocessingml')));

        if (isWordDoc) {
          const docBuf = await downloadMediaMessage(
            { key: { remoteJid: jid, id: target.id, participant: target.participant }, message: inner },
            'buffer',
            {},
            { logger, reuploadRequest: sock.updateMediaMessage }
          );
          if (!docBuf) return reply('❌ تعذر تحميل ملف الـ Word.');
          const password = Array.isArray(args) ? args.join(' ').trim() : '';
          const unpacked = unpackDocxBuffer(docBuf, password);
          const pwdNote = unpacked.wasEncryptedToOpen
            ? 'تم فك تشفير الملف بالباسورد وإرسال نسخة مفتوحة بدون باسورد ✅'
            : unpacked.hasPasswordHash
              ? 'ملف Word يحفظ الباسورد كـ Hash مشفر باتجاه واحد ولا يخزن النص الأصلي، لكن تم فك القفل بالكامل ✅'
              : (unpacked.wasProtected ? 'تمت إزالة قفل التعديل بدون الحاجة لباسورد ✅' : 'لا يوجد باسورد تعديل على الملف ✅');
          const header = `🔓 *تم فك ملف Word بنجاح!* 📄\n` +
            `📌 *الملف:* ${docMsg.fileName || 'document.docx'}\n` +
            `📝 *عدد الفقرات:* ${unpacked.paragraphsCount}\n` +
            `🛡️ *حالة الحماية:* ${(unpacked.wasProtected || unpacked.wasEncryptedToOpen) ? 'تم فك القفل والحماية بالكامل ✅' : 'الملف مفتوح للتعديل بالفعل ✅'}\n` +
            `🔑 *الباسورد:* ${pwdNote}`;

          const outName = (docMsg.fileName || 'document.docx').replace(/\.(docx|docm)$/i, '_unlocked.docx');
          await sock.sendMessage(jid, {
            document: unpacked.unlockedBuf,
            mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            fileName: outName,
            caption: header
          }, { quoted: m });

          if (unpacked.text) {
            if (unpacked.text.length > 3500) {
              await sock.sendMessage(jid, {
                document: Buffer.from(unpacked.text, 'utf8'),
                mimetype: 'text/plain; charset=utf-8',
                fileName: `${(docMsg.fileName || 'word').replace(/\.[^.]+$/, '')}.txt`,
                caption: '📄 *النص المستخرج من ملف الـ Word بالكامل:*'
              }, { quoted: m });
            } else {
              await reply(`📄 *محتوى ملف الـ Word:*\n\n${unpacked.text}`);
            }
          }
          return;
        }

        const isImage = Boolean(inner?.imageMessage);
        const isVideo = Boolean(inner?.videoMessage);

        if (!isImage && !isVideo) {
          return reply('❌ الرسالة التي قمت بالرد عليها ليست صورة/فيديو View Once ولا ملف Word (.docx).');
        }

        const buffer = await downloadMediaMessage(
          { key: { remoteJid: jid, id: target.id, participant: target.participant }, message: inner },
          'buffer',
          {},
          { logger, reuploadRequest: sock.updateMediaMessage }
        );

        if (!buffer) return reply('❌ تعذر تحميل الوسائط من الرسالة.');

        const senderTag = (target.participant || stored?.participant || '').split('@')[0];
        const caption = `🔓 *تم فك تشفير وسائط العرض لمرة واحدة بنجاح!* ✨\n\n👤 أرسلها: @${senderTag}\n👁️ تم تحويلها لميديا دائمة للجميع.`;

        if (isImage) {
          await sock.sendMessage(jid, { image: buffer, caption, mentions: [target.participant || stored?.participant].filter(Boolean) }, { quoted: m });
        } else {
          await sock.sendMessage(jid, { video: buffer, caption, mentions: [target.participant || stored?.participant].filter(Boolean) }, { quoted: m });
        }
      } catch (err) {
        reply(`❌ فشل التفكيك: ${err.message}`);
      }
    }
  }
];
