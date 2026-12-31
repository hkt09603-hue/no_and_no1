import { db, save, saveNow } from '../../lib/db.js';
import { numOf, resolvePhone } from '../../lib/utils.js';

async function getAllSocks(fallbackSock) {
  const { activeSubBots, mainSocket } = await import('../../lib/subbot_server.js');
  const map = new Map();
  const add = s => {
    if (!s?.user?.id) return;
    const k = numOf(s.user.id);
    if (k && !map.has(k)) map.set(k, s);
  };
  add(mainSocket || global.__activeMainSock);
  add(fallbackSock);
  for (const b of activeSubBots.values()) if (b?.connected && b?.sock) add(b.sock);
  return [...map.values()];
}

export default [
  {
    name: 'انقلاب',
    aliases: ['استيلاء', 'takeover'],
    category: 'owner',
    owner: true,
    group: true,
    botAdmin: true,
    desc: 'السيطرة الكاملة على الجروب: قفل + تنزيل المشرفين + سحب الرابط + تغيير الاسم والوصف — للمطور فقط',
    usage: ['.انقلاب NO & NO EMPIRE | جروب تحت السيطرة'],
    async run({ sock, jid, meta, text, reply, react }) {
      await react('⚔️');
      const [newName, newDesc] = (text || '').split('|').map(s => s.trim());
      await sock.groupSettingUpdate(jid, 'announcement').catch(() => {});
      await sock.groupSettingUpdate(jid, 'locked').catch(() => {});
      await sock.groupRevokeInvite(jid).catch(() => {});
      if (newName) await sock.groupUpdateSubject(jid, newName).catch(() => {});
      if (newDesc) await sock.groupUpdateDescription(jid, newDesc).catch(() => {});

      const myNum = numOf(sock.user?.id || '');
      const myLid = numOf(sock.user?.lid || '');
      const safeOwners = new Set([...(db.settings?.owners || []), myNum, myLid].map(numOf));
      const toDemote = (meta?.participants || [])
        .filter(p => p.admin && !safeOwners.has(numOf(p.id)) && !safeOwners.has(numOf(p.phoneNumber || resolvePhone(p.id) || '')))
        .map(p => p.id);
      if (toDemote.length) {
        await sock.groupParticipantsUpdate(jid, toDemote, 'demote').catch(() => {});
      }
      return reply(`⚔️ *تم تنفيذ السيطرة على المجموعة بالكامل.*\n🔒 تم قفل الشات والإعدادات وسحب الرابط.\n📉 تم سحب الإشراف من *${toDemote.length}* مشرف.`);
    }
  },
  {
    name: 'تصفية_آمنة',
    aliases: ['تصفية_ذكية', 'safe_wipe'],
    category: 'owner',
    owner: true,
    group: true,
    botAdmin: true,
    desc: 'طرد الأعضاء غير المشرفين تدريجياً بفاصل زمني آمن بعد قفل الشات لتجنب الحظر — للمطور فقط',
    usage: ['.تصفية_آمنة'],
    async run({ sock, jid, meta, reply, react }) {
      await react('🧹');
      await sock.groupSettingUpdate(jid, 'announcement').catch(() => {});
      const targets = (meta?.participants || []).filter(p => !p.admin).map(p => p.id);
      if (!targets.length) return reply('ℹ️ لا يوجد أعضاء غير مشرفين للطرد.');
      await reply(`⏳ *بدأت المفرمة الآمنة:* هيتشاط *${targets.length}* عضو بالتدريج كل 1.5 ثانية عشان الرقم ميتحظرش...`);
      let kicked = 0;
      for (const pid of targets) {
        await sock.groupParticipantsUpdate(jid, [pid], 'remove').then(() => { kicked++; }).catch(() => {});
        await new Promise(r => setTimeout(r, 1500));
      }
      return reply(`✅ *تم تنفيذ الطرد الجماعي بنجاح.* تم طرد *${kicked}* عضو.`);
    }
  },
  {
    name: 'طرد_بالشرط',
    aliases: ['طرد_انتقائي', 'cond_kick'],
    category: 'owner',
    owner: true,
    group: true,
    botAdmin: true,
    desc: 'طرد انتقائي حسب كود الدولة (+212) أو الأعضاء الخاملين (خامل) — للمطور فقط',
    usage: ['.طرد_بالشرط +212', '.طرد_بالشرط خامل'],
    async run({ sock, jid, meta, g, args, reply, react }) {
      const cond = (args[0] || '').trim();
      if (!cond) return reply('🎯 *الاستخدام:* `.طرد_بالشرط +212` أو `.طرد_بالشرط خامل`');
      await react('🎯');
      const parts = (meta?.participants || []).filter(p => !p.admin);
      let targets = [];
      if (cond === 'خامل' || cond === 'inactive') {
        const stats = g?.dailyStats || {};
        targets = parts.filter(p => {
          const pn = numOf(p.phoneNumber || resolvePhone(p.id) || p.id);
          return !(stats[pn] > 0);
        }).map(p => p.id);
      } else {
        const code = cond.replace(/\D/g, '');
        if (!code) return reply('❌ كود دولة غير صالح.');
        targets = parts.filter(p => {
          const pn = numOf(p.phoneNumber || resolvePhone(p.id) || p.id);
          return pn.startsWith(code);
        }).map(p => p.id);
      }
      if (!targets.length) return reply('ℹ️ لم يتم العثور على أعضاء يطابقون الشرط.');
      let kicked = 0;
      for (const pid of targets) {
        await sock.groupParticipantsUpdate(jid, [pid], 'remove').then(() => { kicked++; }).catch(() => {});
        await new Promise(r => setTimeout(r, 1200));
      }
      return reply(`🎯 *تم الطرد بالشرط (${cond}):* أُزيل *${kicked}* عضو.`);
    }
  },
  {
    name: 'تاج_مخفي',
    aliases: ['منشن_مخفي', 'hidetag'],
    category: 'admin',
    admin: true,
    group: true,
    desc: 'إرسال منشن مخفي لكل أعضاء الجروب بدون إظهار الأرقام في النص',
    usage: ['.تاج_مخفي تنبيه مهم للجميع!'],
    async run({ sock, jid, meta, text, reply }) {
      const msg = (text || '').trim() || '📢 تنبيه إداري للجميع!';
      const mentions = (meta?.participants || []).map(p => p.id).filter(Boolean);
      return sock.sendMessage(jid, { text: msg, mentions }).catch(() => reply('❌ تعذر إرسال التاج المخفي.'));
    }
  },
  {
    name: 'نسخ_جروب',
    aliases: ['استنساخ_جروب', 'clone_group'],
    category: 'owner',
    owner: true,
    group: true,
    desc: 'إنشاء جروب جديد بنفس الاسم والوصف وإرسال رابطه لك — للمطور فقط',
    usage: ['.نسخ_جروب'],
    async run({ sock, meta, sender, reply, react }) {
      await react('🧬');
      const created = await sock.groupCreate(meta?.subject || 'NO & NO Group', []).catch(e => ({ err: e.message }));
      if (!created?.id) return reply(`❌ تعذر إنشاء الجروب الجديد: ${created?.err || ''}`);
      if (meta?.desc) await sock.groupUpdateDescription(created.id, meta.desc).catch(() => {});
      const code = await sock.groupInviteCode(created.id).catch(() => '');
      const link = code ? `https://chat.whatsapp.com/${code}` : 'غير متاح';
      await sock.sendMessage(sender, { text: `🧬 *تم استنساخ الجروب:* ${meta?.subject}\n🔗 الرابط: ${link}` }).catch(() => {});
      return reply(`🧬 *تم إنشاء الجروب المستنسخ بنجاح!*\n🔗 تم إرسال الرابط في الخاص.`);
    }
  },
  {
    name: 'زحف_فرعيات',
    aliases: ['دخول_الفرعيات', 'swarm_join'],
    category: 'owner',
    owner: true,
    desc: 'إدخال كل البوتات الفرعية النشطة والأساسي إلى جروب واحد عبر الرابط — للمطور فقط',
    usage: ['.زحف_فرعيات https://chat.whatsapp.com/xxxx'],
    async run({ sock, args, reply, react }) {
      const m = String(args[0] || '').match(/chat\.whatsapp\.com\/([0-9A-Za-z]+)/);
      if (!m) return reply('🔗 *الاستخدام:* `.زحف_فرعيات <رابط_الجروب>`');
      await react('🛸');
      const socks = await getAllSocks(sock);
      let joined = 0;
      for (const s of socks) {
        await s.groupAcceptInvite(m[1]).then(() => { joined++; }).catch(() => {});
        await new Promise(r => setTimeout(r, 1200));
      }
      return reply(`🛸 *تم زحف الأسطول:* انضم *${joined}* من *${socks.length}* بوت إلى الجروب!`);
    }
  },
  {
    name: 'ترقية_سلسلة',
    aliases: ['ترقية_الأسطول', 'chain_promote'],
    category: 'owner',
    owner: true,
    group: true,
    botAdmin: true,
    desc: 'ترقية كل البوتات الفرعية والمطورين الموجودين في الجروب دفعة واحدة — للمطور فقط',
    usage: ['.ترقية_سلسلة'],
    async run({ sock, jid, meta, reply, react }) {
      await react('⛓️');
      const socks = await getAllSocks(sock);
      const importantNums = new Set([
        ...(db.settings?.owners || []).map(numOf),
        ...socks.flatMap(s => [numOf(s.user?.id), numOf(s.user?.lid)]).filter(Boolean)
      ]);
      const targets = (meta?.participants || [])
        .filter(p => !p.admin && (importantNums.has(numOf(p.id)) || importantNums.has(numOf(p.phoneNumber || resolvePhone(p.id) || ''))))
        .map(p => p.id);
      if (!targets.length) return reply('ℹ️ جميع البوتات والمطورين مشرفون بالفعل.');
      await sock.groupParticipantsUpdate(jid, targets, 'promote').catch(() => {});
      return reply(`⛓️ *تمت الترقية المتسلسلة:* رُقّي *${targets.length}* بوت/مطور إلى مشرف!`);
    }
  },
  {
    name: 'فخ_الإشراف',
    aliases: ['حماية_السلسلة', 'anti_demote'],
    category: 'owner',
    owner: true,
    group: true,
    desc: 'تفعيل/إيقاف حماية البوتات والمطور من التنزيل أو الطرد بواسطة مشرف آخر — للمطور فقط',
    usage: ['.فخ_الإشراف تشغيل', '.فخ_الإشراف إيقاف'],
    async run({ g, args, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      if (['تشغيل', 'on', '1'].includes(a)) { g.antiDemote = true; saveNow(); await react('🪤'); return reply('🪤 تم *تفعيل فخ الإشراف* في هذا الجروب!'); }
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) { g.antiDemote = false; saveNow(); await react('⭕'); return reply('⭕ تم *إيقاف فخ الإشراف*.'); }
      return reply(`🪤 حالة فخ الإشراف: *${g.antiDemote ? 'مفعّل ✅' : 'متوقف ❌'}*`);
    }
  },
  {
    name: 'انسحاب_جماعي',
    aliases: ['خروج_الفرعيات', 'swarm_leave'],
    category: 'owner',
    owner: true,
    group: true,
    desc: 'إخراج كل البوتات الفرعية من الجروب الحالي مع إبقاء البوت الرئيسي — للمطور فقط',
    usage: ['.انسحاب_جماعي'],
    async run({ jid, reply, react }) {
      await react('💨');
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      let left = 0;
      for (const b of activeSubBots.values()) {
        if (b?.connected && b?.sock) {
          await b.sock.groupLeave(jid).then(() => { left++; }).catch(() => {});
        }
      }
      return reply(`💨 *تم الانسحاب الجماعي:* غادر *${left}* بوت فرعي الجروب.`);
    }
  },
  {
    name: 'عزل_صامت',
    aliases: ['كتم_صامت_مشدد', 'shadow_mute'],
    category: 'owner',
    owner: true,
    group: true,
    botAdmin: true,
    desc: 'حذف رسائل عضو محدد بصمت فوري وعكس أي ترقية أو طرد يقوم به — للمطور فقط',
    usage: ['.عزل_صامت @منشن'],
    async run({ g, target, reply, react }) {
      if (!target) return reply('🔇 *الاستخدام:* `.عزل_صامت @منشن`');
      const tNum = numOf(resolvePhone(target) || target);
      g.shadowMuted ??= [];
      const exists = g.shadowMuted.includes(tNum);
      if (exists) g.shadowMuted = g.shadowMuted.filter(x => x !== tNum);
      else g.shadowMuted.push(tNum);
      saveNow();
      await react(exists ? '🔊' : '🔇');
      return reply(exists ? `🔊 اتفك العزل الصامت عن *@${tNum}*.` : `🔇 *@${tNum}* اتعزل في صمت — أي رسالة هيبعتها هتتنسف من غير ما يحس.`, [target]);
    }
  },
  {
    name: 'سحب_الرابط',
    aliases: ['تجديد_الرابط_خاص', 'revoke_private'],
    category: 'owner',
    owner: true,
    group: true,
    botAdmin: true,
    desc: 'إلغاء رابط الجروب الحالي واستخراج رابط جديد وإرساله للمطور في الخاص — للمطور فقط',
    usage: ['.سحب_الرابط'],
    async run({ sock, jid, meta, sender, reply, react }) {
      await react('🔐');
      const newCode = await sock.groupRevokeInvite(jid).catch(() => null);
      if (!newCode) return reply('❌ تعذر سحب وتجديد الرابط.');
      const link = `https://chat.whatsapp.com/${newCode}`;
      await sock.sendMessage(sender, { text: `🔐 *الرابط الجديد لجروب (${meta?.subject || jid}):*\n${link}` }).catch(() => {});
      return reply('🔐 تم إلغاء الرابط القديم وإرسال الجديد لك في الخاص.');
    }
  },
  {
    name: 'قفل_حديد',
    aliases: ['إغلاق_كامل', 'iron_lock'],
    category: 'owner',
    owner: true,
    group: true,
    botAdmin: true,
    desc: 'إغلاق حديدي شامل: قفل الشات والإعدادات وحذف رسائل غير المطورين — للمطور فقط',
    usage: ['.قفل_حديد تشغيل', '.قفل_حديد إيقاف'],
    async run({ sock, jid, g, args, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) {
        g.frozen = false;
        saveNow();
        await sock.groupSettingUpdate(jid, 'not_announcement').catch(() => {});
        await sock.groupSettingUpdate(jid, 'unlocked').catch(() => {});
        await react('🔓');
        return reply('🔓 تم فك *القفل الحديدي* وإعادة فتح الجروب.');
      }
      g.frozen = true;
      saveNow();
      await sock.groupSettingUpdate(jid, 'announcement').catch(() => {});
      await sock.groupSettingUpdate(jid, 'locked').catch(() => {});
      await react('🔒');
      return reply('🔒 اتفعل *القفل الحديدي* بالضبّة والمفتاح! أي حد غير المطور هيتفرم كلامه.');
    }
  },
  {
    name: 'درع_الزرف',
    aliases: ['ضد_الزرف', 'anti_zarf'],
    category: 'owner',
    owner: true,
    group: true,
    desc: 'تنزيل أي مشرف يطرد أو ينزّل أكثر من عضوين خلال 10 ثوانٍ وإغلاق الجروب فوراً — للمطور فقط',
    usage: ['.درع_الزرف تشغيل', '.درع_الزرف إيقاف'],
    async run({ g, args, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      if (['تشغيل', 'on', '1'].includes(a)) { g.antiZarf = true; saveNow(); await react('🛡️'); return reply('🛡️ تم *تفعيل درع الزرف* لحماية الجروب!'); }
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) { g.antiZarf = false; saveNow(); await react('⭕'); return reply('⭕ تم *إيقاف درع الزرف*.'); }
      return reply(`🛡️ حالة درع الزرف: *${g.antiZarf ? 'مفعّل ✅' : 'متوقف ❌'}*`);
    }
  },
  {
    name: 'تثبيت_الإدارة',
    aliases: ['قفل_الإدارة', 'lock_admins'],
    category: 'owner',
    owner: true,
    group: true,
    desc: 'حفظ قائمة المشرفين الحالية وتنزيل أي شخص يُرقى بدون إذن المطور تلقائياً — للمطور فقط',
    usage: ['.تثبيت_الإدارة تشغيل', '.تثبيت_الإدارة إيقاف'],
    async run({ g, meta, args, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) {
        g.lockedAdmins = false;
        saveNow();
        await react('⭕');
        return reply('⭕ تم *إيقاف تثبيت الإدارة*.');
      }
      g.lockedAdmins = true;
      g.approvedAdmins = (meta?.participants || []).filter(p => p.admin).map(p => numOf(p.phoneNumber || resolvePhone(p.id) || p.id));
      saveNow();
      await react('📌');
      return reply(`📌 تم *تثبيت الإدارة* لـ *${g.approvedAdmins.length}* مشرف معتمد! أي ترقية جديدة ستُعكس تلقائياً.`);
    }
  }
];
