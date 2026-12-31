// ══════════════════════════════════════════════════════════════
// ✨ NO & NO — باقة الأدوات الذكية واليومية الجديدة
// .تحويل_نبرة • .مباريات_اليوم • .ترجمة_صورة • .اسأل_القرآن • .صورة_باسمك
// (ملاحظة: .علامة_مائية موجودة بالفعل في pro_media_tools.js بدون تكرار)
// ══════════════════════════════════════════════════════════════

import sharp from 'sharp';
import { synthesizeEdgeTTS } from '../../lib/tts.js';
import { queryMultimodalAI } from '../../lib/no_ai_engine.js';

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const TONE_VOICES = {
  مصري: { voice: 'ar-EG-ShakirNeural', label: '🇪🇬 مصري رجالي (شاكر)' },
  شعبي: { voice: 'ar-EG-ShakirNeural', label: '🇪🇬 مصري رجالي (شاكر)' },
  بنت: { voice: 'ar-EG-SalmaNeural', label: '🇪🇬 مصري نسائي (سلمى)' },
  مصرية: { voice: 'ar-EG-SalmaNeural', label: '🇪🇬 مصري نسائي (سلمى)' },
  سعودي: { voice: 'ar-SA-HamedNeural', label: '🇸🇦 خليجي / أخبار (حامد)' },
  اخبار: { voice: 'ar-SA-HamedNeural', label: '📰 أسلوب أخبار فخم (حامد)' },
  أخبار: { voice: 'ar-SA-HamedNeural', label: '📰 أسلوب أخبار فخم (حامد)' },
  خليجي: { voice: 'ar-SA-HamedNeural', label: '🇸🇦 خليجي / فصيح (حامد)' },
  سعودية: { voice: 'ar-SA-ZariyahNeural', label: '🇸🇦 خليجي نسائي (زارية)' },
  فخم: { voice: 'ar-AE-HamdanNeural', label: '👑 إماراتي فخم (حمدان)' },
  اماراتي: { voice: 'ar-AE-HamdanNeural', label: '👑 إماراتي فخم (حمدان)' },
  هادي: { voice: 'ar-LB-LaylaNeural', label: '🌸 صوت هادئ ناعم (ليلى)' },
  لبناني: { voice: 'ar-LB-LaylaNeural', label: '🇱🇧 لبناني ناعم (ليلى)' },
  فصيح: { voice: 'ar-SA-HamedNeural', label: '📜 عربي فصيح (حامد)' }
};

function formatEgyptTime(isoStr) {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(new Date(isoStr));
  } catch {
    return '';
  }
}

const ESPN_LEAGUES = [
  { code: 'eng.1', name: '🏴󠁧󠁢󠁥󠁮󠁧󠁿 الدوري الإنجليزي' },
  { code: 'esp.1', name: '🇪🇸 الدوري الإسباني' },
  { code: 'uefa.champions', name: '🏆 دوري أبطال أوروبا' },
  { code: 'ita.1', name: '🇮🇹 الدوري الإيطالي' },
  { code: 'ger.1', name: '🇩🇪 الدوري الألماني' },
  { code: 'fra.1', name: '🇫🇷 الدوري الفرنسي' },
  { code: 'ksa.1', name: '🇸🇦 دوري روشن السعودي' },
  { code: 'egy.1', name: '🇪🇬 الدوري المصري' }
];

const NAME_THEMES = {
  نيون: {
    label: '⚡ نيون سايبربانك',
    bg1: '#050816',
    bg2: '#1a0b2e',
    accent1: '#00f0ff',
    accent2: '#ff2a9d',
    text: '#ffffff',
    glow: '#00f0ff'
  },
  ذهبي: {
    label: '👑 ذهبي فاخر',
    bg1: '#0c0a06',
    bg2: '#231a08',
    accent1: '#f5c542',
    accent2: '#ffdf7e',
    text: '#ffdf7e',
    glow: '#f5c542'
  },
  ازرق: {
    label: '💎 أزرق ملكي',
    bg1: '#020b18',
    bg2: '#072a4a',
    accent1: '#38bdf8',
    accent2: '#818cf8',
    text: '#e0f2fe',
    glow: '#38bdf8'
  },
  احمر: {
    label: '🔥 أحمر ناري',
    bg1: '#140307',
    bg2: '#330811',
    accent1: '#ff3b5c',
    accent2: '#ff8a00',
    text: '#fff1f2',
    glow: '#ff3b5c'
  },
  اخضر: {
    label: '💚 زمردي فاخر',
    bg1: '#02140d',
    bg2: '#063322',
    accent1: '#10b981',
    accent2: '#34d399',
    text: '#ecfdf5',
    glow: '#10b981'
  }
};

