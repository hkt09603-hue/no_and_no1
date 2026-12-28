// ══════════════════════════════════════════════════════════════
// 🛡️ NO & NO — Ultra Shields & Anti-Ban Control Suite (9 Commands)
// وضع الأمان، صد الهجوم، مراقبة الأدمن، قائمة بيضاء، طرد الكود،
// قفل البوت في الروم، بوابة دخول، حد الرسايل، سجل الطرد
// ══════════════════════════════════════════════════════════════

import { db, group, save } from '../../lib/db.js';
import { numOf, resolvePhone, parseToggle, sleep } from '../../lib/utils.js';
import config from '../../config.js';

export default [
  // 1. وضع الأمان لحماية أرقام البوتات من الحظر
  {
    name: 'وضع_الامان',
    aliases: ['امان_الارقام', 'safemode'],
    category: 'owner',
    owner: true,
    desc: 'تفعيل وضع الأمان لحماية البوتات من الحظر (يمنع ردود الخاص للغرباء + تهدئة بشرية تلقائية)',
    usage: ['.وضع_الامان تشغيل', '.وضع_الامان ايقاف'],
    async run({ args, reply, react }) {
      const val = parseToggle(args[0]);
      if (val === null) {
        return reply(`🛡️ *وضع الأمان:* *${db.settings.safeMode ? 'مفعل ✅' : 'مغلق ❌'}*\n💡 للتغيير: \`.وضع_الامان تشغيل\` أو \`ايقاف\``);
      }
      db.settings.safeMode = val;
      if (val) db.settings.smartThrottle = true;
      save();
      await react(val ? '🛡️' : '🔓');
      return reply(
        val
          ? '🛡️ *تم تفعيل وضع الأمان (Safe Mode)!*\n• تم وقف ردود الخاص لغير المطورين/المساعدين.\n• تم تفعيل التهدئة البشرية التلقائية لحماية الأرقام.'
          : '🔓 تم إيقاف وضع الأمان وعودة الردود لطبيعتها.'
      );
    }
  },

  // 2. صد الهجوم المنسق في الجروب
  {
    name: 'صد_الهجوم',
    aliases: ['مضاد_الهجوم', 'anti_attack'],
    category: 'group',
    group: true,
    admin: true,
    botAdmin: true,
    desc: 'قفل الروم وطرد المهاجمين تلقائياً لو 3 أعضاء أو أكتر رموا سبام أو روابط في نفس الوقت',
    usage: ['.صد_الهجوم تشغيل', '.صد_الهجوم ايقاف'],
    async run({ jid, args, reply, react }) {
      const g = group(jid);
      const val = parseToggle(args[0]);
      if (val === null) {
        return reply(`🛡️ *صد الهجوم:* *${g.antiAttack ? 'مفعل ✅' : 'مغلق ❌'}*\n💡 اكتب: \`.صد_الهجوم تشغيل\` أو \`ايقاف\``);
      }
      g.antiAttack = val;
      save();
      await react(val ? '🛡️' : '🔓');
      return reply(
        val
          ? '🛡️ *تم تفعيل صد الهجوم المنسق!*\nلو 3 حسابات أو أكتر رموا روابط/سبام خلال 15 ثانية الروم هيتقفل فوراً ويتشاطوا.'
          : '🔓 تم إيقاف صد الهجوم.'
      );
    }
  },

  // 3. مراقبة المشرفين وإرسال تقارير لحظية للمطور
  {
    name: 'مراقبة_الادمن',
    aliases: ['رادار_الادمن', 'admin_watch'],
    category: 'group',
    group: true,
    admin: true,
    desc: 'إرسال إشعار فوري للمطور في الخاص بأي حركة من مشرف (طرد / ترقية / تنزيل / تعديل)',
    usage: ['.مراقبة_الادمن تشغيل', '.مراقبة_الادمن ايقاف'],
    async run({ jid, args, reply, react }) {
      const g = group(jid);
      const val = parseToggle(args[0]);
      if (val === null) {
        return reply(`👁️ *مراقبة الأدمن:* *${g.adminWatch ? 'مفعل ✅' : 'مغلق ❌'}*\n💡 اكتب: \`.مراقبة_الادمن تشغيل\` أو \`ايقاف\``);
      }
      g.adminWatch = val;
      save();
      await react(val ? '👁️' : '🔓');
      return reply(
        val
          ? '👁️ *تم تفعيل مراقبة المشرفين!*\nأي طرد أو ترقية أو تنزيل من أي أدمن هيتسجل ويتبعت تنبيه فوري للمطور.'
          : '🔓 تم إيقاف مراقبة المشرفين.'
      );
    }
  },

  // 4. قائمة بيضاء لإعفاء أعضاء من فلاتر الحماية بدون رفعهم أدمن
  {
    name: 'قائمة_بيضاء',
    aliases: ['اعفاء_عضو', 'whitelist_user'],
    category: 'group',
    group: true,
    admin: true,
    desc: 'إضافة/حذف عضو من القائمة البيضاء لإعفائه من قيود الحماية بدون رفعه أدمن',
    usage: ['.قائمة_بيضاء @منشن', '.قائمة_بيضاء حذف @منشن', '.قائمة_بيضاء عرض'],
    async run({ jid, args, target, reply, react }) {
      const g = group(jid);
      g.whitelist ??= [];
      const sub = (args[0] || '').toLowerCase();

      if (!target && ['عرض', 'قائمة', 'list', ''].includes(sub)) {
        if (!g.whitelist.length) return reply('📋 القائمة البيضاء في الروم فاضية حالياً.\n💡 للإضافة: `.قائمة_بيضاء @منشن`');
        const list = g.whitelist.map((n, i) => `│ ${i + 1}. @${n}`).join('\n');
        return reply(`╭━━━〔 🤍 *القائمة البيضاء (${g.whitelist.length})* 〕━━━╮\n│\n${list}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`, g.whitelist.map(n => `${n}@s.whatsapp.net`));
      }

      if (!target) return reply('💡 اعمل منشن للعضو أو رد على رسالته:\n• `.قائمة_بيضاء @منشن`\n• `.قائمة_بيضاء حذف @منشن`');
      const num = numOf(resolvePhone(target) || target);

      if (['حذف', 'ازالة', 'إزالة', 'del', 'remove'].includes(sub)) {
        g.whitelist = g.whitelist.filter(x => x !== num);
        save();
        await react('🗑️');
        return reply(`🗑️ تم إزالة @${num} من القائمة البيضاء.`, [target]);
      }

      if (!g.whitelist.includes(num)) g.whitelist.push(num);
      save();
      await react('🤍');
      return reply(`🤍 *تمت إضافة @${num} للقائمة البيضاء!*\nدلوقتي معفي من فلاتر الروابط والحالة والتكرار بدون ما يكون أدمن.`, [target]);
    }
  },

  // 5. طرد تدريجي آمن لأصحاب كود دولة معين
  {
    name: 'طرد_الكود',
    aliases: ['تصفية_الكود', 'kick_code'],
    category: 'group',
    group: true,
    admin: true,
    botAdmin: true,
    desc: 'طرد تدريجي آمن (بفاصل زمني ضد الحظر) لجميع الأعضاء أصحاب كود دولة محدد',
    usage: ['.طرد_الكود 212', '.طرد_الكود +967'],
    async run({ sock, jid, meta, args, reply, react }) {
      const code = String(args[0] || '').replace(/\D/g, '');
      if (!code || code.length < 1 || code.length > 4) {
        return reply('💡 اكتب كود الدولة المراد طرده:\nمثال: `.طرد_الكود 212` أو `.طرد_الكود 967`');
      }
      const g = group(jid);
      const wl = new Set(g.whitelist || []);
      const botNum = numOf(sock.user?.id || '');
      const ownerNums = new Set([...(config.owners || []), ...(config.coOwners || []), ...(db.settings?.owners || [])].flatMap(o => [numOf(o), resolvePhone(o)]).filter(Boolean));
      const m = meta || await sock.groupMetadata(jid).catch(() => null);
      const targets = (m?.participants || []).filter(p => {
        if (p.admin) return false;
        const pn = numOf(resolvePhone(p.phoneNumber || p.id) || p.phoneNumber || p.id);
        if (!pn || pn === botNum || ownerNums.has(pn) || wl.has(pn)) return false;
        return pn.startsWith(code);
      });

      if (!targets.length) return reply(`ℹ️ مفيش أعضاء عاديين في الروم يبدأ رقمهم بالكود *+${code}*.`);
      await react('⏳');
      await reply(`🚀 جاري طرد *${targets.length}* عضو بكود *+${code}* تدريجياً (كل 1.5 ثانية) لحماية الرقم من التقييد...`);

      let kicked = 0;
      g.kickLog ??= [];
      for (const p of targets) {
        const pn = numOf(resolvePhone(p.phoneNumber || p.id) || p.id);
        const ok = await sock.groupParticipantsUpdate(jid, [p.id], 'remove').then(() => true).catch(() => false);
        if (ok) {
          kicked++;
          g.kickLog.unshift({ num: pn, by: 'طرد_الكود', reason: `كود +${code}`, t: Date.now() });
        }
        await sleep(1500);
      }
      if (g.kickLog.length > 40) g.kickLog.length = 40;
      save();
      await react('✅');
      return reply(`✅ تم طرد *${kicked}* من أصل *${targets.length}* عضو بكود *+${code}* بنجاح.`);
    }
  },

  // 6. قفل البوت مؤقتاً داخل الروم للأعضاء العاديين
  {
    name: 'قفل_البوت_ف_الروم',
    aliases: ['تجميد_البوت', 'mute_bot_room'],
    category: 'group',
    group: true,
    admin: true,
    desc: 'إيقاف استجابة البوت للأعضاء العاديين داخل الروم لمدة محددة بالدقائق (المشرفين شغالين)',
    usage: ['.قفل_البوت_ف_الروم 15', '.قفل_البوت_ف_الروم ايقاف'],
    async run({ jid, args, reply, react }) {
      const g = group(jid);
      const raw = String(args[0] || '').toLowerCase();
      if (['ايقاف', 'إيقاف', 'فتح', 'off', '0'].includes(raw)) {
        g.botMutedUntil = 0;
        save();
        await react('🔊');
        return reply('🔊 *تم فتح البوت داخل الروم!* دلوقتي بيرد على الجميع عادي.');
      }
      const mins = parseInt(raw, 10);
      if (!mins || mins < 1 || mins > 1440) {
        const remain = g.botMutedUntil > Date.now() ? Math.ceil((g.botMutedUntil - Date.now()) / 60000) : 0;
        return reply(
          remain
            ? `🔇 البوت مقفول حالياً في الروم ومتبقي *${remain}* دقيقة.\n💡 للفتح: \`.قفل_البوت_ف_الروم فتح\``
            : '💡 اكتب عدد الدقائق (1 إلى 1440):\nمثال: `.قفل_البوت_ف_الروم 15`'
        );
      }
      g.botMutedUntil = Date.now() + mins * 60000;
      save();
      await react('🔇');
      return reply(`🔇 *تم قفل البوت في الروم لمدة ${mins} دقيقة!*\nالمشرفين والمطور فقط يقدروا يستخدموا الأوامر دلوقتي.`);
    }
  },

  // 7. بوابة دخول للتحقق من الأعضاء الجدد
  {
    name: 'بوابة_دخول',
    aliases: ['تحقق_دخول', 'entry_gate'],
    category: 'group',
    group: true,
    admin: true,
    botAdmin: true,
    desc: 'منع أي عضو جديد من إرسال رسائل حتى يكتب كلمة التحقق (الافتراضي: موافق)',
    usage: ['.بوابة_دخول تشغيل', '.بوابة_دخول تشغيل اقبل', '.بوابة_دخول ايقاف'],
    async run({ jid, args, reply, react }) {
      const g = group(jid);
      const val = parseToggle(args[0]);
      if (val === null) {
        return reply(`🚪 *بوابة الدخول:* *${g.entryGate ? 'مفعلة ✅' : 'مغلقة ❌'}*\n🔑 كلمة التحقق: *${g.entryWord || 'موافق'}*\n💡 للتغيير: \`.بوابة_دخول تشغيل [الكلمة]\` أو \`ايقاف\``);
      }
      g.entryGate = val;
      if (val) {
        g.entryWord = (args.slice(1).join(' ') || g.entryWord || 'موافق').trim();
        g.pendingGate ??= [];
      } else {
        g.pendingGate = [];
      }
      save();
      await react(val ? '🚪' : '🔓');
      return reply(
        val
          ? `🚪 *تم تفعيل بوابة الدخول!*\nأي عضو جديد يدخل الروم هتتحذف رسايله تلقائي لحد ما يكتب: *${g.entryWord}*`
          : '🔓 تم إيقاف بوابة الدخول.'
      );
    }
  },

  // 8. حد أقصى لعدد الرسائل في الدقيقة لكل عضو
  {
    name: 'حد_الرسايل',
    aliases: ['سقف_الرسايل', 'msg_limit'],
    category: 'group',
    group: true,
    admin: true,
    botAdmin: true,
    desc: 'تحديد أقصى عدد رسائل في الدقيقة لكل عضو عادي (حذف + إنذار تلقائي عند التجاوز)',
    usage: ['.حد_الرسايل 8', '.حد_الرسايل ايقاف'],
    async run({ jid, args, reply, react }) {
      const g = group(jid);
      const raw = String(args[0] || '').toLowerCase();
      if (['ايقاف', 'إيقاف', 'off', '0'].includes(raw)) {
        g.msgLimitPerMin = 0;
        save();
        await react('🔓');
        return reply('🔓 تم إيقاف حد الرسائل في الدقيقة.');
      }
      const n = parseInt(raw, 10);
      if (!n || n < 3 || n > 60) {
        return reply(`📊 *حد الرسايل الحالي:* *${g.msgLimitPerMin ? g.msgLimitPerMin + ' رسالة/دقيقة' : 'مغلق ❌'}*\n💡 للتفعيل اكتب رقم من 3 إلى 60:\nمثال: \`.حد_الرسايل 8\``);
      }
      g.msgLimitPerMin = n;
      save();
      await react('⏱️');
      return reply(`⏱️ *تم ضبط حد الرسائل:* أقصى حد *${n}* رسالة/دقيقة لكل عضو عادي.`);
    }
  },

  // 9. سجل الطرد في الروم
  {
    name: 'سجل_الطرد',
    aliases: ['سجل_المطرودين', 'kick_log'],
    category: 'group',
    group: true,
    admin: true,
    desc: 'عرض آخر 20 عضو تم طردهم من الروم مع مين طردهم والسبب والتوقيت',
    usage: ['.سجل_الطرد', '.سجل_الطرد مسح'],
    async run({ jid, args, reply, react }) {
      const g = group(jid);
      g.kickLog ??= [];
      if (['مسح', 'clear'].includes((args[0] || '').toLowerCase())) {
        g.kickLog = [];
        save();
        await react('🗑️');
        return reply('🗑️ تم مسح سجل الطرد في الروم.');
      }
      if (!g.kickLog.length) return reply('📋 مفيش حالات طرد مسجلة في الروم لسه.');
      await react('📋');
      const lines = g.kickLog.slice(0, 20).map((e, i) => {
        const dt = e.t ? new Date(e.t).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '—';
        return `│ ${i + 1}. \`+${e.num}\` — بواسطة: *${e.by}* (${e.reason || 'طرد'}) [${dt}]`;
      }).join('\n');
      return reply(`╭━━━〔 📋 *سجل الطرد (${Math.min(20, g.kickLog.length)})* 〕━━━╮\n│\n${lines}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  }
];
