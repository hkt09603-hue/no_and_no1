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
import { queryMultimodalAI } from '../../lib/no_ai_engine.js';

const BOT_NAME_ONLY = 'NO & NO';
const BOT_PUBLISHER = BOT_NAME_ONLY;

const execFileAsync = promisify(execFile);
const FFMPEG_BIN = (ffmpegStatic && fs.existsSync(ffmpegStatic))
  ? ffmpegStatic
  : ((ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path)) ? ffmpegInstaller.path : 'ffmpeg');

function cleanPackTitle() {
  return BOT_NAME_ONLY;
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
    .resize(252, 252, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    })
    .png()
    .toBuffer();
}

// ذاكرة تدوير نتائج البحث لكل جروب/كلمة حتى لا تتكرر نفس الحزمة في كل بحث
const packSearchCursor = new Map();

const CURATED_TG_PACKS = {
  // مصري وأفلام وممثلين
  مصري: ['Egyptianmemes', 'EgyptianMovies', 'MohamedSaad', 'MohamedHenedy', 'Mekky', 'AdelEmam', 'Ramezgalal', 'Tamerhosny', 'Egyptian'],
  مصرية: ['Egyptianmemes', 'EgyptianMovies', 'MohamedSaad', 'MohamedHenedy', 'Mekky', 'AdelEmam'],
  egypt: ['Egyptianmemes', 'EgyptianMovies', 'MohamedSaad', 'MohamedHenedy', 'Mekky', 'AdelEmam'],
  egyptian: ['Egyptianmemes', 'EgyptianMovies', 'MohamedSaad', 'MohamedHenedy', 'Mekky', 'AdelEmam'],
  افلام: ['EgyptianMovies', 'MohamedSaad', 'MohamedHenedy', 'Mekky', 'AdelEmam', 'Elkebeer'],
  هنيدي: ['MohamedHenedy', 'EgyptianMovies'],
  اللمبي: ['MohamedSaad', 'EgyptianMovies'],
  عادل_امام: ['AdelEmam', 'EgyptianMovies'],
  مكي: ['Mekky', 'Elkebeer'],
  رامز: ['Ramezgalal'],
  تامر: ['Tamerhosny'],
  // ميمز وضحك وكوميكس
  ميمز: ['funnyarabic', 'Egyptianmemes', 'Arabicquotes', 'ClassicMemes', 'ArabicMemes', 'arabmemes', 'memefaces', 'Trollface', 'StickerMemes'],
  memes: ['ClassicMemes', 'Egyptianmemes', 'ArabicMemes', 'memefaces', 'Trollface', 'StickerMemes'],
  ضحك: ['funnyarabic', 'Egyptianmemes', 'ClassicMemes', 'Trollface', 'ArabReactions'],
  كوميدي: ['Egyptianmemes', 'MohamedSaad', 'MohamedHenedy', 'funnyarabic', 'Mekky'],
  كوميكس: ['funnyarabic', 'Egyptianmemes', 'Arabicquotes', 'ArabicMemes'],
  // رياكشنات
  رياكشن: ['ArabReactions', 'reactionspack', 'Reactionpack', 'FunnyReactions', 'ArabicReactions', 'AnimeReactions', 'Catreactions'],
  رياكشنات: ['ArabReactions', 'reactionspack', 'Reactionpack', 'FunnyReactions', 'ArabicReactions', 'AnimeReactions', 'Catreactions'],
  reactions: ['ArabReactions', 'reactionspack', 'Reactionpack', 'FunnyReactions', 'AnimeReactions'],
  // عربي وإسلامي ورمضان
  عربي: ['funnyarabic', 'Arabicquotes', 'ARABIC_stickers', 'ArabReactions', 'ArabicMemes', 'Iraqmemes', 'Gulfmemes', 'SaudiMemes', 'ArabicText'],
  arabic: ['funnyarabic', 'Arabicquotes', 'ARABIC_stickers', 'ArabReactions', 'ArabicMemes', 'ArabicText'],
  اسلامي: ['azkar', 'Islamstickers', 'Islamicstickers', 'RamadanMemes'],
  اذكار: ['azkar', 'Islamstickers', 'Islamicstickers'],
  رمضان: ['RamadanMemes', 'Islamstickers', 'azkar'],
  // كورة وكرتون
  كورة: ['Zamalek', 'MohamedSalah'],
  صلاح: ['MohamedSalah'],
  زمالك: ['Zamalek'],
  كرتون: ['tomjerry'],
  // رعب وأشباح
  رعب: ['SCARYSTICKERS', 'HorrorPack', 'CreepyStickers', 'HalloweenStickers', 'HorrorStickers'],
  horror: ['SCARYSTICKERS', 'HorrorPack', 'CreepyStickers', 'HalloweenStickers', 'HorrorStickers'],
  اشباح: ['CreepyStickers', 'HalloweenStickers', 'SCARYSTICKERS', 'HorrorPack'],
  // أنمي
  انمي: ['AttackOnTitanStickers', 'DemonSlayer', 'AnimeReactions', 'NarutoStickers', 'Jujutsukaisen', 'OnePieceStickers', 'DragonBall', 'Anime'],
  anime: ['AttackOnTitanStickers', 'DemonSlayer', 'AnimeReactions', 'NarutoStickers', 'Jujutsukaisen', 'OnePieceStickers', 'DragonBall', 'Anime'],
  // قطط وحيوانات
  قطط: ['Catreactions', 'catmemes', 'cryingcat', 'AngryCats', 'CuteCats'],
  cats: ['Catreactions', 'catmemes', 'cryingcat', 'AngryCats', 'CuteCats'],
  حيوانات: ['Animals', 'DogMemes', 'catmemes', 'Cheems', 'Catreactions'],
  animals: ['Animals', 'DogMemes', 'catmemes', 'Cheems']
};

