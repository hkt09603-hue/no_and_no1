// ══════════════════════════════════════════════════════════════
// 👑 NO & NO - HIDDEN DEVELOPER SUB-BOT MASTER CONTROL CENTER
// ══════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { db, save } from '../../lib/db.js';
import { numOf, sleep, resolvePhone } from '../../lib/utils.js';
import {
  SESSIONS_DIR,
  activeSubBots,
  createSubBot,
  reloadExistingSubBots,
  exportSubBotSessionsToken
} from '../../lib/subbot_server.js';
import { buildDeveloperBroadcastPayload } from '../../lib/broadcast_helper.js';
import devVipCmds from './dev_vip_extra.js';

function normPhone(raw = '') {
  let p = String(raw).replace(/\D/g, '');
  if (p.startsWith('01') && p.length === 11) p = '2' + p;
  return p;
}

function fmtUptime(ms) {
  const s = Math.max(1, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}س ${m}د`;
  return `${m}د`;
}

export function subbotMasterMenu(name = 'المطور') {
  const activeCount = activeSubBots.size;
  const savedCount = Object.keys(db.settings.subBots || {}).length;
  const bannedCount = (db.settings.bannedSubBots || []).length;
  const maxLimit = db.settings.maxSubBots || 'مفتوح ♾️';
  const enabled = (db.settings.subbotEnabled ?? true) ? 'مفعل 🟢' : 'مغلق 🔴';

  return `╭━━━〔 🕶️ *القسم السري للتحكم بالبوتات الفرعية* 〕━━━╮
│
│ 👑 أهلاً يا *${name}* في مركز السيطرة على الفرعيات
│ 📊 *متصل الآن:* ${activeCount} | *محفوظ:* ${savedCount} | *محظور:* ${bannedCount}
│ ⚙️ *التنصيب العام:* ${enabled} | *الحد الأقصى:* ${maxLimit}
│
│ ──〔 📋 *المراقبة والتشغيل* 〕──
│ ▫️ *.فرعي_حالة [الرقم]* — فحص شامل لكل الفرعيات أو رقم محدد
│ ▫️ *.فرعي_تشغيل <الرقم|الكل>* — تشغيل أو إعادة ربط الفرعيات
│ ▫️ *.فرعي_ريستارت <الرقم|الكل>* — إعادة تشغيل فرعي متصل
│ ▫️ *.ايقاف_فرعي <الرقم>* | *.حذف_فرعي <الرقم>*
│
│ ──〔 🎛️ *التحكم الكامل عن بُعد* 〕──
│ ▫️ *.فرعي_وضع <الرقم|الكل> <عام|انا|مشرفين>* — فرض وضع الرد
│ ▫️ *.فرعي_جروبات <الرقم>* — عرض جروبات أي بوت فرعي
│ ▫️ *.فرعي_تحكم_جروب <الفرعي> <ID_الجروب> <قفل|فتح|زرف|اسم|وصف|تاج|رابط|طرد|خروج>*
│ ▫️ *.فرعي_ارسل <الفرعي> <الهدف> <الرسالة>* — إرسال عبر أي فرعي
│ ▫️ *.فرعي_بث <الرقم|الكل> <الرسالة>* — إذاعة لجروبات الفرعيات
│ ▫️ *.فرعي_انضمام <الرقم|الكل> <رابط>* — إدخال الفرعي لجروب
│ ▫️ *.فرعي_بصمة <الفرعي> <الاسم>* — تغيير اسم بروفايل الفرعي
│ ▫️ *.فرعي_بايو <الفرعي> <النص>* — تغيير بايو (حالة) الفرعي
│ ▫️ *.فرعي_تصفية_جروبات <الفرعي>* — خروج من جروبات غير المشرف
│ ▫️ *.فرعي_قفل_الكل <الفرعي> <قفل|فتح>* — قفل/فتح كل جروباته
│ ▫️ *.فرعي_ادخل_ورقي <الفرعي> <الرقم>* — إدخال رقم وترقيته أدمن بكل جروباته
│ ▫️ *.فرعي_تاج_الكل <الفرعي> <الرسالة>* — تاج لكل جروباته
│ ▫️ *.فرعي_تسليم <الفرعي> <الرقم> [خروج|تنزيل]* — تسليم كل الجروبات لرقم واحد
│ ▫️ *.فرعي_صورة <الفرعي> <رابط>* — تغيير صورة البروفايل
│ ▫️ *.فرعي_تجميد_الكل <تشغيل|ايقاف>* — تجميد أو فك كل الفرعيات
│
│ ──〔 🛡️ *الحماية والإعدادات* 〕──
│ ▫️ *.فرعي_تجميد <الرقم|الكل> <تشغيل|ايقاف>* — تجميد مؤقت
│ ▫️ *.فرعي_تقييد <الرقم> <حظر|فك>* — منع أو فك رقم من التنصيب
│ ▫️ *.فرعي_ترقية_مطور <الرقم> [حذف]* — ترقية/إزالة كمطور فرعي
│ ▫️ *.فرعي_حد <العدد|0>* — تحديد الحد الأقصى للفرعيات
│ ▫️ *.فرعي_تنظيف* | *.فرعي_مسح_الكل تأكيد*
│ ▫️ *.تثبيت_الفرعيات* — استخراج كود SUBBOT_SESSIONS لـ Railway
│
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
}

