// ══════════════════════════════════════════════════════════════
// 🎨🎙️ NO & NO — باقة الأوامر الإبداعية والتفاعلية الجديدة
// 7) .دوبلاج  •  8) .ميم_سريع  •  17) .تحويل_شعار  •  18) .حكم_ذكي
// ══════════════════════════════════════════════════════════════

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import sharp from 'sharp';
import ffmpegStatic from 'ffmpeg-static';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import { synthesizeEdgeTTS } from '../../lib/tts.js';

const FFMPEG_BIN = (ffmpegStatic && fs.existsSync(ffmpegStatic))
  ? ffmpegStatic
  : ((ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path)) ? ffmpegInstaller.path : 'ffmpeg');
import { queryMultimodalAI } from '../../lib/no_ai_engine.js';

const execFileAsync = promisify(execFile);

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapTextLines(text, maxChars = 28, maxLines = 4) {
  const words = String(text || '').trim().split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) { cur = w; continue; }
    if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

const DUB_STYLES = {
  دراما: {
    voice: 'ar-EG-ShakirNeural',
    label: '🎭 درامي سينمائي',
    filter: 'asetrate=24000*0.92,aresample=24000,atempo=0.98,aecho=0.8:0.7:120:0.25'
  },
  اخبار: {
    voice: 'ar-SA-HamedNeural',
    label: '📰 نشرة أخبار',
    filter: 'highpass=f=120,equalizer=f=3000:t=q:w=1:g=4,atempo=1.06'
  },
  أخبار: {
    voice: 'ar-SA-HamedNeural',
    label: '📰 نشرة أخبار',
    filter: 'highpass=f=120,equalizer=f=3000:t=q:w=1:g=4,atempo=1.06'
  },
  رعب: {
    voice: 'ar-EG-ShakirNeural',
    label: '👻 رعب وتشويق',
    filter: 'asetrate=24000*0.76,aresample=24000,atempo=1.05,aecho=0.8:0.85:180:0.45'
  },
  كوميدي: {
    voice: 'ar-EG-SalmaNeural',
    label: '😂 كوميدي سريع',
    filter: 'asetrate=24000*1.12,aresample=24000,atempo=1.08'
  },
  حماس: {
    voice: 'ar-AE-HamdanNeural',
    label: '🔥 حماسي إعلاني',
    filter: 'equalizer=f=150:t=q:w=1:g=5,equalizer=f=3500:t=q:w=1:g=4,atempo=1.08'
  },
  همس: {
    voice: 'ar-LB-LaylaNeural',
    label: '🌙 هادئ وعميق',
    filter: 'volume=0.85,aecho=0.6:0.7:90:0.22,atempo=0.93'
  }
};

