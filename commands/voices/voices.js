// ══════════════════════════════════════════════════════════════
// 🎙️ NO & NO - REAL VOICE, TTS & FFMPEG AUDIO EFFECTS
// ══════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import { safeSendAudio } from '../../lib/utils.js';
import { synthesizeEdgeTTS, getUserVoice } from '../../lib/tts.js';

const execFileAsync = promisify(execFile);
const FFMPEG_BIN = ffmpegInstaller?.path || 'ffmpeg';

export default [
  {
    name: 'تحدث',
    aliases: ['صوت', 'فويس', 'قل', 'انطق', 'tts'],
    desc: 'تحويل النص إلى فويس صوتي طبيعي باللغة العربية وإرساله كريكورد',
    usage: ['.تحدث <النص الذي تريده>'],
    async run({ sock, jid, m, sender, text, reply }) {
      if (!text) return reply('💡 اكتب النص الذي تريد تحويله لصوت: *.تحدث مرحباً بكم في بوت NO & NO*');
      try {
        let buf = await synthesizeEdgeTTS(text, getUserVoice(sender)).catch(() => null);
        if (!buf?.length) {
          const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=ar&client=tw-ob&q=${encodeURIComponent(text.slice(0, 200))}`;
          const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) });
          if (res.ok) buf = Buffer.from(await res.arrayBuffer());
        }
        if (!buf?.length) return reply('❌ تعذر توليد الصوت حالياً.');
        await safeSendAudio(sock, jid, buf, { ptt: true, quoted: m });
      } catch (e) {
        reply(`❌ تعذر توليد الصوت: ${e.message}`);
      }
    }
  },

  {
    name: 'مؤثرات_الصوت',
    aliases: ['تضخيم', 'سريع', 'بطيء', 'روبوت'],
    desc: 'تطبيق تأثيرات صوتية حقيقية (تضخيم / سريع / بطيء / روبوت) على الفويس عبر FFmpeg',
    usage: ['رد على أي فويس واكتب: .تضخيم أو .سريع أو .بطيء أو .روبوت'],
    async run({ sock, jid, m, text, cmd, usedCmd, getMedia, reply }) {
      const media = await getMedia(['audioMessage']).catch(() => null);
      if (!media?.buffer) {
        return reply('🎙️ *رد على رسالة صوتية أو فويس* ثم اكتب أحد المؤثرات:\n• `.تضخيم` (صوت عميق وفخم)\n• `.سريع` (تسريع الصوت)\n• `.بطيء` (تبطيء سينمائي)\n• `.روبوت` (تأثير روبوت وصدى)');
      }

      const mode = String(text || usedCmd || cmd?.name || 'روبوت').toLowerCase();
      let filter = 'aecho=0.8:0.88:40:0.4';
      let label = 'صدى وروبوت 🤖';
      if (mode.includes('تضخيم') || mode.includes('عميق')) {
        filter = 'asetrate=44100*0.78,aresample=44100,atempo=1.15';
        label = 'تضخيم وعمق 🔊';
      } else if (mode.includes('سريع')) {
        filter = 'atempo=1.45';
        label = 'سريع ⚡';
      } else if (mode.includes('بطيء')) {
        filter = 'atempo=0.75';
        label = 'بطيء 🐢';
      }

      const tmpIn = path.join(process.cwd(), `tmp_in_${Date.now()}.ogg`);
      const tmpOut = path.join(process.cwd(), `tmp_out_${Date.now()}.ogg`);
      try {
        fs.writeFileSync(tmpIn, media.buffer);
        await execFileAsync(FFMPEG_BIN, ['-y', '-i', tmpIn, '-af', filter, '-c:a', 'libopus', tmpOut]);
        const outBuf = fs.readFileSync(tmpOut);
        await sock.sendMessage(jid, {
          audio: outBuf,
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true
        }, { quoted: m });
      } catch (e) {
        return reply(`❌ تعذر معالجة الصوت (${label}): ${e.message}`);
      } finally {
        try { if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn); } catch {}
        try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
      }
    }
  }
];
