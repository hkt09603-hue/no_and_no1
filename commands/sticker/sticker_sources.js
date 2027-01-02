// ══════════════════════════════════════════════════════════════
// 🎁 NO & NO — مصادر حزم الملصقات (Telegram + Web Search)
// 1) .باك_تليجرام <رابط أو اسم الحزمة> (يحتاج TELEGRAM_BOT_TOKEN في Railway)
// 2) .بحث_ستيكر <كلمة>  •  .حزم_جاهزة (مجاني بدون مفاتيح)
// ══════════════════════════════════════════════════════════════

import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import sharp from 'sharp';
import ffmpegStatic from 'ffmpeg-static';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import config from '../../config.js';
import { addStickerExif } from '../../lib/sound_sticker.js';

const BOT_PUBLISHER = `${config.botName} • ${config.developer}`;

const execFileAsync = promisify(execFile);
const FFMPEG_BIN = (ffmpegStatic && fs.existsSync(ffmpegStatic))
  ? ffmpegStatic
  : ((ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path)) ? ffmpegInstaller.path : 'ffmpeg');

function cleanPackTitle(raw, fallback = 'NO & NO') {
  const cleaned = String(raw || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/t\.me\/\S+/gi, '')
    .replace(/@[A-Za-z0-9_]+/g, '')
    .replace(/::|\|\s*$/g, '')
    .replace(/\s*\|\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const base = cleaned || fallback;
  return `${base.slice(0, 28)} • ${config.botName}`.slice(0, 42);
}

async function videoWebmToAnimatedWebp(buf) {
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const tmpIn = path.join(os.tmpdir(), `tg_in_${id}.webm`);
  const tmpOut = path.join(os.tmpdir(), `tg_out_${id}.webp`);
  try {
    fs.writeFileSync(tmpIn, buf);
    await execFileAsync(FFMPEG_BIN, [
      '-y',
      '-i', tmpIn,
      '-vcodec', 'libwebp',
      '-vf', "scale='min(512,iw)':'min(512,ih)':force_original_aspect_ratio=decrease,fps=12,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000",
      '-loop', '0',
      '-ss', '00:00:00',
      '-t', '5',
      '-preset', 'default',
      '-an',
      '-vsync', '0',
      '-q:v', '48',
      tmpOut
    ], { timeout: 25000 });
    if (fs.existsSync(tmpOut)) {
      const out = fs.readFileSync(tmpOut);
      if (out.length > 500 && out.length <= 950 * 1024) return out;
      // إعادة ضغط أخف لو الحجم أكبر من حد واتساب
      await execFileAsync(FFMPEG_BIN, [
        '-y',
        '-i', tmpIn,
        '-vcodec', 'libwebp',
        '-vf', "scale=320:320:force_original_aspect_ratio=decrease,fps=10,pad=320:320:(ow-iw)/2:(oh-ih)/2:color=0x00000000",
        '-loop', '0',
        '-t', '4',
        '-an',
        '-q:v', '32',
        tmpOut
      ], { timeout: 25000 });
      const out2 = fs.readFileSync(tmpOut);
      if (out2.length > 500 && out2.length <= 950 * 1024) return out2;
    }
    return null;
  } catch {
    return null;
  } finally {
    try { fs.rmSync(tmpIn, { force: true }); } catch {}
    try { fs.rmSync(tmpOut, { force: true }); } catch {}
  }
}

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

const CURATED_TG_PACKS = {
  انمي: ['AnimeReactions', 'Anime_Memes_Stickers', 'ChibiAnime'],
  ميمز: ['Memes_Stickers', 'BestMemes', 'MemePack'],
  قطط: ['Cats', 'FunnyCats', 'CuteCats'],
  رياكشنات: ['Reactions', 'EmojiReactions', 'FunnyFaces'],
  اسلامي: ['IslamicStickers', 'RamadanKareem', 'ArabicStickers'],
  العاب: ['Gaming', 'Minecraft', 'Valorant'],
  حيوانات: ['Animals', 'CuteAnimals'],
  حب: ['Love', 'CuteLove']
};

async function searchTelegramPackNames(query) {
  const names = [];
  const q = String(query || '').trim().toLowerCase();

  // 1) حزم تليجرام منتقاة للكلمات الشائعة
  for (const [k, list] of Object.entries(CURATED_TG_PACKS)) {
    if (q.includes(k) || k.includes(q)) {
      for (const n of list) if (!names.includes(n)) names.push(n);
    }
  }

  // 2) بحث ويب عن روابط t.me/addstickers/<name>
  try {
    const searchQ = encodeURIComponent(`site:t.me/addstickers ${query}`);
    const r = await fetch(`https://duckduckgo.com/html/?q=${searchQ}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(9000)
    });
    if (r.ok) {
      const html = await r.text();
      for (const m of html.matchAll(/t\.me\/addstickers\/([A-Za-z0-9_]{3,64})/gi)) {
        const n = m[1];
        if (!names.includes(n)) names.push(n);
        if (names.length >= 10) break;
      }
    }
  } catch {}

  // 3) احتياطي Bing لروابط t.me/addstickers
  if (names.length < 3) {
    try {
      const r = await fetch(`https://www.bing.com/search?q=${encodeURIComponent('site:t.me/addstickers ' + query)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: AbortSignal.timeout(9000)
      });
      if (r.ok) {
        const html = await r.text();
        for (const m of html.matchAll(/t\.me\/addstickers\/([A-Za-z0-9_]{3,64})/gi)) {
          const n = m[1];
          if (!names.includes(n)) names.push(n);
          if (names.length >= 10) break;
        }
      }
    } catch {}
  }

  return names;
}

