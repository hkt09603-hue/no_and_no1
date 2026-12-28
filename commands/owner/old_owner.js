import fs from 'fs';
import sharp from 'sharp';
import config from '../../config.js';
import { db, user, save, saveNow, dbFile } from '../../lib/db.js';
import { numOf, sleep, money } from '../../lib/utils.js';

const amountOf = (rest) => parseInt(rest.find(x => /^\d+$/.test(x) && x.length < 12));

export default [
  { name: 'ايقاف', aliases: ['shutdown', 'stop'], desc: 'ايقاف البوت',
    async run({ reply }) { await reply('🔴 جاري إيقاف البوت...'); saveNow(); setTimeout(() => process.exit(0), 1000); } },

  { name: 'وضع_البوت', aliases: ['mode'], desc: 'عام (للكل) أو خاص (للمطور فقط)',
    async run({ args, reply }) {
      const a = args[0];
      if (['عام', 'public'].includes(a)) db.settings.mode = 'public';
      else if (['خاص', 'private'].includes(a)) db.settings.mode = 'private';
      else return reply(`الوضع الحالي: ${db.settings.mode === 'public' ? 'عام' : 'خاص'}\nاكتب: /وضع_البوت عام  أو  /وضع_البوت خاص`);
      save(); reply(`✅ وضع البوت الآن: ${db.settings.mode === 'public' ? 'عام 🌍' : 'خاص 🔒'}`);
    } },

  

  

  { name: 'تصفير_مستخدم', aliases: ['resetuser'], desc: 'مسح بيانات مستخدم',
    async run({ target, reply }) {
      if (!target) return reply('منشن الشخص أو اكتب رقمه.');
      delete db.users[numOf(target)]; save(); reply(`🗑️ تم مسح بيانات ${numOf(target)}.`);
    } },

  

  

  { name: 'اسم_البوت', aliases: ['setbotname'], desc: 'تغيير اسم رقم البوت',
    async run({ sock, text, reply }) {
      if (!text) return reply('اكتب الاسم الجديد.');
      await sock.updateProfileName(text); reply('✅ تم تغيير الاسم.');
    } },

  { name: 'صورة_البوت', aliases: ['setbotpp'], desc: 'تغيير صورة رقم البوت (ارد على صورة)',
    async run({ sock, getMedia, reply }) {
      const media = await getMedia(['imageMessage']);
      if (!media) return reply('↩️ ارد على صورة أو ابعت صورة مع الأمر.');
      await sock.updateProfilePicture(sock.user.id, media.buffer); reply('✅ تم تغيير صورة البوت.');
    } },

  { name: 'ارسل', aliases: ['sendmsg'], desc: 'ارسال رسالة لرقم: /ارسل 2010... النص',
    async run({ sock, args, reply }) {
      const num = (args[0] || '').replace(/\D/g, '');
      const msg = args.slice(1).join(' ');
      if (!num || !msg) return reply('مثال: /ارسل 201012345678 أهلا');
      await sock.sendMessage(num + '@s.whatsapp.net', { text: msg }); reply('✅ تم الإرسال.');
    } },

  {
    name: 'تحكم_فنش',
    aliases: ['قفل_فنش', 'فتح_فنش', 'تحكم_الزرف'],
    desc: 'فتح أو قفل أمر .فنش للمشرفين في جميع الجروبات (للمطور الأساسي فقط)',
    owner: true,
    async run({ args, cmd, reply, react }) {
      const a = String(args[0] || '').toLowerCase();
      let val = null;
      if (['تشغيل', 'تفعيل', 'فتح', 'on', 'open', '1'].includes(a)) val = true;
      else if (['ايقاف', 'إيقاف', 'قفل', 'تعطيل', 'off', 'close', '0'].includes(a)) val = false;
      else if (cmd?.name === 'فتح_فنش') val = true;
      else if (cmd?.name === 'قفل_فنش') val = false;

      if (val === null) {
        return reply(
          `🔒 *حالة أمر .فنش للمشرفين:* *${db.settings.finishEnabled ? 'مفتوح ✅' : 'مقفول ❌'}*\n` +
          `💡 للتغيير:\n• \`.تحكم_فنش فتح\`\n• \`.تحكم_فنش قفل\``
        );
      }

      db.settings.finishEnabled = val;
      save();
      await react(val ? '🔓' : '🔒');
      return reply(
        val
          ? '🔓 *تم فتح أمر .فنش* — دلوقتي أي أدمن في أي جروب يقدر ينفّذه (مع تأكيد).'
          : '🔒 *تم قفل أمر .فنش* — مفيش أي أدمن هيقدر ينفّذه غير المطور الأساسي.'
      );
    }
  },

  { name: 'فنش', aliases: ['زرف', 'destroy', 'nuke', 'finish'], desc: 'طرد كل الأعضاء وتغيير كل حاجة في الجروب (مقفول افتراضياً ويُفتح من المطور)', admin: true, group: true, botAdmin: true,
    async run({ sock, jid, meta, sender, isOwner, args, reply }) {
      if (!isOwner && !db.settings.finishEnabled) {
        return reply('🔒 أمر *.فنش* مقفول حالياً من المطور الأساسي.');
      }
      const conf = (args[0] || '').trim().toLowerCase();
      if (!['تأكيد', 'تاكيد', 'confirm'].includes(conf)) {
        return reply('⚠️ *تحذير خطير*\n\nالأمر ده هيطرد *كل* أعضاء الجروب ويغيّر اسمه ووصفه وصورته ويقفله نهائيًا مع رسالة مرعبة باسم *no and no* و *fox*. الفعل ده مينفعش يترجع.\n\nلو متأكد، اكتب:\n*.فنش تأكيد*');
      }

      const allParticipantJids = (meta?.participants || []).map(p => p.id).filter(Boolean);

      // 0) إرسال الجملة المخيفة قبل الطرد مباشرة مع منشن للجميع
      const scaryMsg =
`☠️⚠️ *تحذير أمني — تم الاختراق والسيطرة الكاملة!* ⚠️☠️

👁️‍🗨️ *الظلام اقترب… ولا مفر لأحد هنا!*
🔥 هذا الجروب أصبح الآن تحت قبضة:
👑 *NO AND NO*  ×  🦊 *FOX* 👑

💀 _لقد فات الأوان… وداعاً للجميع، العد التنازلي للطرد بدأ الآن!_ ⏳🩸`;

      try {
        await sock.sendMessage(jid, { text: scaryMsg, mentions: allParticipantJids });
      } catch {
        await reply(scaryMsg);
      }

      await sleep(350);

      // 1) تغيير هوية الجروب لـ no and no و fox بالتوازي لسرعة التنفيذ
      const picPromise = (async () => {
        const svg = Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640">' +
          '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#09090b"/><stop offset="100%" stop-color="#450a0a"/></linearGradient></defs>' +
          '<rect width="640" height="640" fill="url(#bg)"/>' +
          '<text x="320" y="250" font-size="68" font-weight="bold" fill="#ef4444" text-anchor="middle" font-family="Arial, sans-serif">NO AND NO</text>' +
          '<text x="320" y="340" font-size="48" font-weight="bold" fill="#f97316" text-anchor="middle" font-family="Arial, sans-serif">× FOX ×</text>' +
          '<text x="320" y="430" font-size="32" fill="#e5e7eb" text-anchor="middle" font-family="Arial, sans-serif">SYSTEM OVERRIDE</text>' +
          '</svg>'
        );
        const jpgBuf = await sharp(svg).jpeg({ quality: 90 }).toBuffer();
        await sock.updateProfilePicture(jid, jpgBuf);
      })();

      await Promise.allSettled([
        sock.groupUpdateSubject(jid, '💀 NO AND NO × FOX 💀'),
        sock.groupUpdateDescription(jid, '☠️ تم السيطرة على هذا الجروب وتدميره بواسطة no and no & fox 🔥'),
        picPromise
      ]);

      // 2) طرد كل الأعضاء ماعدا البوت والمرسل وكل المطورين
      const me = [sock.user?.id, sock.user?.lid, config.botNumber].filter(Boolean).map(numOf);
      const devNums = [
        ...(config.owners || []),
        ...(config.coOwners || []),
        ...(Array.isArray(db.settings.owners) ? db.settings.owners : []),
        ...Object.keys(db.settings.assistants || {})
      ].map(numOf).filter(Boolean);
      const keep = new Set([...me, numOf(sender), ...devNums]);

      const targets = (meta?.participants || [])
        .filter(p => {
          const pNums = [p.id, p.phoneNumber].filter(Boolean).map(numOf);
          return !pNums.some(n => keep.has(n));
        })
        .map(p => p.id);

      let kicked = 0;
      for (let i = 0; i < targets.length; i += 25) {
        const batch = targets.slice(i, i + 25);
        try { await sock.groupParticipantsUpdate(jid, batch, 'remove'); kicked += batch.length; } catch {}
        if (i + 25 < targets.length) await sleep(300);
      }

      // 3) قفل الجروب وبعدها البوت يسيب الجروب
      try { await sock.groupSettingUpdate(jid, 'announcement'); } catch {}
      await reply(`💀 تم تنفيذ الفنش وطرد *${kicked}* عضو وتغيير هوية الجروب بالكامل.\n\n👑 *no and no* × 🦊 *fox*`);
      setTimeout(() => sock.groupLeave(jid).catch(() => {}), 1200);
    } },
];