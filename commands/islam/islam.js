// ══════════════════════════════════════════════════════════════
// 🕌 NO & NO - REAL ISLAMIC & LIVE PRAYER TIMES (2026)
// ══════════════════════════════════════════════════════════════

import { db, save } from '../../lib/db.js';
import { activeSubBots } from '../../lib/subbot_server.js';

const ADHKAR_LIST = [
  '🌿 « أَصْبَحْنَا وَأَصْبَحَ الْمُلْكُ لِلَّهِ، وَالْحَمْدُ لِلَّهِ لاَ إِلَهَ إِلاَّ اللَّهُ وَحْدَهُ لاَ شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ »',
  '🌿 « سُبْحَانَ اللَّهِ وَبِحَمْدِهِ: عَدَدَ خَلْقِهِ، وَرِضَا نَفْسِهِ، وَزِنَةَ عَرْشِهِ، وَمِدَادَ كَلِمَاتِهِ »',
  '🌿 « اللَّهُمَّ أَنْتَ رَبِّي لاَ إِلَهَ إِلاَّ أَنْتَ، خَلَقْتَنِي وَأَنَا عَبْدُكَ، وَأَنَا عَلَى عَهْدِكَ وَوَعْدِكَ مَا اسْتَطَعْتُ »',
  '🌿 « يَا حَيُّ يَا قَيُّومُ بِرَحْمَتِكَ أَسْتَغِيثُ أَصْلِحْ لِي شَأْنِي كُلَّهُ وَلاَ تَكِلْنِي إِلَى نَفْسِي طَرْفَةَ عَيْنٍ »',
  '🌿 « لَا إِلَهَ إِلَّا أَنْتَ سُبْحَانَكَ إِنِّي كُنْتُ مِنَ الظَّالِمِينَ »',
  '🌿 « أَسْتَغْفِرُ اللَّهَ الْعَظِيمَ وَأَتُوبُ إِلَيْهِ »',
  '🌿 « اللَّهُمَّ صَلِّ وَسَلِّمْ وَبَارِكْ عَلَى نَبِيِّنَا مُحَمَّدٍ ﷺ »',
  '🌿 « لَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللَّهِ الْعَلِيِّ الْعَظِيمِ »'
];

function getLiveSock(botKey) {
  if (botKey && botKey !== 'main') {
    const cleanKey = String(botKey).replace(/\D/g, '');
    const sub = activeSubBots?.get?.(botKey) || activeSubBots?.get?.(cleanKey);
    if (sub?.connected && sub?.sock?.user?.id) return sub.sock;
    for (const [k, b] of (activeSubBots?.entries?.() || [])) {
      const idDigits = String(b?.sock?.user?.id || '').split(':')[0].replace(/\D/g, '');
      if (b?.connected && b?.sock?.user?.id && (k === cleanKey || idDigits === cleanKey)) {
        return b.sock;
      }
    }
  }
  if (global.__activeMainSock?.user?.id) return global.__activeMainSock;
  for (const b of (activeSubBots?.values?.() || [])) {
    if (b?.connected && b?.sock?.user?.id) return b.sock;
  }
  return null;
}

function getSockKey(sock) {
  const id = String(sock?.user?.id || '');
  if (!id) return 'main';
  const mainId = String(global.__activeMainSock?.user?.id || '');
  if (mainId && id.split(':')[0] === mainId.split(':')[0]) return 'main';
  return id.split(':')[0].replace(/\D/g, '') || 'main';
}

function ensureAdhkarTicker() {
  if (global.__adhkarTicker) return;
  global.__adhkarTicker = setInterval(async () => {
    try {
      const groups = db.groups || {};
      const now = Date.now();
      let changed = false;

      for (const [jid, g] of Object.entries(groups)) {
        if (!g?.autoAdhkar) continue;
        const mins = Math.max(1, Math.min(1440, Number(g.autoAdhkarMinutes) || 30));
        const intervalMs = mins * 60 * 1000;
        const lastSent = Number(g.autoAdhkarLastSent) || 0;
        if (now - lastSent < intervalMs) continue;

        const liveSock = getLiveSock(g.autoAdhkarBot);
        if (!liveSock) continue;

        const item = ADHKAR_LIST[Math.floor(Math.random() * ADHKAR_LIST.length)];
        try {
          await liveSock.sendMessage(jid, {
            text: `╭───『 🕌 *تذكير بالذكر* 』───╮\n│\n│ ${item}\n│\n╰────────────────────────╯`
          });
          g.autoAdhkarLastSent = now;
          changed = true;
        } catch (err) {
          console.error(`[autoAdhkar] Failed sending to ${jid}:`, err?.message || err);
        }
      }

      if (changed) save();
    } catch (e) {
      console.error('[autoAdhkar] Ticker error:', e?.message || e);
    }
  }, 30 * 1000);
}

ensureAdhkarTicker();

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
    desc: 'تفعيل أو إيقاف إرسال الأذكار التلقائية الدورية في المجموعة مع إمكانية تحديد المدة بالدقائق',
    usage: ['.ابدا_ذكر', '.ابدا_ذكر 5', '.ايقاف_ذكر'],
    group: true,
    async run({ sock, jid, m, args, reply }) {
      db.groups ??= {};
      db.groups[jid] ??= {};
      ensureAdhkarTicker();

      const bodyTxt = String(
        m?.message?.conversation ||
        m?.message?.extendedTextMessage?.text ||
        ''
      ).trim();
      const wantsStop = /ايقاف[_\s]?ذكر|إيقاف[_\s]?ذكر/i.test(bodyTxt);
      const rawMins = parseInt(args?.[0], 10);
      const hasCustomMins = !Number.isNaN(rawMins) && rawMins >= 1;
      const isActive = Boolean(db.groups[jid].autoAdhkar);

      // لو كتب .ايقاف_ذكر أو أعاد كتابة .ابدا_ذكر بدون رقم وهو شغال -> إيقاف
      if (wantsStop || (isActive && !hasCustomMins)) {
        db.groups[jid].autoAdhkar = false;
        save();
        return reply('🔕 تم إيقاف الأذكار التلقائية في هذه المجموعة.');
      }

      const mins = hasCustomMins ? Math.max(1, Math.min(1440, rawMins)) : 30;
      const now = Date.now();
      db.groups[jid].autoAdhkar = true;
      db.groups[jid].autoAdhkarMinutes = mins;
      db.groups[jid].autoAdhkarBot = getSockKey(sock);
      db.groups[jid].autoAdhkarLastSent = now;
      save();

      const firstItem = ADHKAR_LIST[Math.floor(Math.random() * ADHKAR_LIST.length)];
      return reply(
        `✅ *تم تفعيل الأذكار التلقائية في المجموعة!*\n` +
        `⏱️ سيرسل البوت ذكراً مباركاً كل *${mins} دقيقة* 🌿\n` +
        `📌 يمكنك تغيير المدة بكتابة: \`.ابدا_ذكر 5\` (مثلاً كل 5 دقايق)\n` +
        `💡 لإيقافها اكتب: \`.ايقاف_ذكر\` أو أعد كتابة \`.ابدا_ذكر\`\n\n` +
        `╭───『 🕌 *أول ذكر* 』───╮\n│ ${firstItem}\n╰────────────────────────╯`
      );
    }
  }
];
