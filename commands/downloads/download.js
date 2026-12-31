import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { createRequire } from 'module';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import config from '../../config.js';
import { getBuffer, isUrl, money } from '../../lib/utils.js';

const require = createRequire(import.meta.url);
let ffmpegStaticPath = null;
try { ffmpegStaticPath = require('ffmpeg-static'); } catch {}
const FFMPEG_BIN = (ffmpegStaticPath && fs.existsSync(ffmpegStaticPath) ? ffmpegStaticPath : null) || ffmpegInstaller?.path || 'ffmpeg';

const TMP = path.join(os.tmpdir(), 'no-and-no-bot');
fs.mkdirSync(TMP, { recursive: true });

// دعم Windows (yt-dlp.exe) و Linux (yt-dlp) تلقائياً
const IS_WIN = process.platform === 'win32';
const BIN = () => {
  if (IS_WIN && fs.existsSync('./yt-dlp.exe')) return './yt-dlp.exe';
  if (!IS_WIN && fs.existsSync('./yt-dlp')) return './yt-dlp';
  return IS_WIN ? (config.ytdlp || 'yt-dlp.exe') : 'yt-dlp';
};
const MAX = 95 * 1024 * 1024;
const COOKIES_PATH = path.join(process.cwd(), 'cookies.txt');

function ensureCookies() {
  if (process.env.YOUTUBE_COOKIES && (!fs.existsSync(COOKIES_PATH) || fs.statSync(COOKIES_PATH).size < 10)) {
    try {
      fs.writeFileSync(COOKIES_PATH, process.env.YOUTUBE_COOKIES.trim(), 'utf8');
      console.log('✅ تم تفعيل ملف cookies.txt من متغير البيئة YOUTUBE_COOKIES بنجاح');
    } catch (e) {
      console.error('❌ خطأ في كتابة ملف الكوكيز:', e.message);
    }
  }
  return fs.existsSync(COOKIES_PATH) && fs.statSync(COOKIES_PATH).size > 10 ? COOKIES_PATH : null;
}

export function ytdlp(args, timeout = 300000) {
  const cookieFile = ensureCookies();
  const baseArgs = ['--no-check-certificates', '--geo-bypass'];
  if (FFMPEG_BIN && FFMPEG_BIN !== 'ffmpeg' && fs.existsSync(FFMPEG_BIN)) {
    baseArgs.push('--ffmpeg-location', FFMPEG_BIN);
  }
  if (cookieFile) {
    baseArgs.push('--cookies', cookieFile);
  }
  const finalArgs = [...baseArgs, ...args];
  return new Promise((res, rej) => {
    execFile(BIN(), finalArgs, { timeout, maxBuffer: 50 * 1024 * 1024, windowsHide: true }, (err, out, errout) => {
      if (!err) return res(out);
      if (err.code === 'ENOENT') return rej(new Error('أداة yt-dlp غير مثبتة في النظام.'));
      const msg = String(errout || err.message).split('\n').filter(Boolean).slice(-1)[0]?.slice(0, 300) || err.message;
      rej(new Error(msg));
    });
  });
}

// ═══════════════════════════════════════════════════
// 🎵 محرك SoundCloud المباشر (يدعم الأغاني العربية كاملة بدون حظر)
// ═══════════════════════════════════════════════════
let cachedScClientId = null;
let cachedScAt = 0;
async function getSoundCloudClientId() {
  if (cachedScClientId && Date.now() - cachedScAt < 3600000) return cachedScClientId;
  const html = await (await fetch('https://soundcloud.com', { signal: AbortSignal.timeout(10000) })).text();
  const scripts = [...html.matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g)].map(m => m[0]);
  for (const s of scripts.slice(-6).reverse()) {
    try {
      const js = await (await fetch(s, { signal: AbortSignal.timeout(8000) })).text();
      const m = js.match(/client_id:"([a-zA-Z0-9]{20,40})"/);
      if (m) {
        cachedScClientId = m[1];
        cachedScAt = Date.now();
        return cachedScClientId;
      }
    } catch {}
  }
  return null;
}

function normSearchText(s = '') {
  return String(s).toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}

function scoreTrackMatch(query, title = '', author = '', durationSec = 180) {
  const nq = normSearchText(query);
  const nt = normSearchText(`${title} ${author}`);
  const qWords = nq.split(' ').filter(w => w.length >= 2);
  if (!qWords.length) return 0;

  let matched = 0;
  for (const w of qWords) {
    if (nt.includes(w)) matched++;
  }
  let score = matched / qWords.length;
  if (nt.includes(nq)) score += 0.5;

  const penalties = ['cover', 'remix', 'ريمكس', '8d', 'slowed', 'بطيء', 'karaoke', 'كاريوكي', 'reaction', 'رد فعل', 'تحدي', 'حالات واتس', 'ستوري', 'shorts', 'مقلب', 'تيك توك'];
  for (const p of penalties) {
    if (nt.includes(p) && !nq.includes(p)) score -= 0.45;
  }
  if (durationSec > 0 && durationSec < 45) score -= 0.5;
  if (durationSec > 1200 && !nq.includes('حفل') && !nq.includes('كوكتيل') && !nq.includes('مهرجان')) score -= 0.25;
  return score;
}

async function getAudioDurationSec(filePath) {
  const runProbe = (bin) => new Promise((resolve) => {
    execFile(bin, ['-i', filePath], { timeout: 10000, windowsHide: true }, (_err, _out, stderr) => {
      const m = String(stderr || '').match(/Duration:\s*(\d+):(\d+):(\d+)/);
      if (m) return resolve(parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10));
      resolve(0);
    });
  });
  return await runProbe(FFMPEG_BIN);
}

function isValidMp3File(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return false;
    const st = fs.statSync(filePath);
    if (st.size < 8000) return false;
    const fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(16);
    fs.readSync(fd, hdr, 0, 16, 0);
    fs.closeSync(fd);
    const asText = hdr.toString('utf8').toLowerCase();
    if (asText.includes('<!doc') || asText.includes('<html') || asText.includes('{')) return false;
    const hasId3 = hdr[0] === 0x49 && hdr[1] === 0x44 && hdr[2] === 0x33; // "ID3"
    const hasSync = hdr[0] === 0xFF && (hdr[1] & 0xE0) === 0xE0;
    return hasId3 || hasSync;
  } catch {
    return false;
  }
}

