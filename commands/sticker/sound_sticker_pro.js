// ══════════════════════════════════════════════════════════════
// 🎙️ NO & NO - SOUND STICKER PRO STUDIO (6 ADVANCED COMMANDS)
// ══════════════════════════════════════════════════════════════

import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { downloadMediaMessage } from '@whiskeysockets/baileys';
import {
  addStickerExif,
  runFfmpeg,
  parseTimeRange,
  videoToAnimatedWebp,
  imageToStaticWebp,
  toTwoPassOpus,
  sendNativeSoundSticker
} from '../../lib/sound_sticker.js';
import { getDefaultAudioPoster } from '../../lib/audio_poster.js';
import { fetchFile } from '../downloads/download.js';
import config from '../../config.js';

const AUDIO_FILTERS = {
  'سنجاب': 'asetrate=44100*1.45,aresample=44100,atempo=0.95',
  'عميق': 'asetrate=44100*0.75,aresample=44100,atempo=1.12',
  'رعب': 'asetrate=44100*0.68,aresample=44100,aecho=0.8:0.88:60:0.45',
  'صدى': 'aecho=0.8:0.9:500|1000:0.3|0.2',
  'روبوت': 'afftfilt=real=\'hypot(re,im)*sin(0)\':imag=\'hypot(re,im)*cos(0)\':win_size=512:overlap=0.75'
};

async function extractMediaPair(getMedia, quoted) {
  let videoBuf = null;
  let imgBuf = null;
  let audioBuf = null;

  const cur = await getMedia(['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage']).catch(() => null);
  if (cur) {
    if (cur.type === 'videoMessage') videoBuf = cur.buffer;
    else if (cur.type === 'imageMessage' || cur.type === 'stickerMessage') imgBuf = cur.buffer;
    else if (cur.type === 'audioMessage' || cur.mime?.includes('audio')) audioBuf = cur.buffer;
  }

  if (quoted?.message) {
    const qm = quoted.message;
    const safeQuoted = { key: quoted.key || { remoteJid: '0@s.whatsapp.net', id: '0' }, message: qm };
    if (!videoBuf && qm.videoMessage) videoBuf = await downloadMediaMessage(safeQuoted, 'buffer', {}).catch(() => null);
    if (!imgBuf && (qm.imageMessage || qm.stickerMessage)) imgBuf = await downloadMediaMessage(safeQuoted, 'buffer', {}).catch(() => null);
    if (!audioBuf && (qm.audioMessage || (qm.documentMessage && qm.documentMessage.mimetype?.includes('audio')))) {
      audioBuf = await downloadMediaMessage(safeQuoted, 'buffer', {}).catch(() => null);
    }
  }
  return { videoBuf, imgBuf, audioBuf };
}

