import { db, save, saveNow } from '../../lib/db.js';
import { numOf } from '../../lib/utils.js';
import { activeSubBots } from '../../lib/subbot_server.js';
import { electGroupSpeaker } from '../../lib/anti_conflict.js';

function normPhone(p) {
  let clean = String(p || '').replace(/\D/g, '');
  if (clean.startsWith('01') && clean.length === 11) clean = '2' + clean;
  return clean;
}

function getSubCfg(phone) {
  db.settings.subBotConfigs ??= {};
  return (db.settings.subBotConfigs[phone] ??= {});
}

export default [
  {
    name: 'فرعي_مدة',
    aliases: ['اشتراك_فرعي', 'sub_sub'],
    category: 'owner',
    owner: true,
    desc: 'تحديد مدة اشتراك باليوم لبوت فرعي مع إشعار قبل الانتهاء وإيقاف تلقائي — للمطور فقط',
    usage: ['.فرعي_مدة 201551298776 30'],
    async run({ args, reply, react }) {
      const phone = normPhone(args[0]);
      const days = parseInt(args[1]);
      if (!phone || isNaN(days) || days <= 0) return reply('📅 *الاستخدام:* `.فرعي_مدة <الرقم> <عدد_الأيام>`');
      const cfg = getSubCfg(phone);
      cfg.expiresAt = Date.now() + days * 86400000;
      cfg.warned24h = false;
      if (Array.isArray(db.settings.pausedSubBots)) {
        db.settings.pausedSubBots = db.settings.pausedSubBots.filter(x => x !== phone);
      }
      saveNow();
      await react('📅');
      return reply(`✅ تم تفعيل اشتراك البوت الفرعي *+${phone}* لمدة *${days}* يوم.\n📆 ينتهي في: *${new Date(cfg.expiresAt).toLocaleString('ar-EG')}*`);
    }
  },
  {
    name: 'فرعي_تمديد',
    aliases: ['تمديد_فرعي', 'sub_extend'],
    category: 'owner',
    owner: true,
    desc: 'تمديد مدة اشتراك بوت فرعي بأيام إضافية — للمطور فقط',
    usage: ['.فرعي_تمديد 201551298776 15'],
    async run({ args, reply, react }) {
      const phone = normPhone(args[0]);
      const days = parseInt(args[1]);
      if (!phone || isNaN(days) || days <= 0) return reply('📅 *الاستخدام:* `.فرعي_تمديد <الرقم> <أيام>`');
      const cfg = getSubCfg(phone);
      const base = (cfg.expiresAt && cfg.expiresAt > Date.now()) ? cfg.expiresAt : Date.now();
      cfg.expiresAt = base + days * 86400000;
      cfg.warned24h = false;
      if (Array.isArray(db.settings.pausedSubBots)) {
        db.settings.pausedSubBots = db.settings.pausedSubBots.filter(x => x !== phone);
      }
      saveNow();
      await react('⏳');
      return reply(`✅ تم تمديد اشتراك *+${phone}* بـ *${days}* يوم إضافي.\n📆 الموعد الجديد للانتهاء: *${new Date(cfg.expiresAt).toLocaleString('ar-EG')}*`);
    }
  },
  {
    name: 'فرعي_منع_قسم',
    aliases: ['منع_قسم_فرعي', 'sub_block_sec'],
    category: 'owner',
    owner: true,
    desc: 'منع قسم كامل (مثل ai أو downloads أو games) على بوت فرعي محدد — للمطور فقط',
    usage: ['.فرعي_منع_قسم 201551298776 ai'],
    async run({ args, reply, react }) {
      const phone = normPhone(args[0]);
      const sec = (args[1] || '').toLowerCase().trim();
      if (!phone || !sec) return reply('🚫 *الاستخدام:* `.فرعي_منع_قسم <الرقم> <القسم>`');
      const cfg = getSubCfg(phone);
      cfg.blockedSections ??= [];
      if (!cfg.blockedSections.includes(sec)) cfg.blockedSections.push(sec);
      saveNow();
      await react('🚫');
      return reply(`🚫 تم منع قسم *${sec}* على البوت الفرعي *+${phone}*.`);
    }
  },
  {
    name: 'فرعي_سماح_قسم',
    aliases: ['سماح_قسم_فرعي', 'sub_allow_sec'],
    category: 'owner',
    owner: true,
    desc: 'إعادة السماح بقسم محظور على بوت فرعي محدد — للمطور فقط',
    usage: ['.فرعي_سماح_قسم 201551298776 ai'],
    async run({ args, reply, react }) {
      const phone = normPhone(args[0]);
      const sec = (args[1] || '').toLowerCase().trim();
      if (!phone || !sec) return reply('✅ *الاستخدام:* `.فرعي_سماح_قسم <الرقم> <القسم>`');
      const cfg = getSubCfg(phone);
      cfg.blockedSections = (cfg.blockedSections || []).filter(s => s !== sec);
      saveNow();
      await react('✅');
      return reply(`✅ تم السماح بقسم *${sec}* مجدداً للبوت الفرعي *+${phone}*.`);
    }
  },
  {
    name: 'فرعي_حظر_أمر',
    aliases: ['حظر_أمر_فرعي', 'sub_block_cmd'],
    category: 'owner',
    owner: true,
    desc: 'حظر أو فك حظر أمر محدد على بوت فرعي معين — للمطور فقط',
    usage: ['.فرعي_حظر_أمر 201551298776 شات'],
    async run({ args, reply, react }) {
      const phone = normPhone(args[0]);
      const cmdName = (args[1] || '').toLowerCase().replace(/^\./, '').trim();
      if (!phone || !cmdName) return reply('⛔ *الاستخدام:* `.فرعي_حظر_أمر <الرقم> <اسم_الأمر>`');
      const cfg = getSubCfg(phone);
      cfg.blockedCmds ??= [];
      const exists = cfg.blockedCmds.includes(cmdName);
      if (exists) cfg.blockedCmds = cfg.blockedCmds.filter(c => c !== cmdName);
      else cfg.blockedCmds.push(cmdName);
      saveNow();
      await react(exists ? '✅' : '⛔');
      return reply(exists ? `✅ تم فك حظر الأمر *.${cmdName}* على *+${phone}*.` : `⛔ تم حظر الأمر *.${cmdName}* على *+${phone}*.`);
    }
  },
  {
    name: 'فرعي_إحصائيات',
    aliases: ['احصائيات_فرعي', 'sub_stats'],
    category: 'owner',
    owner: true,
    desc: 'عرض إحصائيات الرسائل والأوامر والـ AI لبوت فرعي محدد — للمطور فقط',
    usage: ['.فرعي_إحصائيات 201551298776'],
    async run({ args, sock, reply, react }) {
      const phone = normPhone(args[0]) || numOf(sock.user?.id || '');
      if (!phone) return reply('📊 *الاستخدام:* `.فرعي_إحصائيات <الرقم>`');
      const st = global.__subBotStats?.[phone] || { rx: 0, cmds: 0, ai: 0, todayCount: 0 };
      const cfg = db.settings?.subBotConfigs?.[phone] || {};
      await react('📊');
      return reply(
        `╭━━━〔 📊 *إحصائيات الفرعي +${phone}* 〕━━━╮\n` +
        `│ 📩 الرسائل المستلمة: *${st.rx || 0}*\n` +
        `│ ⚡ الأوامر المنفذة: *${st.cmds || 0}*\n` +
        `│ 🤖 استهلاك الـ AI: *${st.ai || 0}*\n` +
        `│ 📅 استهلاك اليوم: *${st.todayCount || 0}* / *${cfg.dailyQuota || '∞'}*\n` +
        `│ 👻 وضع الشبح: *${cfg.ghost ? 'مفعّل' : 'متوقف'}*\n` +
        `│ ⏳ الاشتراك: *${cfg.expiresAt ? new Date(cfg.expiresAt).toLocaleDateString('ar-EG') : 'مفتوح'}*\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },
  {
    name: 'فرعي_كوتا',
    aliases: ['كوتا_فرعي', 'sub_quota'],
    category: 'owner',
    owner: true,
    desc: 'تحديد حد يومي للأوامر لكل بوت فرعي لحماية السيرفر والرقم — للمطور فقط',
    usage: ['.فرعي_كوتا 201551298776 300'],
    async run({ args, reply, react }) {
      const phone = normPhone(args[0]);
      const limit = parseInt(args[1]);
      if (!phone || isNaN(limit) || limit < 0) return reply('📊 *الاستخدام:* `.فرعي_كوتا <الرقم> <حد_يومي>` (0 = مفتوح)');
      const cfg = getSubCfg(phone);
      cfg.dailyQuota = limit;
      saveNow();
      await react('📊');
      return reply(limit === 0 ? `♾️ تم فتح الكوتا للفرعي *+${phone}*.` : `✅ تم تحديد الحد اليومي للفرعي *+${phone}* بـ *${limit}* أمر.`);
    }
  },
  {
    name: 'فرعي_هوية',
    aliases: ['هوية_فرعي', 'sub_brand'],
    category: 'owner',
    owner: true,
    desc: 'تخصيص اسم وبادئة خاصة لبوت فرعي محدد — للمطور فقط',
    usage: ['.فرعي_هوية 201551298776 FOX BOT | .'],
    async run({ args, text, reply, react }) {
      const phone = normPhone(args[0]);
      const rest = (text || '').replace(args[0] || '', '').trim();
      const [customName, customPrefix] = rest.split('|').map(s => (s || '').trim());
      if (!phone || !customName) return reply('🎭 *الاستخدام:* `.فرعي_هوية <الرقم> <الاسم> | <البادئة>`');
      const cfg = getSubCfg(phone);
      cfg.customName = customName;
      if (customPrefix) cfg.customPrefix = customPrefix;
      saveNow();
      try {
        const { activeSubBots } = await import('../../lib/subbot_server.js');
        const sub = activeSubBots.get(phone);
        if (sub?.sock) await sub.sock.updateProfileName(customName).catch(() => {});
      } catch {}
      await react('🎭');
      return reply(`✅ تم تحديث هوية الفرعي *+${phone}*:\n• الاسم: *${customName}*\n• البادئة: \`${cfg.customPrefix || '.'}\``);
    }
  },
  {
    name: 'فرعي_نسخ_إعدادات',
    aliases: ['نسخ_فرعي', 'sub_clone'],
    category: 'owner',
    owner: true,
    desc: 'نسخ الصلاحيات والأقسام المحظورة والكوتا من بوت فرعي لآخر — للمطور فقط',
    usage: ['.فرعي_نسخ_إعدادات 201551298776 201012345678'],
    async run({ args, reply, react }) {
      const fromP = normPhone(args[0]);
      const toP = normPhone(args[1]);
      if (!fromP || !toP) return reply('📋 *الاستخدام:* `.فرعي_نسخ_إعدادات <من_رقم> <إلى_رقم>`');
      const src = JSON.parse(JSON.stringify(getSubCfg(fromP)));
      db.settings.subBotConfigs[toP] = src;
      if (db.settings.botReplyMode?.[fromP]) {
        db.settings.botReplyMode ??= {};
        db.settings.botReplyMode[toP] = db.settings.botReplyMode[fromP];
      }
      saveNow();
      await react('📋');
      return reply(`✅ تم استنساخ إعدادات وصلاحيات *+${fromP}* إلى *+${toP}* بنجاح!`);
    }
  },
  {
    name: 'فرعي_تنبيهات',
    aliases: ['تنبيهات_فرعي', 'sub_alerts'],
    category: 'owner',
    owner: true,
    desc: 'تفعيل/إيقاف إشعارات المطور عند انقطاع أو سبام أو دخول جروب جديد لبوت فرعي — للمطور فقط',
    usage: ['.فرعي_تنبيهات 201551298776 تشغيل'],
    async run({ args, reply, react }) {
      const phone = normPhone(args[0]);
      const mode = (args[1] || '').toLowerCase();
      if (!phone || !['تشغيل', 'ايقاف', 'إيقاف', 'on', 'off'].includes(mode)) {
        return reply('🔔 *الاستخدام:* `.فرعي_تنبيهات <الرقم> <تشغيل/إيقاف>`');
      }
      const cfg = getSubCfg(phone);
      cfg.alerts = ['تشغيل', 'on'].includes(mode);
      saveNow();
      await react('🔔');
      return reply(`🔔 تنبيهات الفرعي *+${phone}*: *${cfg.alerts ? 'مفعّلة ✅' : 'متوقفة ⭕'}*`);
    }
  },
  {
    name: 'فرعي_منع_تضارب',
    aliases: ['منع_تضارب', 'anti_conflict'],
    category: 'admin',
    admin: true,
    desc: 'منع تضارب البوتات في الروم — البوت الأدمن فقط هو اللي هيتكلم ويرد على الأعضاء — للمشرفين والمطور',
    usage: ['.منع_تضارب تشغيل', '.منع_تضارب إيقاف', '.منع_تضارب حالة'],
    async run({ sock, g, meta, isGroup, isOwner, args, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      const formatElection = () => {
        if (!isGroup || !meta) return '';
        const el = electGroupSpeaker(meta, activeSubBots, sock);
        const adminsTxt = el.adminBots.length
          ? el.adminBots.map(b => `+${b.num}${b.isMain ? ' (الأساسي)' : ''}`).join('، ')
          : 'لا يوجد بوت أدمن حالياً';
        const membersTxt = el.memberBots.length
          ? el.memberBots.map(b => `+${b.num}${b.isMain ? ' (الأساسي)' : ''}`).join('، ')
          : 'لا يوجد';
        const winnerTxt = el.speakerNum
          ? `+${el.speakerNum} ${el.isAdminBot ? '👑 (البوت الأدمن — المتحدث الوحيد)' : '⚠️ (احتياطي لعدم وجود بوت أدمن)'}`
          : 'غير محدد';
        return `\n\n👑 *المتحدث المعتمد حالياً:* ${winnerTxt}\n🛡️ *البوتات الأدمن بالروم:* ${adminsTxt}\n👤 *البوتات غير الأدمن (صامتة):* ${membersTxt}`;
      };

      if (isGroup && g) {
        if (['تشغيل', 'on', '1'].includes(a)) {
          g.antiConflict = true;
          saveNow();
          await react('🤝');
          return reply(`🤝 تم *تفعيل منع التضارب* في الروم!\n👑 *البوت الأدمن فقط* هو اللي هيتكلم ويرد، وباقي البوتات غير الأدمن هتكون صامتة تماماً.${formatElection()}`);
        }
        if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) {
          g.antiConflict = false;
          saveNow();
          await react('⭕');
          return reply('⭕ تم *إيقاف منع التضارب* في الروم — كل البوتات تقدر ترد دلوقتي.');
        }
        const active = Boolean(g.antiConflict || db.settings.antiConflict);
        return reply(`🤝 حالة منع التضارب بالروم: *${active ? 'مفعّل ✅ (الأولوية للبوت الأدمن)' : 'متوقف ❌'}*\nالاستخدام: \`.منع_تضارب تشغيل\` أو \`.منع_تضارب إيقاف\`${active ? formatElection() : ''}`);
      }
      if (!isOwner) return reply('⛔ الأمر ده جوه الجروبات للمشرفين، أو في الخاص للمطور بس.');
      if (['تشغيل', 'on', '1'].includes(a)) { db.settings.antiConflict = true; saveNow(); await react('🤝'); return reply('🤝 تم *تفعيل منع التضارب العام* — البوت الأدمن فقط هو اللي هيتكلم في كل الجروبات!'); }
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) { db.settings.antiConflict = false; saveNow(); await react('⭕'); return reply('⭕ تم *إيقاف منع التضارب العام*.'); }
      return reply(`🤝 حالة منع التضارب العام: *${db.settings.antiConflict ? 'مفعّل ✅ (الأولوية للبوت الأدمن)' : 'متوقف ❌'}*`);
    }
  },
  {
    name: 'فرعي_احتياطي',
    aliases: ['احتياطي_فرعي', 'sub_failover'],
    category: 'owner',
    owner: true,
    desc: 'ربط بوت فرعي بديل يستلم تلقائياً في الجروبات إذا فصل البوت الأساسي المستهدف — للمطور فقط',
    usage: ['.فرعي_احتياطي 201551298776 201012345678'],
    async run({ args, reply, react }) {
      const primary = normPhone(args[0]);
      const backup = normPhone(args[1]);
      if (!primary || !backup) return reply('🛡️ *الاستخدام:* `.فرعي_احتياطي <أساسي> <بديل>`');
      db.settings.subFailover ??= {};
      db.settings.subFailover[primary] = backup;
      saveNow();
      await react('🛡️');
      return reply(`🛡️ تم تعيين *+${backup}* كاحتياطي تلقائي (Failover) للبوت *+${primary}*.`);
    }
  },
  {
    name: 'فرعي_وضع_الشبح',
    aliases: ['شبح_فرعي', 'sub_ghost'],
    category: 'owner',
    owner: true,
    desc: 'تفعيل الوضع الصامت (الشبح) لبوت فرعي ليجمع الإحصائيات والرادار بدون إرسال أي ردود — للمطور فقط',
    usage: ['.فرعي_وضع_الشبح 201551298776 تشغيل'],
    async run({ args, reply, react }) {
      const phone = normPhone(args[0]);
      const mode = (args[1] || '').toLowerCase();
      if (!phone) return reply('👻 *الاستخدام:* `.فرعي_وضع_الشبح <الرقم> <تشغيل/إيقاف>`');
      const cfg = getSubCfg(phone);
      cfg.ghost = mode ? ['تشغيل', 'on', '1'].includes(mode) : !cfg.ghost;
      saveNow();
      await react('👻');
      return reply(`👻 وضع الشبح للفرعي *+${phone}*: *${cfg.ghost ? 'مفعّل 👻' : 'متوقف ✅'}*`);
    }
  },
  {
    name: 'فرعي_مزامنة',
    aliases: ['مزامنة_الفرعيات', 'sub_sync'],
    category: 'owner',
    owner: true,
    desc: 'مزامنة قوائم المحظورين والكلمات الممنوعة والردود التلقائية عبر كل البوتات فوراً — للمطور فقط',
    usage: ['.فرعي_مزامنة'],
    async run({ reply, react }) {
      await react('🔄');
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      saveNow();
      return reply(`🔄 *تمت مزامنة القوائم والإعدادات لحظياً!* (المحظورون: ${db.settings.banned?.length || 0} | الكلمات: ${db.settings.globalBadwords?.length || 0} | الفرعيات النشطة: ${activeSubBots.size})`);
    }
  }
];
