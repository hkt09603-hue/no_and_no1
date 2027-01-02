import fs from 'fs';
import { spawn } from 'child_process';
import ffmpegStatic from 'ffmpeg-static';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import { safeSendAudio } from '../../lib/utils.js';

const FFMPEG_BIN = (ffmpegStatic && fs.existsSync(ffmpegStatic))
  ? ffmpegStatic
  : ((ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path)) ? ffmpegInstaller.path : 'ffmpeg');

// قائمة غنية بأشهر أصوات التيك توك والميمز المصرية والعربية بروابط صوتية فورية
const VIRAL_SOUNDS = {
  'حقي ناشف': 'https://www.myinstants.com/media/sounds/3ayez-7a2y-nashef.mp3',
  'عايز حقي': 'https://www.myinstants.com/media/sounds/3ayez-7a2y-nashef.mp3',
  'يا فايق': 'https://www.myinstants.com/media/sounds/ya-fayeq.mp3',
  'فايق': 'https://www.myinstants.com/media/sounds/ya-fayeq.mp3',
  'عادل امام': 'https://www.myinstants.com/media/sounds/adel-emam-laugh.mp3',
  'ضحكة عادل امام': 'https://www.myinstants.com/media/sounds/adel-emam-laugh.mp3',
  'يا لهوي': 'https://www.myinstants.com/media/sounds/ya-lahwy.mp3',
  'مرعب': 'https://www.myinstants.com/media/sounds/creepy-lullaby.mp3',
  'صوت مرعب': 'https://www.myinstants.com/media/sounds/scary-sound-effect.mp3',
  'صرخة': 'https://www.myinstants.com/media/sounds/screaming-man.mp3',
  'انا بابا': 'https://www.myinstants.com/media/sounds/ana-baba-yala.mp3',
  'بابا جه': 'https://www.myinstants.com/media/sounds/baba-geh.mp3',
  'ما تيجي نشوف': 'https://www.myinstants.com/media/sounds/ma-tegy-nshoof.mp3',
  'فاهم يا غبي': 'https://www.myinstants.com/media/sounds/fahem-ya-ghaby.mp3',
  'اسفخس': 'https://www.myinstants.com/media/sounds/esfakhs-3aleek.mp3',
  'يا ختي': 'https://www.myinstants.com/media/sounds/ya-khety.mp3',
  'ترا تا تا': 'https://www.myinstants.com/media/sounds/tra-ta-ta.mp3',
  'احيه': 'https://www.myinstants.com/media/sounds/a7eeh.mp3',
  'شخير': 'https://www.myinstants.com/media/sounds/snore-meme.mp3',
  'صدمة': 'https://www.myinstants.com/media/sounds/dramatic-sound.mp3',
  'نعم يا اخويا': 'https://www.myinstants.com/media/sounds/na3am-ya-khoia.mp3',
  'لا يا راجل': 'https://www.myinstants.com/media/sounds/la-ya-ragel.mp3',
  'حبيبي يا ربنا': 'https://www.myinstants.com/media/sounds/7abiby-ya-rabena.mp3',
  'يا ابن المحظوظة': 'https://www.myinstants.com/media/sounds/ya-ebn-el-ma7zoza.mp3',
  'ضحكة شريرة': 'https://www.myinstants.com/media/sounds/evil-laugh.mp3',
  'سيد الناس': 'https://www.myinstants.com/media/sounds/sayed-el-nas.mp3',
  'ساعة الموت': 'https://www.myinstants.com/media/sounds/death-clock.mp3',
  'اوعى': 'https://www.myinstants.com/media/sounds/ew3a.mp3',
  'بص يا باشا': 'https://www.myinstants.com/media/sounds/bos-ya-basha.mp3',
  'يا عم اقعد': 'https://www.myinstants.com/media/sounds/ya-3am-o23od.mp3',
};