async function translateToEnglishShort(query) {
  const txt = String(query || '').trim();
  if (!/[\u0600-\u06FF]/.test(txt)) return txt;
  try {
    const res = await queryMultimodalAI(
      'sticker_search',
      `Translate this sticker pack search keyword into 1-2 short English words only (no quotes, no explanation): "${txt}"`,
      null,
      { historyOverride: [], saveHistory: false }
    );
    const out = String(res?.text || '').trim().replace(/[^A-Za-z0-9\s]/g, '').trim();
    if (out && out.length >= 2) return out;
  } catch {}
  return txt;
}

async function searchTelegramPackNames(query) {
  const names = [];
  const q = String(query || '').trim().toLowerCase();

  // 1) حزم تليجرام حقيقية تم التحقق منها
  for (const [k, list] of Object.entries(CURATED_TG_PACKS)) {
    if (q.includes(k) || k.includes(q)) {
      for (const n of list) if (!names.includes(n)) names.push(n);
    }
  }

  // 2) ترجمة البحث العربي لإنجليزي لضمان نتائج دقيقة من تليجرام
  const enQ = await translateToEnglishShort(query);

  // 3) بحث DuckDuckGo عن روابط t.me/addstickers/<name>
  for (const term of [...new Set([enQ, query])]) {
    if (names.length >= 8) break;
    try {
      const searchQ = encodeURIComponent(`site:t.me/addstickers ${term}`);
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
  // 1) .باك_تليجرام <رابط أو اسم الحزمة> [العدد]
  {
    name: 'باك_تليجرام',
    aliases: ['تلي', 'ستيكر_تلي', 'حزمة_تلي', 'حزمة_تليجرام', 'تلي_باك', 'tlpack'],
    desc: 'سحب أي حزمة ستيكرات من تليجرام كاملة وتقسيمها تلقائياً على أكثر من حزمة (60 ستيكر لكل حزمة) بحقوق NO & NO فقط',
    usage: ['.تلي https://t.me/addstickers/tonna_by_TgEmojiBot', '.تلي Animals 40'],
    async run({ sock, jid, m, args, text, reply, react }) {
      const token = process.env.TELEGRAM_BOT_TOKEN;
      if (!token) {
        return reply('🔑 يلزم إضافة `TELEGRAM_BOT_TOKEN` في Railway لتفعيل سحب حزم تليجرام.');
      }

      const rawLimit = parseInt(args?.[1], 10);
      const userLimit = (!Number.isNaN(rawLimit) && rawLimit >= 1) ? Math.min(180, rawLimit) : 180;
      const packName = parseTelegramPackName(args?.[0] || text);
      if (!packName) {
        return reply('💡 ابعت رابط حزمة تليجرام أو اسمها:\nمثال: `.تلي https://t.me/addstickers/Animals`\n(لو أكتر من 60 ستيكر هيتبعت تلقائياً على مرتين أو أكثر)');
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
          .filter(s => !s.is_animated)
          .slice(0, userLimit);

        if (!rawList.length) {
          return reply('⚠️ هذه الحزمة كلها بصيغة TGS (Lottie). اختر حزمة ستيكرات ثابتة أو فيديو WebM.');
        }

        const expectedChunks = Math.ceil(rawList.length / 60);
        if (expectedChunks > 1) {
          await reply(`⏳ *تم العثور على ${rawList.length} ستيكر!* سيتم تقسيمها وإرسالها تلقائياً على *${expectedChunks}* حزم...`);
        }

        const stickers = [];
        const seenHashes = new Set();

        // تحميل وتحويل على دفعات متوازية (4 في نفس الوقت) لسرعة أعلى
        const BATCH = 4;
        for (let i = 0; i < rawList.length; i += BATCH) {
          const slice = rawList.slice(i, i + BATCH);
          const results = await Promise.all(slice.map(async (st) => {
            try {
              const fRes = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(st.file_id)}`, {
                signal: AbortSignal.timeout(9000)
              });
              const fData = await fRes.json();
              const fp = fData?.result?.file_path;
              if (!fp) return null;
              const dl = await fetch(`https://api.telegram.org/file/bot${token}/${fp}`, {
                signal: AbortSignal.timeout(15000)
              });
              if (!dl.ok) return null;
              const buf = Buffer.from(await dl.arrayBuffer());
              const rawWebp = st.is_video
                ? await videoWebmToAnimatedWebp(buf)
                : await toStickerWebp(buf);
              if (!rawWebp || rawWebp.length <= 500 || rawWebp.length > 950 * 1024) return null;
              return { rawWebp, emoji: st.emoji ? [st.emoji] : ['✨'] };
            } catch {
              return null;
            }
          }));

          for (const item of results) {
            if (!item) continue;
            const h = crypto.createHash('sha256').update(item.rawWebp).digest('hex');
            if (seenHashes.has(h)) continue;
            seenHashes.add(h);
            stickers.push({
              data: addStickerExif(item.rawWebp, BOT_NAME_ONLY, ''),
              emojis: item.emoji
            });
          }
        }

        if (!stickers.length) {
          return reply('❌ تعذر تنزيل أو تحويل أي ستيكرات من الحزمة.');
        }

        // تقسيم تلقائي بحد واتساب الأقصى (60 ستيكر لكل حزمة)
        const CHUNK_SIZE = 60;
        const chunks = [];
        for (let i = 0; i < stickers.length; i += CHUNK_SIZE) {
          chunks.push(stickers.slice(i, i + CHUNK_SIZE));
        }

        for (let idx = 0; idx < chunks.length; idx++) {
          const part = chunks[idx];
          const cover = await makeCoverPng(part[0].data);
          await sock.sendMessage(jid, {
            stickerPack: {
              name: BOT_NAME_ONLY,
              publisher: BOT_PUBLISHER,
              description: `© ${BOT_NAME_ONLY}`,
              cover,
              stickers: part
            }
          }, { quoted: m });
          if (idx + 1 < chunks.length) {
            await new Promise(r => setTimeout(r, 800));
          }
        }

        if (chunks.length > 1) {
          await reply(`✅ تم إرسال الحزمة كاملة (*${stickers.length}* ستيكر) على *${chunks.length}* أجزاء بحقوق *${BOT_NAME_ONLY}*!`);
        }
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
          if (candidates.length) {
            const cKey = `${jid}:${q.toLowerCase()}`;
            const startIdx = (packSearchCursor.get(cKey) || 0) % candidates.length;
            const rotated = [...candidates.slice(startIdx), ...candidates.slice(0, startIdx)];
            for (let i = 0; i < Math.min(rotated.length, 6); i++) {
              const packName = rotated[i];
              const pack = await fetchTelegramStickerPack(packName, tgToken, 20).catch(() => null);
              if (pack && pack.stickers.length >= 3) {
                packSearchCursor.set(cKey, (startIdx + i + 1) % candidates.length);
                const brandedTitle = cleanPackTitle(q, q);
                const stampedStickers = pack.stickers.map(s => ({
                  ...s,
                  data: addStickerExif(s.data, BOT_NAME_ONLY, '')
                }));
                const cover = await makeCoverPng(stampedStickers[0].data);
                await sock.sendMessage(jid, {
                  stickerPack: {
                    name: brandedTitle,
                    publisher: BOT_PUBLISHER,
                    description: `© ${BOT_NAME_ONLY}`,
                    cover,
                    stickers: stampedStickers
                  }
                }, { quoted: m });
                await react('✅');
                return;
              }
            }
          }
        }

        // لا نرجع صور Bing عشوائية غير مرتبطة — نطلب كلمة أوضح أو رابط تليجرام
        return reply(
          `❌ ملقيتش حزمة ستيكرات تليجرام مناسبة لـ "*${q}*".\n\n` +
          `💡 *جرب كلمات جاهزة:* \`رعب\` • \`انمي\` • \`قطط\` • \`حيوانات\` • \`رياكشنات\` • \`عربي\`\n` +
          `✈️ أو ابعت رابط أي حزمة تليجرام مباشرة:\n` +
          `\`.تلي https://t.me/addstickers/اسم_الحزمة\``
        );
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر تجهيز الحزمة: ${e.message}`);
      }
    }
  },

  // 3) .حزم_جاهزة [القسم] — مربوطة بحزم تليجرام الحقيقية بحقوق NO & NO فقط
  {
    name: 'حزم_جاهزة',
    aliases: ['باكات_جاهزة', 'ready_packs'],
    desc: 'تثبيت حزم ملصقات حقيقية جاهزة من تليجرام بحقوق NO & NO فقط',
    usage: ['.حزم_جاهزة', '.حزم_جاهزة رعب', '.حزم_جاهزة انمي'],
    async run({ sock, jid, m, text, reply, react }) {
      const key = String(text || '').trim().toLowerCase();
      const availKeys = ['مصري', 'ميمز', 'رياكشنات', 'افلام', 'عربي', 'اسلامي', 'كورة', 'كرتون', 'انمي', 'رعب', 'قطط', 'حيوانات'];
      if (!CURATED_TG_PACKS[key]) {
        const list = availKeys.map(k => `│ • \`.حزم_جاهزة ${k}\``).join('\n');
        return reply(
          `╭━━━〔 🎁 *حزم الملصقات الجاهزة (${BOT_NAME_ONLY})* 〕━━━╮\n│\n${list}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n` +
          `💡 أو ابحث عن أي موضوع (تتغير الحزمة مع كل بحث): \`.بحث_ستيكر <الكلمة>\`\n` +
          `✈️ أو من تليجرام حتى 60 ستيكر: \`.تلي <الرابط> [العدد]\`\n` +
          `🔏 لتحويل حقوق أي ستيكر لـ ${BOT_NAME_ONLY}: \`.حقوق_البوت\``
        );
      }

      const tgToken = process.env.TELEGRAM_BOT_TOKEN;
      await react('🎁');
      try {
        if (tgToken) {
          const packs = CURATED_TG_PACKS[key];
          const cKey = `preset:${jid}:${key}`;
          const idx = (packSearchCursor.get(cKey) || 0) % packs.length;
          packSearchCursor.set(cKey, (idx + 1) % packs.length);
          const pack = await fetchTelegramStickerPack(packs[idx], tgToken, 24).catch(() => null);
          if (pack && pack.stickers.length) {
            const brandedTitle = cleanPackTitle(key, key);
            const stamped = pack.stickers.map(s => ({ ...s, data: addStickerExif(s.data, BOT_NAME_ONLY, '') }));
            const cover = await makeCoverPng(stamped[0].data);
            await sock.sendMessage(jid, {
              stickerPack: {
                name: brandedTitle,
                publisher: BOT_PUBLISHER,
                description: `© ${BOT_NAME_ONLY}`,
                cover,
                stickers: stamped
              }
            }, { quoted: m });
            await react('✅');
            return;
          }
        }
        return reply('❌ تعذر جلب الحزمة الجاهزة حالياً، جرب مرة أخرى.');
      } catch (e) {
        await react('❌');
        return reply(`❌ خطأ في تجهيز الحزمة: ${e.message}`);
      }
    }
  },

  // 4) .حقوق_البوت — إزالة أي حقوق قديمة من أي ستيكر ووضع حقوق NO & NO فقط
  {
    name: 'حقوق_البوت',
    aliases: ['تغيير_حقوق', 'ختم_ستيكر', 'تعديل_حقوق'],
    desc: 'إزالة الحقوق القديمة من أي ستيكر (ثابت أو متحرك) وإعادة إرساله بحقوق NO & NO فقط',
    usage: ['رد على أي ستيكر واكتب: .حقوق_البوت', '.حقوق_البوت اسم الحزمة'],
    async run({ sock, jid, m, text, getMedia, reply, react }) {
      const media = await getMedia(['stickerMessage', 'imageMessage']).catch(() => null);
      if (!media?.buffer) {
        return reply(`🔏 *رد على أي ستيكر (أو صورة)* واكتب: \`.حقوق_البوت\` لإزالة حقوقه القديمة ووضع حقوق *${BOT_NAME_ONLY}* فقط!`);
      }
      await react('🔏');
      try {
        const packName = cleanPackTitle(text || '', BOT_NAME_ONLY);
        const rawWebp = media.type === 'stickerMessage'
          ? media.buffer
          : await toStickerWebp(media.buffer);
        const stamped = addStickerExif(rawWebp, packName, BOT_PUBLISHER);
        await sock.sendMessage(jid, { sticker: stamped }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر تغيير حقوق الستيكر: ${e.message}`);
      }
    }
  }
];
