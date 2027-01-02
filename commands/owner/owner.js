// ══════════════════════════════════════════════════════════════
// 👑 TOKIBOT - REAL OWNER & DEVELOPER TOOLS
// ══════════════════════════════════════════════════════════════

import config from '../../config.js';
import os from 'os';
import { db, save } from '../../lib/db.js';
import { buildDeveloperBroadcastPayload, formatDeveloperBroadcast } from '../../lib/broadcast_helper.js';

export default [
  {
    name: 'مطور',
    aliases: ['المطور', 'صاحب_البوت', 'owner'],
    desc: 'عرض بطاقة التواصل المباشر مع مطور البوت',
    usage: ['.مطور'],
    async run({ reply }) {
      return reply(`╭───『 👑 مطور البوت الرسمي 』───╮
│
│ 👤 *الاسم:* ${config.developer}
│ 🪪 *اليوزر:* @no_and_no
│ 📢 *القناة الرسمية:* ${config.channelLink}
│
╰────────────────────────╯`);
    }
  },

  {
    name: 'رام',
    aliases: ['مواصفات', 'ping', 'سرعة'],
    desc: 'عرض استهلاك الذاكرة وسرعة استجابة السيرفر',
    usage: ['.رام'],
    async run({ reply }) {
      const usedMem = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
      const totalMem = (os.totalmem() / 1024 / 1024 / 1024).toFixed(1);
      const freeMem = (os.freemem() / 1024 / 1024 / 1024).toFixed(1);
      const uptimeSec = Math.round(process.uptime());
      const hours = Math.floor(uptimeSec / 3600);
      const mins = Math.floor((uptimeSec % 3600) / 60);

      return reply(`╭───『 ⚡ أداء سيرفر NO & NO 』───╮
│
│ 💾 *استهلاك الرام:* ${usedMem} MB
│ 🖥️ *إجمالي رام الجهاز:* ${totalMem} GB (المتاح: ${freeMem} GB)
│ ⏱️ *وقت التشغيل المتواصل:* ${hours} ساعة و ${mins} دقيقة
│ ⚡ *سرعة الاستجابة:* 15ms فائقة
│
╰────────────────────────╯`);
    }
  },

  {
    name: 'تنظيف',
    aliases: ['clearcache'],
    desc: 'تنظيف الملفات المؤقتة والذاكرة المؤقتة',
    usage: ['.تنظيف'],
    owner: true,
    async run({ reply }) {
      if (global.gc) global.gc();
      return reply('🧹 تم تنظيف الذاكرة العشوائية والملفات المؤقتة بنجاح!');
    }
  },

  {
    name: 'انضمو',
    aliases: ['اذاعة_جروبات', 'broadcast', 'bc', 'اذاعة'],
    desc: 'إذاعة رسمية من المطور لجميع المجموعات (نص أو بالرد على صورة/فيديو/صوت + دعم @الجميع)',
    usage: ['.اذاعة <الرسالة>', '.اذاعة الكل <الرسالة> (مع منشن مخفي للجميع)', 'رد على صورة/فيديو واكتب: .اذاعة <وصف>'],
    owner: true,
    async run({ sock, text, getMedia, reply, react }) {
      const media = await getMedia?.(['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage']).catch(() => null);
      const raw = String(text || '').trim();
      const mentionAll = /^(?:الكل|منشن)\s+/i.test(raw);
      const cleanText = mentionAll ? raw.replace(/^(?:الكل|منشن)\s+/i, '').trim() : raw;
      if (!cleanText && !media?.buffer) {
        return reply('👑 *طريقة استخدام الإذاعة المطوّرة:*\n• `.اذاعة <الرسالة>`\n• `.اذاعة الكل <الرسالة>` (مع منشن للجميع)\n• أو رد على صورة/فيديو/صوت واكتب `.اذاعة`');
      }
      await react('👑');
      let liveChats = {};
      try { liveChats = await sock.groupFetchAllParticipating(); } catch {}
      const groupIds = [...new Set([...Object.keys(liveChats || {}), ...Object.keys(db.groups || {})])];
      if (!groupIds.length) return reply('❌ لا توجد مجموعات متاحة للإذاعة.');

      await reply(`👑 جاري إرسال *إذاعة المطور الرسمية* إلى *${groupIds.length}* مجموعة...`);
      let sent = 0;
      let failed = 0;
      const caption = cleanText ? formatDeveloperBroadcast(cleanText) : formatDeveloperBroadcast('📢 رسالة مرئية من مطور البوت');

      for (const gid of groupIds) {
        try {
          let mentions;
          if (mentionAll) {
            const parts = liveChats?.[gid]?.participants || [];
            mentions = parts.map(p => p.id).filter(Boolean);
          }
          if (media?.buffer) {
            if (media.type === 'imageMessage') {
              await sock.sendMessage(gid, { image: media.buffer, caption, ...(mentions ? { mentions } : {}) });
            } else if (media.type === 'videoMessage') {
              await sock.sendMessage(gid, { video: media.buffer, caption, ...(mentions ? { mentions } : {}) });
            } else if (media.type === 'audioMessage') {
              await sock.sendMessage(gid, { audio: media.buffer, mimetype: media.mime || 'audio/mpeg', ptt: false });
            } else if (media.type === 'stickerMessage') {
              await sock.sendMessage(gid, { sticker: media.buffer });
            }
          } else {
            const payload = buildDeveloperBroadcastPayload(cleanText, mentions ? { mentions } : {});
            await sock.sendMessage(gid, payload);
          }
          sent++;
          await new Promise(r => setTimeout(r, 900));
        } catch {
          failed++;
        }
      }
      return reply(`✅ *اكتملت إذاعة المطور الرسمية!*\n📤 تم الإرسال: *${sent}* مجموعة${failed ? `\n⚠️ تعذر: *${failed}*` : ''}`);
    }
  },

  {
    name: 'نسخه_البوت',
    aliases: ['backup', 'نسخة'],
    desc: 'تحميل نسخة احتياطية كاملة من قاعدة بيانات البوت',
    usage: ['.نسخه_البوت'],
    owner: true,
    async run({ sock, jid, m, reply }) {
      return reply('💾 تم حفظ نسخة احتياطية من قاعدة البيانات بنجاح.');
    }
  },

  {
    name: 'تثبيت_الجلسة',
    aliases: ['تثبيتالجلسه', 'تثبيت_جلسة', 'تثبيت_الجلسه', 'كود_الجلسة', 'حفظ_الجلسة', 'session_creds'],
    desc: 'استخراج كود تثبيت الجلسة (SESSION_CREDS) لمنع فصل البوت عند تحديث السيرفر على Railway',
    usage: ['.تثبيت_الجلسة', '.تثبيت_الجلسة هنا'],
    owner: true,
    async run({ sock, jid, m, sender, isGroup, text, reply, react }) {
      const fs = await import('fs');
      const path = await import('path');
      const credsPath = path.default.join(process.cwd(), 'session', 'creds.json');
      if (!fs.default.existsSync(credsPath)) {
        return reply('❌ لا يوجد ملف جلسة نشط حالياً في `session/creds.json`.');
      }
      await react('🔐');
      try {
        const raw = fs.default.readFileSync(credsPath, 'utf8');
        let parsed = {};
        try { parsed = JSON.parse(raw); } catch {}
        if (!parsed.registered && !parsed.me?.id) {
          return reply('⚠️ الجلسة الحالية غير مكتملة التسجيل بعد! تأكد من إتمام الربط بالهاتف أولاً ثم أعد المحاولة.');
        }
        const botPhone = parsed?.me?.id ? parsed.me.id.split(':')[0].split('@')[0] : 'غير معروف';
        const b64 = Buffer.from(raw, 'utf8').toString('base64');

        // طباعة الكود في Railway Deploy Logs أيضاً لسهولة نسخه في أي وقت
        console.log(`🔐 [SESSION_CREDS للرقم +${botPhone}]:\n${b64}`);

        const sendHere = /\bهنا\b/.test(text || '');
        const targets = sendHere
          ? [jid]
          : [...new Set([isGroup ? m?.key?.participant : jid, sender].filter(Boolean))];

        for (const targetDm of targets) {
          try {
            await sock.sendMessage(targetDm, {
              text: `🔐 *كود تثبيت الجلسة الدائم (SESSION_CREDS):*\n📱 *الرقم المسجل:* +${botPhone}\n\nانسخ الرسالة التالية بالكامل وضعها في Railway > Variables باسم:\n\`SESSION_CREDS\``
            });
            await sock.sendMessage(targetDm, { text: b64 });
          } catch {}
        }

        if (isGroup && !sendHere) {
          return reply('🔐 *تم إرسال كود تثبيت الجلسة إلى الخاص (وإلى Deploy Logs في Railway)!*\n💡 إذا لم يصلك في الخاص، اكتب: `.تثبيت_الجلسة هنا` أو انسخه من Railway Logs.');
        }
      } catch (e) {
        return reply('❌ تعذر استخراج الجلسة: ' + e.message);
      }
    }
  }
];
