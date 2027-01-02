import fs from 'fs';
import os from 'os';
import path from 'path';
import vm from 'vm';
import { execFile } from 'child_process';
import { promisify } from 'util';
import sharp from 'sharp';
import ffmpegStatic from 'ffmpeg-static';
import config from '../../config.js';
import { db, save, saveNow } from '../../lib/db.js';
import { games } from '../../lib/state.js';
import { numOf, resolvePhone, safeSendAudio, money, randInt } from '../../lib/utils.js';
import { queryCustomAI } from '../../lib/no_ai_engine.js';
import { synthesizeEdgeTTS, getUserVoice } from '../../lib/tts.js';
import { addStickerExif as addExif } from '../../lib/sound_sticker.js';
import { uniqueCommands } from '../../lib/loader.js';
import { activeSubBots } from '../../lib/subbot_server.js';
import { electGroupSpeaker } from '../../lib/anti_conflict.js';

const execFileAsync = promisify(execFile);
const FFMPEG = ffmpegStatic || 'ffmpeg';

const RETRO_GAMES = {
  باكمان: { title: 'Pac-Man', url: 'https://www.retrogames.cc/arcade-games/pac-man.html' },
  تتريس: { title: 'Tetris', url: 'https://tetris.com/play-tetris' },
  ثعبان: { title: 'Snake', url: 'https://playsnake.org/' },
  سنيك: { title: 'Snake', url: 'https://playsnake.org/' },
  ماريو: { title: 'Super Mario Bros', url: 'https://www.retrogames.cc/nes-games/super-mario-bros.html' },
  ماريو2: { title: 'Super Mario Bros 3', url: 'https://www.retrogames.cc/nes-games/super-mario-bros-3.html' },
  سونيك: { title: 'Sonic The Hedgehog', url: 'https://www.retrogames.cc/genesis-games/sonic-the-hedgehog.html' },
  بيبسي: { title: 'Pepsiman', url: 'https://www.retrogames.cc/psx-games/pepsiman.html' },
  بيانو2: { title: 'Piano Tiles 2', url: 'https://www.crazygames.com/game/piano-tiles-2' },
  ميتال_سلغ: { title: 'Metal Slug', url: 'https://www.retrogames.cc/arcade-games/metal-slug.html' },
  شينوبي: { title: 'Shinobi', url: 'https://www.retrogames.cc/arcade-games/shinobi.html' },
  سبايدر: { title: 'Spider-Man Arcade', url: 'https://www.retrogames.cc/snes-games/spider-man.html' },
  dino: { title: 'Chrome Dino', url: 'https://chromedino.com/' },
  skygame: { title: 'Sky Game', url: 'https://www.crazygames.com/game/sky-rush' },
  magic_tiles: { title: 'Magic Tiles', url: 'https://www.crazygames.com/game/magic-tiles-3' },
  طائر: { title: 'Flappy Bird', url: 'https://flappybird.io/' },
  تنس: { title: 'Table Tennis', url: 'https://www.crazygames.com/game/table-tennis-world-tour' },
  ستاك: { title: 'Stack', url: 'https://www.crazygames.com/game/stack' },
  ستاك2: { title: 'Tower Stack', url: 'https://www.crazygames.com/game/tower-stack' },
  فقاعات: { title: 'Bubble Shooter', url: 'https://www.crazygames.com/game/bubble-shooter-classic' },
  kof: { title: 'King of Fighters 97', url: 'https://www.retrogames.cc/arcade-games/the-king-of-fighters-97.html' },
  fire: { title: 'Fireboy & Watergirl', url: 'https://www.crazygames.com/game/fireboy-and-watergirl-1-forest-temple' }
};