export default [
  // 7) .دوبلاج <النمط> <النص>
  {
    name: 'دوبلاج',
    aliases: ['صوت_فلم', 'تمثيل_صوتي', 'dub'],
    desc: 'تحويل أي نص لمشهد دوبلاج درامي أو إخباري أو رعب أو كوميدي بفويس واقعي',
    usage: [
      '.دوبلاج دراما في ليلة مظلمة، تغير كل شيء',
      '.دوبلاج اخبار عاجل: إطلاق التحديث الجديد',
      '.دوبلاج رعب هل سمعت هذا الصوت خلف الباب؟'
    ],
    async run({ sock, jid, m, args, quotedText, reply, react }) {
      const first = String(args?.[0] || '').trim().toLowerCase();
      const style = DUB_STYLES[first];
      const msgText = style
        ? (args.slice(1).join(' ').trim() || quotedText || '')
        : (args.join(' ').trim() || quotedText || '');

      if (!msgText) {
        const list = Object.entries(DUB_STYLES)
          .filter(([k]) => k !== 'أخبار')
          .map(([k, v]) => `│ • \`.دوبلاج ${k} <النص>\` — ${v.label}`)
          .join('\n');
        return reply(
          `╭━━━〔 🎬 *استوديو الدوبلاج الصوتي* 〕━━━╮\n│\n${list}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n` +
          `💡 مثال: \`.دوبلاج دراما لا أحد ينسى من وقف بجانبه\``
        );
      }

      const sel = style || DUB_STYLES.دراما;
      await react('🎬');
      const tmpIn = path.join(os.tmpdir(), `dub_in_${Date.now()}.mp3`);
      const tmpOut = path.join(os.tmpdir(), `dub_out_${Date.now()}.ogg`);
      try {
        const rawBuf = await synthesizeEdgeTTS(msgText, sel.voice);
        if (!rawBuf || rawBuf.length < 500) {
          return reply('❌ تعذر توليد الصوت حالياً، جرب مرة أخرى.');
        }

        let finalBuf = rawBuf;
        let mime = 'audio/mpeg';
        try {
          fs.writeFileSync(tmpIn, rawBuf);
          await execFileAsync(FFMPEG_BIN, [
            '-y', '-i', tmpIn,
            '-af', sel.filter,
            '-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on',
            tmpOut
          ], { timeout: 25000 });
          if (fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 500) {
            finalBuf = fs.readFileSync(tmpOut);
            mime = 'audio/ogg; codecs=opus';
          }
        } catch {}

        await sock.sendMessage(jid, {
          audio: finalBuf,
          mimetype: mime,
          ptt: true
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ خطأ في الدوبلاج: ${e.message}`);
      } finally {
        try { fs.rmSync(tmpIn, { force: true }); } catch {}
        try { fs.rmSync(tmpOut, { force: true }); } catch {}
      }
    }
  },

  // 8) .ميم_سريع <نص فوق> | <نص تحت>
  {
    name: 'ميم_سريع',
    aliases: ['ميم_على_صورة', 'اكتب_ميم', 'quick_meme'],
    desc: 'كتابة نص ميم كلاسيكي بخط عريض على أي صورة أو ستيكر في لحظة',
    usage: ['رد على صورة واكتب: .ميم_سريع لما تقرر تذاكر | والنت يفصل'],
    async run({ sock, jid, m, text, getMedia, reply, react }) {
      const media = await getMedia(['imageMessage', 'stickerMessage']).catch(() => null);
      if (!media?.buffer) {
        return reply('🖼️ *ابعت صورة أو اعمل رد عليها* واكتب:\n`.ميم_سريع النص فوق | النص تحت`');
      }

      const raw = String(text || '').trim();
      if (!raw) {
        return reply('💡 اكتب النص بعد الأمر، مثال:\n`.ميم_سريع لما تصحى بدري | وتلاقي اليوم إجازة`');
      }

      const [topText = '', bottomText = ''] = raw.split('|').map(s => s.trim());
      await react('😂');
      try {
        const base = await sharp(media.buffer)
          .resize({ width: 1080, height: 1080, fit: 'inside', withoutEnlargement: false })
          .jpeg({ quality: 92 })
          .toBuffer();
        const meta = await sharp(base).metadata();
        const w = meta.width || 1080;
        const h = meta.height || 1080;
        const fsSize = Math.max(36, Math.round(w * 0.068));

        const topLines = wrapTextLines(topText, 24, 2);
        const botLines = wrapTextLines(bottomText, 24, 2);

        const renderLines = (lines, startY) =>
          lines.map((ln, idx) =>
            `<text x="${w / 2}" y="${startY + idx * (fsSize * 1.18)}" text-anchor="middle"
              font-family="DejaVu Sans, Noto Sans Arabic, Arial, sans-serif"
              font-size="${fsSize}" font-weight="900"
              fill="#ffffff" stroke="#000000" stroke-width="${Math.max(5, Math.round(fsSize * 0.14))}"
              paint-order="stroke fill">${escapeXml(ln)}</text>`
          ).join('\n');

        const svg = `
          <svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
            ${topLines.length ? renderLines(topLines, Math.round(fsSize * 1.25)) : ''}
            ${botLines.length ? renderLines(botLines, h - Math.round(fsSize * (0.65 + (botLines.length - 1) * 1.18))) : ''}
          </svg>
        `;

        const out = await sharp(base)
          .composite([{ input: Buffer.from(svg), blend: 'over' }])
          .jpeg({ quality: 93 })
          .toBuffer();

        await sock.sendMessage(jid, {
          image: out,
          caption: '😂 *تم تجهيز الميم بنجاح!*'
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر تصميم الميم: ${e.message}`);
      }
    }
  },

  // 17) .تحويل_شعار <النص>
  {
    name: 'تحويل_شعار',
    aliases: ['شعار_جروب', 'لوجو_دائري', 'circle_logo'],
    desc: 'تصميم لوجو وشعار دائري فخم مناسب لصورة الجروب أو البروفايل',
    usage: ['.تحويل_شعار NO & NO', '.تحويل_شعار شلة الأبطال'],
    async run({ sock, jid, m, text, pushName, reply, react }) {
      const label = String(text || pushName || 'NO & NO').trim().slice(0, 22);
      const safe = escapeXml(label);
      const fontSize = label.length > 14 ? 46 : label.length > 8 ? 60 : 76;

      await react('🎨');
      try {
        const svg = `
          <svg width="640" height="640" viewBox="0 0 640 640" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="ring" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#00f0ff"/>
                <stop offset="50%" stop-color="#8b5cf6"/>
                <stop offset="100%" stop-color="#ff2a9d"/>
              </linearGradient>
              <radialGradient id="core" cx="50%" cy="42%" r="60%">
                <stop offset="0%" stop-color="#1e293b"/>
                <stop offset="100%" stop-color="#050816"/>
              </radialGradient>
              <filter id="g" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="8" result="b"/>
                <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
              </filter>
            </defs>
            <circle cx="320" cy="320" r="296" fill="url(#core)" stroke="url(#ring)" stroke-width="14"/>
            <circle cx="320" cy="320" r="264" fill="none" stroke="url(#ring)" stroke-width="2" stroke-dasharray="14 10" opacity="0.75"/>
            <text x="320" y="316" text-anchor="middle" dominant-baseline="middle"
                  font-family="DejaVu Sans, Noto Sans Arabic, Arial, sans-serif"
                  font-size="${fontSize}" font-weight="900" fill="#ffffff" filter="url(#g)">
              ${safe}
            </text>
            <text x="320" y="425" text-anchor="middle"
                  font-family="DejaVu Sans, Arial, sans-serif"
                  font-size="20" font-weight="700" letter-spacing="5" fill="#94a3b8">
              OFFICIAL LOGO
            </text>
          </svg>
        `;
        const buf = await sharp(Buffer.from(svg)).png().toBuffer();
        await sock.sendMessage(jid, {
          image: buf,
          caption: `✨ *تم تصميم الشعار الدائري:* *${label}*\n💡 _جاهز لتعيينه صورة للجروب أو البروفايل!_`
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر تصميم الشعار: ${e.message}`);
      }
    }
  },

  // 18) .حكم_ذكي <الموضوع>
  {
    name: 'حكم_ذكي',
    aliases: ['حكمة_صورة', 'كارت_حكمة', 'wisdom_card'],
    desc: 'توليد حكمة أو مقولة ملهمة بالذكاء الاصطناعي وتصميمها كصورة جاهزة للستوري والحالة',
    usage: ['.حكم_ذكي النجاح', '.حكم_ذكي الصبر'],
    async run({ sock, jid, m, sender, text, reply, react }) {
      const topic = String(text || 'النجاح والصبر').trim();
      await react('📜');
      try {
        const aiRes = await queryMultimodalAI(
          sender || jid,
          `اكتب حكمة عربية بليغة وملهمة وقصيرة جداً (جملة واحدة فقط، أقل من 16 كلمة، بدون علامات تنصيص أو شرح أو إيموجي) عن موضوع: ${topic}`,
          null,
          { historyOverride: [], saveHistory: false }
        );
        const quote = String(aiRes?.text || 'من صبر على الطريق وصل، ومن زرع الخير حصد الأثر الجميل.')
          .replace(/["'«»“”`]/g, '')
          .split('\n')[0]
          .trim()
          .slice(0, 120);

        const lines = wrapTextLines(quote, 26, 4);
        const textSvg = lines.map((ln, idx) =>
          `<text x="540" y="${540 + idx * 92}" text-anchor="middle"
                 font-family="DejaVu Sans, Noto Sans Arabic, Arial, sans-serif"
                 font-size="58" font-weight="800" fill="#f8fafc">${escapeXml(ln)}</text>`
        ).join('\n');

        const svg = `
          <svg width="1080" height="1350" viewBox="0 0 1080 1350" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#070b14"/>
                <stop offset="50%" stop-color="#0f172a"/>
                <stop offset="100%" stop-color="#1e1b4b"/>
              </linearGradient>
              <linearGradient id="gold" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#f5c542"/>
                <stop offset="100%" stop-color="#38bdf8"/>
              </linearGradient>
            </defs>
            <rect width="1080" height="1350" fill="url(#bg)"/>
            <rect x="64" y="64" width="952" height="1222" rx="40" fill="none" stroke="url(#gold)" stroke-width="4" opacity="0.7"/>
            <text x="540" y="250" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif"
                  font-size="140" font-weight="900" fill="url(#gold)" opacity="0.85">“</text>
            ${textSvg}
            <line x1="360" y1="1030" x2="720" y2="1030" stroke="url(#gold)" stroke-width="3" opacity="0.75"/>
            <text x="540" y="1105" text-anchor="middle" font-family="DejaVu Sans, Noto Sans Arabic, Arial, sans-serif"
                  font-size="30" font-weight="700" fill="#94a3b8">${escapeXml(topic)}</text>
            <text x="540" y="1195" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif"
                  font-size="22" font-weight="700" letter-spacing="6" fill="#64748b">NO &amp; NO</text>
          </svg>
        `;
        const buf = await sharp(Buffer.from(svg)).png().toBuffer();
        await sock.sendMessage(jid, {
          image: buf,
          caption: `📜 *حكمة عن ${topic}:*\n“${quote}”\n\n✨ _جاهزة للمشاركة على الحالة (Status)_`
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر تصميم كارت الحكمة: ${e.message}`);
      }
    }
  }
];
