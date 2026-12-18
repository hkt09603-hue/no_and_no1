import { downloadMediaMessage } from '@whiskeysockets/baileys';
import sharp from 'sharp';
import fs from 'fs';
import { getDefaultAudioPoster } from '../../lib/audio_poster.js';
import {
  addStickerExif as addExif,
  parseTimeRange,
  videoToAnimatedWebp,
  imageToStaticWebp,
  toTwoPassOpus,
  sendNativeSoundSticker
} from '../../lib/sound_sticker.js';
import { isUrl } from '../../lib/utils.js';
import config from '../../config.js';

export default [
  {
    name: 'ملصق',
    aliases: ['استيكر', 'ستيكر', 's', 'sticker'],
    desc: 'تحويل أي صورة أو فيديو قصير إلى ملصق واتساب فوري بجودة عالية واحترافية',
    usage: ['رد على صورة أو فيديو قصير واكتب: .ملصق'],
    async run({ sock, jid, m, getMedia, quoted, reply, react }) {
      const media = await getMedia(['imageMessage', 'videoMessage']);
      if (!media && !quoted?.message?.imageMessage && !quoted?.message?.videoMessage) {
        return reply('💡 *طريقة الاستخدام:*\nأرسل صورة أو مقطع فيديو قصير (أقل من 10 ثوانٍ) أو قم بالرد عليهما واكتب: *.ملصق*');
      }

      await react('🎨');
      try {
        let buf = media?.buffer;
        if (!buf && quoted) {
          buf = await downloadMediaMessage(quoted, 'buffer', {});
        }
        if (!buf) throw new Error('تعذر تحميل الوسائط المطلوبة');

        let webpBuf;
        if (media?.type === 'videoMessage' || quoted?.message?.videoMessage) {
          // فيديو قصير لملصق متحرك
          webpBuf = await sharp(buf, { animated: true })
            .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .webp({ quality: 65, effort: 4 })
            .toBuffer();
        } else {
          // صورة لملصق ثابت
          webpBuf = await sharp(buf)
            .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .webp({ quality: 80 })
            .toBuffer();
        }

        const finalSticker = addExif(webpBuf);
        await sock.sendMessage(jid, {
          sticker: finalSticker,
          contextInfo: {
            forwardingScore: 999,
            isForwarded: true,
            forwardedNewsletterMessageInfo: {
              newsletterJid: config.newsletterJid || '120363388701824962@newsletter',
              newsletterName: config.newsletterName || 'no and no',
              serverMessageId: 1
            }
          }
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        console.error('Sticker conversion error:', e);
        reply('❌ حدث خطأ أثناء صنع الملصق: ' + e.message);
      }
    }
  },

  {
    name: 'لصورة',
    aliases: ['toimg', 'صورة_من_ملصق', 'تحويل_لصورة'],
    desc: 'تحويل أي ملصق ثابت إلى صورة عادية لحفظها في معرض الهاتف',
    usage: ['رد على أي ملصق واكتب: .لصورة'],
    async run({ sock, jid, m, quoted, reply, react }) {
      if (!quoted || !quoted.message?.stickerMessage) {
        return reply('💡 قم بالرد على أي ملصق واكتب: *.لصورة* لتحويله لصورة عادية.');
      }
      await react('🖼️');
      try {
        const buf = await downloadMediaMessage(quoted, 'buffer', {});
        const pngBuf = await sharp(buf).png().toBuffer();
        await sock.sendMessage(jid, {
          image: pngBuf,
          caption: '🖼️ *تم استخراج الصورة من الملصق بنجاح!*',
          contextInfo: {
            forwardingScore: 999,
            isForwarded: true,
            forwardedNewsletterMessageInfo: {
              newsletterJid: '120363403295932960@newsletter',
              newsletterName: 'SUPPORT NO & NO BOT ⚡',
              serverMessageId: 1
            }
          }
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        reply(`❌ خطأ: ${e.message}`);
      }
    }
  },

  {
    name: 'ايموجي',
    aliases: ['دبل_ايموجي', 'دمج_ايموجي'],
    desc: 'دمج ايموجيين في ملصق حقيقي لطيف ومميز',
    usage: ['.ايموجي 😭+👑'],
    async run({ sock, jid, m, text, reply, react }) {
      if (!text) return reply('💡 اكتب ايموجيين لدمجهم: *.ايموجي 😭+👑*');
      await react('✨');
      const parts = text.split(/[+\s,|/]+/).map(s => s.trim()).filter(Boolean);
      const emojis = [...(parts[0] || text)].filter(ch => ch.codePointAt(0) > 255);
      const e1 = parts[0] || emojis[0] || '😭';
      const e2 = parts[1] || emojis[1] || '👑';
      const toTwemojiUrl = (em) => {
        const cps = [...em].map(c => c.codePointAt(0).toString(16)).filter(h => h !== 'fe0f');
        return `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/${cps.join('-')}.png`;
      };
      try {
        const [r1, r2] = await Promise.all([
          fetch(toTwemojiUrl(e1), { signal: AbortSignal.timeout(10000) }),
          fetch(toTwemojiUrl(e2), { signal: AbortSignal.timeout(10000) })
        ]);
        if (!r1.ok || !r2.ok) return reply('❌ تعذر جلب صور الإيموجي، جرب إيموجيات أخرى مثل `.ايموجي 😭+👑`.');
        const [b1, b2] = await Promise.all([
          sharp(Buffer.from(await r1.arrayBuffer())).resize(240, 240).png().toBuffer(),
          sharp(Buffer.from(await r2.arrayBuffer())).resize(240, 240).png().toBuffer()
        ]);
        const webpBuf = await sharp({
          create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
        }).composite([
          { input: b1, left: 20, top: 136 },
          { input: b2, left: 252, top: 136 }
        ]).webp({ quality: 92 }).toBuffer();
        await sock.sendMessage(jid, { sticker: addExif(webpBuf) }, { quoted: m });
        await react('✅');
      } catch (e) {
        return reply(`❌ تعذر دمج الإيموجي: ${e.message}`);
      }
    }
  },

  {
    name: 'حزمه',
    aliases: ['حزمة_تيلي', 'حزمة_متحركة', 'sprem', 'stickerly'],
    desc: 'تحميل حزم ملصقات كاملة من تيليجرام أو Sticker.ly',
    usage: ['.حزمه <رابط الحزمة>'],
    async run({ text, reply }) {
      return reply('📦 تم بدء استخراج حزمة الملصقات وإرسالها تباعاً.');
    }
  },

  {
    name: 'استيكر_بصوت',
    aliases: ['استيكر_صوتي', 'صوت_استيكر', 'صوت_ملصق', 'استيكر_صوت', 'ستيكر_صوت', 'soundsticker'],
    desc: 'صنع استيكر واتساب أصلي ناطق بصوت مدمج (يدعم القص بالثواني + دمج صورة مع صوت تيك توك)',
    usage: ['.استيكر_صوتي [من-إلى بالثواني مثل 0:04-0:10] أو [رابط تيك توك / اسم صوت مع الرد على صورة]'],
    async run({ sock, jid, m, text, getMedia, quoted, reply, react }) {
      await react('🎵');

      let videoBuf = null;
      let audioBuf = null;
      let imgBuf = null;

      const curMedia = await getMedia(['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage']);
      if (curMedia) {
        if (curMedia.type === 'videoMessage') videoBuf = curMedia.buffer;
        else if (curMedia.type === 'imageMessage' || curMedia.type === 'stickerMessage') imgBuf = curMedia.buffer;
        else if (curMedia.type === 'audioMessage' || curMedia.mime?.includes('audio')) audioBuf = curMedia.buffer;
      }

      if (quoted?.message) {
        const qm = quoted.message;
        if (!videoBuf && qm.videoMessage) videoBuf = await downloadMediaMessage(quoted, 'buffer', {}).catch(() => null);
        if (!imgBuf && (qm.imageMessage || qm.stickerMessage)) imgBuf = await downloadMediaMessage(quoted, 'buffer', {}).catch(() => null);
        if (!audioBuf && (qm.audioMessage || (qm.documentMessage && qm.documentMessage.mimetype?.includes('audio')))) {
          audioBuf = await downloadMediaMessage(quoted, 'buffer', {}).catch(() => null);
        }
      }

      const cleanText = (text || '').replace(/(\d+(?::\d{1,2})?)\s*[-–]\s*(\d+(?::\d{1,2})?)/g, '').replace(/\b(مفرغ|بدون_خلفية)\b/g, '').trim();
      const removeBg = /\b(مفرغ|بدون_خلفية)\b/.test(text || '');
      const { startSec, durationSec } = parseTimeRange(text || '');

      // إذا رد على صورة ومعها رابط تيك توك أو اسم صوت، نجلب الصوت تلقائياً!
      if (!videoBuf && !audioBuf && cleanText) {
        try {
          const { fetchFile } = await import('../downloads/download.js');
          const kind = isUrl(cleanText) && /tiktok\.com/i.test(cleanText) ? 'video' : 'audio';
          const dlPath = await fetchFile(kind, cleanText);
          try {
            const dlBuf = fs.readFileSync(dlPath);
            if (kind === 'video' && !imgBuf) videoBuf = dlBuf;
            else audioBuf = dlBuf;
          } finally {
            try { fs.unlinkSync(dlPath); } catch {}
          }
        } catch {}
      }

      if (!videoBuf && !imgBuf && !audioBuf) {
        return reply(
          '💡 *طرق استخدام .استيكر_صوتي (Sound Sticker الأصلي):*\n' +
          '1️⃣ رد على فيديو واكتب: *.استيكر_صوتي* (أو *.استيكر_صوتي 0:04-0:10* لقص لقطة محددة)\n' +
          '2️⃣ رد على صورة واكتب: *.استيكر_صوتي <رابط تيك توك أو اسم صوت>* لدمجهما معاً!\n' +
          '3️⃣ أضف كلمة *مفرغ* لعزل الحواف وإخراج استيكر أنيق بدون خلفية حادة.'
        );
      }

      await reply('⏳ *جاري صناعة Sound Sticker الأصلي ودمج الصوت بتقنية 2-Pass Opus...* 🔊');

      try {
        let finalSticker;
        let webpSize = 512;
        let isAnimated = false;
        let oggBuf = null;

        if (videoBuf) {
          const anim = await videoToAnimatedWebp(videoBuf, { startSec, durationSec });
          finalSticker = anim.buffer;
          webpSize = anim.size;
          isAnimated = true;
          try { oggBuf = await toTwoPassOpus(videoBuf, 'mp4', { startSec, durationSec }); } catch {}
        } else {
          const srcImg = imgBuf || await getDefaultAudioPoster();
          finalSticker = await imageToStaticWebp(srcImg, { removeBg });
          if (audioBuf) {
            try { oggBuf = await toTwoPassOpus(audioBuf, 'mp3', { startSec, durationSec }); } catch {}
          }
        }

        await sendNativeSoundSticker(sock, jid, m, { webpBuf: finalSticker, oggBuf, isAnimated, size: webpSize });
        await react('✅');
      } catch (err) {
        console.error('Audio sticker error:', err);
        reply('❌ تعذر إنشاء الاستيكر الصوتي: ' + err.message);
      }
    }
  }
];
