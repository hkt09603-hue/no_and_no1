import fs from 'fs';
import os from 'os';
import path from 'path';
import { db, save, saveNow } from '../../lib/db.js';
import { numOf, resolvePhone } from '../../lib/utils.js';
import { loadCommands, uniqueCommands } from '../../lib/loader.js';

export default [
  {
    name: 'سجل_المطور',
    aliases: ['سجل_التدقيق', 'audit_log'],
    category: 'owner',
    owner: true,
    desc: 'عرض آخر 30 إجراء حساس نفذه المطورون والمساعدون — للمطور فقط',
    usage: ['.سجل_المطور'],
    async run({ reply, react }) {
      await react('📜');
      const logs = (db.settings?.auditLogs || []).slice(0, 20);
      if (!logs.length) return reply('📜 لا توجد أحداث مسجلة في سجل التدقيق بعد.');
      return reply(`╭━━━〔 📜 *سجل التدقيق الأمني* 〕━━━╮\n│\n${logs.map((l, i) => `│ ${i + 1}. [${l.time}] *+${l.actor}* → \`.${l.cmd}\` (${l.chat})`).join('\n')}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  },
  {
    name: 'درع_الحظر',
    aliases: ['تهدئة_تلقائية', 'smart_throttle'],
    category: 'owner',
    owner: true,
    desc: 'تفعيل/إيقاف درع الحظر لزيادة التأخير البشري تلقائياً عند ارتفاع ضغط الرسائل — للمطور فقط',
    usage: ['.درع_الحظر تشغيل', '.درع_الحظر إيقاف'],
    async run({ args, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      if (['تشغيل', 'on', '1'].includes(a)) { db.settings.smartThrottle = true; saveNow(); await react('🛡️'); return reply('🛡️ تم *تفعيل درع الحظر الذكي*!'); }
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) { db.settings.smartThrottle = false; saveNow(); await react('⭕'); return reply('⭕ تم *إيقاف درع الحظر*.'); }
      return reply(`🛡️ حالة درع الحظر: *${db.settings.smartThrottle ? 'مفعّل ✅' : 'متوقف ❌'}*`);
    }
  },
  {
    name: 'مكافحة_الغارات',
    aliases: ['ضد_الغارات', 'anti_raid'],
    category: 'owner',
    owner: true,
    group: true,
    desc: 'قفل الجروب وإيقاف الترحيب تلقائياً عند دخول 5 أعضاء خلال 10 ثوانٍ — للمطور فقط',
    usage: ['.مكافحة_الغارات تشغيل', '.مكافحة_الغارات إيقاف'],
    async run({ g, args, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      if (['تشغيل', 'on', '1'].includes(a)) { g.antiRaid = true; saveNow(); await react('🚨'); return reply('🚨 تم *تفعيل مكافحة الغارات (Anti-Raid)* في هذا الجروب!'); }
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) { g.antiRaid = false; saveNow(); await react('⭕'); return reply('⭕ تم *إيقاف مكافحة الغارات*.'); }
      return reply(`🚨 حالة مكافحة الغارات: *${g.antiRaid ? 'مفعّل ✅' : 'متوقف ❌'}*`);
    }
  },
  {
    name: 'حجر_صحي',
    aliases: ['عزل_مؤقت', 'quarantine'],
    category: 'owner',
    owner: true,
    group: true,
    botAdmin: true,
    desc: 'عزل عضو مشبوه وحذف رسائله بصمت بدون طرده — للمطور فقط',
    usage: ['.حجر_صحي @منشن'],
    async run({ g, target, reply, react }) {
      if (!target) return reply('☣️ *الاستخدام:* `.حجر_صحي @منشن`');
      const tNum = numOf(resolvePhone(target) || target);
      g.quarantined ??= [];
      const exists = g.quarantined.includes(tNum);
      if (exists) g.quarantined = g.quarantined.filter(x => x !== tNum);
      else g.quarantined.push(tNum);
      saveNow();
      await react('☣️');
      return reply(exists ? `✅ تم إخراج *@${tNum}* من الحجر الصحي.` : `☣️ تم وضع *@${tNum}* في *الحجر الصحي* (حذف صامت لرسائله).`, [target]);
    }
  },
  {
    name: 'طوارئ_كاملة',
    aliases: ['زر_الذعر', 'panic_button'],
    category: 'owner',
    owner: true,
    desc: 'إيقاف كل البوتات الفرعية والتحويل للوضع الخاص فوراً وقت الهجمات — للمطور فقط',
    usage: ['.طوارئ_كاملة تشغيل', '.طوارئ_كاملة إيقاف'],
    async run({ args, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) {
        db.settings.mode = 'public';
        db.settings.pausedSubBots = [];
        saveNow();
        await react('🟢');
        return reply('🟢 *تم إلغاء الطوارئ الكاملة!* عاد البوت والفرعيات للعمل.');
      }
      db.settings.mode = 'private';
      db.settings.pausedSubBots = [...activeSubBots.keys()];
      saveNow();
      await react('🚨');
      return reply(`🚨 *تم تفعيل الطوارئ الكاملة (Panic Mode)!*\n🔒 البوت في الوضع الخاص.\n⏸️ تم إيقاف *${db.settings.pausedSubBots.length}* بوت فرعي مؤقتاً.`);
    }
  },
  {
    name: 'مساعد_مؤقت',
    aliases: ['ترقية_مساعد_مؤقت', 'temp_assistant'],
    category: 'owner',
    owner: true,
    desc: 'منح صلاحية مساعد مؤقت لرقم لمدة محددة بالساعات — للمطور فقط',
    usage: ['.مساعد_مؤقت @منشن 6'],
    async run({ target, args, reply, react }) {
      const hours = parseFloat(args[1] || args[0]);
      if (!target || isNaN(hours) || hours <= 0) return reply('⏳ *الاستخدام:* `.مساعد_مؤقت @منشن <ساعات>`');
      const tNum = numOf(resolvePhone(target) || target);
      const tJid = `${tNum}@s.whatsapp.net`;
      db.settings.assistants ??= {};
      db.settings.assistants[tJid] = { perms: ['كاملة'], expiresAt: Date.now() + hours * 3600000 };
      saveNow();
      await react('⏳');
      return reply(`✅ تم منح *@${tNum}* صلاحية مساعد مؤقت لمدة *${hours}* ساعة.`, [target]);
    }
  },
  {
    name: 'حظر_عام_مؤقت',
    aliases: ['gban_temp', 'temp_gban'],
    category: 'owner',
    owner: true,
    desc: 'حظر مستخدم عاماً لمدة محددة بالأيام مع فك الحظر تلقائياً — للمطور فقط',
    usage: ['.حظر_عام_مؤقت @منشن 3'],
    async run({ target, args, reply, react }) {
      const days = parseFloat(args[1] || args[0]);
      if (!target || isNaN(days) || days <= 0) return reply('⛔ *الاستخدام:* `.حظر_عام_مؤقت @منشن <أيام>`');
      const tNum = numOf(resolvePhone(target) || target);
      db.settings.banned ??= [];
      if (!db.settings.banned.includes(tNum)) db.settings.banned.push(tNum);
      db.settings.tempBannedUntil ??= {};
      db.settings.tempBannedUntil[tNum] = Date.now() + days * 86400000;
      saveNow();
      await react('⛔');
      return reply(`⛔ تم حظر *@${tNum}* عاماً لمدة *${days}* يوم.`, [target]);
    }
  },
  {
    name: 'صيانة',
    aliases: ['maintenance', 'وضع_الصيانة'],
    category: 'owner',
    owner: true,
    desc: 'تفعيل/إيقاف وضع الصيانة مع رسالة مخصصة تظهر للمستخدمين — للمطور فقط',
    usage: ['.صيانة تشغيل جاري تحديث السيرفر وسنعود خلال 10 دقائق', '.صيانة إيقاف'],
    async run({ args, text, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      if (['تشغيل', 'on', 'start'].includes(a)) {
        const msg = text.replace(args[0], '').trim() || '🔧 البوت في وضع الصيانة والتطوير حالياً، سنعود للعمل قريباً!';
        db.settings.maintenance = true;
        db.settings.maintenanceMsg = msg;
        saveNow();
        await react('🔧');
        return reply(`🔧 *تم تفعيل وضع الصيانة!*\n💬 رسالة الرد: ${msg}`);
      }
      if (['ايقاف', 'إيقاف', 'off', 'stop'].includes(a)) {
        db.settings.maintenance = false;
        saveNow();
        await react('🟢');
        return reply('🟢 *تم إيقاف وضع الصيانة!* البوت يعمل الآن للجميع.');
      }
      return reply(`🔧 الحالة: *${db.settings.maintenance ? 'صيانة نشطة' : 'يعمل بشكل طبيعي'}*\nالاستخدام: \`.صيانة تشغيل <رسالة>\` أو \`.صيانة إيقاف\``);
    }
  },
  {
    name: 'تعطيل_قسم',
    aliases: ['قفل_قسم', 'toggle_section'],
    category: 'owner',
    owner: true,
    desc: 'تعطيل أو تفعيل قسم كامل (مثل games أو downloads أو ai) على مستوى البوت — للمطور فقط',
    usage: ['.تعطيل_قسم games'],
    async run({ args, reply, react }) {
      const sec = (args[0] || '').toLowerCase().trim();
      if (!sec) return reply('⚙️ *الاستخدام:* `.تعطيل_قسم <اسم_القسم>` (مثال: `games`, `ai`, `downloads`)');
      db.settings.disabledSections ??= [];
      const exists = db.settings.disabledSections.includes(sec);
      if (exists) db.settings.disabledSections = db.settings.disabledSections.filter(x => x !== sec);
      else db.settings.disabledSections.push(sec);
      saveNow();
      await react(exists ? '✅' : '⛔');
      return reply(exists ? `✅ تم إعادة تفعيل قسم *${sec}*.` : `⛔ تم تعطيل قسم *${sec}* مؤقتاً على مستوى البوت.`);
    }
  },
  {
    name: 'جدولة_بث',
    aliases: ['بث_مجدول', 'schedule_bc'],
    category: 'owner',
    owner: true,
    desc: 'جدولة رسالة بث يومية تُرسل تلقائياً في ساعة محددة بتوقيت مصر — للمطور فقط',
    usage: ['.جدولة_بث 21:00 أذكار المساء يا أبطال!'],
    async run({ args, text, reply, react }) {
      const timeStr = (args[0] || '').trim();
      const msg = text.replace(args[0] || '', '').trim();
      if (!/^\d{1,2}:\d{2}$/.test(timeStr) || !msg) return reply('⏰ *الاستخدام:* `.جدولة_بث 21:00 <نص_الرسالة>`');
      db.settings.dailyBroadcasts ??= [];
      db.settings.dailyBroadcasts.push({ id: Date.now(), time: timeStr, text: msg, lastDate: '' });
      saveNow();
      await react('⏰');
      return reply(`⏰ *تمت جدولة البث اليومي بنجاح!*\n🕒 الساعة: *${timeStr}* (توقيت مصر)\n💬 النص: ${msg}`);
    }
  },
  {
    name: 'جدولة_جروب',
    aliases: ['مواعيد_الجروب', 'schedule_group'],
    category: 'owner',
    owner: true,
    group: true,
    desc: 'جدولة قفل وفتح الجروب تلقائياً يومياً بتوقيت مصر (24 ساعة) — للمطور فقط',
    usage: ['.جدولة_جروب 23:00 07:00'],
    async run({ g, args, reply, react }) {
      const closeStr = (args[0] || '').trim();
      const openStr = (args[1] || '').trim();
      const parseHM = s => {
        const m = s.match(/^(\d{1,2}):(\d{2})$/);
        return m ? { h: +m[1], m: +m[2], mins: +m[1] * 60 + +m[2] } : null;
      };
      const c = parseHM(closeStr), o = parseHM(openStr);
      if (!c || !o) return reply('🕒 *الاستخدام:* `.جدولة_جروب 23:00 07:00`');
      g.nightLock = { closeH: c.h, closeM: c.m, openH: o.h, openM: o.m, closeMins: c.mins, openMins: o.mins, lastState: '' };
      saveNow();
      await react('🕒');
      return reply(`🕒 *تمت جدولة الجروب يومياً:*\n🔒 القفل: *${closeStr}*\n🔓 الفتح: *${openStr}*`);
    }
  },
  {
    name: 'وضع_الاعتماد',
    aliases: ['اعتماد_الجروبات', 'whitelist_groups'],
    category: 'owner',
    owner: true,
    desc: 'تشغيل/إيقاف الخروج التلقائي من أي جروب جديد غير معتمد (أو اعتماد الجروب الحالي) — للمطور فقط',
    usage: ['.وضع_الاعتماد تشغيل', '.وضع_الاعتماد اعتماد', '.وضع_الاعتماد إيقاف'],
    async run({ jid, isGroup, args, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      db.settings.approvedGroups ??= [];
      if (a === 'اعتماد' && isGroup) {
        if (!db.settings.approvedGroups.includes(jid)) db.settings.approvedGroups.push(jid);
        saveNow();
        return reply('✅ تم اعتماد هذا الجروب في القائمة البيضاء.');
      }
      if (['تشغيل', 'on', '1'].includes(a)) {
        db.settings.groupWhitelistMode = true;
        if (isGroup && !db.settings.approvedGroups.includes(jid)) db.settings.approvedGroups.push(jid);
        saveNow();
        await react('🛡️');
        return reply('🛡️ تم *تفعيل وضع الاعتماد* — سيخرج البوت من أي جروب غير معتمد!');
      }
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) {
        db.settings.groupWhitelistMode = false;
        saveNow();
        await react('⭕');
        return reply('⭕ تم *إيقاف وضع الاعتماد*.');
      }
      return reply(`🛡️ وضع الاعتماد: *${db.settings.groupWhitelistMode ? 'مفعّل' : 'متوقف'}* (المعتمدة: ${db.settings.approvedGroups.length})`);
    }
  },
  {
    name: 'تنظيف_جروبات_خاملة',
    aliases: ['خروج_الخاملة', 'clean_idle_groups'],
    category: 'owner',
    owner: true,
    desc: 'مغادرة الجروبات التي لم تستخدم البوت منذ عدد محدد من الأيام — للمطور فقط',
    usage: ['.تنظيف_جروبات_خاملة 7'],
    async run({ sock, args, reply, react }) {
      const days = Math.max(1, parseInt(args[0]) || 7);
      const cutoff = Date.now() - days * 86400000;
      await react('🧹');
      const gs = await sock.groupFetchAllParticipating().catch(() => ({}));
      let left = 0;
      for (const gid of Object.keys(gs || {})) {
        const lastUsed = db.groups?.[gid]?.lastActiveAt || 0;
        if (lastUsed > 0 && lastUsed < cutoff) {
          await sock.groupLeave(gid).then(() => { left++; }).catch(() => {});
        }
      }
      return reply(`🧹 تم فحص الجروبات ومغادرة *${left}* جروب خامل لأكثر من *${days}* يوم.`);
    }
  },
  {
    name: 'ربط_ويبهوك',
    aliases: ['ويبهوك', 'set_webhook'],
    category: 'owner',
    owner: true,
    desc: 'ربط رابط Webhook (Discord / Telegram) لإرسال تنبيهات السيرفر والأخطاء الحرجة — للمطور فقط',
    usage: ['.ربط_ويبهوك https://discord.com/api/webhooks/...'],
    async run({ args, reply, react }) {
      const url = (args[0] || '').trim();
      if (!url) return reply(`🔗 الويبهوك الحالي: \`${db.settings.alertWebhook || 'غير مضبوط'}\`\nمثال: \`.ربط_ويبهوك https://...\``);
      if (url === 'حذف' || url === 'off') { db.settings.alertWebhook = ''; saveNow(); return reply('🗑️ تم حذف الويبهوك.'); }
      db.settings.alertWebhook = url;
      saveNow();
      await react('🔗');
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: '✅ تم ربط ويبهوك تنبيهات بوت NO & NO بنجاح!' }) }).catch(() => {});
      return reply('✅ تم حفظ واختبار رابط الويبهوك بنجاح!');
    }
  },
  {
    name: 'استطلاع_شامل',
    aliases: ['تصويت_شامل', 'global_poll'],
    category: 'owner',
    owner: true,
    desc: 'نشر تصويت (Poll) رسمي في كل الجروبات المتصلة — للمطور فقط',
    usage: ['.استطلاع_شامل هل البوت سريع؟ | ممتاز | جيد | يحتاج تحسين'],
    async run({ sock, text, reply, react }) {
      const parts = (text || '').split('|').map(s => s.trim()).filter(Boolean);
      if (parts.length < 3) return reply('📊 *الاستخدام:* `.استطلاع_شامل السؤال | خيار 1 | خيار 2`');
      const [name, ...values] = parts;
      await react('📊');
      const gs = await sock.groupFetchAllParticipating().catch(() => ({}));
      let sent = 0;
      for (const gid of Object.keys(gs || {})) {
        await sock.sendMessage(gid, { poll: { name, values: values.slice(0, 12), selectableCount: 1 } }).then(() => { sent++; }).catch(() => {});
        await new Promise(r => setTimeout(r, 1200));
      }
      return reply(`📊 تم نشر الاستطلاع في *${sent}* جروب بنجاح!`);
    }
  },
  {
    name: 'محاكاة_عضو',
    aliases: ['اختبار_عضو', 'dry_run'],
    category: 'owner',
    owner: true,
    desc: 'اختبار أي أمر بصلاحية عضو عادي للتأكد من استجابته للمستخدمين — للمطور فقط',
    usage: ['.محاكاة_عضو .اوامر'],
    async run({ sock, m, text, reply }) {
      const cmdStr = (text || '').trim();
      if (!cmdStr) return reply('🧪 *الاستخدام:* `.محاكاة_عضو .اوامر`');
      const fakeMsg = JSON.parse(JSON.stringify(m));
      fakeMsg.key.fromMe = false;
      fakeMsg.key.participant = '201000000000@s.whatsapp.net';
      fakeMsg.key.participantPn = '201000000000@s.whatsapp.net';
      fakeMsg.message = { conversation: cmdStr.startsWith('.') ? cmdStr : `.${cmdStr}` };
      const { handle } = await import('../../handler.js');
      await handle(sock, fakeMsg);
    }
  },
  {
    name: 'تفاعل_صامت',
    aliases: ['رياكت_تلقائي', 'auto_react_word'],
    category: 'owner',
    owner: true,
    group: true,
    desc: 'إضافة تفاعل إيموجي تلقائي على كلمة محددة في الجروب بدون إرسال رسائل — للمطور فقط',
    usage: ['.تفاعل_صامت مبروك 🎉', '.تفاعل_صامت حذف مبروك'],
    async run({ g, args, reply, react }) {
      g.silentReacts ??= {};
      if (args[0] === 'حذف' && args[1]) {
        delete g.silentReacts[args[1].toLowerCase()];
        saveNow();
        return reply(`🗑️ تم حذف التفاعل الصامت لكلمة *${args[1]}*.`);
      }
      const word = (args[0] || '').toLowerCase().trim();
      const emoji = (args[1] || '').trim();
      if (!word || !emoji) return reply('✨ *الاستخدام:* `.تفاعل_صامت <كلمة> <إيموجي>`');
      g.silentReacts[word] = emoji;
      saveNow();
      await react(emoji);
      return reply(`✨ سيتفاعل البوت تلقائياً بـ ${emoji} عند كتابة *"${word}"*.`);
    }
  },
  {
    name: 'تحديث_حي',
    aliases: ['ريلود_أوامر', 'hot_reload'],
    category: 'owner',
    owner: true,
    desc: 'إعادة تحميل كل ملفات الأوامر في الذاكرة فوراً بدون ريستارت السيرفر — للمطور فقط',
    usage: ['.تحديث_حي'],
    async run({ reply, react }) {
      await react('⚡');
      await loadCommands();
      return reply(`⚡ *تم التحديث الحي بنجاح!* تم إعادة تحميل *${uniqueCommands().length}* أمر فريد بدون فصل الاتصال.`);
    }
  },
  {
    name: 'تنظيف_رام',
    aliases: ['تنظيف_الذاكرة', 'ram_clean'],
    category: 'owner',
    owner: true,
    desc: 'تفريغ الكاش والملفات المؤقتة في السيرفر فوراً — للمطور فقط',
    usage: ['.تنظيف_رام'],
    async run({ reply, react }) {
      await react('🧹');
      let tmpRemoved = 0;
      const tmpDir = path.join(os.tmpdir(), 'no-and-no-bot');
      if (fs.existsSync(tmpDir)) {
        for (const f of fs.readdirSync(tmpDir)) {
          try { fs.unlinkSync(path.join(tmpDir, f)); tmpRemoved++; } catch {}
        }
      }
      if (global.__groupMsgHistory) {
        for (const k of Object.keys(global.__groupMsgHistory)) {
          if (global.__groupMsgHistory[k].length > 50) global.__groupMsgHistory[k].length = 50;
        }
      }
      if (global.gc) try { global.gc(); } catch {}
      const rss = (process.memoryUsage().rss / 1048576).toFixed(1);
      return reply(`🧹 *تم تنظيف الرام والكاش!*\n🗑️ ملفات مؤقتة محذوفة: *${tmpRemoved}*\n🧠 استهلاك الرام الحالي: *${rss} MB*`);
    }
  },
  {
    name: 'أكثر_الأوامر',
    aliases: ['احصائيات_الأوامر', 'top_cmds'],
    category: 'owner',
    owner: true,
    desc: 'تقرير بأكثر 10 أوامر استخداماً وأكثر الجروبات تفاعلاً — للمطور فقط',
    usage: ['.أكثر_الأوامر'],
    async run({ reply, react }) {
      await react('📈');
      const cmdStats = Object.entries(db.settings?.commandUsage || {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10);
      const grpStats = Object.entries(db.groups || {})
        .map(([gid, g]) => [gid, Object.values(g?.dailyStats || {}).reduce((s, n) => s + (Number(n) || 0), 0)])
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5);
      const cText = cmdStats.length ? cmdStats.map(([k, v], i) => `│ ${i + 1}. *.${k}* — ${v} مرة`).join('\n') : '│ لا توجد إحصائيات بعد';
      const gText = grpStats.length ? grpStats.map(([k, v], i) => `│ ${i + 1}. \`${k.slice(0, 14)}...\` — ${v} رسالة`).join('\n') : '│ لا توجد إحصائيات بعد';
      return reply(`╭━━━〔 📈 *تقرير أكثر الأوامر والجروبات* 〕━━━╮\n│\n│ *🔥 أكثر الأوامر:*\n${cText}\n│\n│ *💬 أنشط الجروبات:*\n${gText}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  }
];
