// ══════════════════════════════════════════════════════════════
// 🛡️ NO & NO — Advanced Group Anti-Suspend & Anti-Sabotage Shields
// 6 حمايات متقدمة للرومات ضد التعليق والتخريب والسبام
// ══════════════════════════════════════════════════════════════

import { group, save } from '../../lib/db.js';
import { parseToggle } from '../../lib/utils.js';

function makeToggleCmd({ name, aliases = [], desc, key, onMsg, offMsg }) {
  return {
    name,
    aliases,
    category: 'group',
    group: true,
    admin: true,
    botAdmin: true,
    desc,
    usage: [`.${name} تشغيل`, `.${name} ايقاف`],
    async run({ jid, args, reply, react }) {
      const g = group(jid);
      const val = parseToggle(args[0]);
      if (val === null) {
        return reply(`🛡️ *${name}:* الحالة الحالية *${g[key] ? 'مفعل ✅' : 'مغلق ❌'}*\n💡 للتغيير اكتب: \`.${name} تشغيل\` أو \`.${name} ايقاف\``);
      }
      g[key] = val;
      save();
      await react(val ? '🛡️' : '🔓');
      return reply(val ? onMsg : offMsg);
    }
  };
}

export default [
  makeToggleCmd({
    name: 'درع_التعليق',
    aliases: ['حماية_التعليق', 'anti_suspend'],
    key: 'antiSuspend',
    desc: 'حذف فوري + طرد عند إرسال كلمات/روابط خطيرة تسبب تعليق الجروب من واتساب',
    onMsg: '🛡️ *تم تفعيل درع التعليق (Anti-Suspend)!*\nأي رسالة فيها كلمات خطيرة أو روابط تصيد/اختراق بتسبب قفل الروم هتتنسف فوراً.',
    offMsg: '🔓 تم إيقاف درع التعليق.'
  }),

  makeToggleCmd({
    name: 'منع_المعاد_توجيه',
    aliases: ['منع_التوجيه', 'anti_forward'],
    key: 'antiForward',
    desc: 'منع الرسائل المعاد توجيهها مرات عديدة داخل الروم لحماية الجروب من علامات السبام',
    onMsg: '🛡️ *تم تفعيل منع الرسائل المعاد توجيهها!*\nأي رسالة "مُعاد توجيهها مرات عديدة" هتتحذف تلقائي.',
    offMsg: '🔓 تم إيقاف منع المعاد توجيهه.'
  }),

  makeToggleCmd({
    name: 'منع_التلغيم',
    aliases: ['مضاد_التلغيم', 'anti_crash_pro'],
    key: 'antiCrashPro',
    desc: 'حماية قصوى تحذف رسائل التلغيم والـ Unicode المخفي واللاج وتطرد مرسلها فوراً',
    onMsg: '🛡️ *تم تفعيل منع التلغيم واللاج (Anti-Crash Pro)!*\nأي رسالة ملغمة أو تقيلة هتتحذف وصاحبها يطير من أول مرة.',
    offMsg: '🔓 تم إيقاف منع التلغيم.'
  }),

  {
    name: 'حماية_الاسم_والصورة',
    aliases: ['قفل_هوية_الروم', 'lock_meta'],
    category: 'group',
    group: true,
    admin: true,
    botAdmin: true,
    desc: 'منع تغيير اسم أو وصف الجروب وإرجاعه تلقائياً إذا عدّله أي مشرف غير مصرح',
    usage: ['.حماية_الاسم_والصورة تشغيل', '.حماية_الاسم_والصورة ايقاف'],
    async run({ sock, jid, meta, args, reply, react }) {
      const g = group(jid);
      const val = parseToggle(args[0]);
      if (val === null) {
        return reply(`🔒 *حماية الاسم والوصف:* الحالة الحالية *${g.lockGroupMeta ? 'مفعل ✅' : 'مغلق ❌'}*\n💡 اكتب: \`.حماية_الاسم_والصورة تشغيل\` أو \`ايقاف\``);
      }
      g.lockGroupMeta = val;
      if (val) {
        const m = meta || await sock.groupMetadata(jid).catch(() => null);
        if (m) {
          g.lockedSubject = m.subject || '';
          g.lockedDesc = m.desc || '';
        }
        await sock.groupSettingUpdate(jid, 'locked').catch(() => {});
      }
      save();
      await react(val ? '🔒' : '🔓');
      return reply(
        val
          ? `🔒 *تم قفل وحماية اسم ووصف الروم!*\n📌 الاسم المثبت: *${g.lockedSubject || '—'}*\nلو أي حد غيّرهم البوت هيرجّعهم فوراً.`
          : '🔓 تم فك حماية اسم ووصف الروم.'
      );
    }
  },

  makeToggleCmd({
    name: 'منع_التكرار',
    aliases: ['مضاد_التكرار', 'anti_flood'],
    key: 'antiFlood',
    desc: 'حذف وإنذار أي عضو يكرر نفس الرسالة أو الملصق 3 مرات متتالية في الروم',
    onMsg: '🛡️ *تم تفعيل منع التكرار (Anti-Flood)!*\nأي تكرار لنفس الرسالة/الملصق 3 مرات هيتحذف وياخد إنذار.',
    offMsg: '🔓 تم إيقاف منع التكرار.'
  }),

  makeToggleCmd({
    name: 'منع_البوتات_الخارجية',
    aliases: ['طرد_البوتات_الخارجية', 'anti_ext_bots'],
    key: 'antiExternalBots',
    desc: 'رصد وطرد أي بوت خارجي يبعت رسائل أو ردود أوامر داخل الروم تلقائياً',
    onMsg: '🛡️ *تم تفعيل صائد البوتات الخارجية!*\nأي بوت خارجي يبعت رسالة/رد آلي في الروم هيطير تلقائي.',
    offMsg: '🔓 تم إيقاف صائد البوتات الخارجية.'
  })
];
