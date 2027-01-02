// ══════════════════════════════════════════════════════════════
// 👑 NO & NO — Owner Ops Extra Commands (3 Commands)
// صيانة_مؤقتة • نقل_اشراف • سحب_اعضاء_جروب
// ══════════════════════════════════════════════════════════════

import { db, save } from '../../lib/db.js';
import { numOf, resolvePhone, rememberLid, sleep } from '../../lib/utils.js';
import config from '../../config.js';

export default [
  // 1. صيانة مؤقتة ترجع البوت تلقائي بعد الوقت المحدد
  {
    name: 'صيانة_مؤقتة',
    aliases: ['صيانة_مؤقته', 'temp_maint'],
    category: 'owner',
    owner: true,
    desc: 'تفعيل وضع الصيانة لمدة محددة بالدقائق مع إعادة التشغيل التلقائي للوضع العادي بعدها',
    usage: ['.صيانة_مؤقتة 15 جاري التحديث', '.صيانة_مؤقتة الغاء'],
    async run({ sock, jid, args, reply, react }) {
      const first = String(args[0] || '').toLowerCase();
      if (['الغاء', 'إلغاء', 'ايقاف', 'إيقاف', 'off', 'cancel'].includes(first)) {
        if (global.__tempMaintTimer) {
          clearTimeout(global.__tempMaintTimer);
          global.__tempMaintTimer = null;
        }
        db.settings.maintenance = false;
        db.settings.maintenanceUntil = 0;
        save();
        await react('✅');
        return reply('✅ تم إلغاء الصيانة المؤقتة ورجّعنا البوت شغال للجميع.');
      }

      const mins = parseInt(first, 10);
      if (!mins || mins < 1 || mins > 1440) {
        return reply(
          '🔧 *طريقة الاستخدام:*\n' +
          '• `.صيانة_مؤقتة <دقائق> <رسالة اختيارية>`\n' +
          'مثال: `.صيانة_مؤقتة 15 بنعمل تحديث للبوت وهنرجع`\n' +
          '• للإلغاء: `.صيانة_مؤقتة الغاء`'
        );
      }

      const customMsg = args.slice(1).join(' ').trim()
        || `🔧 البوت في وضع الصيانة المؤقتة لمدة ${mins} دقيقة، راجعين تاني!`;

      db.settings.maintenance = true;
      db.settings.maintenanceMsg = customMsg;
      db.settings.maintenanceUntil = Date.now() + mins * 60000;
      save();

      if (global.__tempMaintTimer) clearTimeout(global.__tempMaintTimer);
      global.__tempMaintTimer = setTimeout(() => {
        global.__tempMaintTimer = null;
        db.settings.maintenance = false;
        db.settings.maintenanceUntil = 0;
        save();
        sock.sendMessage(jid, {
          text: `✅ *انتهت الصيانة المؤقتة (${mins} دقيقة)!*\nالبوت رجع شغال للجميع تلقائياً.`
        }).catch(() => {});
      }, mins * 60000);

      await react('🔧');
      return reply(
        `╭━━━〔 🔧 *صيانة مؤقتة* 〕━━━╮\n` +
        `│ ⏱️ المدة: *${mins} دقيقة*\n` +
        `│ 💬 الرسالة: ${customMsg}\n` +
        `│ 🔄 البوت هيرجع شغال تلقائي لما الوقت يخلص.\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 2. نقل الإشراف في كل الجروبات التي البوت أدمن فيها
  {
    name: 'نقل_اشراف',
    aliases: ['نقل_الإشراف', 'transfer_admin'],
    category: 'owner',
    owner: true,
    desc: 'ترقية رقم معين كأدمن وتنزيل باقي المشرفين في كل الجروبات التي البوت أدمن فيها (المطور الأساسي فقط)',
    usage: ['.نقل_اشراف 201012345678', '.نقل_اشراف @منشن'],
    async run({ sock, text, target, reply, react }) {
      const raw = (target || text || '').replace(/\D/g, '');
      const digits = raw.startsWith('01') && raw.length === 11 ? '2' + raw : raw;
      if (!digits || digits.length < 9 || digits.length > 15) {
        return reply('👑 اكتب الرقم أو اعمل منشن للرقم اللي عايز تنقل له الإشراف:\nمثال: `.نقل_اشراف 201012345678`');
      }

      const targetJid = `${digits}@s.whatsapp.net`;
      const botNum = numOf(sock.user?.id || '');
      const ownerNums = new Set(
        [...(config.owners || []), ...(db.settings?.owners || [])]
          .flatMap(o => [numOf(o), resolvePhone(o)])
          .filter(Boolean)
      );

      await react('⏳');
      const groups = await sock.groupFetchAllParticipating().catch(() => null);
      if (!groups) return reply('❌ تعذر جلب قائمة الجروبات حالياً.');

      const entries = Object.entries(groups);
      await reply(`👑 جاري فحص *${entries.length}* جروب لنقل الإشراف إلى \`+${digits}\`...`);

      let updated = 0;
      let promoted = 0;
      let demoted = 0;

      for (const [gid, meta] of entries) {
        try {
          const parts = meta?.participants || [];
          const me = parts.find(p => {
            const pNum = numOf(resolvePhone(p.phoneNumber || p.id) || p.id);
            return pNum === botNum;
          });
          if (!me?.admin) continue;

          const existingTarget = parts.find(p => {
            const pNum = numOf(resolvePhone(p.phoneNumber || p.id) || p.phoneNumber || p.id);
            return pNum === digits;
          });

          if (!existingTarget) {
            await sock.groupParticipantsUpdate(gid, [targetJid], 'add').catch(() => {});
            await sleep(500);
          }

          const promoteJid = existingTarget?.id || targetJid;
          const okProm = await sock.groupParticipantsUpdate(gid, [promoteJid], 'promote').then(() => true).catch(() => false);
          if (okProm) promoted++;

          const toDemote = parts
            .filter(p => {
              if (!p.admin) return false;
              const pNum = numOf(resolvePhone(p.phoneNumber || p.id) || p.phoneNumber || p.id);
              return pNum !== botNum && pNum !== digits && !ownerNums.has(pNum);
            })
            .map(p => p.id);

          if (toDemote.length) {
            const okDem = await sock.groupParticipantsUpdate(gid, toDemote, 'demote').then(() => true).catch(() => false);
            if (okDem) demoted += toDemote.length;
          }
          updated++;
          await sleep(1200);
        } catch {}
      }

      await react('✅');
      return reply(
        `╭━━━〔 👑 *تم نقل الإشراف* 〕━━━╮\n` +
        `│ 🎯 الرقم الهدف: \`+${digits}\`\n` +
        `│ 👥 جروبات اتنفذ فيها: *${updated}*\n` +
        `│ ⬆️ عمليات ترقية: *${promoted}*\n` +
        `│ ⬇️ مشرفين اتنزلوا: *${demoted}*\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 3. سحب أرقام أعضاء جروب محدد كملف txt (بدون LID)
  {
    name: 'سحب_اعضاء_جروب',
    aliases: ['استخراج_اعضاء', 'export_group_nums'],
    category: 'owner',
    owner: true,
    desc: 'سحب كل أرقام الأعضاء الحقيقية (بدون LID) من جروب محدد وإرسالها في ملف TXT',
    usage: ['.سحب_اعضاء_جروب', '.سحب_اعضاء_جروب 120363xxxx@g.us'],
    async run({ sock, jid, isGroup, text, reply, react }) {
      let targetGid = String(text || '').trim();
      if (!targetGid && isGroup) targetGid = jid;
      if (!targetGid) return reply('📋 اكتب ID الجروب أو نفّذ الأمر جوه الجروب نفسه:\nمثال: `.سحب_اعضاء_جروب 120363xxxx@g.us`');
      if (!targetGid.endsWith('@g.us')) targetGid = `${targetGid}@g.us`;

      await react('⏳');
      const meta = await sock.groupMetadata(targetGid).catch(() => null);
      if (!meta) return reply('❌ تعذر جلب بيانات الجروب — تأكد من الـ ID وإن البوت عضو فيه.');

      const lm = sock.signalRepository?.lidMapping;
      const nums = new Set();
      const total = (meta.participants || []).length;

      for (const pt of (meta.participants || [])) {
        const rawId = pt.id || pt.lid || '';
        let cand = (pt.phoneNumber && !String(pt.phoneNumber).includes('@lid') ? pt.phoneNumber : null)
          || (pt.jid && !String(pt.jid).includes('@lid') ? pt.jid : null)
          || (pt.id && String(pt.id).endsWith('@s.whatsapp.net') ? pt.id : null);

        if (!cand && rawId) {
          const mapped = resolvePhone(rawId);
          const rawDigits = rawId.split('@')[0].split(':')[0].replace(/\D/g, '');
          if (mapped && mapped !== rawDigits && mapped.length <= 13) {
            cand = mapped;
          } else if (lm?.getPNForLID) {
            try {
              const pn = await lm.getPNForLID(rawId);
              if (pn) {
                rememberLid(rawId, pn);
                cand = pn;
              }
            } catch {}
          }
        }

        const n = String(cand || '').split('@')[0].split(':')[0].replace(/\D/g, '');
        if (n.length >= 9 && n.length <= 13) nums.add('+' + n);
      }

      const list = [...nums];
      if (!list.length) {
        return reply(`ℹ️ تعذر استخراج أرقام ظاهرة من *${meta.subject || targetGid}* (كل الأعضاء LID مخفي).`);
      }

      const safeTitle = String(meta.subject || 'group').replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 30) || 'group';
      const content = list.join('\n');
      await sock.sendMessage(jid, {
        document: Buffer.from(content, 'utf8'),
        mimetype: 'text/plain; charset=utf-8',
        fileName: `${safeTitle}_${list.length}.txt`,
        caption: `📋 *تم سحب الأرقام الحقيقية من:* ${meta.subject || targetGid}\n🔢 العدد: *${list.length}* رقم من أصل *${total}* عضو (بدون LID).`
      });
      await react('✅');
    }
  },

  // 4. سحب روابط كل الجروبات التي يكون فيها البوت مشرفاً
  {
    name: 'سحب_روابط',
    aliases: ['روابط_الجروبات', 'سحب_روابط_الجروبات', 'جلب_الروابط', 'all_links'],
    category: 'owner',
    owner: true,
    desc: 'سحب روابط دعوة جميع الجروبات التي يكون البوت مشرفاً فيها وإرسالها في رسالة وملف TXT',
    usage: ['.سحب_روابط'],
    async run({ sock, jid, reply, react }) {
      await react('⏳');
      let groupsMap = {};
      try {
        groupsMap = await sock.groupFetchAllParticipating();
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر جلب قائمة الجروبات: ${e.message}`);
      }

      const groups = Object.values(groupsMap || {});
      if (!groups.length) {
        return reply('📭 البوت غير منضم إلى أي جروبات حالياً.');
      }

      const botId = String(sock.user?.id || '').split(':')[0].replace(/\D/g, '');
      const botLid = String(sock.user?.lid || '').split(':')[0].replace(/\D/g, '');

      const links = [];
      const noLinkGroups = [];

      for (const meta of groups) {
        const gid = meta?.id;
        if (!gid) continue;
        const parts = meta.participants || [];
        const botPart = parts.find(p => {
          const ids = [p.id, p.jid, p.lid, p.phoneNumber].filter(Boolean).map(x => String(x).split(':')[0].split('@')[0].replace(/\D/g, ''));
          return (botId && ids.includes(botId)) || (botLid && ids.includes(botLid));
        });
        const isAdmin = Boolean(botPart?.admin);

        // نحاول سحب الرابط من كل الجروبات (أدمن أو عضو)
        let code = null;
        try {
          code = await sock.groupInviteCode(gid);
        } catch {}
        await new Promise(r => setTimeout(r, 250));

        if (code) {
          links.push({
            name: meta.subject || gid,
            count: parts.length,
            role: isAdmin ? 'مشرف' : 'عضو',
            link: `https://chat.whatsapp.com/${code}`
          });
        } else {
          noLinkGroups.push({
            name: meta.subject || gid,
            count: parts.length,
            role: isAdmin ? 'مشرف' : 'عضو',
            gid
          });
        }
        await new Promise(r => setTimeout(r, 180));
      }

      const header =
        `╭━━━〔 🔗 *كل الجروبات والروابط (${groups.length})* 〕━━━╮\n` +
        `│ ✅ تم سحب الرابط: *${links.length}* جروب\n` +
        `│ 🔒 بدون رابط (مرفوض من واتساب): *${noLinkGroups.length}* جروب\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;

      const withLinksTxt = links.map((g, i) => `${i + 1}. *${g.name}* (${g.count} عضو | ${g.role})\n${g.link}`).join('\n\n');
      const withoutLinksTxt = noLinkGroups.length
        ? `\n\n─── *جروبات لم يسمح واتساب بسحب رابطها (تحتاج إشراف):* ───\n` +
          noLinkGroups.map((g, i) => `${i + 1}. *${g.name}* (${g.count} عضو | ${g.role}) — \`${g.gid}\``).join('\n')
        : '';

      const fullText = `${withLinksTxt}${withoutLinksTxt}`.trim();
      await react('✅');
      if (fullText.length <= 3200) {
        return reply(`${header}\n\n${fullText}`);
      }

      const fileContent =
        `=== الجروبات التي تم سحب رابطها (${links.length}) ===\n\n` +
        links.map((g, i) => `${i + 1}. ${g.name} (${g.count} عضو | ${g.role})\n${g.link}`).join('\n\n') +
        (noLinkGroups.length
          ? `\n\n=== جروبات بدون رابط متاح (${noLinkGroups.length}) ===\n\n` +
            noLinkGroups.map((g, i) => `${i + 1}. ${g.name} (${g.count} عضو | ${g.role}) | ${g.gid}`).join('\n')
          : '');

      await sock.sendMessage(jid, {
        document: Buffer.from(fileContent, 'utf8'),
        mimetype: 'text/plain; charset=utf-8',
        fileName: `all_groups_links_${groups.length}.txt`,
        caption: header
      });
    }
  }
];