// دالة تحويل الصوت إلى صيغة Ogg Opus لتشغيله كريكورد حقيقي
async function toOpus(buffer) {
  return new Promise((resolve, reject) => {
    try {
      const ffmpeg = spawn(FFMPEG_BIN, [
        '-i', 'pipe:0',
        '-vn',
        '-c:a', 'libopus',
        '-b:a', '32k',
        '-vbr', 'on',
        '-compression_level', '10',
        '-f', 'opus',
        'pipe:1',
      ]);
      const chunks = [];
      ffmpeg.stdout.on('data', c => chunks.push(c));
      ffmpeg.on('close', code => {
        if (code === 0 && chunks.length > 0) resolve(Buffer.concat(chunks));
        else reject(new Error('ffmpeg failed code ' + code));
      });
      ffmpeg.on('error', reject);
      ffmpeg.stdin.end(buffer);
    } catch (e) {
      reject(e);
    }
  });
}

// دالة التحقق من تحميل ملف صوتي حقيقي (ترفض صفحات 404/HTML)
async function downloadValidAudio(url) {
  if (!url) return null;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html') || ct.includes('application/json')) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < 1000) return null;
    const head = buffer.slice(0, 32).toString('utf8').toLowerCase();
    if (head.includes('<!doctype') || head.includes('<html')) return null;
    return buffer;
  } catch {
    return null;
  }
}

