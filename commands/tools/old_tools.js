import crypto from 'crypto';
import fs from 'fs';
import { spawn } from 'child_process';
import ffmpegStatic from 'ffmpeg-static';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import { rand, randInt, getBuffer, getJson } from '../../lib/utils.js';

const FFMPEG_BIN = (ffmpegStatic && fs.existsSync(ffmpegStatic))
  ? ffmpegStatic
  : ((ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path)) ? ffmpegInstaller.path : 'ffmpeg');

// تحويل الصوت إلى صيغة OGG Opus للواتساب لتعمل كـ Voice Note نقية بدون أي تلف
async function toOpusAudio(buffer) {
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
        else reject(new Error('ffmpeg failed with code ' + code));
      });
      ffmpeg.on('error', reject);
      ffmpeg.stdin.end(buffer);
    } catch (e) {
      reject(e);
    }
  });
}

const CONV = {
  'km-mi': v => v * 0.621371, 'mi-km': v => v * 1.609344,
  'kg-lb': v => v * 2.204623, 'lb-kg': v => v * 0.453592,
  'c-f': v => v * 9 / 5 + 32, 'f-c': v => (v - 32) * 5 / 9,
  'm-ft': v => v * 3.28084, 'ft-m': v => v * 0.3048,
  'cm-in': v => v * 0.393701, 'in-cm': v => v * 2.54,
  'l-gal': v => v * 0.264172, 'gal-l': v => v * 3.78541,
};

const fancy = (txt, up, lo) => [...txt].map(ch => {
  const c = ch.codePointAt(0);
  if (c >= 65 && c <= 90) return String.fromCodePoint(up + c - 65);
  if (c >= 97 && c <= 122) return String.fromCodePoint(lo + c - 97);
  return ch;
}).join('');

const QUOTES = [
  ['الصبر مفتاح الفرج.', 'علي بن أبي طالب'],
  ['لا تحسبن المجد تمراً أنت آكله، لن تبلغ المجد حتى تلعق الصبرا.', 'المتنبي'],
  ['العلم صيد والكتابة قيده، قيّد صيودك بالحبال الواثقة.', 'الشافعي'],
  ['من جدّ وجد، ومن زرع حصد، ومن سار على الدرب وصل.', 'حكمة عربية'],
  ['إذا أردت أن تعيش سعيداً فاربط حياتك بأهداف لا بأشخاص أو أشياء.', 'ألبرت أينشتاين'],
  ['لا تؤجل عمل اليوم إلى الغد.', 'مثل عربي'],
  ['الناجحون لا ينتظرون الفرص، بل يصنعونها.', 'حكمة عالمية'],
  ['خير الكلام ما قلّ ودل.', 'مثل عربي'],
  ['الوقت كالسيف إن لم تقطعه قطعك.', 'حكمة مأثورة'],
  ['الجمال ليس في الوجه؛ الجمال نور في القلب.', 'جبران خليل جبران'],
];

const JOKES = [
  'واحد غبي راح للدكتور قاله: كل يوم قبل النوم خد حبة. قاله: وأنام إمتى؟ 😂',
  'مرة واحد بخيل اتصل بنفسه علشان يتأكد إن خطه مش مشغول 😂',
  'واحد قال لصاحبه: أنا عملت دايت 3 أسابيع وخسيت 3 أسابيع بس 😂',
  'سألوا نملة: إيه أصعب حاجة؟ قالت: إني أطلع على الرخام الأملس وأنا لابسة كعب 😂',
  'واحد راح الامتحان ملقاش حاجة يكتبها، كتب: يا رب إنت عارف 😂',
  'المدرس: مين يقولي نص وتلت يبقى كام؟ الطالب: نص وتلت يا أستاذ 😂',
  'واحد اشترى ساعة غالية، سأله صاحبه: بتقول الوقت صح؟ قاله: لا، بتقوله بشياكة 😂',
];