export default [
  {
    name: 'فرعي_حالة',
    aliases: ['sub_status', 'فحص_فرعي', 'حالة_الفرعيات'],
    desc: 'فحص شامل لحالة جميع البوتات الفرعية أو بوت فرعي محدد',
    owner: true,
    async run({ args, reply, react }) {
      await react('📊');
      const target = normPhone(args[0] || '');
      const modeNames = { all: 'الجميع 🌐', self: 'صاحبه فقط 🔒', admins: 'المشرفين 🛡️' };

      if (target) {
        const active = activeSubBots.get(target);
        const saved = db.settings.subBots?.[target];
        const mode = modeNames[db.settings.botReplyMode?.[target] || 'all'] || 'الجميع 🌐';
        const isBanned = (db.settings.bannedSubBots || []).includes(target);
        let groupsCount = '—';
        if (active?.connected && active?.sock) {
          try { groupsCount = Object.keys(await active.sock.groupFetchAllParticipating()).length; } catch {}
        }
        return reply(
`╭━━━〔 🤖 *تشخيص البوت الفرعي* 〕━━━╮
│ 📱 *الرقم:* +${target}
│ 📡 *الحالة:* ${active?.connected ? 'متصل 🟢' : active ? 'جاري الربط 🟡' : 'غير متصل 🔴'}
│ ⏱️ *مدة التشغيل:* ${active?.startedAt ? fmtUptime(Date.now() - active.startedAt) : '—'}
│ 🎯 *وضع الرد:* ${mode}
│ 👥 *الجروبات:* ${groupsCount}
│ 💾 *نسخة الداتابيز:* ${saved?.files?.['creds.json'] ? 'محفوظة ✅' : 'غير محفوظة ❌'}
│ 🚫 *الحظر:* ${isBanned ? 'محظور 🔴' : 'غير محظور 🟢'}
╰━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      }

      const phones = new Set([...activeSubBots.keys(), ...Object.keys(db.settings.subBots || {})]);
      if (!phones.size) return reply('ℹ️ لا توجد أي بوتات فرعية متصلة أو محفوظة حالياً.');

      const lines = [];
      let i = 1;
      for (const p of phones) {
        const act = activeSubBots.get(p);
        const st = act?.connected ? '🟢 متصل' : act ? '🟡 يربط' : '🔴 مفصول';
        const mode = modeNames[db.settings.botReplyMode?.[p] || 'all'] || 'الجميع 🌐';
        lines.push(`${i++}. *+${p}* — ${st} | ${mode}`);
      }
      return reply(`╭━━━〔 🤖 *مركز مراقبة الفرعيات (${phones.size})* 〕━━━╮\n\n${lines.join('\n')}\n\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  },

  {
    name: 'فرعي_وضع',
    aliases: ['sub_mode', 'تغيير_وضع_فرعي'],
    desc: 'فرض وضع الرد (عام / انا / مشرفين) على بوت فرعي أو كل الفرعيات',
    owner: true,
    async run({ args, reply, react }) {
      const target = (args[0] || '').trim();
      const modeArg = (args[1] || '').trim().toLowerCase();
      const map = {
        'عام': 'all', 'الجميع': 'all', 'all': 'all',
        'انا': 'self', 'أنا': 'self', 'خاص': 'self', 'self': 'self',
        'مشرفين': 'admins', 'المشرفين': 'admins', 'admins': 'admins'
      };
      const newMode = map[modeArg];
      if (!target || !newMode) {
        return reply('💡 *الاستخدام:*\n*.فرعي_وضع <رقم_الفرعي|الكل> <عام|انا|مشرفين>*');
      }

      db.settings.botReplyMode ??= {};
      if (target === 'الكل' || target === 'all') {
        const phones = new Set([...activeSubBots.keys(), ...Object.keys(db.settings.subBots || {})]);
        for (const p of phones) db.settings.botReplyMode[p] = newMode;
        save();
        await react('✅');
        return reply(`✅ تم تعيين وضع الرد (*${modeArg}*) لجميع البوتات الفرعية (${phones.size}).`);
      }

      const phone = normPhone(target);
      if (phone.length < 10) return reply('⚠️ رقم غير صالح.');
      db.settings.botReplyMode[phone] = newMode;
      save();
      await react('✅');
      return reply(`✅ تم تغيير وضع الرد للفرعي *+${phone}* إلى: *${modeArg}*.`);
    }
  },

  {
    name: 'فرعي_جروبات',
    aliases: ['sub_groups', 'جروبات_فرعي'],
    desc: 'عرض جميع الجروبات المتواجد بها أي بوت فرعي مع الـ ID ورتبة البوت',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0] || '');
      if (!phone) return reply('💡 اكتب رقم البوت الفرعي، مثال: *.فرعي_جروبات 201012345678*');
      const bot = activeSubBots.get(phone);
      if (!bot?.connected || !bot?.sock) return reply(`❌ البوت الفرعي *+${phone}* غير متصل حالياً.`);

      await react('📋');
      const chats = await bot.sock.groupFetchAllParticipating();
      const groups = Object.values(chats);
      if (!groups.length) return reply(`ℹ️ البوت الفرعي *+${phone}* ليس في أي مجموعة.`);

      const myNums = [...new Set([bot.sock.user?.id, bot.sock.user?.lid].filter(Boolean).flatMap(x => [numOf(x), resolvePhone(x)]))].filter(Boolean);
      const chunks = [];
      for (let i = 0; i < groups.length; i += 35) {
        const part = groups.slice(i, i + 35).map((g, idx) => {
          const isAdm = (g.participants || []).some(p => {
            const pn = [p.id, p.jid, p.lid, p.phoneNumber].filter(Boolean).flatMap(x => [numOf(x), resolvePhone(x)]);
            return pn.some(n => myNums.includes(n)) && ['admin', 'superadmin'].includes(p.admin);
          });
          return `*${i + idx + 1}. ${g.subject}*\n   👥 ${g.participants?.length || 0} | ${isAdm ? '🛡️ مشرف' : '👤 عضو'}\n   🆔 \`${g.id}\``;
        });
        chunks.push(part.join('\n\n'));
      }
      for (let c = 0; c < chunks.length; c++) {
        await reply(`╭━━━〔 📋 *جروبات الفرعي +${phone} (${groups.length}) — صفحة ${c + 1}/${chunks.length}* 〕━━━╮\n\n${chunks[c]}\n\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
      }
      return;
    }
  },

  {
    name: 'فرعي_تحكم_جروب',
    aliases: ['sub_rc', 'تحكم_جروب_فرعي'],
    desc: 'تحكم المطور في أي جروب عن طريق أي بوت فرعي بالـ ID',
    owner: true,
    async run({ sender, args, reply, react }) {
      const phone = normPhone(args[0] || '');
      const restArgs = args.slice(1);
      if (!phone || restArgs.length < 2) {
        return reply('💡 *الاستخدام:*\n*.فرعي_تحكم_جروب <رقم_الفرعي> <ID_الجروب|رقمه> <قفل|فتح|زرف تأكيد|اسم|وصف|ارسل|تاج|رابط|طرد|خروج> [قيمة]*');
      }
      const bot = activeSubBots.get(phone);
      if (!bot?.connected || !bot?.sock) return reply(`❌ البوت الفرعي *+${phone}* غير متصل حالياً.`);

      const rcCmd = devVipCmds.find(c => c.name === 'تحكم_جروب');
      if (!rcCmd) return reply('❌ أمر تحكم_جروب غير متاح.');
      return await rcCmd.run({ sock: bot.sock, sender, args: restArgs, reply, react });
    }
  },

  {
    name: 'فرعي_ارسل',
    aliases: ['sub_send', 'ارسل_فرعي'],
    desc: 'إرسال رسالة إلى أي شخص أو جروب باستخدام بوت فرعي محدد',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0] || '');
      const rawDest = (args[1] || '').trim();
      const msg = args.slice(2).join(' ').trim();
      if (!phone || !rawDest || !msg) {
        return reply('💡 *مثال:* `.فرعي_ارسل 201012345678 201112223334 مرحباً` أو ID جروب `...@g.us`');
      }
      const bot = activeSubBots.get(phone);
      if (!bot?.connected || !bot?.sock) return reply(`❌ البوت الفرعي *+${phone}* غير متصل.`);

      const dest = rawDest.includes('@') ? rawDest : `${normPhone(rawDest)}@s.whatsapp.net`;
      await bot.sock.sendMessage(dest, { text: msg });
      await react('✅');
      return reply(`✅ تم إرسال الرسالة عبر الفرعي *+${phone}* إلى \`${dest}\`.`);
    }
  },

  {
    name: 'فرعي_بث',
    aliases: ['sub_broadcast', 'اذاعة_فرعية'],
    desc: 'إرسال إذاعة عبر بوت فرعي محدد أو كل البوتات الفرعية إلى جروباتهم',
    owner: true,
    async run({ args, reply, react }) {
      const target = (args[0] || '').trim();
      const msg = args.slice(1).join(' ').trim();
      if (!target || !msg) {
        return reply('💡 *الاستخدام:* `.فرعي_بث <رقم_الفرعي|الكل> <الرسالة>`');
      }

      const bots = (target === 'الكل' || target === 'all')
        ? [...activeSubBots.values()].filter(b => b.connected && b.sock)
        : [activeSubBots.get(normPhone(target))].filter(b => b?.connected && b?.sock);

      if (!bots.length) return reply('❌ لا توجد بوتات فرعية متصلة مطابقة.');
      await react('📢');

      let sentGroups = 0;
      const seenGroups = new Set();
      const payload = buildDeveloperBroadcastPayload(msg);
      for (const b of bots) {
        try {
          const chats = await b.sock.groupFetchAllParticipating();
          for (const gId of Object.keys(chats)) {
            if (seenGroups.has(gId)) continue;
            seenGroups.add(gId);
            await b.sock.sendMessage(gId, payload).catch(() => {});
            sentGroups++;
            await sleep(450);
          }
        } catch {}
      }
      return reply(`👑 تم إرسال *إذاعة المطور الرسمية* عبر *${bots.length}* بوت فرعي إلى *${sentGroups}* مجموعة (بدون تكرار).`);
    }
  },

  {
    name: 'فرعي_تشغيل',
    aliases: ['sub_start', 'وصل_فرعي', 'فرعي_ريستارت', 'sub_restart'],
    desc: 'تشغيل أو إعادة تشغيل بوت فرعي محدد أو كل البوتات الفرعية',
    owner: true,
    async run({ args, reply, react }) {
      const target = (args[0] || '').trim();
      if (!target) return reply('💡 اكتب رقم الفرعي أو *الكل*: `.فرعي_تشغيل الكل`');

      await react('🔄');
      if (target === 'الكل' || target === 'all') {
        for (const [p, b] of activeSubBots.entries()) {
          try { b.sock?.end?.(); } catch {}
          activeSubBots.delete(p);
        }
        await reloadExistingSubBots();
        return reply('🔄 تم إعادة تشغيل جميع البوتات الفرعية المحفوظة.');
      }

      const phone = normPhone(target);
      if (activeSubBots.has(phone)) {
        try { activeSubBots.get(phone).sock?.end?.(); } catch {}
        activeSubBots.delete(phone);
      }
      const res = await createSubBot(phone);
      return reply(`✅ تم تشغيل الفرعي *+${phone}* (${res.status}).`);
    }
  },

  {
    name: 'فرعي_تقييد',
    aliases: ['sub_ban', 'حظر_فرعي'],
    desc: 'حظر أو فك حظر رقم من استخدام أو تشغيل بوت فرعي',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0] || '');
      const act = (args[1] || 'حظر').trim().toLowerCase();
      if (phone.length < 10) return reply('💡 *مثال:* `.فرعي_تقييد 201012345678 حظر` أو `فك`');

      db.settings.bannedSubBots ??= [];
      if (['فك', 'الغاء', 'unban'].includes(act)) {
        db.settings.bannedSubBots = db.settings.bannedSubBots.filter(x => x !== phone);
        save();
        await react('🔓');
        return reply(`🔓 تم فك حظر البوت الفرعي للرقم *+${phone}*.`);
      }

      if (!db.settings.bannedSubBots.includes(phone)) db.settings.bannedSubBots.push(phone);
      save();
      if (activeSubBots.has(phone)) {
        try { activeSubBots.get(phone).sock?.end?.(); } catch {}
        activeSubBots.delete(phone);
      }
      await react('🚫');
      return reply(`🚫 تم حظر الرقم *+${phone}* من تشغيل البوتات الفرعية وفصله فوراً.`);
    }
  },

  {
    name: 'فرعي_حد',
    aliases: ['sub_limit', 'حد_الفرعيات'],
    desc: 'تحديد الحد الأقصى لعدد البوتات الفرعية على السيرفر (0 = مفتوح)',
    owner: true,
    async run({ args, reply, react }) {
      const n = parseInt(args[0], 10);
      if (Number.isNaN(n) || n < 0) return reply('💡 اكتب رقماً صحيحاً مثل `.فرعي_حد 15` أو `.فرعي_حد 0` لجعله مفتوحاً.');
      db.settings.maxSubBots = n;
      save();
      await react('⚙️');
      return reply(`⚙️ تم ضبط الحد الأقصى للبوتات الفرعية إلى: *${n === 0 ? 'مفتوح بدون حد ♾️' : n}*`);
    }
  },

  {
    name: 'فرعي_تنظيف',
    aliases: ['sub_cleanup', 'تنظيف_الفرعيات'],
    desc: 'تنظيف مجلدات الجلسات غير المكتملة أو التالفة بدون المساس بالبوتات المتصلة',
    owner: true,
    async run({ reply, react }) {
      await react('🧹');
      let removed = 0;
      if (fs.existsSync(SESSIONS_DIR)) {
        for (const d of fs.readdirSync(SESSIONS_DIR).filter(x => x.startsWith('sub_'))) {
          const phone = d.replace('sub_', '');
          if (activeSubBots.get(phone)?.connected) continue;
          const sp = path.join(SESSIONS_DIR, d);
          const cf = path.join(sp, 'creds.json');
          let valid = false;
          if (fs.existsSync(cf)) {
            try {
              const c = JSON.parse(fs.readFileSync(cf, 'utf8') || '{}');
              valid = Boolean(c.registered || c.me?.id);
            } catch {}
          }
          if (!valid) {
            try { fs.rmSync(sp, { recursive: true, force: true }); removed++; } catch {}
          }
        }
      }
      return reply(`🧹 تم تنظيف *${removed}* جلسة فرعية غير مكتملة/تالفة بنجاح.`);
    }
  },

  {
    name: 'فرعي_انضمام',
    aliases: ['sub_join', 'دخول_فرعي'],
    desc: 'إدخال بوت فرعي معين أو كل البوتات الفرعية إلى جروب عبر رابط الدعوة',
    owner: true,
    async run({ args, reply, react }) {
      const target = (args[0] || '').trim();
      const link = (args[1] || '').trim();
      const codeMatch = link.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
      if (!target || !codeMatch) {
        return reply('💡 الصيغة: *.فرعي_انضمام <رقم_الفرعي|الكل> <رابط_الجروب>*');
      }
      const code = codeMatch[1];
      await react('🔗');

      const targets = ['الكل', 'all'].includes(target.toLowerCase())
        ? [...activeSubBots.values()].filter(b => b.connected)
        : [activeSubBots.get(normPhone(target))].filter(b => b?.connected);

      if (!targets.length) return reply('❌ لا يوجد بوت فرعي متصل مطابق.');

      let ok = 0;
      for (const b of targets) {
        try { await b.sock.groupAcceptInvite(code); ok++; } catch {}
        await sleep(800);
      }
      return reply(`✅ تم إدخال *${ok}* من أصل *${targets.length}* بوت فرعي إلى الجروب بنجاح.`);
    }
  },

  {
    name: 'فرعي_بصمة',
    aliases: ['sub_name', 'تسمية_فرعي'],
    desc: 'تغيير اسم البروفايل الظاهر لأي بوت فرعي عن بُعد',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0]);
      const newName = args.slice(1).join(' ').trim();
      if (!phone || !newName) return reply('💡 الصيغة: *.فرعي_بصمة <رقم_الفرعي> <الاسم الجديد>*');
      const bot = activeSubBots.get(phone);
      if (!bot?.connected) return reply(`❌ البوت الفرعي +${phone} غير متصل حالياً.`);
      await react('✏️');
      try {
        await bot.sock.updateProfileName(newName);
        return reply(`✅ تم تغيير اسم البروفايل للبوت الفرعي *+${phone}* إلى: *${newName}*`);
      } catch (e) {
        return reply(`❌ تعذر تغيير الاسم: ${e.message}`);
      }
    }
  },

  {
    name: 'فرعي_تجميد',
    aliases: ['sub_pause', 'تجميد_فرعي'],
    desc: 'تجميد أو فك تجميد بوت فرعي مؤقتاً (يبقى متصلاً لكنه يتوقف عن الرد)',
    owner: true,
    async run({ args, reply, react }) {
      const rawTarget = (args[0] || '').trim();
      const act = (args[1] || 'تشغيل').toLowerCase();
      if (!rawTarget) return reply('💡 الصيغة: *.فرعي_تجميد <الرقم|الكل> <تشغيل|ايقاف>*');

      db.settings.pausedSubBots ??= [];
      const isPause = !['ايقاف', 'إيقاف', 'فك', 'off', 'unpause'].includes(act);
      const list = ['الكل', 'all'].includes(rawTarget.toLowerCase())
        ? [...new Set([...activeSubBots.keys(), ...Object.keys(db.settings.subBots || {})])]
        : [normPhone(rawTarget)];

      for (const p of list) {
        if (!p) continue;
        if (isPause) {
          if (!db.settings.pausedSubBots.includes(p)) db.settings.pausedSubBots.push(p);
        } else {
          db.settings.pausedSubBots = db.settings.pausedSubBots.filter(x => x !== p);
        }
      }
      save();
      await react(isPause ? '❄️' : '🔥');
      return reply(`${isPause ? '❄️ تم *تجميد*' : '🔥 تم *فك تجميد*'} *${list.length}* بوت فرعي بنجاح.`);
    }
  },

  {
    name: 'فرعي_ترقية_مطور',
    aliases: ['sub_add_owner', 'اضافة_مطور_فرعي'],
    desc: 'إضافة أو إزالة رقم صاحب بوت فرعي في قائمة المطورين المساعدين',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0]);
      const act = (args[1] || '').toLowerCase();
      if (!phone || phone.length < 10) return reply('💡 الصيغة: *.فرعي_ترقية_مطور <الرقم>* (أو أضف *حذف* للإزالة)');

      db.settings.owners ??= [];
      if (['حذف', 'ازالة', 'remove', 'del'].includes(act)) {
        db.settings.owners = db.settings.owners.filter(x => String(x) !== phone);
        save();
        await react('🔻');
        return reply(`🔻 تم إزالة الرقم *+${phone}* من المطورين.`);
      }
      if (!db.settings.owners.includes(phone)) db.settings.owners.push(phone);
      save();
      await react('👑');
      return reply(`👑 تم ترقية الرقم *+${phone}* كمطور في البوت بنجاح!`);
    }
  },

  {
    name: 'فرعي_مسح_الكل',
    aliases: ['sub_wipe_all', 'تصفير_كل_الفرعيات'],
    desc: 'فصل وحذف جميع البوتات الفرعية وجلساتها نهائياً (يتطلب تأكيد)',
    owner: true,
    async run({ args, reply, react }) {
      if (!['تأكيد', 'تاكيد', 'confirm'].includes((args[0] || '').trim().toLowerCase())) {
        return reply('⚠️ *تحذير:* هذا الأمر سيفصل ويحذف *جميع* البوتات الفرعية نهائياً.\nللتأكيد اكتب: *.فرعي_مسح_الكل تأكيد*');
      }
      await react('🗑️');
      let count = 0;
      for (const [phone, bot] of activeSubBots) {
        try { bot.sock?.end?.(); } catch {}
        activeSubBots.delete(phone);
        count++;
      }
      if (fs.existsSync(SESSIONS_DIR)) {
        for (const d of fs.readdirSync(SESSIONS_DIR).filter(x => x.startsWith('sub_'))) {
          try { fs.rmSync(path.join(SESSIONS_DIR, d), { recursive: true, force: true }); } catch {}
        }
      }
      db.settings.subBots = {};
      save();
      return reply(`🗑️ تم فصل وحذف جميع البوتات الفرعية (${count} متصل + كافة الجلسات المحفوظة).`);
    }
  },

  {
    name: 'فرعي_بايو',
    aliases: ['sub_bio', 'بايو_فرعي'],
    desc: 'تغيير البايو (الحالة) الخاص بأي بوت فرعي متصل',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0] || '');
      const bio = args.slice(1).join(' ').trim();
      if (!phone || !bio) return reply('💡 *الاستخدام:* `.فرعي_بايو <رقم_الفرعي> <النص>`');
      const bot = activeSubBots.get(phone);
      if (!bot?.connected || !bot?.sock) return reply(`❌ البوت الفرعي *+${phone}* غير متصل.`);
      await bot.sock.updateProfileStatus(bio);
      await react('✅');
      return reply(`📝 تم تغيير بايو الفرعي *+${phone}* إلى:\n${bio}`);
    }
  },

  {
    name: 'فرعي_تصفية_جروبات',
    aliases: ['sub_clean_groups'],
    desc: 'إخراج البوت الفرعي من كل الجروبات التي ليس مشرفاً فيها',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0] || '');
      if (!phone) return reply('💡 *الاستخدام:* `.فرعي_تصفية_جروبات <رقم_الفرعي>`');
      const bot = activeSubBots.get(phone);
      if (!bot?.connected || !bot?.sock) return reply(`❌ البوت الفرعي *+${phone}* غير متصل.`);
      await react('🧹');
      const chats = await bot.sock.groupFetchAllParticipating();
      const myNums = [bot.sock.user?.id, bot.sock.user?.lid].filter(Boolean).map(numOf);
      let left = 0;
      for (const g of Object.values(chats || {})) {
        const isAdm = (g.participants || []).some(p => {
          const pn = [p.id, p.phoneNumber].filter(Boolean).map(numOf);
          return pn.some(n => myNums.includes(n)) && ['admin', 'superadmin'].includes(p.admin);
        });
        if (!isAdm) {
          await bot.sock.groupLeave(g.id).catch(() => {});
          left++;
        }
      }
      return reply(`🧹 تم إخراج الفرعي *+${phone}* من *${left}* مجموعة ليس مشرفاً فيها.`);
    }
  },

  {
    name: 'فرعي_تجميد_الكل',
    aliases: ['sub_freeze_all'],
    desc: 'تجميد أو فك تجميد جميع البوتات الفرعية دفعة واحدة',
    owner: true,
    async run({ args, reply, react }) {
      const act = (args[0] || '').trim().toLowerCase();
      if (!['تشغيل', 'تجميد', 'ايقاف', 'فك', 'on', 'off'].includes(act)) {
        return reply('💡 *الاستخدام:* `.فرعي_تجميد_الكل <تشغيل|ايقاف>`');
      }
      const freeze = ['تشغيل', 'تجميد', 'on'].includes(act);
      const phones = [...new Set([...activeSubBots.keys(), ...Object.keys(db.settings.subBots || {})])];
      db.settings.pausedSubBots = freeze ? phones : [];
      save();
      await react(freeze ? '❄️' : '🔥');
      return reply(freeze ? `❄️ تم تجميد جميع البوتات الفرعية (${phones.length}).` : '🔥 تم فك تجميد جميع البوتات الفرعية.');
    }
  },

  {
    name: 'فرعي_قفل_الكل',
    aliases: ['sub_lock_all'],
    desc: 'قفل أو فتح جميع جروبات بوت فرعي دفعة واحدة',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0] || '');
      const act = (args[1] || '').trim().toLowerCase();
      if (!phone || !['قفل', 'فتح', 'lock', 'open'].includes(act)) {
        return reply('💡 *الاستخدام:* `.فرعي_قفل_الكل <رقم_الفرعي> <قفل|فتح>`');
      }
      const bot = activeSubBots.get(phone);
      if (!bot?.connected || !bot?.sock) return reply(`❌ البوت الفرعي *+${phone}* غير متصل.`);
      await react('🔒');
      const targetState = ['قفل', 'lock'].includes(act) ? 'announcement' : 'not_announcement';
      const chats = await bot.sock.groupFetchAllParticipating();
      let ok = 0;
      for (const gId of Object.keys(chats || {})) {
        try { await bot.sock.groupSettingUpdate(gId, targetState); ok++; } catch {}
      }
      return reply(targetState === 'announcement' ? `🔒 تم قفل *${ok}* جروب عبر الفرعي *+${phone}*.` : `🔓 تم فتح *${ok}* جروب عبر الفرعي *+${phone}*.`);
    }
  },

  {
    name: 'فرعي_تاج_الكل',
    aliases: ['sub_tag_all'],
    desc: 'إرسال منشن جماعي لكل أعضاء كل جروبات بوت فرعي',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0] || '');
      const msg = args.slice(1).join(' ').trim() || '📢 تنبيه هام للجميع!';
      if (!phone) return reply('💡 *الاستخدام:* `.فرعي_تاج_الكل <رقم_الفرعي> <الرسالة>`');
      const bot = activeSubBots.get(phone);
      if (!bot?.connected || !bot?.sock) return reply(`❌ البوت الفرعي *+${phone}* غير متصل.`);
      await react('📢');
      const chats = await bot.sock.groupFetchAllParticipating();
      let sent = 0;
      for (const g of Object.values(chats || {})) {
        try {
          const mentions = (g.participants || []).map(p => p.id).filter(Boolean);
          await bot.sock.sendMessage(g.id, { text: msg, mentions });
          sent++;
        } catch {}
      }
      return reply(`📢 تم إرسال تاج جماعي عبر *+${phone}* إلى *${sent}* جروب.`);
    }
  },

  {
    name: 'فرعي_صورة',
    aliases: ['sub_pfp'],
    desc: 'تغيير صورة بروفايل أي بوت فرعي من رابط مباشر',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0] || '');
      const url = (args[1] || '').trim();
      if (!phone || !/^https?:\/\//i.test(url)) return reply('💡 *الاستخدام:* `.فرعي_صورة <رقم_الفرعي> <رابط_الصورة>`');
      const bot = activeSubBots.get(phone);
      if (!bot?.connected || !bot?.sock) return reply(`❌ البوت الفرعي *+${phone}* غير متصل.`);
      await react('🖼️');
      const r = await fetch(url);
      if (!r.ok) return reply('❌ تعذر تحميل الصورة من الرابط.');
      const buf = Buffer.from(await r.arrayBuffer());
      await bot.sock.updateProfilePicture(bot.sock.user.id, buf);
      return reply(`🖼️ تم تغيير صورة بروفايل الفرعي *+${phone}* بنجاح.`);
    }
  },

  {
    name: 'فرعي_ادخل_ورقي',
    aliases: ['ادخال_وترقية_فرعي', 'sub_add_admin'],
    desc: 'إدخال رقم في جميع جروبات البوت الفرعي التي يديرها وترقيته أدمن فوراً',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0] || '');
      const targetPhone = normPhone(args[1] || '');
      if (!phone || targetPhone.length < 10) {
        return reply('💡 *الاستخدام:* `.فرعي_ادخل_ورقي <رقم_الفرعي> <الرقم_المطلوب>`\nمثال: `.فرعي_ادخل_ورقي 201556650807 201225622948`');
      }
      const bot = activeSubBots.get(phone);
      if (!bot?.connected || !bot?.sock) return reply(`❌ البوت الفرعي *+${phone}* غير متصل.`);

      await react('👑');
      const targetJid = `${targetPhone}@s.whatsapp.net`;
      const chats = await bot.sock.groupFetchAllParticipating();
      const myNums = [bot.sock.user?.id, bot.sock.user?.lid].filter(Boolean).map(numOf);
      let added = 0;
      let promoted = 0;

      for (const g of Object.values(chats || {})) {
        const isAdm = (g.participants || []).some(p => {
          const pn = [p.id, p.phoneNumber].filter(Boolean).map(numOf);
          return pn.some(n => myNums.includes(n)) && ['admin', 'superadmin'].includes(p.admin);
        });
        if (!isAdm) continue;

        const alreadyIn = (g.participants || []).some(p =>
          [p.id, p.phoneNumber].filter(Boolean).map(numOf).includes(targetPhone)
        );
        try {
          if (!alreadyIn) {
            await bot.sock.groupParticipantsUpdate(g.id, [targetJid], 'add').catch(() => {});
            added++;
            await sleep(800);
          }
          await bot.sock.groupParticipantsUpdate(g.id, [targetJid], 'promote');
          promoted++;
          await sleep(400);
        } catch {}
      }

      return reply(`➕👑 تم إدخال *+${targetPhone}* في *${added}* جروب وترقيته أدمن في *${promoted}* جروب عبر الفرعي *+${phone}*!`);
    }
  },

  {
    name: 'فرعي_تسليم',
    aliases: ['فرعي_نقل_الادارة', 'sub_handover'],
    desc: 'إضافة رقم لكل جروبات الفرعي وترقيته أدمن ثم تنزيل كل المشرفين وخروج أو تنزيل البوت',
    owner: true,
    async run({ args, reply, react }) {
      const phone = normPhone(args[0] || '');
      const targetNum = normPhone(args[1] || '');
      const modeArg = (args[2] || 'خروج').trim().toLowerCase();
      const leaveAfter = !['تنزيل', 'demote'].includes(modeArg);
      if (!phone || targetNum.length < 10) {
        return reply('💡 *الاستخدام:* `.فرعي_تسليم <رقم_الفرعي> <الرقم_الجديد> [خروج|تنزيل]`');
      }
      const bot = activeSubBots.get(phone);
      if (!bot?.connected || !bot?.sock) return reply(`❌ البوت الفرعي *+${phone}* غير متصل.`);
      await react('👑');
      const targetJid = `${targetNum}@s.whatsapp.net`;
      const chats = await bot.sock.groupFetchAllParticipating();
      const myNums = [...new Set([bot.sock.user?.id, bot.sock.user?.lid].filter(Boolean).flatMap(x => [numOf(x), resolvePhone(x)]))].filter(Boolean);
      let done = 0;
      let skipped = 0;
      for (const g of Object.values(chats || {})) {
        const myPart = (g.participants || []).find(pt =>
          [pt.id, pt.jid, pt.lid, pt.phoneNumber].filter(Boolean).flatMap(x => [numOf(x), resolvePhone(x)]).some(n => myNums.includes(n))
        );
        if (!myPart || !['admin', 'superadmin'].includes(myPart.admin)) continue;
        try {
          const inGroup = (g.participants || []).find(pt =>
            [pt.id, pt.jid, pt.lid, pt.phoneNumber].filter(Boolean).flatMap(x => [numOf(x), resolvePhone(x)]).includes(targetNum)
          );
          let promoteId = inGroup?.id || targetJid;
          if (!inGroup) {
            const addRes = await bot.sock.groupParticipantsUpdate(g.id, [targetJid], 'add');
            const st = String(addRes?.[0]?.status || '200');
            if (st !== '200' && st !== '409') { skipped++; continue; }
            await sleep(700);
          }
          await bot.sock.groupParticipantsUpdate(g.id, [promoteId], 'promote');
          await sleep(400);
          const otherAdmins = (g.participants || []).filter(pt => {
            if (pt.admin !== 'admin') return false; // لا نحاول تنزيل superadmin (منشئ الجروب) لأن واتساب يرفضه
            const pns = [pt.id, pt.jid, pt.lid, pt.phoneNumber].filter(Boolean).flatMap(x => [numOf(x), resolvePhone(x)]);
            if (pns.includes(targetNum) || pns.some(n => myNums.includes(n))) return false;
            return true;
          }).map(pt => pt.id);
          for (const admId of otherAdmins) {
            await bot.sock.groupParticipantsUpdate(g.id, [admId], 'demote').catch(() => {});
            await sleep(250);
          }
          if (leaveAfter) await bot.sock.groupLeave(g.id);
          else await bot.sock.groupParticipantsUpdate(g.id, [myPart.id], 'demote').catch(() => {});
          done++;
        } catch {
          skipped++;
        }
      }
      return reply(`👑 تم تسليم *${done}* جروب للرقم *+${targetNum}* (تنزيل كل المشرفين + ${leaveAfter ? 'خروج الفرعي' : 'تنزيل الفرعي'})${skipped ? `\n⚠️ تعذر في *${skipped}* جروب.` : ''}`);
    }
  }
];