async function ensureCleanMp3(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('ملف الصوت غير موجود');
  }
  const outMp3 = filePath.replace(/\.[^.]+$/, '') + '_clean.mp3';

  const runConv = (bin) => new Promise((resolve, reject) => {
    execFile(bin, [
      '-y',
      '-fflags', '+genpts+discardcorrupt',
      '-err_detect', 'ignore_err',
      '-i', filePath,
      '-vn', '-map_metadata', '-1',
      '-ar', '44100', '-ac', '2',
      '-c:a', 'libmp3lame', '-b:a', '128k',
      '-id3v2_version', '3',
      '-f', 'mp3',
      outMp3
    ], { timeout: 120000, windowsHide: true }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });

  try {
    await runConv(FFMPEG_BIN);
  } catch {
    if (FFMPEG_BIN !== 'ffmpeg') {
      await runConv('ffmpeg').catch(() => {});
    }
  }

  if (isValidMp3File(outMp3)) {
    try { fs.unlinkSync(filePath); } catch {}
    return outMp3;
  }
  try { if (fs.existsSync(outMp3)) fs.unlinkSync(outMp3); } catch {}

  // لو الملف الأصلي نفسه MP3 صالح، استخدمه بدل الفشل
  if (isValidMp3File(filePath)) {
    const renamed = filePath.toLowerCase().endsWith('.mp3') ? filePath : filePath.replace(/\.[^.]+$/, '') + '.mp3';
    if (renamed !== filePath) {
      try { fs.renameSync(filePath, renamed); return renamed; } catch {}
    }
    return filePath;
  }

  try { fs.unlinkSync(filePath); } catch {}
  throw new Error('فشل تحويل الصوت إلى صيغة MP3 صالحة للتشغيل');
}

function parseLengthSec(lenStr = '') {
  const parts = String(lenStr || '').split(':').map(x => parseInt(x, 10)).filter(x => !isNaN(x));
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 180;
}