async function fetchTelegramStickerPack(packName, token, maxCount = 18) {
  const setRes = await fetch(`https://api.telegram.org/bot${token}/getStickerSet?name=${encodeURIComponent(packName)}`, {
    signal: AbortSignal.timeout(12000)
  });
  const setData = await setRes.json();
  if (!setData?.ok || !setData?.result?.stickers?.length) return null;

  const rawList = setData.result.stickers
    .filter(s => !s.is_animated)
    .slice(0, maxCount);
  if (!rawList.length) return null;

  const stickers = [];
  const seenHashes = new Set();
  const brandedTitle = cleanPackTitle(setData.result.title, packName);
  for (const st of rawList) {
    try {
      const fRes = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(st.file_id)}`, {
        signal: AbortSignal.timeout(9000)
      });
      const fData = await fRes.json();
      const fp = fData?.result?.file_path;
      if (!fp) continue;
      const dl = await fetch(`https://api.telegram.org/file/bot${token}/${fp}`, {
        signal: AbortSignal.timeout(15000)
      });
      if (!dl.ok) continue;
      const buf = Buffer.from(await dl.arrayBuffer());
      const rawWebp = st.is_video
        ? await videoWebmToAnimatedWebp(buf)
        : await toStickerWebp(buf);
      if (!rawWebp || rawWebp.length <= 500 || rawWebp.length > 950 * 1024) continue;
      const h = crypto.createHash('sha256').update(rawWebp).digest('hex');
      if (seenHashes.has(h)) continue;
      seenHashes.add(h);
      stickers.push({ data: addStickerExif(rawWebp, brandedTitle, BOT_PUBLISHER), emojis: st.emoji ? [st.emoji] : ['✨'] });
    } catch {}
  }

  if (!stickers.length) return null;
  return { title: setData.result.title || packName, stickers };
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

async function downloadAndBuildPack(urls, limit = 8, packTitle = config.botName) {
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
      const rawWebp = await toStickerWebp(buf);
      if (rawWebp.length > 1000 && rawWebp.length <= 950 * 1024) {
        stickers.push({ data: addStickerExif(rawWebp, packTitle, BOT_PUBLISHER), emojis: ['✨'] });
      }
    } catch {}
  }
  return stickers;
}

