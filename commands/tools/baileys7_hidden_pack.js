// ══════════════════════════════════════════════════════════════
// 🕵️🚀 NO & NO — الحزمة المخفية النادرة (Baileys 7.4.0 Hidden Features)
// 1) .حالة_جروب  •  2) .خصوصية_الشات  •  3) .مكالمة_مجدولة
// 4) .اختفاء_تلقائي  •  5) .ستيكر_حدث  •  6) .طلب_رقم / .مشاركة_رقمي  •  7) .تعليق_مجتمع
// ══════════════════════════════════════════════════════════════

import sharp from 'sharp';
import config from '../../config.js';

function parseStartTime(raw) {
  const s = String(raw || '').trim();
  if (!s) return new Date(Date.now() + 30 * 60 * 1000);
  const rel = s.match(/(\d+)\s*(د|دقيقة|دقايق|m|min|س|ساعة|ساعات|h|hr|ي|يوم|d)/i);
  if (rel) {
    const n = parseInt(rel[1], 10);
    const u = rel[2].toLowerCase();
    const mult = /^(د|m)/.test(u) ? 60000 : /^(س|h)/.test(u) ? 3600000 : 86400000;
    return new Date(Date.now() + n * mult);
  }
  const hm = s.match(/^(\d{1,2}):(\d{2})$/);
  if (hm) {
    const d = new Date();
    d.setHours(parseInt(hm[1], 10), parseInt(hm[2], 10), 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return d;
  }
  const parsed = Date.parse(s);
  return (!Number.isNaN(parsed) && parsed > Date.now() - 60000)
    ? new Date(parsed)
    : new Date(Date.now() + 30 * 60 * 1000);
}

const EVENT_STICKER_DEFS = {
  ترحيب: { c1: '#10b981', c2: '#06b6d4', label: 'HI!', emoji: '👋' },
  فوز: { c1: '#f59e0b', c2: '#ef4444', label: 'WIN', emoji: '🏆' },
  تحذير: { c1: '#ef4444', c2: '#991b1b', label: '!', emoji: '⚠️' },
  خطأ: { c1: '#dc2626', c2: '#450a0a', label: 'X', emoji: '❌' },
  صح: { c1: '#22c55e', c2: '#15803d', label: 'OK', emoji: '✅' },
  حب: { c1: '#ec4899', c2: '#9333ea', label: '♥', emoji: '❤️' },
  نار: { c1: '#f97316', c2: '#dc2626', label: 'VIP', emoji: '🔥' }
};

async function buildEventStickerWebp(key) {
  const def = EVENT_STICKER_DEFS[key] || EVENT_STICKER_DEFS.صح;
  const svg = `
    <svg width="512" height="512" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${def.c1}"/>
          <stop offset="100%" stop-color="${def.c2}"/>
        </linearGradient>
      </defs>
      <circle cx="256" cy="256" r="228" fill="url(#bg)" stroke="#ffffff" stroke-width="18"/>
      <text x="256" y="272" text-anchor="middle" dominant-baseline="middle"
            font-family="DejaVu Sans, Arial, sans-serif"
            font-size="148" font-weight="900" fill="#ffffff">${def.label}</text>
    </svg>
  `;
  return sharp(Buffer.from(svg)).webp({ quality: 92, alphaQuality: 100 }).toBuffer();
}

export default [
  // 1) .حالة_جروب — رفع رسالة أو صورة أو فيديو كـ Group Status رسمي (groupStatusMessageV2)
  {
    name: 'حالة_جروب',
    aliases: ['ستوري_جروب', 'group_status'],
    desc: 'رفع رسالة أو صورة أو فيديو كحالة جروب رسمية (Group Status) تظهر أعلى الجروب',
    usage: ['.حالة_جروب مرحباً بالجميع!', 'رد على صورة/فيديو واكتب: .حالة_جروب الوصف'],
    admin: true,
    group: true,
    async run({ sock, jid, m, text, getMedia, reply, react }) {
      const media = await getMedia(['imageMessage', 'videoMessage']).catch(() => null);
      const caption = String(text || '').trim();

      if (!media?.buffer && !caption) {
        return reply('📢 *لرفع حالة رسمية للجروب:*\n• `.حالة_جروب <رسالتك>`\n• أو رد على صورة/فيديو واكتب `.حالة_جروب <الوصف>`');
      }

      await react('📢');
      try {
        if (media?.type === 'videoMessage') {
          await sock.sendMessage(jid, {
            video: media.buffer,
            caption,
            mimetype: media.mime || 'video/mp4',
            groupStatus: true
          }, { quoted: m });
        } else if (media?.type === 'imageMessage') {
          await sock.sendMessage(jid, {
            image: media.buffer,
            caption,
            mimetype: media.mime || 'image/jpeg',
            groupStatus: true
          }, { quoted: m });
        } else {
          await sock.sendMessage(jid, {
            text: caption,
            groupStatus: true
          }, { quoted: m });
        }
        return reply('✅ *تم رفع حالة الجروب الرسمية!*');
      } catch (e) {
        return reply(`❌ تعذر رفع حالة الجروب: ${e.message}`);
      }
    }
  },

  // 2) .خصوصية_الشات — تفعيل/إلغاء الخصوصية المتقدمة (limitSharing)
  {
    name: 'خصوصية_الشات',
    aliases: ['منع_التحويل_الرسمي', 'limit_sharing'],
    desc: 'تفعيل أو إيقاف الخصوصية المتقدمة في واتساب لمنع إعادة توجيه الرسائل وحفظ الميديا وتصدير الشات',
    usage: ['.خصوصية_الشات تشغيل', '.خصوصية_الشات ايقاف'],
    admin: true,
    group: true,
    async run({ sock, jid, args, reply, react }) {
      const act = String(args?.[0] || '').trim().toLowerCase();
      if (!['تشغيل', 'تفعيل', 'on', '1', 'ايقاف', 'إيقاف', 'off', '0'].includes(act)) {
        return reply(
          '🔐 *الخصوصية المتقدمة للشات (Advanced Chat Privacy)*\n\n' +
          'تمنع الأعضاء من تصدير الشات أو الحفظ التلقائي للميديا.\n' +
          '• `.خصوصية_الشات تشغيل`\n' +
          '• `.خصوصية_الشات ايقاف`'
        );
      }

      const enable = ['تشغيل', 'تفعيل', 'on', '1'].includes(act);
      await react('🔐');
      try {
        await sock.sendMessage(jid, { limitSharing: enable });
        return reply(
          enable
            ? '🔐 *تم تفعيل الخصوصية المتقدمة للشات رسمياً!*'
            : '🔓 *تم إيقاف الخصوصية المتقدمة للشات.*'
        );
      } catch (e) {
        return reply(`❌ تعذر تغيير إعداد الخصوصية المتقدمة: ${e.message}`);
      }
    }
  },

  // 3) .مكالمة_مجدولة — كرت مكالمة مجدولة رسمي (صوت أو فيديو)
  {
    name: 'مكالمة_مجدولة',
    aliases: ['جدولة_مكالمة', 'schedule_call'],
    desc: 'إنشاء كرت مكالمة مجدولة رسمي داخل واتساب (صوت أو فيديو) مع زر الانضمام',
    usage: ['.مكالمة_مجدولة صوت | اجتماع الإدارة | 1س', '.مكالمة_مجدولة فيديو | سهرة الجروب | 22:00'],
    async run({ sock, jid, m, text, reply, react }) {
      const raw = String(text || '').trim();
      if (!raw) {
        return reply(
          '📞 *إنشاء كرت مكالمة مجدولة رسمي:*\n' +
          '`.مكالمة_مجدولة <صوت|فيديو> | <العنوان> | <الوقت>`\n\n' +
          'مثال:\n`.مكالمة_مجدولة فيديو | اجتماع الفريق | 1س`'
        );
      }

      const [kindRaw = 'صوت', titleRaw = 'مكالمة جماعية', timeRaw = '30د'] = raw.split('|').map(s => s.trim());
      const callType = /فيديو|video/i.test(kindRaw) ? 'video' : 'audio';
      const startDate = parseStartTime(timeRaw);
      const endDate = new Date(startDate.getTime() + 60 * 60 * 1000);

      await react('📞');
      try {
        await sock.sendMessage(jid, {
          event: {
            name: titleRaw.slice(0, 100),
            description: `مكالمة ${callType === 'video' ? 'فيديو' : 'صوتية'} مجدولة عبر بوت ${config.botName}`,
            startDate,
            endDate,
            call: callType,
            isScheduleCall: true
          }
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        return reply(`❌ تعذر إنشاء المكالمة المجدولة: ${e.message}`);
      }
    }
  },

  // 4) .اختفاء_تلقائي — تفعيل/قفل الرسائل ذاتية الاختفاء (24س / 7ي / 90ي / ايقاف)
  {
    name: 'اختفاء_تلقائي',
    aliases: ['رسائل_مختفية', 'disappear'],
    desc: 'تفعيل أو إيقاف الرسائل ذاتية الاختفاء في الشات أو الجروب (24 ساعة / 7 أيام / 90 يوماً)',
    usage: ['.اختفاء_تلقائي 24س', '.اختفاء_تلقائي 7ي', '.اختفاء_تلقائي 90ي', '.اختفاء_تلقائي ايقاف'],
    admin: true,
    async run({ sock, jid, args, reply, react }) {
      const a = String(args?.[0] || '').trim().toLowerCase();
      let duration = null;
      let label = '';

      if (/^(ايقاف|إيقاف|قفل|off|0)$/.test(a)) {
        duration = false;
        label = 'إيقاف';
      } else if (/^24|^يوم$|^1ي/.test(a)) {
        duration = 86400;
        label = '24 ساعة';
      } else if (/^7|^اسبوع|^أسبوع/.test(a)) {
        duration = 604800;
        label = '7 أيام';
      } else if (/^90|^3ش/.test(a)) {
        duration = 7776000;
        label = '90 يوماً';
      } else {
        return reply(
          '⏳ *التحكم في الرسائل ذاتية الاختفاء:*\n' +
          '• `.اختفاء_تلقائي 24س`\n' +
          '• `.اختفاء_تلقائي 7ي`\n' +
          '• `.اختفاء_تلقائي 90ي`\n' +
          '• `.اختفاء_تلقائي ايقاف`'
        );
      }

      await react('⏳');
      try {
        await sock.sendMessage(jid, { disappearingMessagesInChat: duration });
        return reply(
          duration === false
            ? '✅ تم *إيقاف* الرسائل ذاتية الاختفاء.'
            : `⏳ تم *تفعيل* الرسائل ذاتية الاختفاء لمدة *${label}*.`
        );
      } catch (e) {
        return reply(`❌ تعذر تغيير إعداد الرسائل المختفية: ${e.message}`);
      }
    }
  },

  // 5) .ستيكر_حدث — تفاعل بستيكر مخصص لكل حدث (ترحيب / فوز / تحذير / خطأ / صح / حب / نار)
  {
    name: 'ستيكر_حدث',
    aliases: ['رياكت_حدث', 'event_sticker'],
    desc: 'التفاعل على أي رسالة بستيكر مخصص للحدث (ترحيب، فوز، تحذير، خطأ، صح، حب، نار)',
    usage: ['رد على رسالة واكتب: .ستيكر_حدث فوز', '.ستيكر_حدث نار'],
    async run({ sock, jid, m, quoted, args, reply, react }) {
      const key = String(args?.[0] || '').trim().toLowerCase();
      if (!EVENT_STICKER_DEFS[key]) {
        const list = Object.entries(EVENT_STICKER_DEFS)
          .map(([k, v]) => `│ • \`.ستيكر_حدث ${k}\` ${v.emoji}`)
          .join('\n');
        return reply(`╭━━━〔 🎭 *ستيكرات التفاعل المخصصة* 〕━━━╮\n│\n${list}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n💡 رد على أي رسالة واكتب الأمر.`);
      }

      const targetKey = quoted?.id
        ? {
            remoteJid: jid,
            fromMe: Boolean(quoted.participant === sock.user?.id),
            id: quoted.id,
            participant: quoted.participant || undefined
          }
        : m.key;

      try {
        const webp = await buildEventStickerWebp(key);
        await sock.sendMessage(jid, {
          stickerReaction: {
            key: targetKey,
            sticker: webp,
            isAnimated: false,
            width: 512,
            height: 512
          }
        });
      } catch (e) {
        await react(EVENT_STICKER_DEFS[key].emoji);
        return reply(`⚠️ تعذر التفاعل بالستيكر: ${e.message}`);
      }
    }
  },

  // 6) .طلب_رقم و .مشاركة_رقمي — كروت رسمية لتبادل الرقم الحقيقي مع حسابات LID
  {
    name: 'طلب_رقم',
    aliases: ['request_phone'],
    desc: 'إرسال بطاقة واتساب رسمية لطلب الرقم الحقيقي من شخص ظاهر بـ LID فقط (في الخاص)',
    usage: ['.طلب_رقم'],
    async run({ sock, jid, isGroup, reply, react }) {
      if (isGroup) return reply('ℹ️ هذه البطاقة تعمل في المحادثات الخاصة (DM) مع الشخص الذي يظهر بـ LID فقط.');
      await react('📱');
      try {
        await sock.sendMessage(jid, { requestPhoneNumber: true });
      } catch (e) {
        return reply(`❌ تعذر إرسال طلب الرقم: ${e.message}`);
      }
    }
  },
  {
    name: 'مشاركة_رقمي',
    aliases: ['share_phone'],
    desc: 'مشاركة رقم البوت الحقيقي رسمياً مع شخص يظهر له LID فقط (في الخاص)',
    usage: ['.مشاركة_رقمي'],
    async run({ sock, jid, isGroup, reply, react }) {
      if (isGroup) return reply('ℹ️ هذه البطاقة تعمل في المحادثات الخاصة (DM) فقط.');
      await react('📲');
      try {
        await sock.sendMessage(jid, { sharePhoneNumber: true });
      } catch (e) {
        return reply(`❌ تعذر مشاركة الرقم: ${e.message}`);
      }
    }
  },

  // 7) .تعليق_مجتمع — تعليق رسمي على منشور داخل جروب إعلانات المجتمع
  {
    name: 'تعليق_مجتمع',
    aliases: ['كومنت_مجتمع', 'community_comment'],
    desc: 'إرسال تعليق رسمي (Comment) على المنشور الذي ترد عليه داخل جروب إعلانات المجتمع',
    usage: ['رد على منشور في جروب إعلانات المجتمع واكتب: .تعليق_مجتمع أحسنت!'],
    group: true,
    async run({ sock, jid, quoted, text, reply, react }) {
      if (!quoted?.id) {
        return reply('💬 *رد على منشور داخل جروب إعلانات المجتمع* واكتب:\n`.تعليق_مجتمع <نص التعليق>`');
      }
      const commentText = String(text || '').trim();
      if (!commentText) return reply('💡 اكتب نص التعليق بعد الأمر.');

      await react('💬');
      try {
        await sock.sendMessage(jid, {
          comment: {
            text: commentText,
            key: {
              remoteJid: jid,
              fromMe: Boolean(quoted.participant === sock.user?.id),
              id: quoted.id,
              participant: quoted.participant || undefined
            }
          }
        });
      } catch (e) {
        return reply(`❌ تعذر إرسال التعليق (تأكد أنه جروب إعلانات مجتمع وأن المنشور محفوظ في الذاكرة): ${e.message}`);
      }
    }
  }
];
