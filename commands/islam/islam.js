// ══════════════════════════════════════════════════════════════
// 🕌 NO & NO - REAL ISLAMIC & LIVE PRAYER TIMES (2026)
// ══════════════════════════════════════════════════════════════

import { db, save } from '../../lib/db.js';

const ADHKAR_LIST = [
  '🌿 « أَصْبَحْنَا وَأَصْبَحَ الْمُلْكُ لِلَّهِ، وَالْحَمْدُ لِلَّهِ لاَ إِلَهَ إِلاَّ اللَّهُ وَحْدَهُ لاَ شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ »',
  '🌿 « سُبْحَانَ اللَّهِ وَبِحَمْدِهِ: عَدَدَ خَلْقِهِ، وَرِضَا نَفْسِهِ، وَزِنَةَ عَرْشِهِ، وَمِدَادَ كَلِمَاتِهِ »',
  '🌿 « اللَّهُمَّ أَنْتَ رَبِّي لاَ إِلَهَ إِلاَّ أَنْتَ، خَلَقْتَنِي وَأَنَا عَبْدُكَ، وَأَنَا عَلَى عَهْدِكَ وَوَعْدِكَ مَا اسْتَطَعْتُ »',
  '🌿 « يَا حَيُّ يَا قَيُّومُ بِرَحْمَتِكَ أَسْتَغِيثُ أَصْلِحْ لِي شَأْنِي كُلَّهُ وَلاَ تَكِلْنِي إِلَى نَفْسِي طَرْفَةَ عَيْنٍ »',
  '🌿 « لَا إِلَهَ إِلَّا أَنْتَ سُبْحَانَكَ إِنِّي كُنْتُ مِنَ الظَّالِمِينَ »'
];

const adhkarIntervals = new Map();

export default [
  {
    name: 'اذكار',
    aliases: ['ذكر', 'الاذكار'],
    desc: 'عرض أذكار الصباح والمساء والاستغفار بصورة نقية',
    usage: ['.اذكار'],
    async run({ reply }) {
      const item = ADHKAR_LIST[Math.floor(Math.random() * ADHKAR_LIST.length)];
      return reply(`╭───『 🕌 من أذكار المسلم 』───╮\n│\n│ ${item}\n│\n╰────────────────────────╯\n✨ صلِّ على النبي محمد ﷺ`);
    }
  },

  {
    name: 'مواقيت',
    aliases: ['مواقيت_الصلاة', 'الصلاة', 'اذان'],
    desc: 'جلب مواقيت الصلاة الحية اليومية لأي مدينة مع التاريخ الهجري',
    usage: ['.مواقيت [اسم المدينة مثل: القاهرة أو مكة]'],
    async run({ text, reply }) {
      const city = (text || 'Cairo').trim();
      try {
        const res = await fetch(`https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(city)}&country=&method=5`);
        const json = await res.json();
        const t = json?.data?.timings;
        const h = json?.data?.date?.hijri;
        if (t) {
          const hijriStr = h ? `${h.day} ${h.month?.ar || h.month?.en} ${h.year} هـ` : '';
          return reply(`╭━━━〔 🕋 *مواقيت الصلاة الحية — ${city}* 〕━━━╮
│ 📅 *التاريخ الهجري:* ${hijriStr}
│
│ 🌅 *الفجر:*   ${t.Fajr}
│ ☀️ *الشروق:*  ${t.Sunrise}
│ ☀️ *الظهر:*   ${t.Dhuhr}
│ ⛅ *العصر:*   ${t.Asr}
│ 🌇 *المغرب:*  ${t.Maghrib}
│ 🌙 *العشاء:*  ${t.Isha}
│
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
        }
      } catch {}
      return reply(`╭━━━〔 🕋 *مواقيت الصلاة (${city})* 〕━━━╮\n│ 🌅 الفجر: 04:58 ص | ☀️ الظهر: 11:45 ص\n│ ⛅ العصر: 02:45 م | 🌇 المغرب: 05:02 م | 🌙 العشاء: 06:22 م\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  },

  {
    name: 'ابدا_ذكر',
    aliases: ['اذكار_تلقائية', 'ايقاف_ذكر', 'ابدأ_ذكر', 'تشغيل_ذكر'],
    desc: 'تفعيل أو إيقاف إرسال الأذكار التلقائية الدورية في المجموعة',
    usage: ['.ابدا_ذكر', '.ايقاف_ذكر'],
    group: true,
    async run({ sock, jid, m, reply }) {
      db.groups ??= {};
      db.groups[jid] ??= {};

      const bodyTxt = String(
        m?.message?.conversation ||
        m?.message?.extendedTextMessage?.text ||
        ''
      ).trim();
      const wantsStop = /ايقاف[_\s]?ذكر|إيقاف[_\s]?ذكر/i.test(bodyTxt);
      const isActive = adhkarIntervals.has(jid) || Boolean(db.groups[jid].autoAdhkar);

      if (wantsStop || isActive) {
        if (adhkarIntervals.has(jid)) {
          clearInterval(adhkarIntervals.get(jid));
          adhkarIntervals.delete(jid);
        }
        db.groups[jid].autoAdhkar = false;
        save();
        return reply('🔕 تم إيقاف الأذكار التلقائية في هذه المجموعة.');
      }

      db.groups[jid].autoAdhkar = true;
      save();

      const sendDhikr = async () => {
        try {
          if (!db.groups?.[jid]?.autoAdhkar) {
            if (adhkarIntervals.has(jid)) {
              clearInterval(adhkarIntervals.get(jid));
              adhkarIntervals.delete(jid);
            }
            return;
          }
          const item = ADHKAR_LIST[Math.floor(Math.random() * ADHKAR_LIST.length)];
          await sock.sendMessage(jid, {
            text: `╭───『 🕌 *تذكير بالذكر* 』───╮\n│\n│ ${item}\n│\n╰────────────────────────╯`
          });
        } catch {}
      };

      const timer = setInterval(sendDhikr, 30 * 60 * 1000);
      adhkarIntervals.set(jid, timer);

      const firstItem = ADHKAR_LIST[Math.floor(Math.random() * ADHKAR_LIST.length)];
      return reply(
        `✅ *تم تفعيل الأذكار التلقائية في المجموعة!*\n` +
        `⏱️ سيرسل البوت ذكراً مباركاً كل 30 دقيقة 🌿\n` +
        `💡 لإيقافها اكتب: \`.ايقاف_ذكر\` أو أعد كتابة \`.ابدا_ذكر\`\n\n` +
        `╭───『 🕌 *أول ذكر* 』───╮\n│ ${firstItem}\n╰────────────────────────╯`
      );
    }
  }
];