async function toFilteredTwoPassOpus(mediaBuf, afFilter, { startSec = 0, durationSec = 10 } = {}) {
  const tmp = path.join(os.tmpdir(), `af_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const inFile = `${tmp}.mp3`;
  const step1 = `${tmp}.s1.ogg`;
  const outFile = `${tmp}.ogg`;
  const trimArgs = [...(startSec > 0 ? ['-ss', String(startSec)] : []), '-t', String(durationSec)];
  fs.writeFileSync(inFile, mediaBuf);
  try {
    await runFfmpeg(['-y', '-v', 'error', ...trimArgs, '-i', inFile, '-vn', '-af', afFilter, '-c:a', 'libopus', '-b:a', '64k', step1]);
    await runFfmpeg(['-y', '-v', 'error', '-i', step1, '-ac', '1', '-c:a', 'libopus', '-b:a', '32k', outFile]);
    return fs.readFileSync(outFile);
  } finally {
    try { fs.unlinkSync(inFile); } catch {}
    try { fs.unlinkSync(step1); } catch {}
    try { fs.unlinkSync(outFile); } catch {}
  }
}

export default [
  // 1. استيكر بموجات صوتية حية (.استيكر_موجات)
  {
    name: 'استيكر_موجات',
    aliases: ['موجات_صوتية', 'wave_sticker'],
    desc: 'صنع استيكر فيديو بموجات صوتية حية تتفاعل مع نبرة الصوت عبر FFmpeg showwaves',
    usage: ['رد على ريكورد أو أغنية (مع صورة اختيارية) واكتب: .استيكر_موجات'],
    async run({ sock, jid, m, getMedia, quoted, reply, react }) {
      const { imgBuf, audioBuf, videoBuf } = await extractMediaPair(getMedia, quoted);
      const srcAudio = audioBuf || videoBuf;
      if (!srcAudio) {
        return reply('🎙️ رد على رسالة صوتية أو أغنية (مع صورة اختيارية) واكتب: *.استيكر_موجات*');
      }
      await react('🌊');
      await reply('🌊 *جاري رسم الموجات الصوتية الحية ودمجها في Sound Sticker...* ⏳');

      const tmp = path.join(os.tmpdir(), `wv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const imgFile = `${tmp}.png`;
      const audFile = `${tmp}.mp3`;
      const outWebp = `${tmp}.webp`;

      try {
        const baseImg = imgBuf || await getDefaultAudioPoster();
        const png512 = await sharp(baseImg).resize(512, 512, { fit: 'cover' }).png().toBuffer();
        fs.writeFileSync(imgFile, png512);
        fs.writeFileSync(audFile, srcAudio);

        const filter = `[1:a]showwaves=s=512x130:mode=cline:colors=0x38bdf8|0xa78bfa,format=rgba[sw];[0:v][sw]overlay=0:370:shortest=1,fps=12,scale=320:320[v]`;
        const argsBase = ['-y', '-v', 'error', '-loop', '1', '-i', imgFile, '-t', '8', '-i', audFile, '-filter_complex', filter, '-map', '[v]', '-loop', '0', '-lossless', '0', '-q:v', '55', '-an'];
        try {
          await runFfmpeg([...argsBase, '-c:v', 'libwebp_anim', outWebp]);
        } catch {
          await runFfmpeg([...argsBase, '-c:v', 'libwebp', outWebp]);
        }
        const webpBuf = addStickerExif(fs.readFileSync(outWebp));
        const oggBuf = await toTwoPassOpus(srcAudio, 'mp3', { durationSec: 8 });
        await sendNativeSoundSticker(sock, jid, m, { webpBuf, oggBuf, isAnimated: true, size: 320 });
        await react('✅');
      } catch (e) {
        return reply(`❌ تعذر إنشاء استيكر الموجات: ${e.message}`);
      } finally {
        try { fs.unlinkSync(imgFile); } catch {}
        try { fs.unlinkSync(audFile); } catch {}
        try { fs.unlinkSync(outWebp); } catch {}
      }
    }
  },

  // 2. كارت سبوتيفاي / تيك توك (.كارت_صوتي)
  {
    name: 'كارت_صوتي',
    aliases: ['كارت_سبوتيفاي', 'music_card'],
    desc: 'تصميم كارت موسيقي أنيق (خلفية مضببة + غلاف + اسم التراك + شريط تشغيل) ودمجه مع الصوت',
    usage: ['.كارت_صوتي عمرو دياب - تملي معاك (مع الرد على صورة أو أغنية)'],
    async run({ sock, jid, m, text, getMedia, quoted, reply, react }) {
      const { imgBuf, audioBuf, videoBuf } = await extractMediaPair(getMedia, quoted);
      let finalAudio = audioBuf || videoBuf;
      if (!finalAudio && !text) {
        return reply('🎵 اكتب اسم الأغنية أو رد على صوت واكتب: *.كارت_صوتي عمرو دياب - تملي معاك*');
      }
      await react('🎧');
      await reply('🎧 *جاري تصميم الكارت الموسيقي ودمج الصوت...* ⏳');

      try {
        if (!finalAudio && text) {
          const dl = await fetchFile('audio', text.trim());
          try { finalAudio = fs.readFileSync(dl); } finally { try { fs.unlinkSync(dl); } catch {} }
        }
        const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const label = (text || 'NO & NO • تراك موسيقي').trim();
        const [artist, track] = label.includes('-') ? label.split('-').map(x => x.trim()) : ['NO & NO', label];

        const baseImg = imgBuf || await getDefaultAudioPoster();
        const bgBlur = await sharp(baseImg).resize(512, 512, { fit: 'cover' }).blur(18).modulate({ brightness: 0.45 }).toBuffer();
        const cover = await sharp(baseImg).resize(240, 240, { fit: 'cover' }).png().toBuffer();

        const overlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">
          <rect x="44" y="340" width="424" height="130" rx="22" fill="#0f172a" fill-opacity="0.78"/>
          <text x="256" y="385" font-size="26" text-anchor="middle" fill="#ffffff" font-family="Tahoma, Arial, sans-serif" font-weight="bold">${esc(track || label).slice(0, 28)}</text>
          <text x="256" y="418" font-size="18" text-anchor="middle" fill="#38bdf8" font-family="Tahoma, Arial, sans-serif">${esc(artist).slice(0, 32)}</text>
          <rect x="86" y="438" width="340" height="8" rx="4" fill="#334155"/>
          <rect x="86" y="438" width="210" height="8" rx="4" fill="#22c55e"/>
          <circle cx="296" cy="442" r="7" fill="#ffffff"/>
        </svg>`;

        const cardPng = await sharp(bgBlur)
          .composite([
            { input: cover, top: 65, left: 136 },
            { input: Buffer.from(overlaySvg), top: 0, left: 0 }
          ])
          .webp({ quality: 85 })
          .toBuffer();

        const webpBuf = addStickerExif(cardPng, 'NO & NO Music', artist);
        const oggBuf = finalAudio ? await toTwoPassOpus(finalAudio, 'mp3', { durationSec: 10 }) : null;
        await sendNativeSoundSticker(sock, jid, m, { webpBuf, oggBuf, isAnimated: false, size: 512 });
        await react('✅');
      } catch (e) {
        return reply(`❌ تعذر إنشاء الكارت الصوتي: ${e.message}`);
      }
    }
  },

  // 3. استيكر بصوت مع مؤثرات صوتية مدمجة (.استيكر_فلتر)
  {
    name: 'استيكر_فلتر',
    aliases: ['ملصق_فلتر', 'filter_sticker'],
    desc: 'صنع استيكر صوتي مع تطبيق فلتر صوت (سنجاب، عميق، رعب، صدى، روبوت) في خطوة واحدة',
    usage: ['.استيكر_فلتر <سنجاب|عميق|رعب|صدى|روبوت> (مع الرد على صوت وصورة)'],
    async run({ sock, jid, m, text, getMedia, quoted, reply, react }) {
      const mode = Object.keys(AUDIO_FILTERS).find(k => (text || '').includes(k));
      const { imgBuf, audioBuf, videoBuf } = await extractMediaPair(getMedia, quoted);
      const srcAudio = audioBuf || videoBuf;
      if (!mode || !srcAudio) {
        return reply('🎛️ *استخدام .استيكر_فلتر:*\nرد على ريكورد أو فيديو (مع صورة اختيارية) واكتب أحد الفلاتر:\n`سنجاب` | `عميق` | `رعب` | `صدى` | `روبوت`\nمثال: `.استيكر_فلتر سنجاب`');
      }
      await react('🎛️');
      try {
        const oggBuf = await toFilteredTwoPassOpus(srcAudio, AUDIO_FILTERS[mode], { durationSec: 10 });
        let webpBuf, isAnimated = false, size = 512;
        if (videoBuf && !imgBuf) {
          const anim = await videoToAnimatedWebp(videoBuf, { durationSec: 10 });
          webpBuf = anim.buffer; size = anim.size; isAnimated = true;
        } else {
          webpBuf = await imageToStaticWebp(imgBuf || await getDefaultAudioPoster());
        }
        await sendNativeSoundSticker(sock, jid, m, { webpBuf, oggBuf, isAnimated, size });
        await react('✅');
      } catch (e) {
        return reply(`❌ تعذر تطبيق الفلتر الصوتي: ${e.message}`);
      }
    }
  },

  // 4. استيكر بصوت من فيديو أو GIF متحرك (.فيديو_بصوت)
  {
    name: 'فيديو_بصوت',
    aliases: ['gif_بصوت', 'دمج_فيديو_صوت'],
    desc: 'كتم صوت فيديو/GIF وقصه لمقاس 512×512 ثم تركيب ريكورد أو أغنية جديدة عليه كاستيكر صوتي',
    usage: ['رد على فيديو/GIF مع ملف صوتي واكتب: .فيديو_بصوت'],
    async run({ sock, jid, m, getMedia, quoted, reply, react }) {
      const { videoBuf, audioBuf } = await extractMediaPair(getMedia, quoted);
      if (!videoBuf || !audioBuf) {
        return reply('🎬 *استخدام .فيديو_بصوت:*\nأرسل صوتاً أو ريكورد بالرد على فيديو/GIF (أو العكس) واكتب `.فيديو_بصوت` لدمجهما في استيكر واحد!');
      }
      await react('🎬');
      await reply('⏳ *جاري كتم صوت الفيديو ودمج الصوت الجديد في Sound Sticker...* 🔊');
      try {
        const anim = await videoToAnimatedWebp(videoBuf, { durationSec: 10 });
        const oggBuf = await toTwoPassOpus(audioBuf, 'mp3', { durationSec: 10 });
        await sendNativeSoundSticker(sock, jid, m, { webpBuf: anim.buffer, oggBuf, isAnimated: true, size: anim.size });
        await react('✅');
      } catch (e) {
        return reply(`❌ تعذر دمج الفيديو مع الصوت: ${e.message}`);
      }
    }
  },

  // 5. قص المقطع الصوتي بالثانية (.قص_استيكر)
  {
    name: 'قص_استيكر',
    aliases: ['استيكر_مقصوص', 'trim_sticker'],
    desc: 'قص جزء محدد بالثواني من أغنية أو فيديو وتحويله لاستيكر صوتي',
    usage: ['.قص_استيكر 0:15 0:25 (مع الرد على أغنية/فيديو)'],
    async run({ sock, jid, m, text, getMedia, quoted, reply, react }) {
      const { videoBuf, imgBuf, audioBuf } = await extractMediaPair(getMedia, quoted);
      const normalized = (text || '').trim().replace(/\s+/, '-');
      const { startSec, durationSec } = parseTimeRange(normalized);
      if (!videoBuf && !audioBuf) {
        return reply('✂️ *استخدام .قص_استيكر:*\nرد على أغنية أو فيديو واكتب وقت البداية والنهاية:\nمثال: `.قص_استيكر 0:15 0:25`');
      }
      await react('✂️');
      try {
        let webpBuf, isAnimated = false, size = 512;
        if (videoBuf) {
          const anim = await videoToAnimatedWebp(videoBuf, { startSec, durationSec });
          webpBuf = anim.buffer; size = anim.size; isAnimated = true;
        } else {
          webpBuf = await imageToStaticWebp(imgBuf || await getDefaultAudioPoster());
        }
        const oggBuf = await toTwoPassOpus(audioBuf || videoBuf, 'mp3', { startSec, durationSec });
        await sendNativeSoundSticker(sock, jid, m, { webpBuf, oggBuf, isAnimated, size });
        await react('✅');
      } catch (e) {
        return reply(`❌ تعذر قص الاستيكر: ${e.message}`);
      }
    }
  },

  // 6. ترجمة/تفريغ كلام الصوت على الاستيكر (.استيكر_مترجم)
  {
    name: 'استيكر_مترجم',
    aliases: ['استيكر_مكتوب', 'subtitle_sticker'],
    desc: 'تحويل كلام الريكورد لنص عبر Groq Whisper وطباعته كأسفل الاستيكر ودمجه مع الصوت',
    usage: ['رد على ريكورد (مع صورة اختيارية) واكتب: .استيكر_مترجم'],
    async run({ sock, jid, m, getMedia, quoted, reply, react }) {
      const { imgBuf, audioBuf, videoBuf } = await extractMediaPair(getMedia, quoted);
      const srcAudio = audioBuf || videoBuf;
      if (!srcAudio) return reply('🗣️ رد على رسالة صوتية (مع صورة اختيارية) واكتب: *.استيكر_مترجم*');
      const apiKey = process.env.GROQ_API_KEY || config.groqApiKey;
      if (!apiKey) return reply('⚠️ ميزة `.استيكر_مترجم` تحتاج مفتاح `GROQ_API_KEY` في إعدادات السيرفر.');

      await react('🗣️');
      await reply('🗣️ *جاري تفريغ الصوت وطباعة الترجمة على الاستيكر...* ⏳');
      try {
        const form = new FormData();
        form.append('file', new Blob([srcAudio], { type: 'audio/ogg' }), 'audio.ogg');
        form.append('model', 'whisper-large-v3-turbo');
        const trRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
          signal: AbortSignal.timeout(25000)
        });
        const trData = await trRes.json();
        const transcript = (trData?.text || '🔊 مقطع صوتي').trim().slice(0, 68);

        const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const baseImg = imgBuf || await getDefaultAudioPoster();
        const subSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">
          <rect x="20" y="390" width="472" height="96" rx="18" fill="#000000" fill-opacity="0.78"/>
          <text x="256" y="446" font-size="24" text-anchor="middle" fill="#fde047" font-family="Tahoma, Arial, sans-serif" font-weight="bold">${esc(transcript)}</text>
        </svg>`;
        const composed = await sharp(baseImg)
          .resize(512, 512, { fit: 'cover' })
          .composite([{ input: Buffer.from(subSvg), top: 0, left: 0 }])
          .webp({ quality: 84 })
          .toBuffer();

        const webpBuf = addStickerExif(composed);
        const oggBuf = await toTwoPassOpus(srcAudio, 'mp3', { durationSec: 10 });
        await sendNativeSoundSticker(sock, jid, m, { webpBuf, oggBuf, isAnimated: false, size: 512 });
        await react('✅');
      } catch (e) {
        return reply(`❌ تعذر تفريغ الصوت على الاستيكر: ${e.message}`);
      }
    }
  }
];