export default [
  // #7 تحويل نبرة الصوت العربي (TTS)
  {
    name: 'تحويل_نبرة',
    aliases: ['نبرة', 'نبرة_صوت', 'اقرا_بنبرة'],
    desc: 'تحويل أي نص إلى فويس نوت عربي باللهجة والنبرة التي تختارها',
    usage: [
      '.تحويل_نبرة مصري أهلاً بكم في المجموعة',
      '.تحويل_نبرة اخبار عاجل، بدء التحديث الجديد',
      '.تحويل_نبرة بنت مساء الخير يا أصدقاء'
    ],
    async run({ sock, jid, m, args, quotedText, reply, react }) {
      const first = String(args?.[0] || '').trim().toLowerCase();
      const tone = TONE_VOICES[first];
      const msgText = tone
        ? (args.slice(1).join(' ').trim() || quotedText || '')
        : (args.join(' ').trim() || quotedText || '');

      if (!msgText) {
        const list = Object.entries(TONE_VOICES)
          .filter(([k]) => !['شعبي', 'مصرية', 'أخبار', 'خليجي', 'اماراتي', 'لبناني', 'فصيح'].includes(k))
          .map(([k, v]) => `│ • \`.تحويل_نبرة ${k} <النص>\` — ${v.label}`)
          .join('\n');
        return reply(
          `╭━━━〔 🎙️ *تحويل النص لصوت بنبرات عربية* 〕━━━╮\n│\n${list}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n` +
          `💡 مثال: \`.تحويل_نبرة فخم مرحباً بكم في عالم الإبداع\``
        );
      }

      const selected = tone || TONE_VOICES.مصري;
      await react('🎙️');
      try {
        const audioBuf = await synthesizeEdgeTTS(msgText, selected.voice);
        if (!audioBuf || audioBuf.length < 500) {
          return reply('❌ تعذر توليد الصوت حالياً، جرب مرة أخرى.');
        }
        await sock.sendMessage(jid, {
          audio: audioBuf,
          mimetype: 'audio/mpeg',
          ptt: true
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ خطأ في توليد الصوت: ${e.message}`);
      }
    }
  },

  // #23 مباريات اليوم بتوقيت مصر
  {
    name: 'مباريات_اليوم',
    aliases: ['ماتشات_اليوم', 'مباريات', 'ماتشات', 'matches'],
    desc: 'عرض جدول وأوقات ونتائج أهم مباريات اليوم بتوقيت مصر',
    usage: ['.مباريات_اليوم'],
    async run({ reply, react }) {
      await react('⚽');
      try {
        const now = new Date();
        const cairoDate = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Africa/Cairo',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).format(now).replace(/-/g, '');

        const sections = [];
        await Promise.all(
          ESPN_LEAGUES.map(async (lg) => {
            try {
              const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${lg.code}/scoreboard?dates=${cairoDate}`;
              const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
              if (!res.ok) return;
              const data = await res.json();
              const events = data?.events || [];
              if (!events.length) return;

              const lines = events.slice(0, 6).map((ev) => {
                const comp = ev.competitions?.[0];
                const home = comp?.competitors?.find(c => c.homeAway === 'home');
                const away = comp?.competitors?.find(c => c.homeAway === 'away');
                const hName = home?.team?.shortDisplayName || home?.team?.displayName || '—';
                const aName = away?.team?.shortDisplayName || away?.team?.displayName || '—';
                const state = ev.status?.type?.state || 'pre';
                const tStr = formatEgyptTime(ev.date);

                if (state === 'in') {
                  return `│ 🔴 *${hName} ${home?.score ?? 0} - ${away?.score ?? 0} ${aName}* (${ev.status?.displayClock || 'مباشر'})`;
                }
                if (state === 'post') {
                  return `│ ✅ *${hName} ${home?.score ?? 0} - ${away?.score ?? 0} ${aName}* (انتهت)`;
                }
                return `│ 🕒 *${hName}* 🆚 *${aName}* — \`${tStr}\``;
              });
              sections.push(`│\n│ *${lg.name}:*\n${lines.join('\n')}`);
            } catch {}
          })
        );

        if (!sections.length) {
          return reply('⚽ لا توجد مباريات مسجلة في الدوريات الكبرى لليوم حالياً.');
        }

        const header = `╭━━━〔 ⚽ *مباريات اليوم — بتوقيت مصر* 〕━━━╮\n`;
        const footer = `\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n💡 _النتائج والأوقات محدّثة مباشرة._`;
        return reply(header + sections.join('\n') + footer);
      } catch (e) {
        return reply(`❌ تعذر جلب جدول المباريات حالياً: ${e.message}`);
      }
    }
  },

  // #24 ترجمة الكلام الموجود داخل أي صورة
  {
    name: 'ترجمة_صورة',
    aliases: ['ترجم_صورة', 'img_translate', 'ocr_ar'],
    desc: 'استخراج وترجمة أي نص داخل صورة إلى العربية (أو لغة تحددها) بالذكاء الاصطناعي',
    usage: ['رد على صورة واكتب: .ترجمة_صورة', 'رد على صورة واكتب: .ترجمة_صورة إنجليزي'],
    async run({ jid, sender, text, getMedia, reply, react }) {
      const media = await getMedia(['imageMessage', 'stickerMessage']).catch(() => null);
      if (!media?.buffer) {
        return reply('🖼️ *ابعت صورة أو اعمل رد عليها* واكتب: *.ترجمة_صورة* لاستخراج وترجمة الكلام اللي جواها فوراً.');
      }

      const targetLang = String(text || '').trim() || 'العربية';
      await react('🌐');

      const res = await queryMultimodalAI(
        sender || jid,
        `اقرأ كل النص الموجود في هذه الصورة بدقة ثم:\n1) اكتب النص الأصلي باختصار (إذا كان واضحاً).\n2) اكتب الترجمة الدقيقة والمرتبة إلى اللغة ${targetLang}.\nإذا لم يوجد أي نص في الصورة فأخبرني بذلك بوضوح.`,
        media,
        { historyOverride: [], saveHistory: false }
      );

      if (res?.error) {
        await react('❌');
        return reply(res.error);
      }
      await react('✅');
      return reply(
        `╭━━━〔 🌐 *ترجمة الصورة → ${targetLang}* 〕━━━╮\n\n${res.text}\n\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // #25 البحث في القرآن الكريم عن أي كلمة أو موضوع
  {
    name: 'اسأل_القرآن',
    aliases: ['بحث_قرآن', 'آيات', 'ايات', 'quran_search'],
    desc: 'البحث في القرآن الكريم عن أي كلمة أو معنى وعرض الآيات بالسورة ورقم الآية',
    usage: ['.اسأل_القرآن الصبر', '.آيات الرزق'],
    async run({ text, reply, react }) {
      const q = String(text || '').trim();
      if (!q) {
        return reply('📖 *اكتب الكلمة أو الموضوع للبحث في القرآن الكريم*\nمثال: `.اسأل_القرآن الصبر` أو `.آيات الرحمة`');
      }

      await react('📖');
      try {
        const url = `https://api.alquran.cloud/v1/search/${encodeURIComponent(q)}/all/quran-simple-clean`;
        const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        const matches = json?.data?.matches || [];
        const total = Number(json?.data?.count || matches.length);

        if (!matches.length) {
          return reply(`📖 لم يتم العثور على آيات تحتوي على الكلمة: "*${q}*"\n💡 جرب كلمة مفردة أو جذر الكلمة (مثل: *صبر*، *رحمة*، *رزق*).`);
        }

        const shown = matches.slice(0, 7).map((m, i) => {
          const sName = m.surah?.name || '';
          const num = m.numberInSurah || '';
          return `│ ${i + 1}. *﴿ ${m.text} ﴾*\n│    ↳ ${sName} — آية ${num}`;
        }).join('\n│\n');

        return reply(
          `╭━━━〔 📖 *نتائج البحث في القرآن: "${q}"* 〕━━━╮\n` +
          `│ 📊 إجمالي النتائج: *${total}* آية\n│\n` +
          `${shown}\n│\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch (e) {
        return reply(`❌ تعذر البحث في القرآن حالياً: ${e.message}`);
      }
    }
  },

  // #26 تصميم صورة باسمك بخط فخم وخلفيات متعددة
  {
    name: 'صورة_باسمك',
    aliases: ['اسمي_نيون', 'اسم_فخم', 'name_art'],
    desc: 'تصميم صورة فخمة باسمك مع خلفيات نيون، ذهبي، أزرق، أحمر، أو أخضر',
    usage: ['.صورة_باسمك أحمد', '.صورة_باسمك ذهبي سارة'],
    async run({ sock, jid, m, args, pushName, reply, react }) {
      const first = String(args?.[0] || '').trim().toLowerCase();
      const theme = NAME_THEMES[first];
      const nameTxt = (theme ? args.slice(1).join(' ') : args.join(' ')).trim() || pushName || 'NO & NO';
      const selected = theme || NAME_THEMES.نيون;
      const safeName = escapeXml(nameTxt.slice(0, 32));
      const fontSize = nameTxt.length > 18 ? 64 : nameTxt.length > 10 ? 84 : 108;

      await react('✨');
      try {
        const svg = `
          <svg width="1080" height="608" viewBox="0 0 1080 608" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="${selected.bg1}"/>
                <stop offset="100%" stop-color="${selected.bg2}"/>
              </linearGradient>
              <linearGradient id="txt" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="${selected.accent1}"/>
                <stop offset="50%" stop-color="${selected.text}"/>
                <stop offset="100%" stop-color="${selected.accent2}"/>
              </linearGradient>
              <radialGradient id="orb1" cx="20%" cy="22%" r="42%">
                <stop offset="0%" stop-color="${selected.accent1}" stop-opacity="0.32"/>
                <stop offset="100%" stop-color="${selected.accent1}" stop-opacity="0"/>
              </radialGradient>
              <radialGradient id="orb2" cx="82%" cy="78%" r="42%">
                <stop offset="0%" stop-color="${selected.accent2}" stop-opacity="0.30"/>
                <stop offset="100%" stop-color="${selected.accent2}" stop-opacity="0"/>
              </radialGradient>
              <filter id="glow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="10" result="blur"/>
                <feMerge>
                  <feMergeNode in="blur"/>
                  <feMergeNode in="SourceGraphic"/>
                </feMerge>
              </filter>
            </defs>
            <rect width="1080" height="608" fill="url(#bg)"/>
            <rect width="1080" height="608" fill="url(#orb1)"/>
            <rect width="1080" height="608" fill="url(#orb2)"/>
            <rect x="44" y="44" width="992" height="520" rx="34" fill="none" stroke="url(#txt)" stroke-width="3" stroke-opacity="0.65"/>
            <rect x="58" y="58" width="964" height="492" rx="26" fill="none" stroke="${selected.accent1}" stroke-width="1" stroke-opacity="0.28"/>
            <text x="540" y="318" text-anchor="middle" dominant-baseline="middle"
                  font-family="DejaVu Sans, Noto Sans Arabic, Arial, sans-serif"
                  font-size="${fontSize}" font-weight="900" fill="url(#txt)" filter="url(#glow)">
              ${safeName}
            </text>
            <line x1="340" y1="408" x2="740" y2="408" stroke="url(#txt)" stroke-width="2.5" stroke-opacity="0.7"/>
            <text x="540" y="462" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif"
                  font-size="22" font-weight="700" letter-spacing="6" fill="${selected.text}" fill-opacity="0.62">
              NO &amp; NO STUDIO
            </text>
          </svg>
        `;

        const imgBuf = await sharp(Buffer.from(svg)).png().toBuffer();
        await sock.sendMessage(jid, {
          image: imgBuf,
          caption:
            `✨ *تصميم باسمك جاهز!*\n` +
            `🎨 *النمط:* ${selected.label}\n` +
            `💡 _جرب أنماط أخرى:_ \`.صورة_باسمك ذهبي ${nameTxt}\` • \`ازرق\` • \`احمر\` • \`اخضر\``
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر تصميم الصورة: ${e.message}`);
      }
    }
  }
];