async function searchYouTubeLive(query) {
  try {
    const res = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=ar`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        'Accept-Language': 'ar,en;q=0.9'
      },
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) return [];
    const html = await res.text();
    const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (!m) return [];
    const data = JSON.parse(m[1]);
    const contents = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
    const items = [];
    for (const sec of contents) {
      for (const it of (sec?.itemSectionRenderer?.contents || [])) {
        const vr = it?.videoRenderer;
        if (!vr?.videoId) continue;
        const title = vr.title?.runs?.map(r => r.text).join('') || '';
        const author = vr.ownerText?.runs?.map(r => r.text).join('') || '';
        const durSec = parseLengthSec(vr.lengthText?.simpleText || '');
        if (!title) continue;
        items.push({
          videoId: vr.videoId,
          title,
          author,
          durSec,
          score: scoreTrackMatch(query, title, author, durSec)
        });
      }
    }
    return items.sort((a, b) => b.score - a.score);
  } catch {
    return [];
  }
}

const PIPED_INSTANCES = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks'
];

async function fetchFromPiped(videoId, kind) {
  for (const inst of PIPED_INSTANCES) {
    try {
      const r = await fetch(`${inst}/streams/${videoId}`, { signal: AbortSignal.timeout(12000) });
      if (!r.ok) continue;
      const d = await r.json();
      let streamUrl = null;
      let ext = kind === 'audio' ? 'm4a' : 'mp4';
      if (kind === 'audio') {
        const a = (d.audioStreams || []).sort((x, y) => (y.bitrate || 0) - (x.bitrate || 0))[0];
        streamUrl = a?.url;
      } else {
        const v = (d.videoStreams || []).filter(s => !s.videoOnly).sort((x, y) => parseInt(y.quality || '0', 10) - parseInt(x.quality || '0', 10))[0];
        streamUrl = v?.url;
      }
      if (!streamUrl) continue;
      const dl = await fetch(streamUrl, { signal: AbortSignal.timeout(90000) });
      if (!dl.ok) continue;
      const buf = Buffer.from(await dl.arrayBuffer());
      if (buf.length < 10000) continue;
      const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
      const filePath = path.join(TMP, `${stamp}.${ext}`);
      fs.writeFileSync(filePath, buf);
      return { filePath, title: d.title || 'بدون عنوان' };
    } catch { continue; }
  }
  return null;
}

export async function fetchFromSoundCloudDirect(query) {
  try {
    const clientId = await getSoundCloudClientId();
    if (!clientId) return null;
    const sr = await fetch(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${clientId}&limit=10`, { signal: AbortSignal.timeout(10000) });
    if (!sr.ok) return null;
    const sd = await sr.json();
    // استبعاد أي مقطع Snip / Preview (30 ثانية) نهائياً لضمان تحميل الأغنية كاملة فقط
    const list = (sd?.collection || []).filter(t =>
      t.media?.transcodings?.length &&
      t.policy !== 'SNIP' &&
      (t.duration || 0) >= 45000 &&
      t.media.transcodings.some(c => !c.snipped && !String(c.url || '').includes('/preview'))
    );
    if (!list.length) return null;

    const ranked = list
      .map(t => ({ t, score: scoreTrackMatch(query, t.title || '', t.user?.username || '', Math.floor((t.duration || 0) / 1000)) }))
      .sort((a, b) => b.score - a.score);
    if (!ranked[0] || ranked[0].score < 0.15) return null;
    const track = ranked[0].t;
    const fullTranscodings = track.media.transcodings.filter(c => !c.snipped && !String(c.url || '').includes('/preview'));

    const candidates = [
      ...fullTranscodings.filter(x => x.format?.protocol === 'progressive' && x.format?.mime_type === 'audio/mpeg'),
      ...fullTranscodings.filter(x => x.format?.protocol === 'progressive'),
      ...fullTranscodings.filter(x => x.format?.mime_type === 'audio/mpeg'),
      ...fullTranscodings.filter(x => (x.format?.mime_type || '').includes('audio/mp4')),
      ...fullTranscodings
    ];
    const uniqueCandidates = [...new Set(candidates)];

    let chosenProg = null;
    let td = null;
    for (const c of uniqueCandidates) {
      if (!c?.url) continue;
      const tr = await fetch(`${c.url}?client_id=${clientId}`, { signal: AbortSignal.timeout(10000) });
      if (!tr.ok) continue;
      const j = await tr.json();
      if (j?.url) {
        chosenProg = c;
        td = j;
        break;
      }
    }
    if (!chosenProg || !td?.url) return null;

    const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const outPath = path.join(TMP, `${stamp}.mp3`);

    if (chosenProg.format?.protocol === 'progressive') {
      const mr = await fetch(td.url, { signal: AbortSignal.timeout(60000) });
      if (!mr.ok) return null;
      fs.writeFileSync(outPath, Buffer.from(await mr.arrayBuffer()));
      return outPath;
    }

    // HLS (.m3u8): جلب init.mp4 (إن وجد في #EXT-X-MAP) + جميع المقاطع عبر Node.js fetch
    const m3u8Res = await fetch(td.url, { signal: AbortSignal.timeout(15000) });
    if (!m3u8Res.ok) return null;
    const m3u8Text = await m3u8Res.text();
    const mapMatch = m3u8Text.match(/#EXT-X-MAP:URI="([^"]+)"/i);
    const segUrls = [];
    if (mapMatch?.[1]) segUrls.push(new URL(mapMatch[1], td.url).href);
    for (const line of m3u8Text.split(/\r?\n/)) {
      const l = line.trim();
      if (l && !l.startsWith('#')) segUrls.push(new URL(l, td.url).href);
    }

    if (!segUrls.length) return null;

    const segBuffers = new Array(segUrls.length);
    for (let i = 0; i < segUrls.length; i += 8) {
      const batch = segUrls.slice(i, i + 8);
      await Promise.all(batch.map(async (u, j) => {
        const srSeg = await fetch(u, { signal: AbortSignal.timeout(20000) });
        if (!srSeg.ok) throw new Error(`HLS segment ${srSeg.status}`);
        segBuffers[i + j] = Buffer.from(await srSeg.arrayBuffer());
      }));
    }

    const joined = Buffer.concat(segBuffers);
    const mimeLow = (chosenProg.format?.mime_type || '').toLowerCase();
    if (mimeLow === 'audio/mpeg') {
      fs.writeFileSync(outPath, joined);
      return fs.existsSync(outPath) && fs.statSync(outPath).size > 10000 ? outPath : null;
    }

    const rawExt = mimeLow.includes('mp4') ? '.m4a' : '.ts';
    const rawTmp = path.join(TMP, `${stamp}_raw${rawExt}`);
    fs.writeFileSync(rawTmp, joined);
    const runFfmpeg = (bin) => new Promise((resolve, reject) => {
      execFile(bin, ['-y', '-i', rawTmp, '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', outPath], { timeout: 90000, windowsHide: true }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    try {
      await runFfmpeg(FFMPEG_BIN);
    } catch {
      if (FFMPEG_BIN !== 'ffmpeg') await runFfmpeg('ffmpeg').catch(() => {});
    }
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10000) {
      try { fs.unlinkSync(rawTmp); } catch {}
      return outPath;
    }
    if (rawExt === '.m4a' && fs.existsSync(rawTmp) && fs.statSync(rawTmp).size > 10000) {
      return rawTmp;
    }
    try { fs.unlinkSync(rawTmp); } catch {}
    return null;
  } catch (e) {
    console.log('SoundCloud Direct error:', e?.message || e);
    return null;
  }
}

// ═══════════════════════════════════════════════════
// ⚡ بديل تيك توك فائق السرعة وبدون علامة مائية: TikWM API
// ═══════════════════════════════════════════════════
async function fetchTikWM(url) {
  try {
    const res = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(url)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(20000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.data?.play) {
        const videoRes = await fetch(data.data.play, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(60000),
        });
        if (videoRes.ok) {
          const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
          const filePath = path.join(TMP, `${stamp}.mp4`);
          const buf = Buffer.from(await videoRes.arrayBuffer());
          fs.writeFileSync(filePath, buf);
          return filePath;
        }
      }
    }
  } catch (e) {
    console.error('TikWM API error:', e.message);
  }
  try {
    const r2 = await fetch(`https://api.siputzx.my.id/api/d/tiktok?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(15000) });
    if (r2.ok) {
      const d2 = await r2.json();
      const vUrl = d2?.data?.urls?.[0] || d2?.data?.video || d2?.data?.play;
      if (vUrl) {
        const vr = await fetch(vUrl, { signal: AbortSignal.timeout(60000) });
        if (vr.ok) {
          const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
          const filePath = path.join(TMP, `${stamp}.mp4`);
          fs.writeFileSync(filePath, Buffer.from(await vr.arrayBuffer()));
          return filePath;
        }
      }
    }
  } catch {}
  return null;
}

// ═══════════════════════════════════════════════════
// 🔄 بديل يوتيوب: Invidious API (لما yt-dlp يتحجب)
// ═══════════════════════════════════════════════════
const INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://invidious.jing.rocks',
  'https://invidious.privacyredirect.com',
  'https://iv.datura.network',
];

async function fetchFromInvidious(query, kind) {
  let videoId = null;

  // لو رابط يوتيوب → استخرج الـ ID
  const urlMatch = query.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([a-zA-Z0-9_-]{11})/);
  if (urlMatch) {
    videoId = urlMatch[1];
  }

  for (const instance of INVIDIOUS_INSTANCES) {
    try {
      // لو مش رابط → ابحث الأول
      if (!videoId) {
        const searchRes = await fetch(`${instance}/api/v1/search?q=${encodeURIComponent(query)}&type=video`, { signal: AbortSignal.timeout(15000) });
        if (!searchRes.ok) continue;
        const results = await searchRes.json();
        if (!results.length) continue;
        videoId = results[0].videoId;
      }

      // جيب بيانات الفيديو
      const infoRes = await fetch(`${instance}/api/v1/videos/${videoId}`, { signal: AbortSignal.timeout(15000) });
      if (!infoRes.ok) { videoId = null; continue; }
      const info = await infoRes.json();

      let streamUrl = null;
      if (kind === 'audio') {
        // اختار أفضل صوت
        const audio = info.adaptiveFormats
          ?.filter(f => f.type?.startsWith('audio/'))
          ?.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))?.[0];
        streamUrl = audio?.url;
      } else {
        // اختار أفضل فيديو بحجم معقول
        const video = info.formatStreams
          ?.filter(f => f.type?.startsWith('video/'))
          ?.sort((a, b) => parseInt(b.qualityLabel || '0') - parseInt(a.qualityLabel || '0'))?.[0];
        streamUrl = video?.url;
      }

      if (streamUrl) {
        const ext = kind === 'audio' ? 'm4a' : 'mp4';
        const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
        const filePath = path.join(TMP, `${stamp}.${ext}`);

        const dlRes = await fetch(streamUrl, { signal: AbortSignal.timeout(120000) });
        if (!dlRes.ok) { videoId = null; continue; }
        const arrayBuf = await dlRes.arrayBuffer();
        fs.writeFileSync(filePath, Buffer.from(arrayBuf));
        return { filePath, title: info.title || 'بدون عنوان' };
      }
      videoId = null;
    } catch {
      videoId = null;
      continue;
    }
  }
  return null;
}

const pick = (kind, q) => {
  if (isUrl(q)) return q;
  if (kind === 'audio') return `scsearch1:${q}`;
  return `ytsearch1:${q}`;
};

export async function fetchFile(kind, query) {
  if (kind !== 'audio' && /tiktok\.com/i.test(query)) {
    const tik = await fetchTikWM(query);
    if (tik) return tik;
  }

  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  // صيغ حديثة تدعم دمج bestvideo+bestaudio (مهم لأن يوتيوب الحديث يفصل الفيديو عن الصوت)
  const fmt = kind === 'audio'
    ? '140/bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio/best'
    : 'bestvideo[ext=mp4][vcodec^=avc1][height<=720]+bestaudio[ext=m4a]/bestvideo[ext=mp4][height<=480]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[ext=mp4]/best';

  const runYtdlpDownload = async (targetQuery) => {
    const dlArgs = [
      '-f', fmt,
      '--no-playlist',
      '--max-filesize', '90M',
      '--no-warnings',
      ...(kind === 'audio' ? [] : ['--merge-output-format', 'mp4']),
      '-o', path.join(TMP, `${stamp}.%(ext)s`),
      targetQuery
    ];
    await ytdlp(dlArgs, 180000);
    const f = fs.readdirSync(TMP).find(x => x.startsWith(stamp) && !x.endsWith('.part') && !x.endsWith('.ytdl'));
    if (!f) throw new Error('فشل التحميل');
    const out = path.join(TMP, f);
    return kind === 'audio' ? await ensureCleanMp3(out) : out;
  };

  // 1) للصوت بالاسم: SoundCloud الكامل أولاً (أسرع وأضمن على السيرفر بدون حظر يوتيوب 403)
  if (kind === 'audio' && !isUrl(query) && !query.startsWith('ytsearch') && !query.startsWith('scsearch')) {
    const scFile = await fetchFromSoundCloudDirect(query);
    if (scFile) {
      try { return await ensureCleanMp3(scFile); } catch {}
    }
  }

  // 2) yt-dlp مباشرة (لروابط السوشيال، ويوتيوب عند وجود كوكيز)
  try {
    const directTarget = isUrl(query) || query.startsWith('ytsearch') || query.startsWith('scsearch')
      ? query
      : `ytsearch1:${query}`;
    return await runYtdlpDownload(directTarget);
  } catch (ytErr) {
    console.log('yt-dlp primary failed:', ytErr?.message || ytErr);
  }

  // 3) احتياطي مضمون على Railway: لو كان رابط يوتيوب مباشر وحُظر بـ 403 نجلب العنوان عبر oEmbed ثم نبحث في SoundCloud/Dailymotion
  let fallbackTitle = (!isUrl(query) && !query.startsWith('ytsearch') && !query.startsWith('scsearch')) ? query : null;
  if (!fallbackTitle && /(youtu\.be|youtube\.com)/i.test(String(query))) {
    try {
      const oeRes = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(query)}&format=json`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(7000),
      });
      if (oeRes.ok) {
        const oe = await oeRes.json();
        if (oe?.title) fallbackTitle = String(oe.title).trim();
      }
    } catch {}
  }

  if (fallbackTitle) {
    if (kind === 'audio') {
      const scFile = await fetchFromSoundCloudDirect(fallbackTitle);
      if (scFile) {
        try { return await ensureCleanMp3(scFile); } catch {}
      }
    }
    try {
      const dmRes = await fetch(`https://api.dailymotion.com/videos?search=${encodeURIComponent(fallbackTitle)}&limit=3&fields=id,title,url`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (dmRes.ok) {
        const dmData = await dmRes.json();
        const dmUrl = dmData?.list?.[0]?.url;
        if (dmUrl) {
          return await runYtdlpDownload(dmUrl);
        }
      }
    } catch (dmErr) {
      console.log('Dailymotion fallback failed:', dmErr?.message || dmErr);
    }
  }

  // 3) احتياطي أخير: بحث يوتيوب الحي + Piped / Invidious
  try {
    const ytUrlMatch = String(query).match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([a-zA-Z0-9_-]{11})/);
    if (ytUrlMatch) {
      const piped = await fetchFromPiped(ytUrlMatch[1], kind);
      if (piped?.filePath) {
        if (kind !== 'audio') return piped.filePath;
        try { return await ensureCleanMp3(piped.filePath); } catch {}
      }
      const invDirect = await fetchFromInvidious(query, kind);
      if (invDirect?.filePath) {
        if (kind !== 'audio') return invDirect.filePath;
        try { return await ensureCleanMp3(invDirect.filePath); } catch {}
      }
    } else if (!isUrl(query)) {
      const ytResults = await searchYouTubeLive(query);
      for (const candidate of ytResults.slice(0, 2)) {
        const piped = await fetchFromPiped(candidate.videoId, kind);
        if (piped?.filePath) {
          if (kind !== 'audio') return piped.filePath;
          try { return await ensureCleanMp3(piped.filePath); } catch {}
        }
      }
    }
  } catch {}

  if (/(youtu\.be|youtube\.com)/i.test(String(query))) {
    throw new Error('يوتيوب حظر تحميل الرابط ده مباشرة من السيرفر (403). أضف YOUTUBE_COOKIES في Railway أو ابعت اسم الأغنية/الفيديو.');
  }
  throw new Error('تعذر تحميل المقطع حالياً. جرب اسماً آخر أو أرسل رابطاً مباشراً.');
}

