// ══════════════════════════════════════════════════════════════
// 👑 NO & NO — New Owner Control Commands (3 Commands)
// صيانة مؤقتة، نقل إشراف، سحب أعضاء جروب (بدون LID كملف TXT)
// ══════════════════════════════════════════════════════════════

import { db, save } from '../../lib/db.js';
import { numOf, resolvePhone, rememberLid, sleep } from '../../lib/utils.js';
import config from '../../config.js';

export default [
  // 1. صيانة مؤقتة ترجع البوت للعمل تلقائياً بعد انتهاء المدة
  {
    name: 'صيانة_مؤقتة',
    aliases: ['صيانة_موقتة', 'temp_maint'],
    category: 'owner',
    owner: true,
    desc: 'تفعيل وضع الصيانة لعدد محدد من الدقائق ثم إيقافه تلقائياً بدون تدخل',
    usage: ['.صيانة_مؤقتة 15 جاري تحديث البوت', '.صيانة_مؤقتة ايقاف'],
    async run({ args, reply, react }) {
      const first = String(args[0] || '').toLowerCase();
      if (['ايقاف', 'إيقاف', 'off', '0'].includes(first)) {
        db.settings.maintenance = false;
        db.settings.maintenanceUntil = 0;
        if (global.__tempMaintTimer) {
          clearTimeout(global.__tempMaintTimer);
          global.__tempMaintTimer = null;
        }
        save();
        await react('✅');
        return reply('✅ تم إيقاف الصيانة المؤقتة ورجّعنا البوت شغال للجميع.');
      }

      const mins = parseInt(first, 10);
      if (!mins || mins < 1 || mins > 720) {
        return reply('💡 اكتب عدد الدقائق (1–720) والرسالة:\nمثال: `.صيانة_مؤقتة 15 جاري تحديث البوت`\nوللإلغاء: `.صيانة_مؤقتة ايقاف`');
      }
      const msg = args.slice(1).join(' ').trim() || `🔧 البوت في وضع الصيانة لمدة ${mins} دقيقة وهنرجع تلقائي.`;
      db.settings.maintenance = true;
      db.settings.maintenanceMsg = msg;
      db.settings.maintenanceUntil = Date.now() + mins * 60000;
      save();

      if (global.__tempMaintTimer) clearTimeout(global.__tempMaintTimer);
      global.__tempMaintTimer = setTimeout(() => {
        db.settings.maintenance = false;
        db.settings.maintenanceUntil = 0;
        global.__tempMaintTimer = null;
        save();
        console.log(`✅ [صيانة مؤقتة] انتهت المدة (${mins} د) وتم إعادة فتح البوت تلقائياً.`);
      }, mins * 60000);

      await react('🔧');
      return reply(`🔧 *تم تفعيل الصيانة المؤقتة لمدة ${mins} دقيقة!*\n📝 الرسالة: *${msg}*\n⏱️ البوت هيرجع يشتغل لوحده بعد انتهاء الوقت.`);
    }
  },

  // 2. نقل الإشراف في كل جروبات البوت التي يديرها لرقم معين
  {
    name: 'نقل_اشراف',
    aliases: ['تسليم_اشراف', 'transfer_admins'],
    category: 'owner',
    owner: true,
    desc: 'ترقية رقم معين كمشرف وتنزيل باقي المشرفين غير المطورين في كل جروبات البوت',
    usage: ['.نقل_اشراف 201012345678', '.نقل_اشراف @منشن'],
    async run({ sock, target, args, reply, react }) {
      const rawNum = numOf(resolvePhone(target || args[0] || '') || target || args[0] || '');
      if (!rawNum || rawNum.length < 9 || rawNum.length > 13) {
        return reply('💡 اكتب الرقم بكود الدولة أو اعمل منشن:\nمثال: `.نقل_اشراف 201012345678`');
      }
      const targetJid = `${rawNum}@s.whatsapp.net`;
      const botNum = numOf(sock.user?.id || '');
      const ownerNums = new Set([
        rawNum,
        botNum,
        ...(config.owners || []),
        ...(config.coOwners || []),
        ...(db.settings?.owners || [])
      ].flatMap(o => [numOf(o), resolvePhone(o)]).filter(Boolean));

      await react('⏳');
      const groups = await sock.groupFetchAllParticipating().catch(() => ({}));
      let processed = 0;
      let promoted = 0;
      let demoted = 0;

      for (const [gid, meta] of Object.entries(groups || {})) {
        const parts = meta?.participants || [];
        const botPart = parts.find(p => numOf(resolvePhone(p.phoneNumber || p.id) || p.id) === botNum);
        if (!botPart?.admin) continue;

        processed++;
        const existingTarget = parts.find(p => numOf(resolvePhone(p.phoneNumber || p.id) || p.id) === rawNum);
        if (!existingTarget) {
          await sock.groupParticipantsUpdate(gid, [targetJid], 'add').catch(() => {});
          await sleep(400);
        }
        const okProm = await sock.groupParticipantsUpdate(gid, [existingTarget?.id || targetJid], 'promote').then(() => true).catch(() => false);
        if (okProm) promoted++;

        const toDemote = parts
          .filter(p => p.admin)
          .filter(p => !ownerNums.has(numOf(resolvePhone(p.phoneNumber || p.id) || p.id)))
          .map(p => p.id);

        if (toDemote.length) {
          await sock.groupParticipantsUpdate(gid, toDemote, 'demote').then(() => { demoted += toDemote.length; }).catch(() => {});
        }
        await sleep(800);
      }

      await react('👑');
      return reply(
        `👑 *تم نقل الإشراف بنجاح!*\n` +
        `• الهدف: \`+${rawNum}\`\n` +
        `• جروبات مُعالجة: *${processed}*\n` +
        `• ترقيات: *${promoted}* | تنزيلات: *${demoted}*`
      );
    }
  },

  // 3. سحب أعضاء أي جروب كملف TXT بالأرقام الحقيقية فقط (مع فك LID)
  {
    name: 'سحب_اعضاء_جروب',
    aliases: ['ملف_اعضاء', 'export_group_txt'],
    category: 'owner',
    owner: true,
    desc: 'سحب الأرقام الحقيقية لأعضاء جروب (مع فك الـ LID) وإرسالها كملف TXT للمطور',
    usage: ['.سحب_اعضاء_جروب', '.سحب_اعضاء_جروب 120363xxxx@g.us'],
    async run({ sock, jid, args, isGroup, reply, react }) {
      const targetGid = (args[0] && args[0].includes('@g.us')) ? args[0].trim() : (isGroup ? jid : '');
      if (!targetGid) {
        return reply('💡 نفّذ الأمر جوه الجروب أو اكتب الـ ID:\nمثال: `.سحب_اعضاء_جروب 120363xxxx@g.us`');
      }
      await react('📋');
      try {
        const meta = await sock.groupMetadata(targetGid);
        const lm = sock.signalRepository?.lidMapping;
        const nums = new Set();
        for (const pt of (meta?.participants || [])) {
          const rawId = pt.id || pt.lid || '';
          let cand = (pt.phoneNumber && !String(pt.phoneNumber).includes('@lid') ? pt.phoneNumber : null)
            || (pt.jid && !String(pt.jid).includes('@lid') ? pt.jid : null)
            || (pt.id && String(pt.id).endsWith('@s.whatsapp.net') ? pt.id : null);
          if (!cand && rawId) {
            const mapped = resolvePhone(rawId);
            if (mapped && mapped !== numOf(rawId) && mapped.length <= 13) {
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
          const n = numOf(cand || '');
          if (n.length >= 9 && n.length <= 13) nums.add('+' + n);
        }

        const list = [...nums];
        const safeSubject = String(meta?.subject || 'group').replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 30) || 'group';
        const buf = Buffer.from(list.join('\n'), 'utf8');
        await sock.sendMessage(jid, {
          document: buf,
          mimetype: 'text/plain',
          fileName: `${safeSubject}_${list.length}.txt`,
          caption: `📋 *أعضاء جروب:* ${meta?.subject || targetGid}\n✅ الأرقام الحقيقية: *${list.length}* من أصل *${(meta?.participants || []).length}* عضو`
        });
        await react('✅');
      } catch (e) {
        return reply(`❌ تعذر سحب الأعضاء: ${e.message}`);
      }
    }
  }
];
