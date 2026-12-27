// ══════════════════════════════════════════════════════════════
// 🏛️ NO & NO — Official Group Governance Commands
// ميثاق الروم + التقرير الإداري الرسمي + نظام التذاكر الرسمي
// ══════════════════════════════════════════════════════════════

import { group, save } from '../../lib/db.js';
import { numOf, resolvePhone } from '../../lib/utils.js';

export default [
  // 1. ميثاق الروم (يُرسل تلقائياً في الخاص لأي عضو جديد)
  {
    name: 'ميثاق_الروم',
    aliases: ['قوانين_الخاص', 'charter'],
    category: 'group',
    group: true,
    admin: true,
    desc: 'تثبيت ميثاق/قوانين الروم الرسمية وإرسالها تلقائياً في الخاص لأي عضو جديد',
    usage: ['.ميثاق_الروم <نص القوانين>', '.ميثاق_الروم ايقاف', '.ميثاق_الروم'],
    async run({ jid, text, reply, react }) {
      const g = group(jid);
      const q = (text || '').trim();
      if (!q) {
        if (!g.charter) {
          return reply('📜 مفيش ميثاق متثبت للروم حالياً.\n💡 للتفعيل اكتب:\n`.ميثاق_الروم ممنوع الروابط والسبام والاحترام واجب`');
        }
        return reply(`╭━━━〔 📜 *ميثاق الروم الحالي* 〕━━━╮\n│\n${g.charter}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n💡 للإيقاف اكتب: \`.ميثاق_الروم ايقاف\``);
      }
      if (['ايقاف', 'إيقاف', 'حذف', 'off'].includes(q.toLowerCase())) {
        delete g.charter;
        save();
        await react('🗑️');
        return reply('✅ تم إيقاف إرسال ميثاق الروم للأعضاء الجدد.');
      }
      g.charter = q;
      save();
      await react('📜');
      return reply(
        `╭━━━〔 📜 *تم اعتماد ميثاق الروم* 〕━━━╮\n` +
        `│ ✅ أي عضو جديد هيدخل الروم هيتبعتله الميثاق ده في الخاص فوراً:\n│\n` +
        `│ ${q}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 2. التقرير الإداري الرسمي للروم
  {
    name: 'تقرير_الروم',
    aliases: ['تقرير_اداري', 'room_report'],
    category: 'group',
    group: true,
    admin: true,
    desc: 'تقرير إداري رسمي شامل لحالة الروم والأعضاء والحماية وأنشط المتفاعلين',
    usage: ['.تقرير_الروم'],
    async run({ sock, jid, meta, reply, react }) {
      await react('📊');
      const g = group(jid);
      const m = meta || await sock.groupMetadata(jid).catch(() => null);
      const parts = m?.participants || [];
      const admins = parts.filter(p => p.admin);
      const superAdmins = parts.filter(p => p.admin === 'superadmin');

      const flag = (v) => (v ? 'مفعل ✅' : 'مغلق ❌');
      const stats = Object.entries(g.dailyStats || {})
        .sort((a, b) => (b[1] || 0) - (a[1] || 0))
        .slice(0, 5);

      const topLines = stats.length
        ? stats.map(([num, cnt], i) => `│   ${i + 1}. @${num} — *${cnt}* رسالة`).join('\n')
        : '│   — مفيش تفاعل مسجل اليوم لسه';

      const mentions = stats.map(([num]) => `${num}@s.whatsapp.net`);

      return reply(
        `╭━━━〔 📊 *التقرير الإداري الرسمي للروم* 〕━━━╮\n` +
        `│ 🏷️ الاسم: *${m?.subject || '—'}*\n` +
        `│ 🆔 المعرف: \`${jid}\`\n` +
        `│ 👥 الأعضاء: *${parts.length}* | 👑 المشرفين: *${admins.length}* (مؤسس: ${superAdmins.length})\n` +
        `│ 🔒 حالة الشات: *${m?.announce ? 'للمشرفين فقط' : 'مفتوح للجميع'}*\n` +
        `│ 🎫 تذاكر مفتوحة: *${(g.tickets || []).filter(t => t.status === 'open').length}*\n` +
        `│\n` +
        `│ 🛡️ *درع الحماية:*\n` +
        `│   • منع الروابط: ${flag(g.antilink)}\n` +
        `│   • منع حالة الروم: ${flag(g.antiStatus !== false)}\n` +
        `│   • منع الفيك: ${flag(g.antifake)}\n` +
        `│   • منع الخليج: ${flag(g.antiGulf)}\n` +
        `│   • درع الزرف: ${flag(g.antiZarf)}\n` +
        `│   • مكافحة الغارات: ${flag(g.antiRaid)}\n` +
        `│   • ميثاق الخاص: ${flag(Boolean(g.charter))}\n` +
        `│\n` +
        `│ 🔥 *أنشط 5 أعضاء اليوم:*\n` +
        `${topLines}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
        mentions
      );
    }
  },

  // 3. نظام التذاكر الرسمي للروم
  {
    name: 'تذكرة_دعم',
    aliases: ['فتح_تذكرة', 'تذاكر_الروم'],
    category: 'group',
    group: true,
    desc: 'فتح تذكرة شكوى أو طلب رسمي للمشرفين برقم تسلسلي، أو عرض/إغلاق التذاكر للإدارة',
    usage: ['.تذكرة_دعم <الموضوع>', '.تذكرة_دعم قائمة', '.تذكرة_دعم اغلاق 1'],
    async run({ sock, jid, sender, meta, args, text, isAdmin, isOwner, reply, react }) {
      const g = group(jid);
      g.tickets ??= [];
      const sub = (args[0] || '').toLowerCase();

      if (sub === 'قائمة' || sub === 'list') {
        const open = g.tickets.filter(t => t.status === 'open');
        if (!open.length) return reply('🎫 مفيش تذاكر مفتوحة حالياً في الروم.');
        const lines = open.slice(-15).map(t => `│ #${t.id} • @${t.byNum} — *${t.subject}*`).join('\n');
        const mentions = open.slice(-15).map(t => t.by);
        return reply(`╭━━━〔 🎫 *التذاكر المفتوحة (${open.length})* 〕━━━╮\n│\n${lines}\n│\n│ 💡 للإغلاق (للأدمن): \`.تذكرة_دعم اغلاق <رقم>\`\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`, mentions);
      }

      if (sub === 'اغلاق' || sub === 'إغلاق' || sub === 'close') {
        if (!isAdmin && !isOwner) return reply('⛔ إغلاق التذاكر للمشرفين فقط يا شبح.');
        const tid = parseInt(args[1], 10);
        const tk = g.tickets.find(t => t.id === tid && t.status === 'open');
        if (!tk) return reply('❌ رقم التذكرة غير موجود أو مغلق بالفعل.');
        tk.status = 'closed';
        tk.closedAt = Date.now();
        save();
        await react('✅');
        return reply(`✅ تم إغلاق التذكرة *#${tid}* الخاصة بـ @${tk.byNum}.`, [tk.by]);
      }

      const subject = (text || '').trim();
      if (!subject) {
        return reply('🎫 اكتب موضوع التذكرة أو الشكوى:\nمثال: `.تذكرة_دعم عندي اقتراح لتنظيم الروم`\nأو `.تذكرة_دعم قائمة` لعرض التذاكر.');
      }

      const nextId = (g.tickets[g.tickets.length - 1]?.id || 0) + 1;
      const byNum = numOf(resolvePhone(sender) || sender);
      g.tickets.push({
        id: nextId,
        by: sender,
        byNum,
        subject: subject.slice(0, 250),
        status: 'open',
        createdAt: Date.now()
      });
      if (g.tickets.length > 100) g.tickets = g.tickets.slice(-100);
      save();
      await react('🎫');

      // إشعار إداري بالمنشن لأول 5 مشرفين في الروم
      const adminJids = (meta?.participants || [])
        .filter(p => p.admin)
        .map(p => p.id)
        .filter(Boolean)
        .slice(0, 5);

      return reply(
        `╭━━━〔 🎫 *تذكرة رسمية جديدة #${nextId}* 〕━━━╮\n` +
        `│ 👤 مقدّم التذكرة: @${byNum}\n` +
        `│ 📝 الموضوع: *${subject.slice(0, 250)}*\n` +
        `│ 📌 الحالة: *مفتوحة 🟢*\n` +
        `│ 👑 تنبيه للإدارة: ${adminJids.length ? adminJids.map(a => `@${numOf(resolvePhone(a) || a)}`).join(' ') : 'المشرفين'}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
        [sender, ...adminJids]
      );
    }
  }
];