async function sendDownloaded(c, kind, query, label) {
  const { send, reply, react } = c;
  if (!query) return reply(`💡 اكتب رابط${kind === 'audio' || label === 'يوتيوب' ? ' أو اسم' : ''} بعد الأمر.`);
  await react('⏳');
  const file = await fetchFile(kind, query);
  try {
    const buf = fs.readFileSync(file);
    const ext = path.extname(file).slice(1).toLowerCase();
    if (buf.length > MAX) return reply('❌ حجم الملف يتجاوز الحد الأقصى لواتساب (95MB).');
    if (kind === 'audio') {
      const seconds = await getAudioDurationSec(file);
      const cleanName = String(query || 'audio').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().slice(0, 40) || 'audio';
      if (isValidMp3File(file)) {
        await send({
          audio: buf,
          mimetype: 'audio/mpeg',
          ptt: false,
          fileName: `${cleanName}.mp3`,
          ...(seconds ? { seconds } : {})
        });
      } else {
        throw new Error('تعذر تجهيز ملف MP3 صالح للتشغيل، جرب اسماً آخر أو رابطاً مباشراً.');
      }
    } else if (buf.length > 60 * 1024 * 1024 || ext !== 'mp4') {
      await send({ document: buf, mimetype: 'video/' + (ext || 'mp4'), fileName: path.basename(file) });
    } else {
      await send({ video: buf, caption: `╭━━━〔 📥 *تم التحميل بنجاح* 〕━━━╮\n│\n│ 🎬 المصدر: *${label}*\n│ ⚡ *${config.botName}*\n│\n╰━━━━━━━━━━━━━━━━━━━━━━╯` });
    }
    await react('✅');
  } finally {
    fs.rmSync(file, { force: true });
  }
}

