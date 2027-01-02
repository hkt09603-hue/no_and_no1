// ══════════════════════════════════════════════════════════════
// 🎁 NO & NO — مصادر حزم الملصقات (Telegram + Web Search)
// 1) .باك_تليجرام <رابط أو اسم الحزمة> (يحتاج TELEGRAM_BOT_TOKEN في Railway)
// 2) .بحث_ستيكر <كلمة>  •  .حزم_جاهزة (مجاني بدون مفاتيح)
// ══════════════════════════════════════════════════════════════

import sharp from 'sharp';
import config from '../../config.js';

const PRESET_QUERIES = {
  انمي: 'anime chibi reaction sticker transparent png',
  ميمز: 'funny meme face sticker transparent png',
  قطط: 'cute funny cat sticker transparent png',
  رياكشنات: 'whatsapp reaction emoji sticker transparent png',
  اسلامي: 'islamic calligraphy arabic sticker png',
  العاب: 'gaming neon sticker transparent png'
};

function parseTelegramPackName(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/(?:addstickers|addemoji)\/([A-Za-z0-9_]+)/i);
  if (m) return m[1];
  return s.replace(/^@/, '').replace(/[^A-Za-z0-9_]/g, '');
}

async function toStickerWebp(buf) {
  return sharp(buf)
    .resize(512, 512, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    })
    .webp({ quality: 88, alphaQuality: 100 })
    .toBuffer();
}

async function makeCoverPng(webpBuf) {
  return sharp(webpBuf)
    .resize(96, 96, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    })
    .png()
    .toBuffer();
}

async function searchWebStickerUrls(query, max = 14) {
  const urls = [];

  // 1) Bing Images (الأغنى لملصقات PNG/WebP الشفافة الجاهزة)
  try {
    const bUrl = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=1&count=${max * 2}&adlt=moderate`;
    const r = await fetch(bUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
      },
      signal: AbortSignal.timeout(10000)
    });
    if (r.ok) {
      const html = await r.text();
      const murls = [...html.matchAll(/murl&quot;:&quot;(https?:[^&]+?)&quot;/g)].map(m => m[1].replace(/\\u0026/g, '&'));
      const turls = [...html.matchAll(/turl&quot;:&quot;(https?:[^&]+?)&quot;/g)].map(m => m[1].replace(/\\u0026/g, '&'));
      for (const u of [...murls, ...turls]) {
        if (!urls.includes(u)) urls.push(u);
        if (urls.length >= max * 3) break;
      }
    }
  } catch {}

  // 2) Tenor v1 (احتياطي إضافي)
  if (urls.length < 6) {
    try {
      const tUrl = `https://g.tenor.com/v1/search?q=${encodeURIComponent(query)}&key=LIVDSRZULELA&limit=${max}&media_filter=minimal`;
      const r = await fetch(tUrl, { signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const j = await r.json();
        for (const item of (j?.results || [])) {
          const u = item?.media?.[0]?.tinygif?.url || item?.media?.[0]?.nanogif?.url;
          if (u && !urls.includes(u)) urls.push(u);
        }
      }
    } catch {}
  }

  return urls.slice(0, max * 3);
}

async function downloadAndBuildPack(urls, limit = 8) {
  const stickers = [];
  for (const u of urls) {
    if (stickers.length >= limit) break;
    try {
      const r = await fetch(u, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(9000)
      });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 1500 || buf.length > 4 * 1024 * 1024) continue;
      const webp = await toStickerWebp(buf);
      if (webp.length > 1000 && webp.length <= 950 * 1024) {
        stickers.push({ data: webp, emojis: ['✨'] });
      }
    } catch {}
  }
  return stickers;
}

