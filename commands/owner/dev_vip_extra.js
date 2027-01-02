import os from 'os';
import fs from 'fs';
import path from 'path';
import config from '../../config.js';
import { db, save, saveNow, dbFile } from '../../lib/db.js';
import { uniqueCommands } from '../../lib/loader.js';
import { numOf, sleep } from '../../lib/utils.js';
import { buildDeveloperBroadcastPayload } from '../../lib/broadcast_helper.js';
import oldOwnerCmds from './old_owner.js';

export default [
  // 1. قياس سرعة السيرفر والبينج ومواصفات الأداء
  

  // 2. إذاعة خاصة لجميع الأعضاء المسجلين في المحادثات الفردية
  {
    name: 'اذاعة_خاصة',
    aliases: ['bcprivate', 'bcp', 'اذاعة_اعضاء'],
    desc: 'إرسال إذاعة فورية لجميع مستخدمي البوت في الخاص',
    owner: true,
    async run({ sock, text, reply, react }) {
      if (!text) return reply('⚠️ يرجى كتابة نص الرسالة بعد الأمر.\nمثال: .اذاعة_خاصة مرحباً بجميع مستخدمي NO & NO');
      await react('📢');
      const users = Object.keys(db.users || {});
      if (users.length === 0) return reply('❌ لا يوجد مستخدمين مسجلين في قاعدة البيانات حالياً.');

      await reply(`⏳ جاري إرسال الإذاعة الخاصة إلى ${users.length} مستخدم...`);
      let sent = 0;
      let failed = 0;

      const payload = buildDeveloperBroadcastPayload(text);

      for (const u of users) {
        const jid = u.includes('@') ? u : `${u}@s.whatsapp.net`;
        try {
          await sock.sendMessage(jid, payload);
          sent++;
          await sleep(500); // تأخير لتجنب الحظر
        } catch {
          failed++;
        }
      }

      reply(`✅ *اكتملت الإذاعة بنجاح:*\n\n📤 تم الإرسال: ${sent} مستخدم\n❌ تعذر الإرسال: ${failed} مستخدم`);
    },
  },

  // 3. عرض قائمة المجموعات التي يتواجد بها البوت
  {
    name: 'جروباتي',
    aliases: ['mygroups', 'قائمة_الجروبات', 'جروبات_البوت'],
    desc: 'عرض كافة المجموعات التي يتواجد بها البوت مع عدد الأعضاء ومعرف كل مجموعة',
    owner: true,
    async run({ sock, reply, react }) {
      await react('📋');
      try {
        const chats = await sock.groupFetchAllParticipating();
        const groups = Object.values(chats);

        if (groups.length === 0) return reply('⚠️ البوت ليس عضواً في أي مجموعة حالياً.');

        let txt = `╭───〔 📋 *قائمة مجموعات البوت (${groups.length} مجموعة)* 〕───╮\n│\n`;
        groups.forEach((g, i) => {
          const isBotAdmin = (g.participants || []).some(p => 
            p.id.split('@')[0].split(':')[0] === sock.user.id.split('@')[0].split(':')[0] && 
            ['admin', 'superadmin'].includes(p.admin)
          );
          txt += `│ *[${i + 1}] ${g.subject}*\n`;
          txt += `│ 👥 الأعضاء: ${g.participants?.length || 0} عضو\n`;
          txt += `│ 👑 رتبة البوت: ${isBotAdmin ? 'مشرف (Admin) 🛡️' : 'عضو عادي'}\n`;
          txt += `│ 🆔 المعرف: \`${g.id}\`\n│\n`;
        });
        txt += `╰────────────────────────────────╯`;
        reply(txt);
      } catch (err) {
        reply('❌ حدث خطأ أثناء جلب قائمة المجموعات: ' + err.message);
      }
    },
  },

  // 4. التحكم الكامل في أي مجموعة عن بُعد عبر الـ ID أو رقمها في .جروباتي
  {
    name: 'تحكم_جروب',
    aliases: ['ادارة_بالايدي', 'جروب_ايدي', 'remotecontrol', 'rc'],
    desc: 'تحكم المطور الكامل في أي جروب عن بُعد باستخدام ID الجروب (قفل، فتح، زرف، طرد، ترقية، إرسال، رابط، اسم، وصف...)',
    usage: ['.تحكم_جروب <ID_الجروب|رقمه> <قفل|فتح|زرف|اسم|وصف|ارسل|تاج|رابط|تغيير_الرابط|طرد|ترقية|تنزيل|معلومات|خروج> [قيمة]'],
    owner: true,
    async run({ sock, sender, args, reply, react }) {
      const rawTarget = (args[0] || '').trim();
      const action = (args[1] || '').trim().toLowerCase();
      const rest = args.slice(2);
      const restText = rest.join(' ').trim();

      if (!rawTarget || !action) {
        return reply(
`╭━━━〔 🎛️ *التحكم عن بُعد في الجروبات (بالـ ID)* 〕━━━╮
│
│ 📌 *الصيغة:*
│ *.تحكم_جروب <ID أو رقم من .جروباتي> <الإجراء> [قيمة]*
│
│ 🛠️ *الإجراءات المتاحة:*
│ ▫️ *قفل* / *فتح* — قفل أو فتح الشات للمشرفين
│ ▫️ *زرف تأكيد* — تنفيذ الزرف الكامل عن بُعد 💀
│ ▫️ *اسم <الاسم الجديد>* — تغيير اسم الجروب
│ ▫️ *وصف <الوصف>* — تغيير وصف الجروب
│ ▫️ *ارسل <الرسالة>* — إرسال رسالة داخل الجروب
│ ▫️ *تاج <الرسالة>* — منشن جماعي خفي للكل
│ ▫️ *رابط* / *تغيير_الرابط* — جلب أو تجديد رابط الدعوة
│ ▫️ *طرد <الرقم>* | *ترقية <الرقم>* | *تنزيل <الرقم>*
│ ▫️ *معلومات* | *خروج*
│
│ 💡 *مثال:* *.تحكم_جروب 120363...@g.us قفل*
│ أو برقم الترتيب من \`.جروباتي\`: *.تحكم_جروب 1 قفل*
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      }

      let targetJid = rawTarget;
      if (/^\d{1,3}$/.test(rawTarget)) {
        const chats = await sock.groupFetchAllParticipating();
        const groups = Object.values(chats);
        const idx = parseInt(rawTarget, 10) - 1;
        if (!groups[idx]) return reply(`❌ لا يوجد جروب بالترتيب رقم *${rawTarget}* في \`.جروباتي\`.`);
        targetJid = groups[idx].id;
      } else if (!targetJid.includes('@')) {
        targetJid = `${targetJid}@g.us`;
      }

      let meta;
      try {
        meta = await sock.groupMetadata(targetJid);
      } catch (e) {
        return reply(`❌ تعذر الوصول للجروب \`${targetJid}\` — تأكد من الـ ID وأن البوت موجود فيه.\n📌 ${e.message}`);
      }

      await react('🎛️');

      const meNums = [sock.user?.id, sock.user?.lid].filter(Boolean).map(numOf);
      const isBotAdmin = (meta.participants || []).some(p => {
        const pNums = [p.id, p.phoneNumber].filter(Boolean).map(numOf);
        return pNums.some(n => meNums.includes(n)) && ['admin', 'superadmin'].includes(p.admin);
      });
      const needsBotAdmin = ['قفل', 'lock', 'اغلاق', 'فتح', 'unlock', 'زرف', 'nuke', 'destroy', 'اسم', 'name', 'subject', 'وصف', 'desc', 'description', 'رابط', 'link', 'invite', 'تغيير_الرابط', 'revoke', 'طرد', 'kick', 'ترقية', 'promote', 'تنزيل', 'demote'];
      if (needsBotAdmin.includes(action) && !isBotAdmin) {
        return reply(`⚠️ البوت عضو عادي وليس مشرفاً (Admin) في جروب *${meta.subject}* حالياً!\n💡 قم بترقية البوت لمشرف في الجروب أولاً ليتمكن من تنفيذ *${action}*.\n\n*(الأوامر المتاحة بدون إشراف: ارسل، تاج، معلومات، خروج)*`);
      }

      try {
        if (['قفل', 'lock', 'اغلاق'].includes(action)) {
          await sock.groupSettingUpdate(targetJid, 'announcement');
          return reply(`🔒 تم *قفل* جروب *${meta.subject}* للمشرفين فقط.\n🆔 \`${targetJid}\``);
        }

        if (['فتح', 'unlock'].includes(action)) {
          await sock.groupSettingUpdate(targetJid, 'not_announcement');
          return reply(`🔓 تم *فتح* جروب *${meta.subject}* للجميع.\n🆔 \`${targetJid}\``);
        }

        if (['زرف', 'nuke', 'destroy'].includes(action)) {
          const zarfCmd = oldOwnerCmds.find(c => c.name === 'زرف');
          if (!zarfCmd) return reply('❌ أمر الزرف غير موجود.');
          return await zarfCmd.run({ sock, jid: targetJid, meta, sender, args: rest, reply });
        }

        if (['اسم', 'name', 'subject'].includes(action)) {
          if (!restText) return reply('⚠️ اكتب الاسم الجديد بعد كلمة *اسم*.');
          await sock.groupUpdateSubject(targetJid, restText);
          return reply(`✏️ تم تغيير اسم الجروب إلى: *${restText}*`);
        }

        if (['وصف', 'desc', 'description'].includes(action)) {
          if (!restText) return reply('⚠️ اكتب الوصف الجديد بعد كلمة *وصف*.');
          await sock.groupUpdateDescription(targetJid, restText);
          return reply(`📝 تم تحديث وصف جروب *${meta.subject}* بنجاح.`);
        }

        if (['ارسل', 'رسالة', 'say', 'send'].includes(action)) {
          if (!restText) return reply('⚠️ اكتب نص الرسالة بعد كلمة *ارسل*.');
          await sock.sendMessage(targetJid, { text: restText });
          return reply(`✅ تم إرسال الرسالة إلى *${meta.subject}*.`);
        }

        if (['تاج', 'منشن_الكل', 'hidetag'].includes(action)) {
          const allIds = (meta.participants || []).map(p => p.id).filter(Boolean);
          await sock.sendMessage(targetJid, { text: restText || '📢 تنبيه إداري للجميع!', mentions: allIds });
          return reply(`📢 تم إرسال منشن جماعي (${allIds.length} عضو) في *${meta.subject}*.`);
        }

        if (['رابط', 'link', 'invite'].includes(action)) {
          const code = await sock.groupInviteCode(targetJid);
          return reply(`🔗 *رابط جروب ${meta.subject}:*\nhttps://chat.whatsapp.com/${code}`);
        }

        if (['تغيير_الرابط', 'revoke'].includes(action)) {
          const code = await sock.groupRevokeInvite(targetJid);
          return reply(`♻️ *تم تجديد رابط جروب ${meta.subject}:*\nhttps://chat.whatsapp.com/${code}`);
        }

        if (['طرد', 'kick', 'ترقية', 'promote', 'تنزيل', 'demote'].includes(action)) {
          const num = (rest[0] || '').replace(/\D/g, '');
          if (num.length < 7) return reply(`⚠️ اكتب رقم العضو بعد *${action}*، مثال: *.تحكم_جروب ${targetJid} ${action} 201012345678*`);
          const pJid = `${num}@s.whatsapp.net`;
          const actMap = { طرد: 'remove', kick: 'remove', ترقية: 'promote', promote: 'promote', تنزيل: 'demote', demote: 'demote' };
          await sock.groupParticipantsUpdate(targetJid, [pJid], actMap[action]);
          return reply(`✅ تم تنفيذ *${action}* على الرقم *+${num}* في جروب *${meta.subject}*.`);
        }

        if (['معلومات', 'info'].includes(action)) {
          const adminsCount = (meta.participants || []).filter(p => p.admin).length;
          return reply(
`╭━━━〔 📊 *معلومات الجروب* 〕━━━╮
│ 🏷️ *الاسم:* ${meta.subject}
│ 🆔 *المعرف:* \`${targetJid}\`
│ 👥 *الأعضاء:* ${meta.participants?.length || 0}
│ 👑 *المشرفون:* ${adminsCount}
│ 🤖 *رتبة البوت:* ${isBotAdmin ? 'مشرف 🛡️' : 'عضو عادي'}
│ 🔒 *الحالة:* ${meta.announce ? 'مغلق للمشرفين 🔒' : 'مفتوح للجميع 🔓'}
╰━━━━━━━━━━━━━━━━━━━━━━━╯`
          );
        }

        if (['خروج', 'leave'].includes(action)) {
          await reply(`👋 جاري مغادرة جروب *${meta.subject}*...`);
          await sock.groupLeave(targetJid);
          return;
        }
      } catch (e) {
        if (/not-authorized|forbidden/i.test(String(e?.message || e))) {
          return reply(`⚠️ البوت لا يملك صلاحية مشرف (Admin) لتنفيذ *${action}* في جروب *${meta.subject}*.`);
        }
        return reply(`❌ تعذر تنفيذ *${action}*: ${e?.message || e}`);
      }

      return reply(`❌ إجراء غير معروف: *${action}*\nاكتب *.تحكم_جروب* بدون إضافات لعرض كل الإجراءات المتاحة.`);
    },
  },

  // 5. مغادرة مجموعة محددة
  {
    name: 'مغادرة',
    aliases: ['leave', 'اخرج', 'اطلع'],
    desc: 'مغادرة المجموعة الحالية أو مغادرة مجموعة برقم المعرف',
    owner: true,
    async run({ sock, jid, isGroup, args, reply, react }) {
      await react('👋');
      const targetJid = args[0] && args[0].endsWith('@g.us') ? args[0] : (isGroup ? jid : null);
      if (!targetJid) return reply('⚠️ هذا الأمر يعمل داخل المجموعة، أو اكتب معرف المجموعة بعد الأمر:\nمثال: .مغادرة 120363xxxxxx@g.us');

      try {
        await sock.sendMessage(targetJid, { text: '👋 *مع السلامة!* تم إصدار أمر خروج رسمي من مطور البوت NO & NO.' });
        await sleep(1000);
        await sock.groupLeave(targetJid);
        if (targetJid !== jid) {
          reply(`✅ تم الخروج من المجموعة: \`${targetJid}\``);
        }
      } catch (err) {
        reply('❌ تعذر مغادرة المجموعة: ' + err.message);
      }
    },
  },

  // 6. حظر عام فوري (GBan)
  {
    name: 'حظر_عام',
    aliases: ['gban', 'طرد_عام', 'بلاك_ليست'],
    desc: 'حظر مستخدم حظراً شاملاً من كافة خدمات البوت في الخاص والجروبات',
    owner: true,
    async run({ sock, target, sender, args, reply, react }) {
      let t = target;
      if (!t && args[0]) {
        const num = args[0].replace(/\D/g, '');
        if (num.length >= 9) t = `${num}@s.whatsapp.net`;
      }
      if (!t) return reply('⚠️ منشن العضو أو اكتب رقمه بعد الأمر لحظره عاماً.');

      await react('🚫');
      db.settings ??= {};
      db.settings.banned ??= [];
      if (!db.settings.banned.includes(t)) {
        db.settings.banned.push(t);
        save();
      }

      reply(`🛑 *تم تطبيق الحظر العام (GBan) بنجاح!*\n\nالمستخدم: @${numOf(t)}\nتمت إضافته للقائمة السوداء ومُنِع من استخدام أي أمر من أوامر NO & NO نهائياً.`, [t]);
    },
  },

  // 7. إلغاء الحظر العام
  {
    name: 'فك_الحظر_عام',
    aliases: ['ungban', 'سماح_عام', 'ازالة_البلاك_ليست'],
    desc: 'إلغاء الحظر العام عن مستخدم والسماح له باستخدام البوت مجدداً',
    owner: true,
    async run({ target, args, reply, react }) {
      let t = target;
      if (!t && args[0]) {
        const num = args[0].replace(/\D/g, '');
        if (num.length >= 9) t = `${num}@s.whatsapp.net`;
      }
      if (!t) return reply('⚠️ منشن العضو أو اكتب رقمه لإلغاء الحظر عنه.');

      await react('✅');
      db.settings ??= {};
      db.settings.banned ??= [];
      db.settings.banned = db.settings.banned.filter(b => b !== t && b !== numOf(t));
      save();

      reply(`✅ تم إلغاء الحظر العام عن @${numOf(t)} بنجاح! يمكنه الآن استخدام البوت.`, [t]);
    },
  },

  // 8. عرض قائمة المحظورين عاماً
  {
    name: 'المحظورين_عام',
    aliases: ['gbanlist', 'المحظورين', 'البلاك_ليست'],
    desc: 'عرض كافة الأرقام المحظورة في القائمة السوداء للبوت',
    owner: true,
    async run({ reply, react }) {
      await react('📜');
      const list = db.settings?.banned || [];
      if (list.length === 0) return reply('✅ القائمة السوداء فارغة! لا يوجد أي رقم محظور حالياً.');

      let txt = `╭───〔 🚫 *قائمة المحظورين عاماً (${list.length} رقم)* 〕───╮\n│\n`;
      list.forEach((id, i) => {
        txt += `│ ${i + 1}. +${numOf(id)}\n`;
      });
      txt += `│\n│ 💡 لإلغاء الحظر عن رقم: .فك_الحظر_عام [الرقم]\n╰────────────────────────────────╯`;
      reply(txt);
    },
  },

  // 9. سحب نسخة احتياطية من قاعدة البيانات كملف
  {
    name: 'سحب_نسخة',
    aliases: ['getdb', 'باك_اب_ملف', 'تحميل_البيانات'],
    desc: 'إرسال ملف قاعدة البيانات database.json فوراً في المحادثة كملف قابل للتحميل',
    owner: true,
    async run({ sock, jid, reply, react }) {
      await react('💾');
      try {
        saveNow();
        const dateStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const fileName = `no-and-no-db-${dateStr}.json`;
        const buf = fs.readFileSync(dbFile);

        await sock.sendMessage(jid, {
          document: buf,
          mimetype: 'application/json',
          fileName,
          caption: `💾 *نسخة احتياطية لقاعدة بيانات NO & NO*\n\n📅 التاريخ: ${new Date().toLocaleString('ar-EG')}\n📊 الحجم: ${(buf.length / 1024).toFixed(1)} KB\n⚡ تم الحفظ والتصدير بأعلى دقة.`,
        });
      } catch (err) {
        reply('❌ تعذر إرسال النسخة الاحتياطية: ' + err.message);
      }
    },
  },

  // 10. تفريغ الكاش ومخلفات الذاكرة
  

  // 11. إعادة تشغيل السيرفر بأمان
  
];
