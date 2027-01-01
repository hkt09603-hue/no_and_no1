// ══════════════════════════════════════════════════════════════
// 🚀 NO & NO - GROUP AUTOMATION, TICKETS & AUTO-TRANSLATE
// ══════════════════════════════════════════════════════════════

import { db, save } from '../../lib/db.js';
import { numOf, money, getEgyptNow } from '../../lib/utils.js';
import config from '../../config.js';

let dailyReportTimer = null;
let lastReportDate = '';

export function ensureDailyReportScheduler(sock) {
  if (dailyReportTimer) return;
  dailyReportTimer = setInterval(async () => {
    try {
      const egypt = getEgyptNow();
      const hh = egypt.hour;
      const mm = egypt.minute;
      const dateKey = egypt.dateKey;
      if (hh === 0 && mm <= 2 && lastReportDate !== dateKey) {
        const activeSock = global.__activeMainSock || sock;
        if (!activeSock) return;
        lastReportDate = dateKey;
        for (const [gid, g] of Object.entries(db.groups || {})) {
          if (!g?.dailyReport) continue;
          const stats = g.dailyStats || {};
          const sorted = Object.entries(stats).sort((a, b) => b[1] - a[1]).slice(0, 3);
          if (!sorted.length) continue;

          const topUid = sorted[0][0];
          db.users[topUid] ??= { money: 100, bank: 0, level: 1, xp: 0 };
          db.users[topUid].bank = (db.users[topUid].bank || 0) + 500;

          const medals = ['🥇', '🥈', '🥉'];
          const lines = sorted.map(([uid, cnt], idx) => `┃ ${medals[idx]} @${uid} — *${cnt}* رسالة`).join('\n');
          const mentions = sorted.map(([uid]) => `${uid}@s.whatsapp.net`);
          const msg = `┏━━━〔 📊 *التقرير اليومي التلقائي للجروب* 〕━━━┓
┃ 🕛 *توقيت القاهرة:* 12:00 منتصف الليل
┃
┃ 🏆 *أكثر الأعضاء تفاعلاً اليوم:*
${lines}
┃
┃ 👑 *عضو اليوم المميز:* @${topUid}
┃ 🎁 *المكافأة البنكية التلقائية:* +${money(500)} في البنك!
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛`;
          await activeSock.sendMessage(gid, { text: msg, mentions }).catch(() => {});
          g.dailyStats = {};
        }
        save();
      }
    } catch {}
  }, 55000);
}

