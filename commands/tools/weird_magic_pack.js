// ══════════════════════════════════════════════════════════════
// 🌀✨ NO & NO — باقة الأوامر الغريبة والعجيبة (Weird Magic Pack)
// 1) .رسالة_مخفية / .فك_المخفية  •  2) .تأثير_تايبنج  •  3) .عداد_حي
// 7) .تحويل_فضائي  •  8) .حلم_غريب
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
import { numOf, resolvePhone } from '../../lib/utils.js';

const FFMPEG_BIN = (ffmpegStatic && fs.existsSync(ffmpegStatic))
  ? ffmpegStatic
  : ((ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path)) ? ffmpegInstaller.path : 'ffmpeg');
import { queryMultimodalAI } from '../../lib/no_ai_engine.js';

const execFileAsync = promisify(execFile);

// خزينة الرسائل المخفية (المقفولة بالاسم)
const lockedMessages = new Map();

function makeMsgCode() {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

export default [
  // 1) .رسالة_مخفية <@منشن> <الرسالة>
  {
    name: 'رسالة_مخفية',
    aliases: ['همسة_مقفولة', 'سر_مقفول', 'whisper'],
    desc: 'إرسال رسالة مقفولة داخل الجروب لا يستطيع قراءتها إلا الشخص المحدّد بالمنشن',
    usage: ['.رسالة_مخفية @العضو رسالتك السرية'],
    group: true,
    async run({ sock, jid, sender, target, mentioned, args, reply, react }) {
      const targetJid = target || mentioned?.[0];
      if (!targetJid) {
        return reply('🔒 *منشن الشخص أو رد على رسالته!*\nمثال: `.رسالة_مخفية @العضو هقولك سر مهم`');
      }

      const secret = args
        .filter(a => !/^@\d+$/.test(a))
        .join(' ')
        .trim();

      if (!secret) {
        return reply('💡 اكتب نص الرسالة السرية بعد المنشن!\nمثال: `.رسالة_مخفية @العضو افتكر الميعاد بكرة`');
      }

      const code = makeMsgCode();
      const targetNum = numOf(resolvePhone(targetJid) || targetJid);
      const senderNum = numOf(resolvePhone(sender) || sender);

      lockedMessages.set(code, {
        code,
        jid,
        secret,
        targetNum,
        senderNum,
        createdAt: Date.now()
      });

      // تنظيف الرسائل القديمة بعد 24 ساعة
      if (lockedMessages.size > 500) {
        const oldest = lockedMessages.keys().next().value;
        lockedMessages.delete(oldest);
      }

      await react('🔒');
      return reply(
        `╭━━━〔 🔒 *رسالة مخفية ومقفولة* 〕━━━╮\n` +
        `│\n` +
        `│ 🕵️ *من:* @${senderNum}\n` +
        `│ 🎯 *إلى:* @${targetNum}\n` +
        `│ 🔑 *كود الرسالة:* \`${code}\`\n` +
        `│\n` +
        `│ 🔓 *لقراءتها (للمستلم فقط في الخاص أو الجروب):*\n` +
        `│ اكتب: \`.فك_المخفية ${code}\`\n` +
        `│\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
        [sender, targetJid]
      );
    }
  },

  // فك وقراءة الرسالة المخفية
  {
    name: 'فك_المخفية',
    aliases: ['اقرا_الهمسة', 'فتح_السر', 'open_whisper'],
    desc: 'فتح وقراءة رسالة مخفية مقفولة باسمك باستخدام الكود (يفضّل في الخاص)',
    usage: ['.فك_المخفية A1B2C3'],
    async run({ sock, jid, isGroup, sender, args, reply, react }) {
      const code = String(args?.[0] || '').trim().toUpperCase();
      if (!code) {
        return reply('🔑 اكتب كود الرسالة المخفية بعد الأمر.\nمثال: `.فك_المخفية A1B2C3`');
      }

      const entry = lockedMessages.get(code);
      if (!entry) {
        return reply('❌ الكود غير صحيح أو انتهت صلاحية الرسالة المخفية.');
      }

      const myNum = numOf(resolvePhone(sender) || sender);
      const allowed = myNum && (myNum === entry.targetNum || myNum === entry.senderNum);
      if (!allowed) {
        await react('🚫');
        return reply('🚫 *هذه الرسالة مقفولة وليست لك!* لا يمكن قراءتها إلا من قِبل صاحب المنشن.');
      }

      await react('🔓');
      const revealed =
        `╭━━━〔 🔓 *رسالة سرية مفتوحة* 〕━━━╮\n` +
        `│ 🔑 *الكود:* \`${code}\`\n` +
        `│ 🕵️ *من:* @${entry.senderNum}\n` +
        `│\n` +
        `│ 💬 *الرسالة:*\n` +
        `│ ${entry.secret}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;

      // لو اتكتبت في الجروب نحاول إرسالها في الخاص لحفظ السرية
      if (isGroup) {
        try {
          const dmJid = sender.includes('@') ? sender : `${myNum}@s.whatsapp.net`;
          await sock.sendMessage(dmJid, { text: revealed, mentions: [`${entry.senderNum}@s.whatsapp.net`] });
          return reply('📬 *تم إرسال الرسالة السرية إلى خاصك للحفاظ على خصوصيتها!*');
        } catch {}
      }

      return reply(revealed, [`${entry.senderNum}@s.whatsapp.net`]);
    }
  },

  // 2) .تأثير_تايبنج <النص> — تعديل الرسالة حرف بحرف لايف أمام الجميع
  {
    name: 'تأثير_تايبنج',
    aliases: ['تايبنج', 'كتابة_حية', 'typewriter'],
    desc: 'إرسال رسالة تتعدل حرفاً وراء حرف أمام الجميع وكأن البوت يكتبها لايف',
    usage: ['.تأثير_تايبنج أهلاً بكم في عالم NO & NO'],
    async run({ sock, jid, m, text, reply, react }) {
      const fullText = String(text || '').trim().slice(0, 140);
      if (!fullText) {
        return reply('⌨️ اكتب الجملة بعد الأمر.\nمثال: `.تأثير_تايبنج مفاجأة جامدة جاية دلوقتي!`');
      }

      await react('⌨️');
      try {
        const sent = await sock.sendMessage(jid, { text: '▌' }, { quoted: m });
        if (!sent?.key) throw new Error('لم يتم إرسال الرسالة الأساسية.');

        // نقسمها إلى ~10-14 تحديث لتكون سريعة ولا تسبب ضغطاً على واتساب
        const step = Math.max(1, Math.ceil(fullText.length / 12));
        for (let i = step; i < fullText.length; i += step) {
          await new Promise(r => setTimeout(r, 420));
          await sock.sendMessage(jid, {
            text: `${fullText.slice(0, i)}▌`,
            edit: sent.key
          }).catch(() => {});
        }
        await new Promise(r => setTimeout(r, 380));
        await sock.sendMessage(jid, {
          text: fullText,
          edit: sent.key
        });
      } catch (e) {
        return reply(`❌ تعذر تنفيذ تأثير الكتابة الحية: ${e.message}`);
      }
    }
  },

  // 3) .عداد_حي <ثواني> <الرسالة> — عداد تنازلي حي يتعدل في نفس الرسالة
  {
    name: 'عداد_حي',
    aliases: ['عداد', 'live_countdown'],
    desc: 'عد تنازلي حي يتعدل أمام الجميع في نفس الرسالة ثم يظهر المفاجأة عند الصفر',
    usage: ['.عداد_حي 5 ابدأ التحدي الآن!'],
    async run({ sock, jid, m, args, reply, react }) {
      const rawSec = parseInt(args?.[0], 10);
      const seconds = Number.isNaN(rawSec) ? 5 : Math.max(3, Math.min(15, rawSec));
      const finalMsg = args.slice(Number.isNaN(rawSec) ? 0 : 1).join(' ').trim() || 'BOOM! 💥 انتهى العد التنازلي!';

      await react('⏳');
      try {
        const sent = await sock.sendMessage(jid, {
          text: `⏳ *العد التنازلي:*  *[ ${seconds} ]*`
        }, { quoted: m });
        if (!sent?.key) throw new Error('تعذر إرسال العداد.');

        for (let s = seconds - 1; s >= 1; s--) {
          await new Promise(r => setTimeout(r, 1000));
          await sock.sendMessage(jid, {
            text: `⏳ *العد التنازلي:*  *[ ${s} ]*`,
            edit: sent.key
          }).catch(() => {});
        }

        await new Promise(r => setTimeout(r, 1000));
        await sock.sendMessage(jid, {
          text: `💥 *انطلاق!* 💥\n\n${finalMsg}`,
          edit: sent.key
        });
      } catch (e) {
        return reply(`❌ تعذر تشغيل العداد الحي: ${e.message}`);
      }
    }
  },

  // 7) .تحويل_فضائي — تحويل صوت لصوت فضائي أو صورة لصورة سايبورج فضائية
  {
    name: 'تحويل_فضائي',
    aliases: ['فضائي', 'alien_mode'],
    desc: 'تحويل أي فويس لصوت كائن فضائي أو أي صورة لتأثير سايبورج نيون فضائي غريب',
    usage: ['رد على فويس أو صورة واكتب: .تحويل_فضائي'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getMedia(['audioMessage', 'imageMessage', 'stickerMessage']).catch(() => null);
      if (!media?.buffer) {
        return reply('👽 *ابعت أو اعمل رد على (فويس نوت) أو (صورة)* واكتب: *.تحويل_فضائي*');
      }

      await react('👽');

      // إذا كانت وسائط صوتية -> فلتر صوت فضائي via FFmpeg
      if (media.type === 'audioMessage') {
        const tmpIn = path.join(os.tmpdir(), `alien_in_${Date.now()}.ogg`);
        const tmpOut = path.join(os.tmpdir(), `alien_out_${Date.now()}.ogg`);
        try {
          fs.writeFileSync(tmpIn, media.buffer);
          await execFileAsync(FFMPEG_BIN, [
            '-y', '-i', tmpIn,
            '-af', 'asetrate=44100*0.62,aresample=44100,atempo=1.22,flanger=delay=4:depth=5:speed=2,aecho=0.8:0.85:60|120:0.4|0.3',
            '-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on',
            tmpOut
          ], { timeout: 25000 });
          const outBuf = fs.readFileSync(tmpOut);
          await sock.sendMessage(jid, {
            audio: outBuf,
            mimetype: 'audio/ogg; codecs=opus',
            ptt: true
          }, { quoted: m });
          await react('✅');
          return;
        } catch (e) {
          return reply(`❌ تعذر تحويل الصوت لفضائي: ${e.message}`);
        } finally {
          try { fs.rmSync(tmpIn, { force: true }); } catch {}
          try { fs.rmSync(tmpOut, { force: true }); } catch {}
        }
      }

      // إذا كانت صورة -> تأثير سايبورج فضائي (عكس ألوان + نيون أخضر/بنفسجي + غليتش)
      try {
        const { data: raw, info } = await sharp(media.buffer)
          .negate({ alpha: false })
          .modulate({ saturation: 2.2, hue: 110, brightness: 1.05 })
          .linear(1.25, -14)
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });

        const { width: w, height: h, channels: ch } = info;
        const shift = Math.max(6, Math.round(w * 0.02));
        const out = Buffer.from(raw);
        for (let y = 0; y < h; y++) {
          const row = y * w * ch;
          for (let x = 0; x < w; x++) {
            const dst = row + x * ch;
            const gx = Math.min(w - 1, x + shift);
            out[dst + 1] = raw[row + gx * ch + 1];
          }
        }
        const finalImg = await sharp(out, { raw: { width: w, height: h, channels: ch } })
          .sharpen(1.5)
          .jpeg({ quality: 92 })
          .toBuffer();

        await sock.sendMessage(jid, {
          image: finalImg,
          caption: '👽 *تم التحويل إلى نمط الفضائي / السايبورج!*'
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        return reply(`❌ تعذر تحويل الصورة لفضائي: ${e.message}`);
      }
    }
  },

  // 8) .حلم_غريب <كلمة> — قصة حلم سوريالي بالذكاء الاصطناعي + صورة للحلم
  {
    name: 'حلم_غريب',
    aliases: ['حلم', 'surreal_dream'],
    desc: 'يحكي لك الذكاء الاصطناعي حلماً غريباً وسوريالياً حول كلمتك ويرسمه كصورة سينمائية',
    usage: ['.حلم_غريب بحر فوق السحاب', '.حلم_غريب قطة تطير'],
    async run({ sock, jid, m, sender, text, reply, react }) {
      const topic = String(text || 'مدينة عائمة بين النجوم').trim();
      await react('🌌');

      try {
        const storyRes = await queryMultimodalAI(
          sender || jid,
          `تخيّل واحكي حلماً غريباً وسوريالياً وممتعاً جداً باللغة العربية (4-6 جمل مشوّقة كأنك تحكي حلماً حدث فعلاً، بدون مقدمات) يدور حول: "${topic}".`,
          null,
          { historyOverride: [], saveHistory: false }
        );
        const story = String(storyRes?.text || `رأيت نفسي أطفو فوق سحابة من زجاج حول "${topic}" بينما كانت الساعات تدور للخلف والأبواب تفتح على محيطات في السماء.`).trim();

        const imgPromptRes = await queryMultimodalAI(
          sender || jid,
          `Write one short surrealist cinematic image prompt in English (no quotes, no extras) depicting a bizarre dream about: "${topic}". Style: Salvador Dali meets neon fantasy, 8k, atmospheric.`,
          null,
          { historyOverride: [], saveHistory: false }
        );
        const enPrompt = String(imgPromptRes?.text || `surreal bizarre dream scene about ${topic}, neon fantasy, floating islands, dramatic lighting, 8k`)
          .replace(/^["'`]+|["'`]+$/g, '')
          .trim();

        const seed = Math.floor(Math.random() * 99999999);
        const imgUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(enPrompt)}?model=flux&width=1024&height=1024&nologo=true&seed=${seed}`;
        let imgBuf = null;
        try {
          const r = await fetch(imgUrl, { signal: AbortSignal.timeout(30000) });
          if (r.ok) {
            const b = Buffer.from(await r.arrayBuffer());
            if (b.length > 5000) imgBuf = b;
          }
        } catch {}

        const caption =
          `╭━━━〔 🌌 *حلم غريب: ${topic}* 〕━━━╮\n\n` +
          `${story}\n\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;

        if (imgBuf) {
          await sock.sendMessage(jid, { image: imgBuf, caption }, { quoted: m });
        } else {
          await reply(caption);
        }
        await react('✨');
      } catch (e) {
        return reply(`❌ تعذر توليد الحلم الغريب: ${e.message}`);
      }
    }
  }
];