// دالة البحث التلقائي عن أي صوت في Myinstants للتريندات الجديدة (HTML مباشر لأن الـ API أصبح يتطلب auth)
async function searchMyinstants(query) {
  const queries = [query];
  const words = String(query || '').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) queries.push(words.slice(0, 2).join(' '));

  for (const qTry of queries) {
    try {
      const res = await fetch(`https://www.myinstants.com/en/search/?name=${encodeURIComponent(qTry)}`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36',
          'Accept-Language': 'ar,en;q=0.9',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const matches = [...html.matchAll(/play\('(\/media\/sounds\/[^']+\.(?:mp3|ogg|wav))'/gi)];
      if (matches.length > 0) {
        return {
          title: qTry,
          url: `https://www.myinstants.com${matches[0][1]}`,
        };
      }
    } catch {}
  }
  return null;
}

export default [
  // 1. أمر صوت التيك توك والميمز
  {
    name: 'صوت_تيك',
    aliases: ['ساوند_تيك', 'تيك_ساوند', 'ساوند_تيك_توك', 'ttsound', 'ميم_صوت', 'ترند_صوت', 'ريكورد_تيك', 'صوت_ميم'],
    desc: 'تحميل وإرسال أي ساوند أو ترند تيك توك من اسمه/الكلام فقط كفويس نوت',
    async run({ text, quotedText, reply, react, sock, jid, m }) {
      const q = (text || quotedText || '').trim().toLowerCase();
      if (!q) {
        return reply(`💡 *اكتب اسم الجملة أو الترند بعد الأمر مباشرة!*\n\n` +
          `📌 أمثلة شهيرة:\n` +
          `▫️ *.صوت_تيك عايز حقي ناشف*\n` +
          `▫️ *.صوت_تيك يا فايق*\n` +
          `▫️ *.صوت_تيك ضحكة عادل امام*\n` +
          `▫️ *.صوت_تيك انا بابا يالا*\n` +
          `▫️ *.صوت_تيك يا لهوي*\n` +
          `▫️ *.صوت_تيك صوت مرعب*\n\n` +
          `📜 لعرض كافة الأصوات المتاحة اكتب: *.قائمة_الاصوات*`);
      }

      await react('🎙️');

      // 1. تجميع روابط مرشحة: القائمة الجاهزة + بحث Myinstants الحي
      const candidates = [];
      let matchedKey = null;
      for (const [key, url] of Object.entries(VIRAL_SOUNDS)) {
        if (q.includes(key) || key.includes(q)) {
          matchedKey = key;
          candidates.push(url);
          break;
        }
      }

      const trySendFromCandidates = async (urls) => {
        for (const u of urls) {
          const buf = await downloadValidAudio(u);
          if (buf) {
            await safeSendAudio(sock, jid, buf, { ptt: true }, m);
            await react('🔥');
            return true;
          }
        }
        return false;
      };

      // جرب القائمة الجاهزة أولاً إن وجد تطابق
      if (candidates.length > 0 && await trySendFromCandidates(candidates)) {
        return;
      }

      // 2. بحث حي في Myinstants (بالجملة كاملة ثم بالمفتاح المطابق)
      const searchRes = await searchMyinstants(q) || (matchedKey && matchedKey !== q ? await searchMyinstants(matchedKey) : null);
      if (searchRes?.url && await trySendFromCandidates([searchRes.url])) {
        return;
      }

      // 3. بديل ذكي لتحميل أي ساوند تيك توك من اسمه/كلامه عبر Dailymotion + محرك الصوت
      try {
        const fs = await import('fs');
        const { fetchFile } = await import('../downloads/download.js');
        let target = `${q} tiktok sound`;
        try {
          const dmRes = await fetch(`https://api.dailymotion.com/videos?search=${encodeURIComponent(q)}&limit=3&fields=url`, { signal: AbortSignal.timeout(7000) });
          const dmData = dmRes.ok ? await dmRes.json() : null;
          if (dmData?.list?.[0]?.url) target = dmData.list[0].url;
        } catch {}
        const file = await fetchFile('audio', target).catch(() => fetchFile('audio', q));
        try {
          const buffer = fs.default.readFileSync(file);
          await safeSendAudio(sock, jid, buffer, { ptt: true }, m);
          await react('🔥');
          return;
        } finally {
          try { fs.default.rmSync(file, { force: true }); } catch {}
        }
      } catch {
        return reply(`❌ تعذر جلب ساوند مطابق لـ "${q}".\n💡 جرب تكتب جزء أوضح من الكلام أو اكتب *.قائمة_الاصوات*.`);
      }
    },
  },

  // 2. قائمة الأصوات المتاحة
  {
    name: 'قائمة_الاصوات',
    aliases: ['اصوات_تيك', 'ترندات_الصوت', 'كتالوج_الاصوات'],
    desc: 'عرض الكتالوج الكامل لأشهر الأصوات وريكوردات التيك توك المدمجة',
    async run({ reply, react }) {
      await react('📜');
      const keys = Object.keys(VIRAL_SOUNDS);
      let msg = `╭───〔 🎙️ *كتالوج ريكوردات وترندات التيك توك* 〕───╮\n│\n`;
      msg += `│ 💡 للاستخدام اكتب: *.صوت_تيك <الاسم>*\n│\n`;
      keys.forEach((k, i) => {
        msg += `│ [${String(i + 1).padStart(2, '0')}] 🔊 *${k}*\n`;
      });
      msg += `│\n│ 🌟 يمكنك أيضاً كتابة أي جملة أو ميم حتى لو لم تكن بالقائمة، وسيبحث عنها البوت فورياً!\n`;
      msg += `╰────────────────────────────╯`;
      reply(msg);
    },
  },

  // 3. صوت عشوائي
  {
    name: 'صوت_عشوائي',
    aliases: ['ميم_عشوائي', 'فويس_عشوائي'],
    desc: 'إرسال ريكورد أو صوت ميمز عشوائي مضحك من التيك توك',
    async run({ reply, react, sock, jid, m }) {
      await react('🎲');
      const keys = Object.keys(VIRAL_SOUNDS);
      const shuffled = [...keys].sort(() => Math.random() - 0.5).slice(0, 5);

      for (const key of shuffled) {
        let buf = await downloadValidAudio(VIRAL_SOUNDS[key]);
        if (!buf) {
          const found = await searchMyinstants(key);
          if (found?.url) buf = await downloadValidAudio(found.url);
        }
        if (buf) {
          await safeSendAudio(sock, jid, buf, { ptt: true }, m);
          await react('🔥');
          return;
        }
      }
      reply('❌ تعذر جلب صوت عشوائي حالياً، جرب مرة تانية.');
    },
  },
];