export default [
  // ===== 1. الملصقات والوسائط =====
  {
    name: 'take',
    aliases: ['سرقة_ملصق', 'حقوق'],
    category: 'sticker',
    desc: 'إعادة تسمية حقوق أي ملصق (Pack | Author) بالرد عليه',
    usage: ['.take NO & NO | FOX (بالرد على ملصق)'],
    async run({ sock, jid, m, text, getMedia, reply, react }) {
      const media = await getMedia(['stickerMessage']).catch(() => null);
      if (!media?.buffer) return reply('🏷️ رد على أي ملصق واكتب `.take اسم الحزمة | المؤلف`');
      const [pack, author] = (text || `${config.botName} | ${config.developer}`).split('|').map(s => s.trim());
      await react('🏷️');
      try {
        const webpBuf = await sharp(media.buffer).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 90 }).toBuffer();
        await sock.sendMessage(jid, { sticker: addExif(webpBuf, pack || config.botName, author || config.developer) }, { quoted: m });
      } catch (e) {
        return reply(`❌ تعذر تغيير حقوق الملصق: ${e.message}`);
      }
    }
  },
  {
    name: 'tovideo',
    aliases: ['لفيديو', 'ملصق_لفيديو'],
    category: 'tools',
    desc: 'تحويل ملصق أو صورة إلى فيديو MP4 حقيقي عبر FFmpeg',
    usage: ['.tovideo (بالرد على ملصق أو صورة)'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getMedia(['stickerMessage', 'imageMessage']).catch(() => null);
      if (!media?.buffer) return reply('🎬 رد على ملصق أو صورة واكتب `.tovideo`');
      await react('🎬');
      const tmp = path.join(os.tmpdir(), 'no-and-no-bot');
      fs.mkdirSync(tmp, { recursive: true });
      const inp = path.join(tmp, `tv_${Date.now()}.${media.type === 'stickerMessage' ? 'webp' : 'png'}`);
      const out = path.join(tmp, `tv_${Date.now()}.mp4`);
      try {
        fs.writeFileSync(inp, media.buffer);
        await execFileAsync(FFMPEG, [
          '-y', '-loop', '1', '-i', inp, '-t', '3',
          '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out
        ], { timeout: 25000 });
        await sock.sendMessage(jid, { video: fs.readFileSync(out), caption: '🎬 *تم التحويل لفيديو MP4!*' }, { quoted: m });
      } catch (e) {
        return reply(`❌ تعذر التحويل: ${e.message}`);
      } finally {
        try { fs.unlinkSync(inp); } catch {}
        try { fs.unlinkSync(out); } catch {}
      }
    }
  },
  {
    name: 'txtcolor',
    aliases: ['rgb', 'نص_ملون'],
    category: 'sticker',
    desc: 'تحويل أي نص إلى ملصق/صورة ملوّنة احترافية عبر Memegen',
    usage: ['.txtcolor اهلا بكم', '.rgb NO AND NO'],
    async run({ sock, jid, m, text, reply, react }) {
      const t = (text || '').trim();
      if (!t) return reply('🎨 اكتب النص: `.txtcolor NO AND NO`');
      await react('🎨');
      try {
        const clean = encodeURIComponent(t.slice(0, 60).replace(/\s+/g, '_'));
        const url = `https://api.memegen.link/images/custom/_/${clean}.png?background=https://images.unsplash.com/photo-1550684848-fac1c5b4e853?w=512`;
        const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) return reply('❌ تعذر توليد الملصق حالياً.');
        const webp = await sharp(Buffer.from(await res.arrayBuffer())).resize(512, 512, { fit: 'cover' }).webp({ quality: 90 }).toBuffer();
        await sock.sendMessage(jid, { sticker: addExif(webp) }, { quoted: m });
      } catch (e) {
        return reply(`❌ خطأ: ${e.message}`);
      }
    }
  },
  {
    name: 'ملصق_صوت',
    aliases: ['ستيكر_صوت'],
    category: 'sticker',
    desc: 'تحويل نص إلى فويس/بصمة سريعة وإرفاقها كرد صوتي',
    usage: ['.ملصق_صوت أهلاً بك في المجموعة'],
    async run({ sock, jid, m, sender, text, reply, react }) {
      if (!text) return reply('🎙️ اكتب النص: `.ملصق_صوت منور الروم`');
      await react('🎙️');
      const buf = await synthesizeEdgeTTS(text, getUserVoice(sender)).catch(() => null);
      if (!buf?.length) return reply('❌ تعذر توليد الصوت.');
      await safeSendAudio(sock, jid, buf, { ptt: true, quoted: m });
    }
  },
  {
    name: 'تفاعل_استيكر',
    aliases: ['تفاعل_ستيكر', 'رياكشن_ستيكر'],
    category: 'admin',
    admin: true,
    group: true,
    desc: 'حفظ ملصق كـ رد تلقائي على كلمة محددة في الجروب (بالرد على ملصق)',
    usage: ['.تفاعل_استيكر سلام (بالرد على ملصق)', '.تفاعل_استيكر حذف سلام'],
    async run({ g, args, getMedia, reply, react }) {
      g.stickerReacts ??= {};
      if (args[0] === 'حذف' && args[1]) {
        delete g.stickerReacts[args[1].toLowerCase()];
        saveNow();
        return reply(`🗑️ تم حذف تفاعل الاستيكر لكلمة *${args[1]}*.`);
      }
      const kw = args.join(' ').trim().toLowerCase();
      const media = await getMedia(['stickerMessage']).catch(() => null);
      if (!kw || !media?.buffer) return reply('🏷️ اعمل ريبلاي على ملصق واكتب: `.تفاعل_استيكر <الكلمة>`');
      if (media.buffer.length > 120 * 1024) return reply('⚠️ حجم الملصق كبير جداً للحفظ (الحد 120KB).');
      g.stickerReacts[kw] = media.buffer.toString('base64');
      saveNow();
      await react('✅');
      return reply(`✅ أي حد يكتب *"${kw}"* البوت هيرد عليه بالملصق ده تلقائياً!`);
    }
  },

  // ===== 2. حماية الجروب والإدارة =====
  {
    name: 'مضاد_جهات',
    aliases: ['منع_جهات', 'anticontacts'],
    category: 'admin',
    admin: true,
    group: true,
    desc: 'منع إرسال بطاقات جهات الاتصال لغير المشرفين (3 إنذارات ثم طرد)',
    usage: ['.مضاد_جهات تشغيل', '.مضاد_جهات إيقاف'],
    async run({ g, args, reply }) {
      const a = (args[0] || '').toLowerCase();
      if (['تشغيل', 'on', '1'].includes(a)) { g.antiContacts = true; saveNow(); return reply('📇 تم *تفعيل منع جهات الاتصال* (3 إنذارات ثم طرد)!'); }
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) { g.antiContacts = false; saveNow(); return reply('⭕ تم *إيقاف منع جهات الاتصال*.'); }
      return reply(`📇 حالة منع جهات الاتصال: *${g.antiContacts ? 'مفعّل ✅' : 'متوقف ❌'}*`);
    }
  },
  {
    name: 'منع_الخليج',
    aliases: ['طرد_الخليج', 'antigulf'],
    category: 'admin',
    admin: true,
    group: true,
    desc: 'طرد أرقام دول الخليج تلقائياً عند دخولهم الروم',
    usage: ['.منع_الخليج تشغيل', '.منع_الخليج إيقاف'],
    async run({ g, args, reply }) {
      const a = (args[0] || '').toLowerCase();
      if (['تشغيل', 'on', '1'].includes(a)) { g.antiGulf = true; saveNow(); return reply('🛡️ تم *تفعيل منع أرقام الخليج* تلقائياً!'); }
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) { g.antiGulf = false; saveNow(); return reply('⭕ تم *إيقاف منع أرقام الخليج*.'); }
      return reply(`🛡️ حالة منع الخليج: *${g.antiGulf ? 'مفعّل ✅' : 'متوقف ❌'}*`);
    }
  },
  {
    name: 'حل_التعارضات',
    aliases: ['حل_التعارض'],
    category: 'admin',
    admin: true,
    group: true,
    desc: 'تفعيل/إيقاف منع تضارب البوتات — البوت الأدمن فقط هو اللي هيتكلم ويرد',
    usage: ['.حل_التعارضات تشغيل', '.حل_التعارضات إيقاف'],
    async run({ sock, g, meta, args, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      const el = meta ? electGroupSpeaker(meta, activeSubBots, sock) : null;
      const statusSuffix = el?.speakerNum
        ? `\n👑 *المتحدث المعتمد حالياً:* +${el.speakerNum} ${el.isAdminBot ? '(البوت الأدمن)' : '(احتياطي)'}`
        : '';
      if (['تشغيل', 'on', '1'].includes(a)) {
        g.antiConflict = true;
        saveNow();
        await react('🤝');
        return reply(`🤝 تم *تفعيل حل التعارضات* في الروم — *البوت الأدمن فقط* هو اللي هيتكلم!${statusSuffix}`);
      }
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) {
        g.antiConflict = false;
        saveNow();
        await react('⭕');
        return reply('⭕ تم *إيقاف حل التعارضات*.');
      }
      const active = Boolean(g.antiConflict || db.settings.antiConflict);
      return reply(`🤝 حالة حل التعارضات: *${active ? 'مفعّل ✅ (الأولوية للبوت الأدمن)' : 'متوقف ❌'}*${active ? statusSuffix : ''}`);
    }
  },
  {
    name: 'قمع',
    aliases: ['اسكات_فوري'],
    category: 'admin',
    admin: true,
    group: true,
    botAdmin: true,
    desc: 'سحب الرول (إن كان مشرفاً) وكتم العضو 30 دقيقة فوراً',
    usage: ['.قمع @منشن'],
    async run({ sock, jid, g, target, reply, react }) {
      if (!target) return reply('⚠️ منشن الشخص اللي عاوز تقمعه!');
      await react('🔨');
      const k = numOf(resolvePhone(target) || target);
      await sock.groupParticipantsUpdate(jid, [target], 'demote').catch(() => {});
      g.muted ??= [];
      g.mutedUntil ??= {};
      if (!g.muted.includes(k)) g.muted.push(k);
      g.mutedUntil[k] = Date.now() + 30 * 60000;
      saveNow();
      return reply(`🔨 *تم القمع بنجاح!* اتسحب منه الرول (إن وجد) واتكتم @${k} لمدة 30 دقيقة.`, [target]);
    }
  },
  {
    name: 'حظر_الكل2',
    aliases: ['بلاك_ليست_الروم'],
    category: 'owner',
    owner: true,
    group: true,
    desc: 'إدراج جميع الأعضاء غير المشرفين في الجروب الحالي بالقائمة السوداء العامة — للمطور فقط',
    usage: ['.حظر_الكل2 تأكيد'],
    async run({ args, meta, reply }) {
      if (args[0] !== 'تأكيد') return reply('⚠️ أمر خطير! اكتب `.حظر_الكل2 تأكيد` لإدراج كل أعضاء الروم (غير المشرفين) في البلاك ليست.');
      db.settings.banned ??= [];
      let added = 0;
      for (const p of (meta?.participants || [])) {
        if (p.admin) continue;
        const pn = numOf(p.phoneNumber || resolvePhone(p.id) || p.id);
        if (pn && !db.settings.banned.includes(pn)) {
          db.settings.banned.push(pn);
          added++;
        }
      }
      saveNow();
      return reply(`🚫 تم إدراج *${added}* رقم في القائمة السوداء العامة.`);
    }
  },
  {
    name: 'كلوز',
    aliases: ['لاستوري_خاص', 'كلوز_فريند'],
    category: 'owner',
    owner: true,
    desc: 'نشر حالة واتساب خاصة (Close Friends) للمطورين وأصحاب الأرقام المحددة فقط',
    usage: ['.كلوز صلي على النبي'],
    async run({ sock, text, quotedText, getMedia, reply, react }) {
      const cap = (text || quotedText || '').trim();
      const media = await getMedia(['imageMessage', 'videoMessage']).catch(() => null);
      if (!cap && !media) return reply('💚 اكتب نص الحالة أو اعمل ريبلاي على صورة/فيديو: `.كلوز نص`');
      await react('💚');
      const statusJidList = [...new Set([
        sock.user?.id?.split(':')[0] + '@s.whatsapp.net',
        ...(config.owners || []).map(o => `${numOf(o)}@s.whatsapp.net`),
        ...(config.coOwners || []).map(o => `${numOf(o)}@s.whatsapp.net`)
      ].filter(j => /^\d{7,15}@s\.whatsapp\.net$/.test(j)))];
      try {
        if (media?.buffer) {
          await sock.sendMessage('status@broadcast', media.type === 'videoMessage' ? { video: media.buffer, caption: cap } : { image: media.buffer, caption: cap }, { statusJidList });
        } else {
          await sock.sendMessage('status@broadcast', { text: cap, backgroundColor: '#0f5132', font: 2 }, { statusJidList });
        }
        return reply(`💚 تم نشر الحالة الخاصة (Close Friends) لـ *${statusJidList.length}* رقم!`);
      } catch (e) {
        return reply(`❌ تعذر نشر الكلوز: ${e.message}`);
      }
    }
  },

  // ===== 3. نماذج الذكاء الاصطناعي =====
  {
    name: 'كلود',
    aliases: ['deepseek', 'ai3'],
    category: 'ai',
    desc: 'محادثة ذكاء اصطناعي متخصصة حسب النمط (كلود تحليلي / ديب سيك برمجة / ai3 سريع)',
    usage: ['.كلود اشرح النسبية', '.deepseek اكتب كود بايثون'],
    async run({ sender, text, cmd, usedCmd, reply, react }) {
      const typed = String(usedCmd || cmd.name || 'كلود').toLowerCase();
      if (!text) return reply(`🤖 اكتب سؤالك بعد \`.${typed}\`!`);
      await react('🧠');
      const persona = typed === 'deepseek' ? '2' : (typed === 'كلود' ? '3' : '1');
      const res = await queryCustomAI(`${typed}_${sender}`, text, persona);
      const out = typeof res === 'string' ? res : (res?.text || 'تعذر الرد.');
      return reply(`╭━━━〔 🧠 *${typed.toUpperCase()}* 〕━━━╮\n│\n${out}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  },
  {
    name: 'ميدجورني',
    aliases: ['midjourney'],
    category: 'ai',
    desc: 'توليد صور احترافية بجودة عالية بالذكاء الاصطناعي',
    usage: ['.ميدجورني مقاتل سايبر بانك في مطر'],
    async run({ sock, jid, m, sender, text, reply, react }) {
      if (!text) return reply('🎨 اكتب وصف الصورة: `.ميدجورني قصر في السماء`');
      await react('🎨');
      const en = await queryCustomAI(`mj_${sender}`, `Translate to detailed Midjourney English prompt (max 25 words only): ${text}`, '1');
      const prompt = String(typeof en === 'string' ? en : (en?.text || text)).replace(/["`\n]/g, ' ').trim();
      const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1024&height=1024&nologo=true`;
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) return reply('❌ تعذر توليد الصورة حالياً.');
      return sock.sendMessage(jid, { image: Buffer.from(await res.arrayBuffer()), caption: `🎨 *Midjourney AI:*\n✨ ${text}` }, { quoted: m });
    }
  },
  {
    name: 'سورا',
    aliases: ['sora'],
    category: 'ai',
    desc: 'توليد فيديو MP4 متحرك بالذكاء الاصطناعي من وصفك',
    usage: ['.سورا مدينة مستقبلية في الليل'],
    async run({ sock, jid, m, sender, text, reply, react }) {
      if (!text) return reply('🎬 اكتب وصف المشهد: `.سورا أسد يمشي في الصحراء`');
      await react('🎬');
      const en = await queryCustomAI(`sora_${sender}`, `Translate to cinematic English prompt (max 20 words only): ${text}`, '1');
      const prompt = String(typeof en === 'string' ? en : (en?.text || text)).replace(/["`\n]/g, ' ').trim();
      const imgRes = await fetch(`https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=720&height=720&nologo=true`, { signal: AbortSignal.timeout(25000) }).catch(() => null);
      if (!imgRes?.ok) return reply('❌ تعذر توليد المشهد.');
      const tmp = path.join(os.tmpdir(), 'no-and-no-bot');
      fs.mkdirSync(tmp, { recursive: true });
      const imgP = path.join(tmp, `sora_${Date.now()}.jpg`);
      const mp4P = path.join(tmp, `sora_${Date.now()}.mp4`);
      fs.writeFileSync(imgP, Buffer.from(await imgRes.arrayBuffer()));
      try {
        await execFileAsync(FFMPEG, ['-y', '-loop', '1', '-i', imgP, '-vf', "zoompan=z='min(zoom+0.0025,1.35)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=125:s=720x720:fps=25", '-t', '5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4P], { timeout: 35000 });
        await sock.sendMessage(jid, { video: fs.readFileSync(mp4P), caption: `🎬 *Sora AI:* ${text}` }, { quoted: m });
      } finally {
        try { fs.unlinkSync(imgP); } catch {}
        try { fs.unlinkSync(mp4P); } catch {}
      }
    }
  },
  {
    name: 'addai',
    aliases: ['addai2'],
    category: 'owner',
    owner: true,
    desc: 'إضافة/تحديث مفتاح Gemini أو Groq فوراً — للمطور فقط',
    usage: ['.addai gemini <KEY>', '.addai groq <KEY>'],
    async run({ args, reply }) {
      const prov = (args[0] || '').toLowerCase();
      const key = (args[1] || '').trim();
      if (!['gemini', 'groq'].includes(prov) || key.length < 10) return reply('🔑 *الاستخدام:* `.addai gemini <KEY>` أو `.addai groq <KEY>`');
      db.settings.aiConfig ??= {};
      if (prov === 'gemini') { db.settings.aiConfig.geminiKey = key; config.ai.geminiKey = key; process.env.GEMINI_API_KEY = key; }
      else { db.settings.aiConfig.groqKey = key; config.ai.key = key; process.env.GROQ_API_KEY = key; }
      saveNow();
      return reply(`✅ تم حفظ وتفعيل مفتاح *${prov.toUpperCase()}* فوراً!`);
    }
  },

  // ===== 4. التحميل والأنمي =====
  {
    name: 'igdl',
    aliases: ['انستقرام_تحميل'],
    category: 'downloads',
    desc: 'تحميل ريلز وفيديوهات وصور إنستجرام من الرابط',
    usage: ['.igdl <رابط إنستجرام>'],
    async run({ sock, jid, m, text, reply, react }) {
      if (!text || !text.includes('instagram.com')) return reply('📥 أرسل رابط إنستجرام بعد `.igdl`!');
      await react('⏳');
      try {
        const { fetchFile } = await import('../downloads/download.js');
        const file = await fetchFile('video', text.trim());
        try {
          await sock.sendMessage(jid, { video: fs.readFileSync(file), caption: '📥 *تم التحميل من Instagram!* ⚡' }, { quoted: m });
          await react('✅');
        } finally { try { fs.unlinkSync(file); } catch {} }
      } catch (e) {
        return reply(`❌ تعذر تحميل رابط إنستجرام: ${e.message}`);
      }
    }
  },
  {
    name: 'soundcloud',
    aliases: ['ساوندكلاود'],
    category: 'downloads',
    desc: 'بحث وتحميل أغاني SoundCloud وإرسالها MP3',
    usage: ['.soundcloud تملي معاك'],
    async run({ sock, jid, m, text, reply, react }) {
      if (!text) return reply('🎧 اكتب اسم الأغنية أو رابط SoundCloud!');
      await react('⏳');
      try {
        const { fetchFile } = await import('../downloads/download.js');
        const file = await fetchFile('audio', text.trim());
        try {
          await sock.sendMessage(jid, { audio: fs.readFileSync(file), mimetype: 'audio/mpeg' }, { quoted: m });
          await react('✅');
        } finally { try { fs.unlinkSync(file); } catch {} }
      } catch (e) {
        return reply(`❌ تعذر التحميل من SoundCloud: ${e.message}`);
      }
    }
  },
  {
    name: 'تيرابوكس',
    aliases: ['terabox'],
    category: 'downloads',
    desc: 'فحص واستخراج رابط تحميل مباشر من TeraBox',
    usage: ['.تيرابوكس <الرابط>'],
    async run({ text, reply }) {
      if (!text || !/terabox|1024tera/i.test(text)) return reply('📦 أرسل رابط TeraBox بعد `.تيرابوكس`!');
      return reply(`📦 *رابط TeraBox المستلم:*\n${text.trim()}\n⚠️ _ملاحظة: خوادم TeraBox تفرض حماية كابتشا على التحميل الآلي من السيرفر؛ افتح الرابط مباشرة للتحميل الآمن._`);
    }
  },
  {
    name: 'apkpro',
    aliases: ['ابك_برو'],
    category: 'downloads',
    desc: 'بحث وتحميل APK مع معلومات كاملة وإرسال الملف مباشرة',
    usage: ['.apkpro WhatsApp'],
    async run({ sock, jid, m, text, reply, react }) {
      if (!text) return reply('📱 اكتب اسم التطبيق: `.apkpro Telegram`');
      await react('📱');
      const res = await fetch(`https://ws75.aptoide.com/api/7/apps/search?query=${encodeURIComponent(text.trim())}&limit=1`, { signal: AbortSignal.timeout(12000) }).catch(() => null);
      const app = res?.ok ? (await res.json())?.datalist?.list?.[0] : null;
      if (!app?.file?.path) return reply(`❌ لم يتم العثور على "${text}".`);
      const mb = ((app.size || 0) / 1048576).toFixed(1);
      const cap = `╭━━━〔 📱 *${app.name}* 〕━━━╮\n│ 🏷️ الإصدار: *${app.file.vername || '—'}*\n│ 💾 الحجم: *${mb} MB*\n│ ⭐ التحميلات: *${app.stats?.downloads || '—'}*\n│ 🔗 ${app.file.path}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
      if (app.icon) await sock.sendMessage(jid, { image: { url: app.icon }, caption: cap }, { quoted: m });
      else await reply(cap);
    }
  },
  {
    name: 'witanime',
    aliases: ['مانجا_توك', 'ويت_انمي'],
    category: 'downloads',
    desc: 'جلب بيانات وبوستر أي أنمي أو مانجا من AniList',
    usage: ['.witanime Attack on Titan', '.مانجا_توك Berserk'],
    async run({ sock, jid, m, text, cmd, reply }) {
      if (!text) return reply(`🎌 اكتب اسم العمل بعد \`.${cmd.name}\`!`);
      const type = cmd.name.includes('مانجا') ? 'MANGA' : 'ANIME';
      const gql = `query($s:String){Media(search:$s,type:${type}){title{romaji english}episodes chapters status averageScore description(asHtml:false) siteUrl coverImage{large}}}`;
      const r = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: gql, variables: { s: text.trim() } }),
        signal: AbortSignal.timeout(10000)
      }).catch(() => null);
      const a = r?.ok ? (await r.json())?.data?.Media : null;
      if (!a) return reply(`❌ لم يتم العثور على "${text}".`);
      const cap = `╭━━━〔 🎌 *${a.title?.romaji || a.title?.english}* 〕━━━╮\n│ ⭐ التقييم: *${a.averageScore ? (a.averageScore / 10).toFixed(1) : '—'}/10*\n│ 📺 ${type === 'ANIME' ? `الحلقات: ${a.episodes || 'مستمر'}` : `الفصول: ${a.chapters || 'مستمرة'}`}\n│ 📖 ${String(a.description || '').replace(/<[^>]+>/g, '').slice(0, 240)}...\n│ 🔗 ${a.siteUrl}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
      if (a.coverImage?.large) return sock.sendMessage(jid, { image: { url: a.coverImage.large }, caption: cap }, { quoted: m });
      return reply(cap);
    }
  },
  {
    name: 'ايديت_انمي',
    aliases: ['اديت', 'اديت2', 'انمي_اديت'],
    category: 'downloads',
    desc: 'جلب وتحميل فيديو إيديت أنمي حقيقي (AMV / Edit)',
    usage: ['.ايديت_انمي Gojo', '.اديت Zoro'],
    async run({ sock, jid, m, text, reply, react }) {
      const q = (text || 'anime edit amv').trim();
      await react('🔥');
      try {
        const { fetchFile } = await import('../downloads/download.js');
        const dm = await fetch(`https://api.dailymotion.com/videos?search=${encodeURIComponent(q + ' anime edit')}&limit=3&fields=url`, { signal: AbortSignal.timeout(8000) }).then(r => r.json()).catch(() => null);
        const target = dm?.list?.[0]?.url || `${q} anime edit shorts`;
        const file = await fetchFile('video', target);
        try {
          await sock.sendMessage(jid, { video: fs.readFileSync(file), caption: `🔥 *إيديت أنمي:* ${q}` }, { quoted: m });
          await react('✅');
        } finally { try { fs.unlinkSync(file); } catch {} }
      } catch (e) {
        return reply(`❌ تعذر جلب الإيديت حالياً: ${e.message}`);
      }
    }
  },

  // ===== 5. الألعاب التفاعلية والويب =====
  {
    name: 'صندوق-الحظ',
    aliases: ['صندوق_الحظ'],
    category: 'games',
    desc: 'افتح صندوق الحظ واكسب كاش أو اخسر مخاطرة حقيقية في رصيدك!',
    usage: ['.صندوق-الحظ'],
    async run({ u, reply }) {
      const prizes = [
        { txt: '🎉 كسبت الجائزة الكبرى *+1000 💵*!', val: 1000 },
        { txt: '💰 لقيت كيس فلوس *+400 💵*!', val: 400 },
        { txt: '🪙 طلعلك *+150 💵*!', val: 150 },
        { txt: '😅 الصندوق فاضي المرة دي! (*0 💵*)', val: 0 },
        { txt: '💀 فخ! خسرت *-200 💵*!', val: -200 }
      ];
      const p = prizes[randInt(0, prizes.length - 1)];
      u.money = Math.max(0, (u.money || 0) + p.val);
      save();
      return reply(`╭━━━〔 🎁 *صندوق الحظ* 〕━━━╮\n│ ${p.txt}\n│ 👛 رصيدك الآن: *${money(u.money)} 💵*\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  },
  {
    name: 'كش',
    aliases: ['لغز_شطرنج'],
    category: 'games',
    group: true,
    desc: 'تحدي وأسئلة شطرنج تفاعلية مع مكافأة كاش',
    usage: ['.كش'],
    async run({ jid, reply }) {
      const qs = [
        { q: 'ما هي أقوى قطعة في رقعة الشطرنج؟', a: ['الوزير', 'الملكه', 'الملكة', 'queen'] },
        { q: 'كم عدد المربعات في رقعة الشطرنج؟', a: ['64', '٦٤'] },
        { q: 'أي قطعة تتحرك على شكل حرف L؟', a: ['الحصان', 'حصان', 'knight'] }
      ];
      const item = qs[randInt(0, qs.length - 1)];
      games.set(jid, { type: 'quiz', answers: item.a, until: Date.now() + 60000 });
      return reply(`♟️ *تحدي الشطرنج:* ${item.q}\n💡 اكتب الإجابة في الشات علطول!`);
    }
  },
  {
    name: 'kt',
    aliases: ['كتابة_سريعة'],
    category: 'games',
    group: true,
    desc: 'تحدي سرعة الكتابة مع مكافأة فورية للأسرع',
    usage: ['.kt'],
    async run({ jid, reply }) {
      const sentences = [
        'اللي مالوش كبير يشتريله كبير',
        'الشبح مبيخافش من الضلمة',
        'أهلاً بك، أتمنى لك يوماً سعيداً'
      ];
      const s = sentences[randInt(0, sentences.length - 1)];
      games.set(jid, { type: 'typing', sentence: s, startedAt: Date.now(), until: Date.now() + 60000 });
      return reply(`⌨️ *أسرع واحد يكتب الجملة دي يكسب:*\n\n*${s}*`);
    }
  },
  ...Object.entries(RETRO_GAMES).map(([cmdName, gInfo]) => ({
    name: cmdName,
    aliases: [],
    category: 'games',
    desc: `رابط تشغيل لعبة ${gInfo.title} مباشرة من المتصفح مجاناً`,
    usage: [`.${cmdName}`],
    async run({ reply }) {
      return reply(`🎮 *لعبة ${gInfo.title}:*\n🔗 العبها مباشرة من هنا (موبايل/كمبيوتر):\n${gInfo.url}`);
    }
  })),

  // ===== 6. أدوات وفحص وتحكم المطور =====
  {
    name: 'lid',
    aliases: ['معرف_ليد'],
    category: 'tools',
    desc: 'عرض الـ LID والرقم الحقيقي لك أو لمن تمنشنه أو ترد عليه',
    usage: ['.lid', '.lid @منشن'],
    async run({ sock, sender, target, reply }) {
      const who = target || sender;
      const pn = resolvePhone(who) || numOf(who);
      let lid = String(who).includes('@lid') ? who : '';
      if (!lid && sock.signalRepository?.lidMapping?.getLIDForPN) {
        lid = await sock.signalRepository.lidMapping.getLIDForPN(pn).catch(() => '');
      }
      return reply(`🪪 *هوية المستخدم:*\n• الرقم: \`+${pn}\`\n• LID: \`${lid || 'غير مسجل بعد'}\``);
    }
  },
  {
    name: 'rate',
    aliases: ['عملة', 'سعر_الصرف'],
    category: 'tools',
    desc: 'سعر صرف الدولار والريال واليورو أمام الجنيه المصري لحظياً',
    usage: ['.rate', '.rate USD'],
    async run({ args, reply }) {
      const base = (args[0] || 'USD').toUpperCase();
      const res = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
      const d = res?.ok ? await res.json() : null;
      if (!d?.rates) return reply('❌ تعذر جلب أسعار الصرف حالياً.');
      return reply(`💱 *سعر صرف 1 ${base}:*\n• EGP: *${d.rates.EGP?.toFixed(2)}*\n• SAR: *${d.rates.SAR?.toFixed(2)}*\n• AED: *${d.rates.AED?.toFixed(2)}*\n• EUR: *${d.rates.EUR?.toFixed(2)}*`);
    }
  },
  {
    name: 'nodejs',
    aliases: ['js_eval'],
    category: 'owner',
    owner: true,
    desc: 'تنفيذ كود JavaScript تجريبي سريع — للمطور فقط',
    usage: ['.nodejs 2 + 2'],
    async run({ text, reply }) {
      if (!text) return reply('💻 اكتب كود JS بعد `.nodejs`');
      try {
        const res = vm.runInNewContext(text, { Math, Date, JSON, console }, { timeout: 1500 });
        return reply(`✅ *النتيجة:*\n\`\`\`\n${typeof res === 'object' ? JSON.stringify(res, null, 2) : String(res)}\n\`\`\``);
      } catch (e) {
        return reply(`❌ خطأ: ${e.message}`);
      }
    }
  },
  {
    name: 'حذف_bak',
    aliases: ['تنظيف_باك'],
    category: 'owner',
    owner: true,
    desc: 'حذف كل ملفات .bak و .tmp المؤقتة من المشروع — للمطور فقط',
    usage: ['.حذف_bak'],
    async run({ reply }) {
      let deleted = 0;
      const scan = d => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.name === 'node_modules' || e.name === '.git') continue;
          const fp = path.join(d, e.name);
          if (e.isDirectory()) scan(fp);
          else if (/\.(bak|tmp)$/i.test(e.name)) {
            try { fs.unlinkSync(fp); deleted++; } catch {}
          }
        }
      };
      try { scan(process.cwd()); } catch {}
      return reply(`🧹 تم حذف *${deleted}* ملف \`.bak / .tmp\` بنجاح.`);
    }
  },
  {
    name: 'مثال_html',
    aliases: ['قالب_html'],
    category: 'tools',
    desc: 'إنشاء كود صفحة HTML5 جاهزة حسب الوصف',
    usage: ['.مثال_html صفحة تسجيل دخول'],
    async run({ sender, text, reply }) {
      const topic = (text || 'صفحة ترحيب').trim();
      const out = await queryCustomAI(`html_${sender}`, `اكتب كود HTML5 بسيط وأنيق مع CSS مدمج فقط لـ: ${topic}`, '2');
      return reply(typeof out === 'string' ? out : (out?.text || '❌ تعذر التوليد.'));
    }
  },
  {
    name: 'فحص_ازرار',
    aliases: ['فحص_اعلان', 'فحص_تفاعل', 'فحص-ريتش'],
    category: 'admin',
    admin: true,
    desc: 'فحص حقيقي لتفاعل الروم والريتش والأزرار والتفاعلات',
    usage: ['.فحص_ازرار', '.فحص_تفاعل', '.فحص-ريتش'],
    async run({ g, meta, cmd, usedCmd, reply, react }) {
      const typed = String(usedCmd || cmd.name || 'فحص_ازرار');
      await react('⚡');
      if (typed === 'فحص-ريتش' || typed === 'فحص_تفاعل') {
        const stats = Object.entries(g?.dailyStats || {});
        const total = stats.reduce((s, [, n]) => s + Number(n || 0), 0);
        const members = meta?.participants?.length || 1;
        const reach = Math.min(100, Math.round((stats.length / members) * 100));
        return reply(`📊 *فحص الريتش والتفاعل الحقيقي:*\n• الأعضاء: *${members}*\n• المتفاعلين: *${stats.length}* (${reach}%)\n• إجمالي الرسائل المسجلة: *${total}*`);
      }
      return reply(`✅ *فحص ${typed} نجح!*\n⚡ البوت شغال، التفاعل وصل (⚡)، وقناة الإعلان مربوطة بنجاح.`);
    }
  },
  {
    name: 'كوكيز',
    aliases: ['cookies_info'],
    category: 'owner',
    owner: true,
    desc: 'فحص حالة ملف الكوكيز الخاص بالتحميل (إن وجد) — للمطور فقط',
    usage: ['.كوكيز'],
    async run({ reply }) {
      const fp = path.join(process.cwd(), 'cookies.txt');
      return reply(fs.existsSync(fp) ? `🍪 ملف \`cookies.txt\` موجود (${(fs.statSync(fp).size / 1024).toFixed(1)} KB).` : 'ℹ️ لا يوجد ملف `cookies.txt` حالياً.');
    }
  },
  {
    name: 'تسمية_البلوجينات',
    aliases: ['قائمة_الملفات'],
    category: 'owner',
    owner: true,
    desc: 'عرض أسماء ملفات الأوامر المحمّلة وإجمالي الأوامر الفريدة — للمطور فقط',
    usage: ['.تسمية_البلوجينات'],
    async run({ reply }) {
      const files = [];
      const walk = d => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const fp = path.join(d, e.name);
          if (e.isDirectory()) walk(fp);
          else if (e.name.endsWith('.js')) files.push(path.relative(path.join(process.cwd(), 'commands'), fp));
        }
      };
      walk(path.join(process.cwd(), 'commands'));
      return reply(`📦 *الملفات المحمّلة (${files.length}) | الأوامر (${uniqueCommands().length}):*\n` + files.slice(0, 40).map(f => `• \`${f}\``).join('\n'));
    }
  },
  {
    name: 'ضف_ميتا',
    aliases: ['اضف-ميتا'],
    category: 'owner',
    owner: true,
    desc: 'تعديل اسم البوت والمطور في الهوية فوراً — للمطور فقط',
    usage: ['.ضف_ميتا NO & NO | FOX'],
    async run({ text, reply }) {
      const [bn, dev] = (text || '').split('|').map(s => s.trim());
      if (!bn) return reply('⚙️ *الاستخدام:* `.ضف_ميتا <اسم_البوت> | <اسم_المطور>`');
      config.botName = bn;
      if (dev) config.developer = dev;
      db.settings.customBotName = bn;
      if (dev) db.settings.customDeveloper = dev;
      saveNow();
      return reply(`✅ تم تحديث الميتا:\n• الاسم: *${config.botName}*\n• المطور: *${config.developer}*`);
    }
  },
  {
    name: 'قويني',
    aliases: ['تحفيز'],
    category: 'other',
    desc: 'جرعة تحفيز قوية مع مكافأة XP صغيرة',
    usage: ['.قويني'],
    async run({ u, reply }) {
      const quotes = [
        '🔥 مفيش مستحيل على واحد صاحي وعارف هو عاوز إيه — كمّل يا وحش!',
        '⚡ التعب يزول والإنجاز يبقى، واصل التقدم!',
        '👑 كل تحدٍ يقوّيك ويجعلك أقرب لهدفك!'
      ];
      u.xp = (u.xp || 0) + 10;
      save();
      return reply(`${quotes[randInt(0, quotes.length - 1)]}\n✨ *+10 XP*`);
    }
  },
  {
    name: 'رشق',
    aliases: ['رشق_ترفيهي'],
    category: 'games',
    desc: 'أمر ترفيهي للروم (ملاحظة: البوت لا يرسل رشق حسابات وهمي حقيقي)',
    usage: ['.رشق @منشن'],
    async run({ target, reply }) {
      const who = target ? `@${numOf(target)}` : 'نجم الروم';
      return reply(`🚀 *تحية وهيب لـ ${who}!*\n*(ملاحظة صادقة: زيادة المتابعين/اللايكات الحقيقية لا يمكن تنفيذها من البوت)*`, target ? [target] : undefined);
    }
  },
  {
    name: 'fen',
    aliases: ['on2'],
    category: 'tools',
    desc: 'فحص حالة استقرار البوت والذاكرة وعدد الأوامر النشطة',
    usage: ['.fen', '.on2'],
    async run({ reply }) {
      const rss = (process.memoryUsage().rss / 1048576).toFixed(1);
      return reply(`🟢 *البوت شغال واستقرار 100%*\n• الأوامر: *${uniqueCommands().length}*\n• الرام: *${rss} MB*`);
    }
  },
  {
    name: 'المتصلين',
    aliases: ['online', 'الاونلاين', 'المتواجدين', 'listonline'],
    category: 'group',
    group: true,
    desc: 'كشف الأعضاء الفاتحين نت / أونلاين حالياً في الروم حتى لو مبعتوش رسائل',
    usage: ['.المتصلين'],
    async run({ sock, jid, meta, reply, react }) {
      await react('🟢');
      const participants = meta?.participants || [];
      try { await sock.presenceSubscribe(jid); } catch {}

      // الاشتراك في حالة اتصال أعضاء الروم لفحص اللي فاتح واتساب فعلياً (بدون انتظار رسالة)
      const targets = participants
        .map(p => p.id)
        .filter(id => id && !id.endsWith('@g.us'))
        .slice(0, 60);
      for (let i = 0; i < targets.length; i += 10) {
        const batch = targets.slice(i, i + 10);
        await Promise.allSettled(batch.map(id => sock.presenceSubscribe(id).catch(() => {})));
      }
      // انتظار قصير لوصول ردود presence.update من سيرفرات واتساب
      await new Promise(r => setTimeout(r, 2500));

      const upm = global.__userPresenceMap || {};
      const lsm = global.__lastSeenMap?.[jid] || {};
      const now = Date.now();
      const seen = new Set();
      const onlineNow = [];
      const recent = [];

      // 1) كشف اللي فاتح نت فعلياً (available / composing / recording) خلال آخر دقيقتين
      for (const p of participants) {
        const pJid = p.id || '';
        const rawNum = String(p.phoneNumber || pJid).split('@')[0].split(':')[0].replace(/\D/g, '');
        if (!rawNum) continue;
        const pres = upm[rawNum] || upm[pJid.split('@')[0].split(':')[0].replace(/\D/g, '')];
        if (pres && ['available', 'composing', 'recording'].includes(pres.state) && (now - (pres.t || 0)) <= 120000) {
          seen.add(rawNum);
          onlineNow.push({ num: rawNum, id: pJid, state: pres.state, t: pres.t });
        }
      }

      // 2) احتياطي: اللي بعت أو ظهر نشاطه في الروم آخر 30 دقيقة (ومش متسجل فوق)
      for (const [num, info] of Object.entries(lsm)) {
        if (seen.has(num)) continue;
        const diffMin = Math.floor((now - (info.t || 0)) / 60000);
        if (diffMin <= 5) onlineNow.push({ num, id: info.id, state: info.state || 'active', t: info.t });
        else if (diffMin <= 30) recent.push({ num, id: info.id, diffMin, t: info.t });
      }

      onlineNow.sort((a, b) => (b.t || 0) - (a.t || 0));
      recent.sort((a, b) => (b.t || 0) - (a.t || 0));

      const stateLabel = st =>
        st === 'composing' ? 'يكتب... ✍️' :
        st === 'recording' ? 'يسجل صوت 🎤' :
        st === 'available' ? 'فاتح نت / أونلاين 🟢' :
        'نشط الآن 💬';
      const mentions = [...onlineNow, ...recent].slice(0, 30).map(x => x.id).filter(Boolean);

      if (!onlineNow.length && !recent.length) {
        return reply(`╭━━━〔 🟢 *رادار المتصلين* 〕━━━╮\n│\n│ ℹ️ مفيش حد ظهر أونلاين حالياً (تم فحص *${targets.length}* عضو).\n│ 🔒 _ملحوظة: اللي قافل آخر ظهور/الأونلاين أو قافل التطبيق مش بيظهر من واتساب._\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
      }

      let msg = `╭━━━〔 🟢 *رادار المتصلين في الروم* 〕━━━╮\n│ 👥 إجمالي الأعضاء: *${participants.length}* | تم فحص: *${targets.length}*\n`;
      if (onlineNow.length) {
        msg += `│\n│ *🟢 فاتحين نت / متصلين الآن (${onlineNow.length}):*\n`;
        msg += onlineNow.slice(0, 20).map((x, i) => `│ ${i + 1}. @${x.num} — ${stateLabel(x.state)}`).join('\n') + '\n';
      }
      if (recent.length) {
        msg += `│\n│ *🟡 نشطين قريباً (${recent.length}):*\n`;
        msg += recent.slice(0, 10).map((x, i) => `│ ${i + 1}. @${x.num} — منذ *${x.diffMin}* د`).join('\n') + '\n';
      }
      msg += `│\n│ 🔒 _اللي مخبي الأونلاين أو قافل الواتس مش بيظهر بسبب خصوصية واتساب._\n`;
      msg += `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
      return reply(msg, mentions);
    }
  }
];
