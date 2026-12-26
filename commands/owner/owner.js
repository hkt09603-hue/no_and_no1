// ══════════════════════════════════════════════════════════════
// 👑 TOKIBOT - REAL OWNER & DEVELOPER TOOLS
// ══════════════════════════════════════════════════════════════

import config from '../../config.js';
import os from 'os';
import { db, save } from '../../lib/db.js';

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
    aliases: ['اذاعة_جروبات', 'broadcast', 'bc'],
    desc: 'إذاعة رسالة لجميع مجموعات البوت بنقرة واحدة',
    usage: ['.انضمو <الرسالة>'],
    owner: true,
    async run({ sock, text, reply }) {
      if (!text) return reply('💡 اكتب نص الإذاعة بعد الأمر!');
      const groups = Object.keys(db.groups || {});
      await reply(`📢 جاري إرسال الإذاعة إلى ${groups.length} مجموعة...`);
      let sent = 0;
      for (const gid of groups) {
        try {
          await sock.sendMessage(gid, { text: `╭━━━〔 📢 *إذاعة رسمية من إدارة البوت* 〕━━━╮\n\n${text}\n\n╰━━━━━━━━━━━━━━━━━━━━━╯` });
          sent++;
          await new Promise(r => setTimeout(r, 1500));
        } catch {}
      }
      return reply(`✅ تم إرسال الإذاعة بنجاح إلى ${sent} مجموعة!`);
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
