import fs from 'fs';
import path from 'path';
import config from '../../config.js';
import { db, save, saveNow, dbFile } from '../../lib/db.js';
import { numOf, sleep, money, fmtDur, safeSendAudio } from '../../lib/utils.js';
import { commands, loadCommands } from '../../lib/loader.js';
import { ask } from '../ai/old_ai.js';

export default [
  {
    name: 'اضف_امر',
    aliases: ['addcmd'],
    desc: 'إضافة أمر مخصص سريع من الشات: /اضف_امر مرحبا أهلاً بك يا غالي',
    owner: true,
    async run({ args, reply, react }) {
      const name = (args[0] || '').toLowerCase().replace(/^[./!#]/, '');
      const response = args.slice(1).join(' ');
      if (!name || !response) return reply('💡 طريقة الاستخدام:\n*/اضف_امر <الاسم> <الرد>*\nمثال: */اضف_امر مسا مساء الفل يا زعيم*');
      db.settings.customCmds ??= {};
      db.settings.customCmds[name] = response;
      save();
      await react('✅');
      reply(`╭━━━〔 ⚡ *تمت إضافة الأمر المخصص* 〕━━━╮\n│\n│ 📌 اسم الأمر: *${name}*\n│ 💬 الرد التلقائي: "${response}"\n│\n╰━━━━━━━━━━━━━━━━━━━━━━╯`);
    },
  },

  

  

  

  

  {
    name: 'انسخ_البوت',
    aliases: ['backup_all', 'باك_اب'],
    desc: 'أخذ نسخة احتياطية كاملة من قاعدة البيانات والإعدادات وإرسالها',
    owner: true,
    async run({ send, reply, react }) {
      await react('📦');
      saveNow();
      if (fs.existsSync(dbFile)) {
        const buf = fs.readFileSync(dbFile);
        await send({
          document: buf,
          mimetype: 'application/json',
          fileName: `no_and_no_backup_${Date.now()}.json`,
          caption: `📦 *نسخة احتياطية كاملة للبوت (Backup)*\n📅 التاريخ: ${new Date().toLocaleString('ar-EG')}`,
        });
      } else {
        reply('❌ تعذر العثور على ملف قاعدة البيانات.');
      }
    },
  },

  

  

  

  

  {
    name: 'وضع_الترند',
    aliases: ['bot_trend', 'الترند'],
    desc: 'إحصائيات أكثر الأوامر طلباً اليوم والجروبات الأكثر نشاطاً',
    owner: true,
    async run({ reply, react }) {
      await react('📊');
      const counts = db.settings.cmdCounts || {};
      const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10);
      let t = `╭━━━〔 📈 *تريند أكثر الأوامر استخداماً* 〕━━━╮\n│\n`;
      if (!sorted.length) {
        t += `│ لا توجد إحصائيات كافية مسجلة اليوم.\n`;
      } else {
        sorted.forEach(([cmdName, count], i) => {
          t += `│ [0${i + 1}] ▫️ *${cmdName}* ─── (${count} مرة)\n`;
        });
      }
      t += `│\n╰━━━━━━━━━━━━━━━━━━━━━━╯`;
      reply(t);
    },
  },

  

  {
    name: 'توقع_المشكلة',
    aliases: ['health_check', 'فحص_النظام'],
    desc: 'فحص صحة النظام، الذاكرة، والأخطاء وتوقع المشاكل مسبقاً',
    owner: true,
    async run({ reply, react }) {
      await react('🩺');
      const mem = process.memoryUsage();
      const ramMB = (mem.rss / 1024 / 1024).toFixed(1);
      const heapMB = (mem.heapUsed / 1024 / 1024).toFixed(1);
      const errorsCount = (db.settings.errors || []).length;
      let status = 'ممتازة 🟢';
      let warnings = [];

      if (ramMB > 350) warnings.push('⚠️ استهلاك الرام مرتفع نسبياً.');
      if (errorsCount > 10) warnings.push('⚠️ هناك عدة أخطاء مسجلة في سجل النظام.');
      if (!warnings.length) warnings.push('✨ كل الأنظمة تعمل بكفاءة وثبات 100%.');

      let t = `╭━━━〔 🩺 *تقرير الفحص الصحي للبوت* 〕━━━╮\n│\n`;
      t += `│ 💾 استهلاك الرام: *${ramMB} MB*\n`;
      t += `│ 🗄️ ذاكرة الهيب: *${heapMB} MB*\n`;
      t += `│ 📦 عدد الأوامر الشغالة: *${commands.size}*\n`;
      t += `│ 🚨 الأخطاء المسجلة: *${errorsCount}*\n`;
      t += `│ 🩺 الحالة العامة: *${status}*\n│\n`;
      t += `│ 📌 التوقعات والتوصيات:\n`;
      warnings.forEach(w => t += `│  ${w}\n`);
      t += `│\n╰━━━━━━━━━━━━━━━━━━━━━━╯`;
      reply(t);
    },
  },

  

  {
    name: 'حدث_نفسك',
    aliases: ['update_bot', 'تحديث_البوت', 'git_pull', 'سحب_التحديثات'],
    desc: 'سحب آخر التحديثات البرمجية مباشرة من GitHub (git pull) وإعادة تحميل البوت تلقائياً',
    owner: true,
    async run({ reply, react }) {
      await react('🔄');
      await reply('⏳ جاري فحص المستودع والتحديثات البرمجية...');
      try {
        if (!fs.existsSync('.git')) {
          return reply(`╭───〔 ⚡ *تحديث البوت البرمجي* 〕───╮\n│\n` +
            `│ 📦 *حالة الاستضافة:* السيرفر يعمل بنظام الحزم المباشرة (Zip Archive) بدون Git.\n` +
            `│ 🚀 *لتحديث البوت فوراً وبأحدث إصدار:*\n` +
            `│    قم برفع ملف *[ bot_update.zip ]* الأخير على ريلواي، وسيعاد تشغيل السيرفر تلقائياً بأحدث الأوامر!\n│\n` +
            `╰────────────────────────────╯`);
        }
        let gitOutput = '';
        try {
          const { execSync } = await import('child_process');
          gitOutput = execSync('git pull --no-rebase', { encoding: 'utf8', timeout: 35000 }).trim();
        } catch (gitErr) {
          gitOutput = gitErr.stdout || gitErr.message;
        }

        await loadCommands();

        const isUpToDate = /Already up to date|Already up-to-date/i.test(gitOutput);
        const msg = `╭───〔 ⚡ *تحديث البوت البرمجي* 〕───╮\n│\n` +
          `│ 📡 *حالة المستودع:* ${isUpToDate ? '✅ البوت على أحدث إصدار بالفعل!' : '🚀 تم سحب كود جديد بنجاح!'}\n` +
          `│ 📝 *تقرير Git:*\n│ ${gitOutput.slice(0, 300).replace(/\n/g, '\n│ ')}\n` +
          `│\n│ 📦 *الأوامر النشطة:* ${commands.size} أمر جاهز\n` +
          `│ 💡 _${isUpToDate ? 'لم تكن هناك ملفات جديدة للتحديث.' : 'تم تحديث الملفات وسيعاد تشغيل السيرفر لتطبيق التغييرات الجوهرية...'}\n` +
          `╰────────────────────────────╯`;
        await reply(msg);

        if (!isUpToDate) {
          setTimeout(() => process.exit(1), 2000);
        }
      } catch (e) {
        reply(`❌ فشل التحديث التلقائي: ${e.message}`);
      }
    },
  },

  {
    name: 'نقل_الملكية',
    aliases: ['transfer_owner'],
    desc: 'نقل ملكية البوت الأساسية لرقم جديد: /نقل_الملكية 2010...',
    owner: true,
    async run({ args, reply, react }) {
      const newNum = (args[0] || '').replace(/\D/g, '');
      if (newNum.length < 8) return reply('💡 اكتب رقم المطور الجديد كاملاً بالصيغة الدولية.\nمثال: */نقل_الملكية 201123456789*');
      db.settings.primaryOwner = newNum;
      save();
      await react('👑');
      reply(`👑 تم نقل ملكية البوت بالكامل للرقم: *+${newNum}*!`);
    },
  },

  {
    name: 'اعادة_ضبط_المصنع',
    aliases: ['factory_reset'],
    desc: 'تصفير كافة الإعدادات والبيانات بالكامل (حذر!)',
    owner: true,
    async run({ args, reply, react }) {
      if (args[0] !== 'تاكيد') {
        return reply('⚠️ *تحذير خطير جداً!*\nهذا الأمر سيمسح كل بيانات البوت ويرجعه كأول يوم.\nللتأكيد اكتب: */اعادة_ضبط_المصنع تاكيد*');
      }
      db.users = {};
      db.groups = {};
      db.settings = { banned: [], disabled: [] };
      saveNow();
      await react('💥');
      reply('💥 تم إعادة ضبط المصنع للبوت بنجاح! تم تصفير كافة السجلات.');
    },
  },

  

  

  

  {
    name: 'غير_اسم_البوت_في_كل_مكان',
    aliases: ['set_all_botname'],
    desc: 'تغيير اسم البوت الرسمي في كافة القوائم: /غير_اسم_البوت_في_كل_مكان الاسم',
    owner: true,
    async run({ text, reply, react }) {
      if (!text) return reply('💡 اكتب الاسم الجديد للبوت.');
      config.botName = text.trim();
      config.developer = text.trim();
      db.settings.customBotName = text.trim();
      save();
      await react('🏷️');
      reply(`✅ تم تحديث اسم البوت في كل مكان بنجاح إلى: *${text.trim()}*!`);
    },
  },

  

  {
    name: 'استدعاء_طارئ',
    aliases: ['emergency_call'],
    desc: 'إرسال بيانات البوت والنسخة الاحتياطية لرقمك الاحتياطي',
    owner: true,
    async run({ text, sock, reply, react }) {
      const targetPhone = (text || '').replace(/\D/g, '');
      if (targetPhone.length < 8) return reply('💡 اكتب الرقم الاحتياطي لاستلام البيانات.\nمثال: */استدعاء_طارئ 201123456789*');
      await react('📡');
      try {
        saveNow();
        const jid = targetPhone + '@s.whatsapp.net';
        await sock.sendMessage(jid, {
          text: `🚨 *استدعاء طارئ من مطور البوت!*\n📦 تم طلب إرسال النسخة الاحتياطية لبيانات السيرفر الآن.`,
        });
        if (fs.existsSync(dbFile)) {
          const buf = fs.readFileSync(dbFile);
          await sock.sendMessage(jid, {
            document: buf,
            mimetype: 'application/json',
            fileName: 'emergency_backup.json',
          });
        }
        reply(`✅ تم إرسال بيانات الاستدعاء الطارئ إلى الرقم: *+${targetPhone}* بنجاح!`);
      } catch (e) {
        reply(`❌ فشل الإرسال للرقم الاحتياطي: ${e.message}`);
      }
    },
  },

  // ══════════════════════════════════════════════════════
  // 👑 نظام المطورين المساعدين المتقدم (مع إلزامية تحديد الصلاحيات أولاً)
  // ══════════════════════════════════════════════════════
  

  

  {
    name: 'تقرير_النظام',
    aliases: ['sys_report', 'حالة_السيرفر', 'معلومات_السيرفر'],
    desc: 'تقرير شامل ومفصل عن حالة السيرفر، الرام، المعالج، والأوامر',
    owner: true,
    async run({ reply, react }) {
      await react('🖥️');
      const os = await import('os');
      const uptimeSec = process.uptime();
      const mem = process.memoryUsage();

      const rssMB = (mem.rss / 1024 / 1024).toFixed(1);
      const heapMB = (mem.heapUsed / 1024 / 1024).toFixed(1);
      const totalMem = (os.totalmem() / 1024 / 1024 / 1024).toFixed(2);
      const freeMem = (os.freemem() / 1024 / 1024 / 1024).toFixed(2);

      const d = Math.floor(uptimeSec / 86400);
      const h = Math.floor((uptimeSec % 86400) / 3600);
      const m = Math.floor((uptimeSec % 3600) / 60);
      const s = Math.floor(uptimeSec % 60);

      const totalUsers = Object.keys(db.users || {}).length;
      const totalGroups = Object.keys(db.groups || {}).length;

      const report = `╭───〔 🖥️ *تقرير أداء السيرفر والنظام* 〕───╮\n│\n` +
        `│ ⚙️ *النظام:* ${os.platform()} (${os.arch()})\n` +
        `│ 🟢 *إصدار Node.js:* ${process.version}\n` +
        `│ ⏱️ *مدة التشغيل المتواصل:* ${d} يوم، ${h} ساعة، ${m} دقيقة، ${s} ثانية\n` +
        `│ 💾 *استهلاك الرام (RSS):* ${rssMB} MB\n` +
        `│ 🧠 *استهلاك Heap:* ${heapMB} MB\n` +
        `│ 🖥️ *ذاكرة السيرفر الكلية:* ${totalMem} GB (المتاح: ${freeMem} GB)\n` +
        `│ 📦 *إجمالي الأوامر النشطة:* ${commands.size} أمر\n` +
        `│ 👥 *المستخدمين في القاعدة:* ${totalUsers} عضو\n` +
        `│ 👥 *المجموعات المسجلة:* ${totalGroups} مجموعة\n│\n` +
        `╰────────────────────────────╯`;
      reply(report);
    },
  },

  

  

  

  // ══════════════════════════════════════════════════════
  // 🎛️ أدوات التحكم الشامل والسيادة الكاملة للمطور
  // ══════════════════════════════════════════════════════
  {
    name: 'تحكم_شامل',
    aliases: ['dashboard', 'لوحة_التحكم', 'كنترول'],
    desc: 'لوحة التحكم والسيادة الشاملة على كافة وظائف ومودات وسيرفر البوت',
    owner: true,
    async run({ reply, react }) {
      await react('🎛️');
      const activeTheme = db.settings.activeTheme || 'horror';
      const assistantsCount = Object.keys(db.settings.assistants || {}).length;
      const bannedCount = (db.settings.banned || []).length;
      const disabledCmds = (db.settings.disabled || []).length;
      const usersCount = Object.keys(db.users || {}).length;
      const groupsCount = Object.keys(db.groups || {}).length;

      const panel = `╭───〔 🎛️ *لوحة القيادة والتحكم الشامل* 〕───╮\n│\n` +
        `│ 👑 *المطور الأساسي:* ${config.developer}\n` +
        `│ 🎭 *المود الحالي:* *${activeTheme.toUpperCase()}*\n` +
        `│ 🖼️ *عرض صور الرعب مع الأوامر:* ${db.settings.cardImageEnabled !== false ? 'مُفعّل 🟢' : 'مُعطّل 🔴'}\n` +
        `│ 🎖️ *المطورين المساعدين:* ${assistantsCount} مساعد\n` +
        `│ 🚫 *المحظورين عاماً:* ${bannedCount} عضو\n` +
        `│ 🔒 *الأوامر المعطلة:* ${disabledCmds} أمر\n` +
        `│ 👥 *إجمالي المستخدمين:* ${usersCount}\n` +
        `│ 👥 *إجمالي المجموعات:* ${groupsCount}\n│\n` +
        `│ 📌 *أوامر التحكم السريع:*\n` +
        `│ ▫️ *.حدث_نفسك* (سحب تحديثات Git فورياً)\n` +
        `│ ▫️ *.مود <اسم المود>* (تبديل ثيم البوت)\n` +
        `│ ▫️ *.صورة_الاوامر تشغيل/تعطيل*\n` +
        `│ ▫️ *.رفع_مساعد @user [صلاحيات]*\n` +
        `│ ▫️ *.قفل_الاوامر <اسم الأمر>*\n` +
        `│ ▫️ *.تعديل_رصيد @user <المبلغ>*\n` +
        `│ ▫️ *.تنظيف_الذاكرة* (تسريع فوري)\n│\n` +
        `╰────────────────────────────╯`;
      reply(panel);
    },
  },

  

  

  {
    name: 'تعديل_رصيد',
    aliases: ['set_money', 'اعطاء_فلوس', 'خصم_فلوس'],
    desc: 'تعديل رصيد كاش أي عضو مباشرة بالزيادة أو النقصان: .تعديل_رصيد @user 5000',
    owner: true,
    async run({ target, args, reply, react }) {
      if (!target) return reply('💡 اعمل منشن للمستخدم وحدد المبلغ.\nمثال: *.تعديل_رصيد @user 5000*');
      const amount = parseInt(args.find(a => /^-?\d+$/.test(a))) || 0;
      if (!amount) return reply('💡 حدد المبلغ رقماً صحيحاً (موجب للإضافة أو سالب للخصم).');
      db.users[target] ??= { money: 100, bank: 0, level: 1, xp: 0 };
      db.users[target].money = Math.max(0, (db.users[target].money || 0) + amount);
      save();
      await react('💰');
      reply(`💰 تم تعديل رصيد @${target.split('@')[0]} بمقدار *${amount > 0 ? '+' : ''}${amount}* كاش!\n💵 الرصيد الحالي الآن: *${db.users[target].money}* كاش.`, [target]);
    },
  },

  {
    name: 'بث_مساعدين',
    aliases: ['bc_assistants', 'نداء_المساعدين'],
    desc: 'إرسال رسالة بث وتوجيه خاص لكافة المطورين المساعدين فقط',
    owner: true,
    async run({ text, reply, react, sock }) {
      if (!text) return reply('💡 اكتب نص الرسالة التي تريد إرسالها لفريق المساعدين.');
      const assistants = Object.keys(db.settings.assistants || {});
      if (!assistants.length) return reply('ℹ️ لا يوجد أي مطورين مساعدين مسجلين لإرسال البث لهم.');
      await react('📢');
      let sentCount = 0;
      for (const jid of assistants) {
        try {
          await sock.sendMessage(jid, {
            text: `╭───〔 📢 *تعميم رسمي من المطور الأساسي* 〕───╮\n│\n${text}\n│\n╰────────────────────────────╯`,
          });
          sentCount++;
        } catch {}
      }
      reply(`✅ تم إرسال البث بنجاح إلى *${sentCount}* مطور مساعد.`);
    },
  },
];