export default [
  { name: 'حاسبة', aliases: ['calc'], desc: 'حل عملية حسابية: /حاسبة 5*(3+2)',
    async run({ text, reply }) {
      if (!text) return reply('اكتب العملية. مثال: /حاسبة 12*(3+4)/2');
      const expr = text.replace(/[×x]/g, '*').replace(/÷/g, '/').replace(/،/g, '.').replace(/\^/g, '**');
      if (!/^[0-9+\-*/().%\s]+$/.test(expr)) return reply('❌ عملية غير صالحة (أرقام ورموز + - * / ^ % فقط).');
      const r = Function(`"use strict";return (${expr})`)();
      if (!Number.isFinite(r)) return reply('❌ الناتج غير معرّف.');
      reply(`🧮 ${text} = *${Math.round(r * 1e8) / 1e8}*`);
    } },

  { name: 'خلفية_فخمة', aliases: ['خلفية', 'صورة_عشوائية'], desc: 'صورة وخلفية فخمة عشوائية بجودة عالية HD',
    async run({ send, reply, react }) {
      await react('🖼️');
      const avatarPool = [
        'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=800&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=800&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=800&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=800&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=800&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=800&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=800&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=800&auto=format&fit=crop&q=80',
        'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=800&auto=format&fit=crop&q=80'
      ];
      try {
        const url = avatarPool[Math.floor(Math.random() * avatarPool.length)];
        await send({
          image: { url },
          caption: `╭━━━〔 🖼️ *افتار فخم عالي الدقة HD* 〕━━━╮\n│\n│ ✨ صورة حصرية مناسبة جداً للبروفايل.\n│ 👑 منتقاة خصيصاً عبر منصة *NO & NO*.\n│\n╰━━━━━━━━━━━━━━━━━━━━━━╯`
        });
      } catch {
        reply('❌ تعذر جلب الصورة، حاول مجدداً.');
      }
    } },

  { name: 'وقت', aliases: ['time'], desc: 'الوقت الآن في عدة مدن',
    async run({ reply }) {
      const zones = [['القاهرة', 'Africa/Cairo'], ['الرياض', 'Asia/Riyadh'], ['دبي', 'Asia/Dubai'], ['لندن', 'Europe/London'], ['نيويورك', 'America/New_York']];
      reply('🕒 *الوقت الآن (نظام 24 ساعة)*\n\n' + zones.map(([n, z]) => `▫️ ${n}: *${new Date().toLocaleTimeString('en-GB', { timeZone: z, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}*`).join('\n'));
    } },

  { name: 'تاريخ', aliases: ['date'], desc: 'التاريخ الميلادي والهجري',
    async run({ reply }) {
      const d = new Date();
      const opt = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
      reply(`📅 *الميلادي:* ${d.toLocaleDateString('ar-EG', opt)}\n🌙 *الهجري:* ${d.toLocaleDateString('ar-SA-u-ca-islamic-umalqura', opt)}`);
    } },

  

  { name: 'عكس', aliases: ['reverse'], desc: 'عكس النص',
    async run({ text, quotedText, reply }) { const t = text || quotedText; reply(t ? [...t].reverse().join('') : 'اكتب نص.'); } },

  

  { name: 'عد', aliases: ['count'], desc: 'عدد حروف وكلمات النص',
    async run({ text, quotedText, reply }) {
      const t = text || quotedText; if (!t) return reply('اكتب نص أو ارد على رسالة.');
      reply(`🔢 الحروف: ${[...t].length}\n📝 الكلمات: ${t.trim().split(/\s+/).length}\n📄 الأسطر: ${t.split('\n').length}`);
    } },

  { name: 'باسورد', aliases: ['password', 'pass'], desc: 'توليد كلمة سر قوية (الطول اختياري)',
    async run({ args, reply }) {
      const len = Math.min(64, Math.max(6, parseInt(args[0]) || 14));
      const chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*?';
      reply(`🔐 \`${Array.from({ length: len }, () => chars[crypto.randomInt(chars.length)]).join('')}\``);
    } },

  { name: 'اختر', aliases: ['choose'], desc: 'اختيار عشوائي: /اختر شاي | قهوة | عصير',
    async run({ text, reply }) {
      const opts = text.split(/\s*[|،,]\s*|\s+او\s+/).filter(Boolean);
      if (opts.length < 2) return reply('افصل الاختيارات بـ | مثال: /اختر شاي | قهوة');
      reply(`🎯 اخترت لك: *${rand(opts)}*`);
    } },

  { name: 'عشوائي', aliases: ['random'], desc: 'رقم عشوائي: /عشوائي 1 100',
    async run({ args, reply }) {
      let a = parseInt(args[0]) || 1, b = parseInt(args[1]) || 100; if (a > b) [a, b] = [b, a];
      reply(`🎲 الرقم: *${randInt(a, b)}*`);
    } },

  { name: 'تحويل', aliases: ['convert'], desc: 'تحويل وحدات: /تحويل 10 km mi',
    async run({ args, reply }) {
      const v = parseFloat(args[0]), key = `${(args[1] || '').toLowerCase()}-${(args[2] || '').toLowerCase()}`;
      if (isNaN(v) || !CONV[key]) return reply(`مثال: /تحويل 10 km mi\nالمتاح: ${Object.keys(CONV).join(' , ')}`);
      reply(`📏 ${v} ${args[1]} = *${CONV[key](v).toFixed(3)}* ${args[2]}`);
    } },

  { name: 'ارقام', aliases: ['digits'], desc: 'تحويل الأرقام بين العربي والانجليزي',
    async run({ text, reply }) {
      if (!text) return reply('اكتب نص فيه أرقام.');
      const toAr = /[0-9]/.test(text);
      reply(toAr ? text.replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[d]) : text.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    } },

  { name: 'تشفير', aliases: ['encode'], desc: 'تشفير نص Base64',
    async run({ text, reply }) { reply(text ? Buffer.from(text).toString('base64') : 'اكتب النص.'); } },

  { name: 'فك_تشفير', aliases: ['decode'], desc: 'فك تشفير Base64',
    async run({ text, reply }) { reply(text ? Buffer.from(text, 'base64').toString('utf8') : 'اكتب النص المشفر.'); } },

  { name: 'رابط_واتساب', aliases: ['walink'], desc: 'رابط شات مباشر: /رابط_واتساب 2010... النص',
    async run({ args, reply }) {
      const n = (args[0] || '').replace(/\D/g, '');
      if (!n) return reply('مثال: /رابط_واتساب 201012345678 أهلا');
      reply(`🔗 https://wa.me/${n}${args[1] ? '?text=' + encodeURIComponent(args.slice(1).join(' ')) : ''}`);
    } },

  
];