export default [
  // 1) .باك_تليجرام <رابط أو اسم الحزمة>
  {
    name: 'باك_تليجرام',
    aliases: ['تلي', 'ستيكر_تلي', 'حزمة_تلي', 'حزمة_تليجرام', 'تلي_باك', 'tlpack'],
    desc: 'سحب أي حزمة ستيكرات من تليجرام (ثابتة أو فيديو WebM متحركة) وتحويلها لحزمة واتساب رسمية بحقوق البوت',
    usage: ['.تلي https://t.me/addstickers/Animals', '.باك_تليجرام Animals'],
    async run({ sock, jid, m, text, reply, react }) {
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
        return reply('💡 ابعت رابط حزمة تليجرام أو اسمها:\nمثال: `.تلي https://t.me/addstickers/Animals`');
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

        // دعم الستيكرات الثابتة (WebP/PNG) والمتحركة الفيديو (WebM)
        const rawList = setData.result.stickers
          .filter(s => !s.is_animated)
          .slice(0, 24);

        if (!rawList.length) {
          return reply('⚠️ هذه الحزمة كلها بصيغة TGS (Lottie). اختر حزمة ستيكرات ثابتة أو فيديو WebM.');
        }

        const stickers = [];
        const seenHashes = new Set();
        const brandedName = cleanPackTitle(setData.result.title, packName);
        for (const st of rawList) {
          try {
            const fRes = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(st.file_id)}`, {
              signal: AbortSignal.timeout(9000)
            });
            const fData = await fRes.json();
            const fp = fData?.result?.file_path;
            if (!fp) continue;
            const dl = await fetch(`https://api.telegram.org/file/bot${token}/${fp}`, {
              signal: AbortSignal.timeout(15000)
            });
            if (!dl.ok) continue;
            const buf = Buffer.from(await dl.arrayBuffer());

            const rawWebp = st.is_video
              ? await videoWebmToAnimatedWebp(buf)
              : await toStickerWebp(buf);

            if (!rawWebp || rawWebp.length <= 500 || rawWebp.length > 950 * 1024) continue;
            // منع تكرار نفس الستيكر (Baileys 7.4 يرفض الحزمة لو فيها ستيكرين متطابقين)
            const h = crypto.createHash('sha256').update(rawWebp).digest('hex');
            if (seenHashes.has(h)) continue;
            seenHashes.add(h);
            // حقن حقوق البوت (EXIF) داخل كل ستيكر منفرد
            stickers.push({ data: addStickerExif(rawWebp, brandedName, BOT_PUBLISHER), emojis: st.emoji ? [st.emoji] : ['✨'] });
          } catch {}
        }

        if (!stickers.length) {
          return reply('❌ تعذر تنزيل أو تحويل أي ستيكرات من الحزمة.');
        }

        // صورة غلاف PNG (نأخذ أول فريم من أول ستيكر)
        const cover = await makeCoverPng(stickers[0].data);

        await sock.sendMessage(jid, {
          stickerPack: {
            name: brandedName,
            publisher: BOT_PUBLISHER,
            description: `حزمة ملصقات رسمية — حقوق: ${config.botName}`,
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

  // 2) .بحث_ستيكر <كلمة> — يبحث أولاً عن حزم تليجرام حقيقية عالية الجودة ثم الويب كاحتياطي
  {
    name: 'بحث_ستيكر',
    aliases: ['ستيكر_ويب', 'pack_search'],
    desc: 'البحث عن حزمة ملصقات حقيقية عالية الجودة (تليجرام أولاً) وتحويلها لحزمة واتساب رسمية بحقوق البوت',
    usage: ['.بحث_ستيكر انمي', '.بحث_ستيكر قطط', '.بحث_ستيكر ميمز'],
    async run({ sock, jid, m, text, reply, react }) {
      const q = String(text || '').trim();
      if (!q) {
        return reply('💡 اكتب كلمة البحث لجلب حزمة ستيكرات حقيقية:\nمثال: `.بحث_ستيكر قطط` أو `.بحث_ستيكر انمي` أو `.بحث_ستيكر ميمز`');
      }

      await react('⏳');
      try {
        const tgToken = process.env.TELEGRAM_BOT_TOKEN;
        // 1) البحث عن حزمة ستيكرات تليجرام حقيقية (جودة ممتازة بدون صور عشوائية)
        if (tgToken) {
          const candidates = await searchTelegramPackNames(q);
          for (const packName of candidates.slice(0, 6)) {
            const pack = await fetchTelegramStickerPack(packName, tgToken, 16).catch(() => null);
            if (pack && pack.stickers.length >= 3) {
              const cover = await makeCoverPng(pack.stickers[0].data);
              await sock.sendMessage(jid, {
                stickerPack: {
                  name: cleanPackTitle(pack.title, q),
                  publisher: `${config.botName} • ${config.developer}`,
                  description: `حزمة ملصقات رسمية — حقوق: ${config.botName}`,
                  cover,
                  stickers: pack.stickers
                }
              }, { quoted: m });
              await react('✅');
              return;
            }
          }
        }

        // 2) احتياطي: بحث صور ملصقات شفاف فقط (بدون صور عادية عشوائية)
        const brandedTitle = cleanPackTitle(q, q);
        const urls = await searchWebStickerUrls(`${q} transparent png sticker`, 14);
        const stickers = await downloadAndBuildPack(urls, 10, brandedTitle);
        if (!stickers.length) {
          return reply(`❌ ملقيتش حزمة ستيكرات كويسة لـ "*${q}*".\n💡 جرب كلمة أخرى أو ابعت رابط حزمة تليجرام مباشرة:\n\`.تلي <رابط الحزمة>\``);
        }

        const seen = new Set();
        const uniqueStickers = stickers.filter(s => {
          const h = crypto.createHash('sha256').update(s.data).digest('hex');
          if (seen.has(h)) return false;
          seen.add(h);
          return true;
        });

        const cover = await makeCoverPng(uniqueStickers[0].data);
        await sock.sendMessage(jid, {
          stickerPack: {
            name: cleanPackTitle(q, q),
            publisher: `${config.botName} • ${config.developer}`,
            description: `حزمة ملصقات رسمية — حقوق: ${config.botName}`,
            cover,
            stickers: uniqueStickers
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
        const packTitle = cleanPackTitle(`حزمة ${key}`, key);
        const urls = await searchWebStickerUrls(PRESET_QUERIES[key], 10);
        const stickers = await downloadAndBuildPack(urls, 8, packTitle);
        if (!stickers.length) {
          return reply('❌ تعذر تجهيز الحزمة حالياً، جرب مرة أخرى.');
        }

        const cover = await makeCoverPng(stickers[0].data);
        await sock.sendMessage(jid, {
          stickerPack: {
            name: packTitle,
            publisher: BOT_PUBLISHER,
            description: `حزمة ملصقات ${key} رسمية — حقوق: ${config.botName}`,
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