export default [
  // 1. الردود التلقائية المخصصة لكل جروب
  {
    name: 'اضف_رد',
    aliases: ['اضافة_رد'],
    desc: 'إضافة رد تلقائي مخصص للمجموعة عند كتابة كلمة معينة (للأدمن)',
    usage: ['.اضف_رد السلام عليكم | وعليكم السلام يا غالي 🌹'],
    admin: true,
    group: true,
    async run({ sock, jid, text, reply }) {
      const parts = (text || '').split('|').map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) {
        return reply('💡 اكتب الكلمة ثم الرد مفصولين بـ `|`:\nمثال: `.اضف_رد السلام عليكم | وعليكم السلام 🌹`');
      }
      const [trigger, response] = parts;
      const myBotNum = String(sock.user?.id || sock.authState?.creds?.me?.id || '').split(':')[0].replace(/\D/g, '') || 'main';
      db.groups[jid] ??= {};
      db.groups[jid].autoRepliesByBot ??= {};
      db.groups[jid].autoRepliesByBot[myBotNum] ??= {};
      db.groups[jid].autoRepliesByBot[myBotNum][trigger.toLowerCase()] = response;
      save();
      return reply(`✅ *تمت إضافة الرد لهذا الجروب وهذا البوت فقط!*\n🔑 الكلمة: *${trigger}*\n💬 الرد: *${response}*`);
    }
  },

  {
    name: 'حذف_رد',
    aliases: ['مسح_رد'],
    desc: 'حذف رد تلقائي من قائمة المجموعة (للأدمن)',
    usage: ['.حذف_رد <الكلمة>'],
    admin: true,
    group: true,
    async run({ sock, jid, text, reply }) {
      const key = (text || '').trim().toLowerCase();
      if (!key) return reply('💡 اكتب الكلمة المراد حذف ردها: `.حذف_رد السلام عليكم`');
      const myBotNum = String(sock.user?.id || sock.authState?.creds?.me?.id || '').split(':')[0].replace(/\D/g, '') || 'main';
      const botMap = db.groups[jid]?.autoRepliesByBot?.[myBotNum] || {};
      const legacyMap = db.groups[jid]?.autoReplies || {};
      if (botMap[key]) delete botMap[key];
      else if (legacyMap[key]) delete legacyMap[key];
      else return reply(`❌ لا يوجد رد تلقائي مسجل لكلمة "${text}".`);
      save();
      return reply(`🗑️ تم حذف الرد التلقائي لكلمة *${text}* بنجاح.`);
    }
  },

  {
    name: 'الردود',
    aliases: ['قائمة_الردود', 'ردود_الجروب'],
    desc: 'عرض جميع الردود التلقائية المسجلة في هذه المجموعة',
    usage: ['.الردود'],
    group: true,
    async run({ sock, jid, reply }) {
      const myBotNum = String(sock.user?.id || sock.authState?.creds?.me?.id || '').split(':')[0].replace(/\D/g, '') || 'main';
      const botMap = db.groups[jid]?.autoRepliesByBot?.[myBotNum] || {};
      const entries = Object.entries(Object.keys(botMap).length ? botMap : (db.groups[jid]?.autoReplies || {}));
      if (!entries.length) {
        return reply('📭 لا توجد ردود تلقائية مخصصة في هذه المجموعة بعد.\n💡 للأدمن: `.اضف_رد الكلمة | الرد`');
      }
      const lines = entries.map(([k, v], i) => `┃ ${i + 1}. *${k}* ↢ ${v}`).join('\n');
      return reply(`┏━━━〔 💬 *الردود التلقائية بالمجموعة* 〕━━━┓\n┃\n${lines}\n┃\n┗━━━━━━━━━━━━━━━━━━━━━━━━━━┛`);
    }
  },

  // 2. تقرير الجروب اليومي التلقائي
  {
    name: 'تقرير_يومي',
    aliases: ['التقرير_اليومي', 'daily_report'],
    desc: 'تفعيل أو إيقاف التقرير اليومي الساعة 12 منتصف الليل بتوقيت القاهرة مع مكافأة لعضو اليوم',
    usage: ['.تقرير_يومي تشغيل', '.تقرير_يومي ايقاف'],
    admin: true,
    group: true,
    async run({ sock, jid, args, reply }) {
      ensureDailyReportScheduler(sock);
      const act = (args[0] || '').trim().toLowerCase();
      db.groups[jid] ??= {};
      if (['تشغيل', 'تفعيل', 'on', '1'].includes(act)) {
        db.groups[jid].dailyReport = true;
        save();
        return reply('📊 *تم تفعيل التقرير اليومي التلقائي!* سيرسل البوت إحصائيات التفاعل ومكافأة +500 لعضو اليوم كل ليلة الساعة 12:00 بتوقيت القاهرة.');
      }
      if (['ايقاف', 'تعطيل', 'off', '0'].includes(act)) {
        db.groups[jid].dailyReport = false;
        save();
        return reply('🔕 تم إيقاف التقرير اليومي التلقائي في هذه المجموعة.');
      }
      return reply(`📊 حالة التقرير اليومي: *${db.groups[jid].dailyReport ? 'مفعّل 🟢' : 'معطّل 🔴'}*\n💡 للتغيير: \`.تقرير_يومي تشغيل\` أو \`.تقرير_يومي ايقاف\``);
    }
  },

  // 3. نظام التذاكر والدعم المباشر
  {
    name: 'تذكرة',
    aliases: ['دعم', 'ticket', 'ابلاغ'],
    desc: 'فتح تذكرة دعم أو شكوى برقم تسلسلي وإرسالها للمطور مباشرة',
    usage: ['.تذكرة <وصف المشكلة أو الاقتراح>'],
    async run({ sock, jid, sender, pushName, text, reply, react }) {
      if (!text) return reply('💡 اكتب مشكلتك أو اقتراحك بعد الأمر:\nمثال: `.تذكرة عندي مشكلة في أمر التحميل`');
      await react('🎫');
      db.settings.tickets ??= [];
      const ticketId = db.settings.tickets.length + 1;
      const ticket = {
        id: ticketId,
        sender,
        senderNum: numOf(sender),
        fromJid: jid,
        name: pushName || numOf(sender),
        text: text.trim(),
        status: 'open',
        createdAt: Date.now()
      };
      db.settings.tickets.push(ticket);
      save();

      const ownerNum = (config.owners?.[0] || '').replace(/\D/g, '');
      if (ownerNum) {
        const ownerJid = `${ownerNum}@s.whatsapp.net`;
        await sock.sendMessage(ownerJid, {
          text: `┏━━━〔 🎫 *تذكرة دعم جديدة #${ticketId}* 〕━━━┓\n┃ 👤 *المرسل:* ${ticket.name} (+${ticket.senderNum})\n┃ 💬 *الرسالة:* ${ticket.text}\n┃\n┃ 💡 *للرد عليه اكتب:*\n┃ \`.رد_تذكرة #${ticketId} رسالتك هنا\`\n┗━━━━━━━━━━━━━━━━━━━━━━━━━━┛`
        }).catch(() => {});
      }
      return reply(`🎫 *تم تسجيل تذكرتك بنجاح برقم (#${ticketId})!*\nسيتم الرد عليك من المطور في أقرب وقت.`);
    }
  },

  {
    name: 'رد_تذكرة',
    aliases: ['رد_دعم', 'reply_ticket'],
    desc: 'رد المطور على تذكرة دعم برقمها وإرسال الرد لصاحبها فوراً',
    usage: ['.رد_تذكرة #12 تم حل المشكلة يا غالي'],
    owner: true,
    async run({ sock, text, reply, react }) {
      const m = (text || '').trim().match(/^#?(\d+)\s+([\s\S]+)$/);
      if (!m) return reply('💡 الصيغة: `.رد_تذكرة #<رقم> <نص الرد>`\nمثال: `.رد_تذكرة #1 تم حل المشكلة`');
      const id = parseInt(m[1], 10);
      const replyText = m[2].trim();
      const ticket = (db.settings.tickets || []).find(t => t.id === id);
      if (!ticket) return reply(`❌ لا توجد تذكرة برقم #${id}.`);

      ticket.status = 'answered';
      ticket.reply = replyText;
      save();
      await react('✅');
      await sock.sendMessage(ticket.fromJid || ticket.sender, {
        text: `┏━━━〔 📩 *رد المطور على التذكرة #${id}* 〕━━━┓\n┃ 👤 @${ticket.senderNum}\n┃ 💬 *الرد:* ${replyText}\n┗━━━━━━━━━━━━━━━━━━━━━━━━━━┛`,
        mentions: [ticket.sender]
      }).catch(() => {});
      return reply(`✅ تم إرسال ردك على التذكرة *#${id}* إلى العضو بنجاح!`);
    }
  },

  // 4. مترجم الجروب الفوري
  {
    name: 'ترجمة_تلقائية',
    aliases: ['مترجم_الجروب', 'auto_translate'],
    desc: 'ترجمة الرسائل الأجنبية داخل الجروب تلقائياً إلى العربية (للأدمن)',
    usage: ['.ترجمة_تلقائية تشغيل', '.ترجمة_تلقائية ايقاف'],
    admin: true,
    group: true,
    async run({ jid, args, reply }) {
      const act = (args[0] || '').trim().toLowerCase();
      db.groups[jid] ??= {};
      if (['تشغيل', 'تفعيل', 'on', '1'].includes(act)) {
        db.groups[jid].autoTranslate = true;
        save();
        return reply('🌐 *تم تفعيل المترجم الفوري التلقائي في المجموعة!* أي رسالة بلغة أجنبية ستُترجم تلقائياً للعربية.');
      }
      if (['ايقاف', 'تعطيل', 'off', '0'].includes(act)) {
        db.groups[jid].autoTranslate = false;
        save();
        return reply('🔕 تم إيقاف المترجم الفوري التلقائي في المجموعة.');
      }
      return reply(`🌐 حالة المترجم التلقائي: *${db.groups[jid].autoTranslate ? 'مفعّل 🟢' : 'معطّل 🔴'}*\n💡 للتغيير: \`.ترجمة_تلقائية تشغيل\` أو \`.ترجمة_تلقائية ايقاف\``);
    }
  }
];