const site = (name, regex, kind = 'video') => ({
  name: name.ar,
  aliases: [name.en],
  desc: `تحميل مباشر من ${name.ar}`,
  async run(c) {
    if (!regex.test(c.text)) return c.reply(`اكتب رابط ${name.ar} بعد الأمر.`);
    await sendDownloaded(c, kind, c.text, name.ar);
  },
});

export default [
  {
    name: 'ميديا',
    aliases: ['media', 'alldl', 'تحميل_ميديا', 'سوشيال'],
    desc: 'التحميل الشامل من إنستجرام، تيك توك، فيسبوك، تويتر، ثريدز، ويوتيوب',
    async run(c) {
      const url = c.text.trim();
      if (!isUrl(url)) {
        return c.reply('💡 اكتب أو الصق رابط الفيديو بعد الأمر.\nمثال: */ميديا https://www.instagram.com/reel/xxx*');
      }
      let label = 'سوشيال ميديا';
      if (/instagram\.com/i.test(url)) label = 'إنستجرام';
      else if (/tiktok\.com/i.test(url)) label = 'تيك توك';
      else if (/facebook\.com|fb\.watch/i.test(url)) label = 'فيسبوك';
      else if (/twitter\.com|x\.com/i.test(url)) label = 'تويتر (X)';
      else if (/threads\.net/i.test(url)) label = 'ثريدز';
      else if (/youtube\.com|youtu\.be/i.test(url)) label = 'يوتيوب';
      else if (/pinterest\.com/i.test(url)) label = 'بينترست';

      await sendDownloaded(c, 'video', url, label);
    },
  },

  {
    name: 'تحميل',
    aliases: ['dl', 'download'],
    desc: 'التحميل الذكي الشامل (روابط سوشيال ميديا، روابط مباشرة، أو بحث بالاسم)',
    async run(c) {
      const { text, send, reply, react } = c;
      const q = (text || '').trim();
      if (!q) return reply('💡 اكتب رابط (يوتيوب، تيك توك، انستا، فيسبوك، ساوندكلاود، ملف مباشر) أو اسم أغنية/فيديو للتحميل.\nمثال: `.تحميل عمرو دياب تملي معاك`');
      if (!isUrl(q)) {
        return await sendDownloaded(c, 'audio', q, 'بحث مباشر 🎵');
      }
      if (/(youtube\.com|youtu\.be)/i.test(q)) return await sendDownloaded(c, 'video', q, 'يوتيوب');
      if (/tiktok\.com/i.test(q)) return await sendDownloaded(c, 'video', q, 'تيك توك');
      if (/instagram\.com/i.test(q)) return await sendDownloaded(c, 'video', q, 'إنستجرام');
      if (/(facebook\.com|fb\.watch)/i.test(q)) return await sendDownloaded(c, 'video', q, 'فيسبوك');
      if (/(twitter\.com|x\.com)/i.test(q)) return await sendDownloaded(c, 'video', q, 'تويتر');
      if (/threads\.net/i.test(q)) return await sendDownloaded(c, 'video', q, 'ثريدز');
      if (/soundcloud\.com/i.test(q)) return await sendDownloaded(c, 'audio', q, 'ساوندكلاود');

      await react('⏳');
      const { buffer, mime } = await getBuffer(q);
      const name = decodeURIComponent(new URL(q).pathname.split('/').pop() || 'file');
      if (mime.startsWith('image/')) await send({ image: buffer });
      else if (mime.startsWith('video/')) await send({ video: buffer });
      else if (mime.startsWith('audio/')) await send({ audio: buffer, mimetype: mime });
      else await send({ document: buffer, mimetype: mime || 'application/octet-stream', fileName: name });
      await react('✅');
    },
  },

  {
    name: 'موال',
    aliases: ['مواويل', 'mawwal', 'طرب_شعبي'],
    desc: 'تحميل مواويل عربية وشعبية وصعيدية كاملة MP3 (بالاسم أو عشوائي)',
    usage: ['.موال طارق الشيخ', '.موال صعيدي', '.موال'],
    async run(c) {
      const defaults = [
        'موال طارق الشيخ حزين',
        'موال رضا البحراوي',
        'موال أحمد شيبة',
        'موال صعيدي حزين',
        'موال محمود الليثي',
        'موال محمد عبد السلام',
        'موال وديع الصافي',
        'موال عبد الباسط حمودة'
      ];
      const raw = (c.text || '').trim();
      const q = raw
        ? (/موال/.test(raw) ? raw : `موال ${raw}`)
        : defaults[Math.floor(Math.random() * defaults.length)];
      await c.reply(`🎙️ *جاري تجهيز وتحميل:* ${q} ⏳`);
      await sendDownloaded(c, 'audio', q, 'مواويل وطرب 🎙️');
    },
  },

  { name: 'يوتيوب_بلس', aliases: ['يوت', 'يوتيوب', 'yt', 'ytv'], desc: 'تحميل فيديو من يوتيوب (رابط أو اسم)',
    async run(c) { await sendDownloaded(c, 'video', c.text, 'يوتيوب'); } },

  { name: 'اغنية', aliases: ['اغنيه', 'play', 'song', 'شيلة'], desc: 'تحميل أغنية/صوت (اسم أو رابط)',
    async run(c) { await sendDownloaded(c, 'audio', c.text, 'صوتيات'); } },

  { name: 'اغنية_كاملة', aliases: ['اغاني', 'موسيقى', 'mp3', 'fullsong'], desc: 'تنزيل أي أغنية كاملة بصيغة MP3 بالاسم أو الرابط (بدون قص)',
    usage: ['.اغنية_كاملة عمرو دياب تملي معاك'],
    async run(c) {
      if (!c.text) return c.reply('🎵 *اكتب اسم الأغنية أو الرابط لتحميلها كاملة MP3:*\nمثال: *.اغنية_كاملة عمرو دياب تملي معاك*');
      await sendDownloaded(c, 'audio', c.text, 'أغنية كاملة 🎵');
    } },

  { name: 'فيديو', aliases: ['video'], desc: 'تحميل فيديو من أي رابط مدعوم',
    async run(c) {
      if (!isUrl(c.text)) return c.reply('اكتب رابط الفيديو المراد تحميله.');
      await sendDownloaded(c, 'video', c.text, 'فيديو');
    } },

  { name: 'صوت_فيديو', aliases: ['tomp3', 'استخراج_صوت', 'صوتية'], desc: 'استخراج وتحميل الصوت من أي رابط فيديو',
    async run(c) {
      if (!isUrl(c.text)) return c.reply('اكتب رابط الفيديو لاستخراج الصوت منه.');
      await sendDownloaded(c, 'audio', c.text, 'صوت');
    } },

  site({ ar: 'تيك', en: 'tiktok' }, /tiktok\.com/i),
  site({ ar: 'انستا', en: 'instagram' }, /instagram\.com/i),
  site({ ar: 'فيسبوك', en: 'facebook' }, /(facebook\.com|fb\.watch)/i),
  site({ ar: 'تويتر', en: 'twitter' }, /(twitter\.com|x\.com)/i),
  site({ ar: 'ساوند', en: 'soundcloud' }, /soundcloud\.com/i, 'audio'),
  site({ ar: 'ثريدز', en: 'threads' }, /threads\.net/i),

  {
    name: 'بحث_يوتيوب',
    aliases: ['yts'],
    desc: 'البحث في يوتيوب وعرض أول 5 نتائج مع الروابط والمدد',
    async run({ text, reply }) {
      if (!text) return reply('اكتب كلمة البحث.');
      try {
        const out = await ytdlp(['--flat-playlist', '--no-warnings', '--print', '%(title)s | %(duration_string)s | https://youtu.be/%(id)s', `ytsearch5:${text}`], 60000);
        reply('╭━━━〔 🔎 *نتائج بحث يوتيوب* 〕━━━╮\n\n' + out.trim().split('\n').map((l, i) => `[0${i + 1}] ${l}`).join('\n\n') + '\n\n╰━━━━━━━━━━━━━━━━━━━━━━╯');
      } catch {
        // فولباك: Invidious API
        for (const inst of INVIDIOUS_INSTANCES) {
          try {
            const r = await fetch(`${inst}/api/v1/search?q=${encodeURIComponent(text)}&type=video`, { signal: AbortSignal.timeout(10000) });
            if (!r.ok) continue;
            const results = (await r.json()).slice(0, 5);
            const lines = results.map((v, i) => `[0${i + 1}] ${v.title} | ${Math.floor(v.lengthSeconds / 60)}:${String(v.lengthSeconds % 60).padStart(2, '0')} | https://youtu.be/${v.videoId}`);
            return reply('╭━━━〔 🔎 *نتائج بحث يوتيوب* 〕━━━╮\n\n' + lines.join('\n\n') + '\n\n╰━━━━━━━━━━━━━━━━━━━━━━╯');
          } catch { continue; }
        }
        reply('❌ تعذر البحث في يوتيوب حالياً.');
      }
    },
  },

  {
    name: 'معلومات_فيديو',
    aliases: ['vinfo'],
    desc: 'استخراج تفاصيل وإحصائيات أي فيديو عبر الرابط',
    async run({ text, reply }) {
      if (!isUrl(text)) return reply('اكتب رابط الفيديو.');
      try {
        const j = JSON.parse(await ytdlp(['--dump-single-json', '--no-playlist', '--skip-download', '--no-warnings', text], 90000));
        reply(`╭━━━〔 🎬 *بيانات الفيديو* 〕━━━╮\n│\n│ 📌 العنوان: *${j.title}*\n│ 👤 القناة: *${j.uploader || '-'}*\n│ ⏱️ المدة: *${j.duration_string || '-'}*\n│ 👁️ المشاهدات: *${money(j.view_count)}*\n│ 📅 التاريخ: *${j.upload_date || '-'}*\n│\n╰━━━━━━━━━━━━━━━━━━━━━━╯`);
      } catch {
        // فولباك: Invidious
        const urlMatch = text.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([a-zA-Z0-9_-]{11})/);
        if (!urlMatch) return reply('❌ رابط يوتيوب غير صالح.');
        for (const inst of INVIDIOUS_INSTANCES) {
          try {
            const r = await fetch(`${inst}/api/v1/videos/${urlMatch[1]}`, { signal: AbortSignal.timeout(10000) });
            if (!r.ok) continue;
            const j = await r.json();
            return reply(`╭━━━〔 🎬 *بيانات الفيديو* 〕━━━╮\n│\n│ 📌 العنوان: *${j.title}*\n│ 👤 القناة: *${j.author || '-'}*\n│ ⏱️ المدة: *${Math.floor(j.lengthSeconds / 60)}:${String(j.lengthSeconds % 60).padStart(2, '0')}*\n│ 👁️ المشاهدات: *${money(j.viewCount)}*\n│ 📅 التاريخ: *${j.publishedText || '-'}*\n│\n╰━━━━━━━━━━━━━━━━━━━━━━╯`);
          } catch { continue; }
        }
        reply('❌ تعذر جلب معلومات الفيديو.');
      }
    },
  },

  {
    name: 'تحميل_قران',
    aliases: ['قران_صوت', 'مصحف', 'مجود', 'مرتل', 'تلاوة_شيخ'],
    desc: 'تحميل القرآن الكريم كاملاً (المجود والمرتل) بصوت أي شيخ من أكثر من 240 قارئاً بصيغة MP3',
    usage: [
      '.تحميل_قران الكهف المنشاوي مجود',
      '.تحميل_قران البقرة عبدالباسط مجود',
      '.تحميل_قران الملك العفاسي مرتل',
      '.تحميل_قران الشيوخ'
    ],
    async run({ text, send, reply, react }) {
      const QURAN_SURAHS = [
        'الفاتحة','البقرة','آل عمران','النساء','المائدة','الأنعام','الأعراف','الأنفال','التوبة','يونس',
        'هود','يوسف','الرعد','إبراهيم','الحجر','النحل','الإسراء','الكهف','مريم','طه',
        'الأنبياء','الحج','المؤمنون','النور','الفرقان','الشعراء','النمل','القصص','العنكبوت','الروم',
        'لقمان','السجدة','الأحزاب','سبأ','فاطر','يس','الصافات','ص','الزمر','غافر',
        'فصلت','الشورى','الزخرف','الدخان','الجاثية','الأحقاف','محمد','الفتح','الحجرات','ق',
        'الذاريات','الطور','النجم','القمر','الرحمن','الواقعة','الحديد','المجادلة','الحشر','الممتحنة',
        'الصف','الجمعة','المنافقون','التغابن','الطلاق','التحريم','الملك','القلم','الحاقة','المعارج',
        'نوح','الجن','المزمل','المدثر','القيامة','الإنسان','المرسلات','النبأ','النازعات','عبس',
        'التكوير','الإنفطار','المطففين','الإنشقاق','البروج','الطارق','الأعلى','الغاشية','الفجر','البلد',
        'الشمس','الليل','الضحى','الشرح','التين','العلق','القدر','البينة','الزلزلة','العاديات',
        'القارعة','التكاثر','العصر','الهمزة','الفيل','قريش','الماعون','الكوثر','الكافرون','النصر',
        'المسد','الإخلاص','الفلق','الناس'
      ];
      const normAr = (s = '') => String(s)
        .replace(/[\u064B-\u065F\u0670]/g, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      const compactAr = (s = '') => normAr(s).replace(/\s+/g, '');

      const getReciters = async () => {
        if (global.__quranRecitersCache && Date.now() - (global.__quranRecitersCacheAt || 0) < 6 * 3600 * 1000) {
          return global.__quranRecitersCache;
        }
        const res = await fetch('https://www.mp3quran.net/api/v3/reciters?language=ar', { signal: AbortSignal.timeout(12000) });
        if (!res.ok) throw new Error('تعذر الاتصال بمكتبة القراء');
        const data = await res.json();
        const list = Array.isArray(data?.reciters) ? data.reciters : [];
        global.__quranRecitersCache = list;
        global.__quranRecitersCacheAt = Date.now();
        return list;
      };

      const raw = (text || '').trim();
      if (!raw) {
        return reply(
          `╭━━━〔 📖 *تحميل القرآن الكريم (المجود والمرتل)* 〕━━━╮\n` +
          `│\n` +
          `│ 🎙️ *أمثلة الاستخدام:*\n` +
          `│ ▫️ \`.تحميل_قران الكهف المنشاوي مجود\`\n` +
          `│ ▫️ \`.تحميل_قران يوسف عبدالباسط مجود\`\n` +
          `│ ▫️ \`.تحميل_قران الملك العفاسي مرتل\`\n` +
          `│ ▫️ \`.تحميل_قران الرحمن الحصري مجود\`\n` +
          `│ ▫️ \`.تحميل_قران الشيوخ\` (لعرض قائمة القراء)\n` +
          `│\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      }

      await react('📖');
      let reciters;
      try {
        reciters = await getReciters();
      } catch (e) {
        return reply(`❌ ${e.message}`);
      }

      const normInput = normAr(raw);
      if (/^(الشيوخ|القراء|قائمه|شيوخ|قراء)/.test(normInput)) {
        const searchQ = normInput.replace(/^(الشيوخ|القراء|قائمه|شيوخ|قراء)\s*/, '').trim();
        if (searchQ) {
          const matches = reciters.filter(r => compactAr(r.name).includes(compactAr(searchQ))).slice(0, 20);
          if (!matches.length) return reply(`❌ لم يتم العثور على قارئ باسم: *${searchQ}*`);
          const lines = matches.map((r, i) => {
            const types = (r.moshaf || []).map(m => m.name.includes('المجود') ? 'مجود' : (m.name.includes('المعلم') ? 'معلم' : 'مرتل'));
            return `│ ${i + 1}. *${r.name}* (${[...new Set(types)].join(' / ')})`;
          }).join('\n');
          return reply(`╭━━━〔 🔎 *نتائج البحث في القراء* 〕━━━╮\n│\n${lines}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
        }
        const mojawwadList = reciters.filter(r => r.moshaf?.some(m => m.name.includes('المجود'))).map(r => r.name);
        const popularMurattal = [
          'مشاري العفاسي', 'محمد صديق المنشاوي', 'محمود خليل الحصري', 'عبدالباسط عبدالصمد',
          'ماهر المعيقلي', 'عبدالرحمن السديس', 'سعود الشريم', 'ياسر الدوسري',
          'ناصر القطامي', 'أحمد العجمي', 'فارس عباد', 'إسلام صبحي', 'مصطفى إسماعيل', 'أحمد نعينع'
        ];
        return reply(
          `╭━━━〔 🕌 *دليل القراء (${reciters.length} قارئ متاح)* 〕━━━╮\n│\n` +
          `│ 🎙️ *قراء المصحف المجود:*\n` +
          `│ ${mojawwadList.join(' • ')}\n│\n` +
          `│ 📻 *أشهر قراء المرتل (وغيرهم ${reciters.length} قارئ):*\n` +
          `│ ${popularMurattal.join(' • ')}\n│\n` +
          `│ 🔎 للبحث عن أي شيخ: \`.تحميل_قران الشيوخ <الاسم>\`\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      }

      // تحديد النوع (مجود / مرتل / معلم) — بدون \b لأنها لا تدعم الحروف العربية في JS
      const inputWords = normInput.split(/\s+/).filter(Boolean);
      const isMojawwad = inputWords.some(w => ['مجود', 'المجود', 'تجويد'].includes(w));
      const isMuallim = inputWords.some(w => ['معلم', 'المعلم'].includes(w));
      const modeLabel = isMojawwad ? 'المجود' : (isMuallim ? 'المعلم' : 'المرتل');

      // تنظيف النص من كلمات الوضع وكلمة سورة
      const STOP_WORDS = new Set(['مجود', 'المجود', 'تجويد', 'مرتل', 'المرتل', 'معلم', 'المعلم', 'سوره', 'الشيخ', 'القارئ', 'شيخ']);
      let cleaned = inputWords.filter(w => !STOP_WORDS.has(w)).join(' ').trim();

      // استخراج السورة (بالرقم أو بالاسم)
      let surahNum = null;
      const numMatch = cleaned.match(/\b(\d{1,3})\b/);
      if (numMatch) {
        const n = parseInt(numMatch[1], 10);
        if (n >= 1 && n <= 114) {
          surahNum = n;
          cleaned = cleaned.replace(numMatch[0], ' ').replace(/\s+/g, ' ').trim();
        }
      }

      if (!surahNum) {
        const tokens = cleaned.split(' ').filter(Boolean);
        // تجربة مطابقة كلمتين ثم كلمة واحدة مع أسماء السور
        const tryMatchSurah = (phrase) => {
          const pNorm = normAr(phrase);
          const pNoAl = pNorm.replace(/^ال/, '');
          if (!pNoAl) return -1;
          let idx = QURAN_SURAHS.findIndex(s => normAr(s) === pNorm || normAr(s).replace(/^ال/, '') === pNoAl);
          if (idx === -1 && pNoAl === 'ياسين') idx = 35;
          if (idx === -1 && pNoAl === 'تبارك') idx = 66;
          if (idx === -1 && pNoAl === 'عم') idx = 77;
          if (idx === -1 && pNoAl === 'قاف') idx = 49;
          return idx;
        };

        for (let i = 0; i < tokens.length && !surahNum; i++) {
          if (i + 1 < tokens.length) {
            const idx2 = tryMatchSurah(`${tokens[i]} ${tokens[i + 1]}`);
            if (idx2 !== -1) {
              surahNum = idx2 + 1;
              tokens.splice(i, 2);
              cleaned = tokens.join(' ').trim();
              break;
            }
          }
          const idx1 = tryMatchSurah(tokens[i]);
          if (idx1 !== -1) {
            surahNum = idx1 + 1;
            tokens.splice(i, 1);
            cleaned = tokens.join(' ').trim();
            break;
          }
        }
      }

      if (!surahNum) {
        return reply('❌ لم أتعرف على اسم السورة أو رقمها.\nمثال: `.تحميل_قران الكهف المنشاوي مجود` أو `.تحميل_قران 18 العفاسي`');
      }

      const surahName = QURAN_SURAHS[surahNum - 1];
      let reciterQuery = cleaned.trim();
      if (!reciterQuery) {
        reciterQuery = isMojawwad ? 'عبدالباسط عبدالصمد' : 'مشاري العفاسي';
      }

      // خريطة اختصارات أشهر القراء
      const SHEIKH_ALIASES = {
        'عبدالباسط': 'عبدالباسط عبدالصمد',
        'عبد الباسط': 'عبدالباسط عبدالصمد',
        'المنشاوي': 'محمد صديق المنشاوي',
        'الحصري': 'محمود خليل الحصري',
        'العفاسي': 'مشاري العفاسي',
        'مشاري': 'مشاري العفاسي',
        'السديس': 'عبدالرحمن السديس',
        'الشريم': 'سعود الشريم',
        'المعيقلي': 'ماهر المعيقلي',
        'الطبلاوي': 'محمد محمود الطبلاوي',
        'البنا': 'محمود علي البنا',
        'الدوسري': 'ياسر الدوسري',
        'القطامي': 'ناصر القطامي',
        'العجمي': 'أحمد بن علي العجمي',
        'نعينع': 'أحمد نعينع',
        'احمد نعينع': 'أحمد نعينع'
      };
      for (const [k, v] of Object.entries(SHEIKH_ALIASES)) {
        if (compactAr(reciterQuery) === compactAr(k)) {
          reciterQuery = v;
          break;
        }
      }

      const qCompact = compactAr(reciterQuery);
      const qWords = normAr(reciterQuery).split(' ').filter(w => w.length >= 2);
      const candidates = reciters.filter(r => {
        const rComp = compactAr(r.name);
        if (rComp.includes(qCompact)) return true;
        return qWords.length > 0 && qWords.every(w => normAr(r.name).includes(w));
      });

      if (!candidates.length) {
        return reply(`❌ لم أجد قارئاً باسم *${reciterQuery}*.\nابحث بالاسم: \`.تحميل_قران الشيوخ ${reciterQuery}\``);
      }

      const pickMoshaf = (r) => {
        const list = (r.moshaf || []).filter(m => String(m.surah_list || '').split(',').includes(String(surahNum)));
        if (!list.length) return null;
        if (isMojawwad) return list.find(m => m.name.includes('المجود')) || null;
        if (isMuallim) return list.find(m => m.name.includes('المعلم')) || null;
        return list.find(m => m.name.includes('مرتل')) || list.find(m => !m.name.includes('المجود') && !m.name.includes('المعلم')) || list[0];
      };

      let chosenReciter = null;
      let chosenMoshaf = null;
      for (const cand of candidates) {
        const m = pickMoshaf(cand);
        if (m) { chosenReciter = cand; chosenMoshaf = m; break; }
      }

      if (!chosenReciter || !chosenMoshaf) {
        const availableTypes = [...new Set(candidates.flatMap(c => (c.moshaf || []).map(m => m.name)))].slice(0, 4).join(' ، ');
        return reply(`⚠️ القارئ *${candidates[0].name}* لا يتوفر له تسجيل *${modeLabel}* لسورة *${surahName}*.\n📌 المتاح له: ${availableTypes || 'غير متوفر'}`);
      }

      const fileNum = String(surahNum).padStart(3, '0');
      const serverBase = chosenMoshaf.server.endsWith('/') ? chosenMoshaf.server : `${chosenMoshaf.server}/`;
      const audioUrl = `${serverBase}${fileNum}.mp3`;

      await reply(`📖 *جاري تحميل سورة ${surahName} (${modeLabel})*\n🎙️ القارئ: *${chosenReciter.name}*\n📚 الرواية: ${chosenMoshaf.name} ⏳`);

      try {
        const { buffer } = await getBuffer(audioUrl, MAX);
        if (!buffer || buffer.length < 1024) throw new Error('الملف الصوتي فارغ');
        await send({
          audio: buffer,
          mimetype: 'audio/mpeg',
          fileName: `${surahName}_${chosenReciter.name}_${modeLabel}.mp3`,
          ptt: false
        });
        await react('✅');
      } catch (e) {
        await reply(`⚠️ تعذر إرسال الملف الصوتي مباشرة (${e.message}).\n🔗 رابط التحميل المباشر MP3:\n${audioUrl}`);
      }
    },
  },
];