export default [
  // 1) .باك_تليجرام <رابط أو اسم الحزمة>
  {
    name: 'باك_تليجرام',
    aliases: ['حزمة_تليجرام', 'تلي_باك', 'tlpack'],
    desc: 'سحب أي حزمة ستيكرات من تليجرام وتحويلها لحزمة واتساب رسمية قابلة للتثبيت بضغطة واحدة',
    usage: ['.باك_تليجرام https://t.me/addstickers/Animals', '.تلي_باك Animals'],
    async run({ sock, jid, m, text, pushName, reply, react }) {
      const token = process.env.TELEGRAM_BOT_TOKEN;
      if (!token) {
        return reply(
          '🔑 *يلزم إضافة `TELEGRAM_BOT_TOKEN` في Railway لتفعيل سحب حزم تليجرام:*\n\n' +
          '1. افتح `@BotFather` على تليجرام\n' +
          '2. اكتب `/newbot` وأنشئ بوت مجاني في 30 ثانية\n' +
          '3. انسخ الـ Token وضيفه في Railway باسم: `TELEGRAM_BOT_TOKEN`\n\n' +
          '💡 *حالياً يمكنك استخدام المصدر المجاني المباشر بدون مفاتيح:*\n' +
          '`.بحث_ستيكر انمي` أو `.حزم_جاهزة`'
        );
      }

      const packName = parseTelegramPackName(text);
      if (!packName) {
        return reply('💡 ابعت رابط حزمة تليجرام أو اسمها:\nمثال: `.باك_تليجرام https://t.me/addstickers/Animals`');
      }

      await react('⏳');
      try {
        const setRes = await fetch(`https://api.telegram.org/bot${token}/getStickerSet?name=${encodeURIComponent(packName)}`, {
          signal: AbortSignal.timeout(12000)
        });
        const setData = await setRes.json();
        if (!setData?.ok || !setData?.result?.stickers?.length) {
          return reply(`❌ تعذر العثور على حزمة تليجرام باسم: *${packName}*`);
        }

        const rawList = setData.result.stickers
          .filter(s => !s.is_animated && !s.is_video) // الثابتة تتحوّل فوراً بدقة 100%
          .slice(0, 20);

        if (!rawList.length) {
          return reply('⚠️ هذه الحزمة كلها متحركة بصيغة TGS/WEBM. اختر حزمة ستيكرات ثابتة (WebP/PNG).');
        }

        const stickers = [];
        for (const st of rawList) {
          try {
            const fRes = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(st.file_id)}`, {
              signal: AbortSignal.timeout(9000)
            });
            const fData = await fRes.json();
            const fp = fData?.result?.file_path;
            if (!fp) continue;
            const dl = await fetch(`https://api.telegram.org/file/bot${token}/${fp}`, {
              signal: AbortSignal.timeout(12000)
            });
            if (!dl.ok) continue;
            const buf = Buffer.from(await dl.arrayBuffer());
            const webp = await toStickerWebp(buf);
            if (webp.length > 500 && webp.length <= 950 * 1024) {
              stickers.push({ data: webp, emojis: st.emoji ? [st.emoji] : ['✨'] });
            }
          } catch {}
        }

        if (!stickers.length) {
          return reply('❌ تعذر تنزيل أي ستيكرات من الحزمة.');
        }

        const cover = await makeCoverPng(stickers[0].data);
        await sock.sendMessage(jid, {
          stickerPack: {
            name: String(setData.result.title || packName).slice(0, 40),
            publisher: pushName || config.botName,
            description: `مسحوبة من تليجرام عبر ${config.botName}`,
            cover,
            stickers
          }
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ خطأ أثناء سحب حزمة تليجرام: ${e.message}`);
      }
    }
  },

  // 2) .بحث_ستيكر <كلمة> — يبحث في الويب ويبعت حزمة ستيكرات واتساب رسمية جاهزة للتثبيت
  {
    name: 'بحث_ستيكر',
    aliases: ['ستيكر_ويب', 'pack_search'],
    desc: 'البحث عن ملصقات من الويب وتحويلها تلقائياً إلى حزمة واتساب رسمية جاهزة للتثبيت',
    usage: ['.بحث_ستيكر انمي', '.بحث_ستيكر قطط مضحكة'],
    async run({ sock, jid, m, text, pushName, reply, react }) {
      const q = String(text || '').trim();
      if (!q) {
        return reply('💡 اكتب كلمة البحث لعمل حزمة ستيكرات:\nمثال: `.بحث_ستيكر قطط` أو `.بحث_ستيكر انمي`');
      }

      await react('⏳');
      try {
        const urls = await searchWebStickerUrls(q, 10);
        if (!urls.length) {
          return reply(`❌ لم يتم العثور على ستيكرات مناسبة لـ "*${q}*". جرب كلمة أخرى.`);
        }

        const stickers = await downloadAndBuildPack(urls, 8);
        if (!stickers.length) {
          return reply(`❌ تعذر تجهيز ستيكرات صالحة لـ "*${q}*". جرب كلمة أخرى.`);
        }

        const cover = await makeCoverPng(stickers[0].data);
        await sock.sendMessage(jid, {
          stickerPack: {
            name: `ستيكرات ${q}`.slice(0, 40),
            publisher: pushName || config.botName,
            description: `حزمة ملصقات جاهزة من ${config.botName}`,
            cover,
            stickers
          }
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر تجهيز الحزمة: ${e.message}`);
      }
    }
  },

  // 3) .حزم_جاهزة [القسم] — حزم جاهزة سريعة بضغطة واحدة
  {
    name: 'حزم_جاهزة',
    aliases: ['باكات_جاهزة', 'ready_packs'],
    desc: 'عرض أو تثبيت حزم ملصقات جاهزة (انمي، ميمز، قطط، رياكشنات، اسلامي، العاب)',
    usage: ['.حزم_جاهزة', '.حزم_جاهزة انمي', '.حزم_جاهزة ميمز'],
    async run({ sock, jid, m, text, pushName, reply, react }) {
      const key = String(text || '').trim().toLowerCase();
      if (!PRESET_QUERIES[key]) {
        const list = Object.keys(PRESET_QUERIES)
          .map(k => `│ • \`.حزم_جاهزة ${k}\``)
          .join('\n');
        return reply(
          `╭━━━〔 🎁 *حزم الملصقات الجاهزة* 〕━━━╮\n│\n${list}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n` +
          `💡 أو ابحث عن أي موضوع: \`.بحث_ستيكر <الكلمة>\`\n` +
          `✈️ أو من تليجرام: \`.باك_تليجرام <الرابط>\``
        );
      }

      await react('🎁');
      try {
        const urls = await searchWebStickerUrls(PRESET_QUERIES[key], 10);
        const stickers = await downloadAndBuildPack(urls, 8);
        if (!stickers.length) {
          return reply('❌ تعذر تجهيز الحزمة حالياً، جرب مرة أخرى.');
        }

        const cover = await makeCoverPng(stickers[0].data);
        await sock.sendMessage(jid, {
          stickerPack: {
            name: `حزمة ${key} • ${config.botName}`.slice(0, 40),
            publisher: pushName || config.botName,
            description: `حزمة ملصقات ${key} رسمية من ${config.botName}`,
            cover,
            stickers
          }
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ خطأ في تجهيز الحزمة: ${e.message}`);
      }
    }
  }
];
