import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import ffmpegStatic from 'ffmpeg-static';
import { getUserVoice, setUserVoice, synthesizeEdgeTTS } from '../../lib/tts.js';
import { queryCustomAI } from '../../lib/no_ai_engine.js';
import { activeSubBots, SESSIONS_DIR } from '../../lib/subbot_server.js';
import { db, saveNow } from '../../lib/db.js';
import { numOf } from '../../lib/utils.js';

const execFileAsync = promisify(execFile);
const FFMPEG = ffmpegStatic || 'ffmpeg';

export default [
  {
    name: 'اختيار_الصوت',
    aliases: ['صوت_التحويل', 'tts_voice'],
    category: 'voices',
    desc: 'اختيار الصوت البشري المستخدم في القراءة والأغاني (شاكر / سلمى / حامد / زارية)',
    usage: ['.اختيار_الصوت شاكر', '.اختيار_الصوت سلمى'],
    async run({ sender, args, reply, react }) {
      const choice = (args[0] || '').trim();
      if (!choice) {
        return reply(
          `╭━━━〔 🎙️ *اختيار الصوت البشري* 〕━━━╮\n` +
          `│ • الصوت الحالي: \`${getUserVoice(sender)}\`\n` +
          `│ • المتاح: \`شاكر\` | \`سلمى\` | \`حامد\` | \`زارية\`\n` +
          `│ • مثال: \`.اختيار_الصوت سلمى\`\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      }
      const set = setUserVoice(sender, choice);
      if (!set) return reply('❌ صوت غير معروف. المتاح: `شاكر`، `سلمى`، `حامد`، `زارية`.');
      await react('🎙️');
      return reply(`✅ تم تعيين صوتك الافتراضي إلى *${choice}* (\`${set}\`).`);
    }
  },
  {
    name: 'صنع_اغنية',
    aliases: ['اغنية_ذكاء', 'make_song'],
    category: 'voices',
    desc: 'تأليف وغناء مقطع صوتي بالصوت البشري مع موسيقى خلفية مدمجة عبر FFmpeg',
    usage: ['.صنع_اغنية عن النجاح والطموح'],
    async run({ sock, jid, m, sender, text, reply, react }) {
      const topic = (text || '').trim();
      if (!topic) return reply('🎵 *الاستخدام:* `.صنع_اغنية <الموضوع أو الكلمات>`');
      await react('🎵');
      const lyricsRes = await queryCustomAI(`song_${sender}`, `اكتب 4 أبيات غنائية قصيرة موزونة وملهمة بالعربية عن (${topic}) بدون أي مقدمات أو عناوين، فقط الأبيات:`, '1');
      const rawLyrics = typeof lyricsRes === 'string' ? lyricsRes : (lyricsRes?.text || topic);
      const cleanLyrics = String(rawLyrics).replace(/[*_#`]/g, '').trim() || topic;
      const voiceBuf = await synthesizeEdgeTTS(cleanLyrics, getUserVoice(sender)).catch(() => null);
      if (!voiceBuf?.length) return reply('❌ تعذر توليد الصوت البشري حالياً.');

      const tmpDir = path.join(os.tmpdir(), 'no-and-no-bot');
      fs.mkdirSync(tmpDir, { recursive: true });
      const vPath = path.join(tmpDir, `v_${Date.now()}.mp3`);
      const outPath = path.join(tmpDir, `song_${Date.now()}.mp3`);
      fs.writeFileSync(vPath, voiceBuf);

      try {
        // دمج الصوت البشري مع خلفية موسيقية هادئة مولدة بـ FFmpeg
        await execFileAsync(FFMPEG, [
          '-y',
          '-i', vPath,
          '-f', 'lavfi', '-i', 'aevalsrc=0.04*sin(2*PI*220*t)+0.03*sin(2*PI*330*t):s=24000',
          '-filter_complex', '[0:a]volume=1.3[v];[1:a]lowpass=f=700,volume=0.35[bg];[v][bg]amix=inputs=2:duration=first:dropout_transition=2',
          '-c:a', 'libmp3lame', '-b:a', '128k',
          outPath
        ], { timeout: 25000 });
        const songBuf = fs.readFileSync(outPath);
        await sock.sendMessage(jid, { audio: songBuf, mimetype: 'audio/mpeg', ptt: false }, { quoted: m });
        await reply(`🎵 *الكلمات:*\n${cleanLyrics}`);
      } catch {
        await sock.sendMessage(jid, { audio: voiceBuf, mimetype: 'audio/mpeg', ptt: false }, { quoted: m });
      } finally {
        try { fs.unlinkSync(vPath); } catch {}
        try { fs.unlinkSync(outPath); } catch {}
      }
    }
  },
  {
    name: 'فيديو_ذكاء',
    aliases: ['فيديو_ai', 'ai_video'],
    category: 'ai',
    desc: 'توليد فيديو MP4 متحرك حقيقي بالذكاء الاصطناعي من وصفك بالعربية أو الإنجليزية',
    usage: ['.فيديو_ذكاء مقاتل ساموراي تحت المطر في طوكيو'],
    async run({ sock, jid, m, sender, text, reply, react }) {
      const prompt = (text || '').trim();
      if (!prompt) return reply('🎬 *الاستخدام:* `.فيديو_ذكاء <وصف المشهد>`');
      await react('🎬');
      const enRes = await queryCustomAI(`vid_${sender}`, `Translate this scene description to a vivid cinematic English image prompt only (max 25 words, no extra text):\n${prompt}`, '1');
      const rawEn = typeof enRes === 'string' ? enRes : (enRes?.text || prompt);
      const cleanEn = String(rawEn).replace(/["`\n]/g, ' ').trim();
      const imgUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanEn)}?width=720&height=720&nologo=true`;
      const imgRes = await fetch(imgUrl, { signal: AbortSignal.timeout(25000) }).catch(() => null);
      if (!imgRes?.ok) return reply('❌ تعذر توليد المشهد حالياً، حاول بعد لحظات.');
      const imgBuf = Buffer.from(await imgRes.arrayBuffer());

      const tmpDir = path.join(os.tmpdir(), 'no-and-no-bot');
      fs.mkdirSync(tmpDir, { recursive: true });
      const imgPath = path.join(tmpDir, `ai_vid_${Date.now()}.jpg`);
      const mp4Path = path.join(tmpDir, `ai_vid_${Date.now()}.mp4`);
      fs.writeFileSync(imgPath, imgBuf);

      try {
        await execFileAsync(FFMPEG, [
          '-y',
          '-loop', '1',
          '-i', imgPath,
          '-vf', "zoompan=z='min(zoom+0.0025,1.35)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=125:s=720x720:fps=25",
          '-t', '5',
          '-c:v', 'libx264',
          '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart',
          mp4Path
        ], { timeout: 35000 });
        const vidBuf = fs.readFileSync(mp4Path);
        await sock.sendMessage(jid, { video: vidBuf, caption: `🎬 *فيديو الذكاء الاصطناعي:*\n✨ ${prompt}` }, { quoted: m });
      } catch (e) {
        await sock.sendMessage(jid, { image: imgBuf, caption: `🖼️ تعذر التحريك، إليك المشهد:\n${prompt}` }, { quoted: m });
      } finally {
        try { fs.unlinkSync(imgPath); } catch {}
        try { fs.unlinkSync(mp4Path); } catch {}
      }
    }
  },
  {
    name: 'حذف_بوت',
    aliases: ['ازالة_فرعي', 'delete_subbot'],
    category: 'owner',
    owner: true,
    desc: 'فصل وحذف جلسة بوت فرعي نهائياً من السيرفر وقاعدة البيانات — للمطور فقط',
    usage: ['.حذف_بوت 201551298776'],
    async run({ args, reply, react }) {
      let phone = numOf(args[0] || '');
      if (phone.startsWith('01') && phone.length === 11) phone = '2' + phone;
      if (!phone || phone.length < 10) return reply('🗑️ *الاستخدام:* `.حذف_بوت <رقم_البوت_الفرعي>`');
      await react('🗑️');
      const live = activeSubBots.get(phone);
      if (live) {
        try { await live.sock?.logout?.(); } catch {}
        try { live.sock?.end?.(); } catch {}
        activeSubBots.delete(phone);
      }
      if (db.settings?.subBots?.[phone]) delete db.settings.subBots[phone];
      try { fs.rmSync(path.join(SESSIONS_DIR, `sub_${phone}`), { recursive: true, force: true }); } catch {}
      saveNow();
      return reply(`🗑️ *تم فصل وحذف البوت الفرعي +${phone} نهائياً!*`);
    }
  }
];
