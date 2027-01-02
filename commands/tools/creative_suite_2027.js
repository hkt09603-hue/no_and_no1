// ══════════════════════════════════════════════════════════════
// 🌟 NO & NO — حزمة الأفكار الجديدة 2027
// 2) .بودكاست   3) .محكمة   4) .كارت_مستوى   7) .رسالة_مجهولة
// 8) .متجر_الروم / .شراء_لقب   9) .سباق_الايموجي / .تحدي_السرعة   10) .بوستر
// ══════════════════════════════════════════════════════════════

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import sharp from 'sharp';
import ffmpegStatic from 'ffmpeg-static';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import { db, user, group, save, saveNow } from '../../lib/db.js';
import { numOf, resolvePhone, randInt, execGroupParticipantAction } from '../../lib/utils.js';
import { queryCustomAI } from '../../lib/no_ai_engine.js';
import { synthesizeEdgeTTS, synthesizeGeminiPodcast } from '../../lib/tts.js';
import { games } from '../../lib/state.js';

const execFileAsync = promisify(execFile);
const FFMPEG_BIN = (ffmpegStatic && fs.existsSync(ffmpegStatic))
  ? ffmpegStatic
  : ((ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path)) ? ffmpegInstaller.path : 'ffmpeg');

const esc = (s) => String(s || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

async function concatMp3ToOggOpus(mp3Buffers) {
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const tmpFiles = [];
  const listFile = path.join(os.tmpdir(), `pod_list_${id}.txt`);
  const outOgg = path.join(os.tmpdir(), `pod_out_${id}.ogg`);
  try {
    const listLines = [];
    for (let i = 0; i < mp3Buffers.length; i++) {
      const f = path.join(os.tmpdir(), `pod_${id}_${i}.mp3`);
      fs.writeFileSync(f, mp3Buffers[i]);
      tmpFiles.push(f);
      listLines.push(`file '${f.replace(/'/g, "'\\''")}'`);
    }
    fs.writeFileSync(listFile, listLines.join('\n'));
    await execFileAsync(FFMPEG_BIN, [
      '-y', '-f', 'concat', '-safe', '0', '-i', listFile,
      '-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on', '-ar', '24000', '-ac', '1',
      outOgg
    ], { timeout: 45000 });
    return fs.existsSync(outOgg) ? fs.readFileSync(outOgg) : null;
  } finally {
    for (const f of [...tmpFiles, listFile, outOgg]) {
      try { fs.rmSync(f, { force: true }); } catch {}
    }
  }
}

const EMOJI_CHALLENGES = [
  { emojis: '🦁👑🌅', answer: 'الاسد الملك', hint: 'فيلم كرتون شهير' },
  { emojis: '🚢🧊💔', answer: 'تايتانيك', hint: 'فيلم رومانسي شهير' },
  { emojis: '🕷️🕸️🏙️', answer: 'سبايدرمان', hint: 'بطل خارق' },
  { emojis: '⚡🧙‍♂️🦉', answer: 'هاري بوتر', hint: 'سلسلة أفلام سحر' },
  { emojis: '🏜️🕌🧞‍♂️', answer: 'علاء الدين', hint: 'قصة ومصباح سحري' },
  { emojis: '🇪🇬⚽👑', answer: 'محمد صلاح', hint: 'لاعب مصري عالمي' },
  { emojis: '🎭🤡🃏', answer: 'الجوكر', hint: 'فيلم شهير' },
  { emojis: '🏎️💨🔥', answer: 'السرعة والغضب', hint: 'سلسلة سيارات' },
  { emojis: '🤖❤️🌱', answer: 'والي', hint: 'فيلم روبوت' },
  { emojis: '🦈🌊😱', answer: 'الفك المفترس', hint: 'فيلم رعب بحري' }
];

const SPEED_WORDS = [
  'سبحان الله وبحمده',
  'مصر ام الدنيا',
  'نو اند نو اقوى بوت',
  'الصبر مفتاح الفرج',
  'الوقت كالسيف ان لم تقطعه قطعك',
  'العلم نور والجهل ظلام',
  'من جد وجد ومن زرع حصد',
  'القناعة كنز لا يفنى'
];

async function searchRealPodcastEpisodes(query, limit = 8) {
  const url = `https://itunes.apple.com/search?media=podcast&entity=podcastEpisode&term=${encodeURIComponent(query)}&limit=${limit}`;
  const r = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(12000)
  });
  if (!r.ok) return [];
  const j = await r.json();
  return (j?.results || [])
    .filter(ep => ep.episodeUrl && /^https?:\/\//i.test(ep.episodeUrl))
    .map(ep => ({
      podcast: ep.collectionName || 'بودكاست عربي',
      title: ep.trackName || 'حلقة بودكاست',
      url: ep.episodeUrl,
      mins: Math.max(1, Math.round((ep.trackTimeMillis || 0) / 60000)),
      date: ep.releaseDate ? String(ep.releaseDate).slice(0, 10) : ''
    }));
}

async function downloadPodcastAudio(url) {
  const r = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    redirect: 'follow',
    signal: AbortSignal.timeout(35000)
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const cl = Number(r.headers.get('content-length') || 0);
  if (cl > 45 * 1024 * 1024) {
    // قراءة أول ~18 ميجا فقط للعرض السريع في واتساب دون فشل الرفع
    const reader = r.body?.getReader?.();
    if (reader) {
      const chunks = [];
      let total = 0;
      while (total < 18 * 1024 * 1024) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(Buffer.from(value));
        total += value.length;
      }
      try { await reader.cancel(); } catch {}
      return Buffer.concat(chunks);
    }
  }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length <= 24 * 1024 * 1024) return buf;
  return buf.subarray(0, 22 * 1024 * 1024);
}

async function stripPodcastMetadataAndAds(audioBuf, cleanTitle = 'NO & NO Podcast') {
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const tmpIn = path.join(os.tmpdir(), `pod_raw_${id}.mp3`);
  const tmpOut = path.join(os.tmpdir(), `pod_clean_${id}.mp3`);
  try {
    fs.writeFileSync(tmpIn, audioBuf);
    // إزالة كل حقوق وبيانات المصدر الأصلية (ID3/Artist/Album/URLs) ووضع حقوق NO & NO فقط
    await execFileAsync(FFMPEG_BIN, [
      '-y', '-i', tmpIn,
      '-map', '0:a:0',
      '-map_metadata', '-1',
      '-metadata', `title=${cleanTitle}`,
      '-metadata', 'artist=NO & NO',
      '-metadata', 'album=NO & NO',
      '-metadata', 'publisher=NO & NO',
      '-metadata', 'comment=NO & NO',
      '-c:a', 'copy',
      tmpOut
    ], { timeout: 30000 }).catch(async () => {
      await execFileAsync(FFMPEG_BIN, [
        '-y', '-i', tmpIn,
        '-map', '0:a:0',
        '-map_metadata', '-1',
        '-metadata', `title=${cleanTitle}`,
        '-metadata', 'artist=NO & NO',
        '-metadata', 'album=NO & NO',
        '-c:a', 'libmp3lame', '-b:a', '64k',
        tmpOut
      ], { timeout: 45000 });
    });
    return fs.existsSync(tmpOut) ? fs.readFileSync(tmpOut) : audioBuf;
  } catch {
    return audioBuf;
  } finally {
    try { fs.rmSync(tmpIn, { force: true }); } catch {}
    try { fs.rmSync(tmpOut, { force: true }); } catch {}
  }
}

async function runRealPodcastSearch({ sock, jid, m, text, reply, react }) {
  const raw = String(text || '').trim();
  const numMatch = raw.match(/^(\d+)\s+(.+)$/);
  const pickIdx = numMatch ? Math.max(1, parseInt(numMatch[1], 10)) - 1 : 0;
  const query = (numMatch ? numMatch[2] : raw).trim();
  if (!query) {
    return reply(
      '🔍 *محرك بحث البودكاست (NO & NO):*\n' +
      'اكتب اسم الموضوع:\n' +
      '• `.بحث_بودكاست الاسلام`\n' +
      '• `.بحث_بودكاست الحياة`\n' +
      '• `.بحث_بودكاست تطوير الذات`\n' +
      '• `.بحث_بودكاست 2 الحياة` (لاختيار الحلقة رقم 2)'
    );
  }
  await react('🔎');
  try {
    const eps = await searchRealPodcastEpisodes(query, 10);
    if (!eps.length) {
      return reply(`❌ لم أجد حلقات بودكاست مطابقة لـ *${query}*. جرب كلمة أخرى أو اكتب \`.بودكاست ${query}\`.`);
    }
    const chosen = eps[Math.min(pickIdx, eps.length - 1)];
    const cleanTitle = chosen.title.replace(/(?:@|https?:\/\/|t\.me\/)\S+/gi, '').trim().slice(0, 48) || query;
    const listTxt = eps.slice(0, 5).map((e, i) => {
      const t = e.title.replace(/(?:@|https?:\/\/|t\.me\/)\S+/gi, '').trim().slice(0, 48);
      return `│ ${i === Math.min(pickIdx, eps.length - 1) ? '▶️' : `${i + 1}.`} *${t}* (${e.mins} د)`;
    }).join('\n');

    await reply(
      `╭━━━〔 🎧 *بودكاست NO & NO: ${query}* 〕━━━╮\n│\n${listTxt}\n│\n│ ⏳ جاري تجهيز الحلقة بحقوق *NO & NO*...\n│ 💡 لاختيار حلقة تانية: \`.بحث_بودكاست 2 ${query}\`\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
    );

    const rawBuf = await downloadPodcastAudio(chosen.url);
    const cleanBuf = await stripPodcastMetadataAndAds(rawBuf, cleanTitle);
    await sock.sendMessage(jid, {
      audio: cleanBuf,
      mimetype: 'audio/mpeg',
      ptt: false,
      fileName: `NO & NO - ${cleanTitle.slice(0, 28)}.mp3`
    }, { quoted: m });
    await react('✅');
  } catch (e) {
    await react('❌');
    return reply(`❌ تعذر تحميل حلقة البودكاست: ${e.message}`);
  }
}

export default [
  // 2) 🎙️ بودكاست ثنائي طويل بالذكاء الاصطناعي + ربط بالبحث الحقيقي
  {
    name: 'بودكاست',
    aliases: ['podcast', 'حلقة_صوتية'],
    category: 'ai',
    desc: 'توليد حلقة بودكاست طويلة وعميقة بين مذيع ومذيعة (أو البحث في البودكاست الحقيقي)',
    usage: ['.بودكاست الاسلام', '.بودكاست الحياة والنجاح', '.بحث_بودكاست الحياة'],
    async run({ sock, jid, m, text, reply, react }) {
      const topic = String(text || '').trim();
      if (!topic) {
        return reply(
          '🎙️ *استوديو البودكاست:*\n' +
          '• لتوليد حلقة حوارية طويلة بالذكاء الاصطناعي:\n  `.بودكاست الاسلام` أو `.بودكاست الحياة`\n' +
          '• للبحث في حلقات بودكاست عربية حقيقية:\n  `.بحث_بودكاست الاسلام` أو `.بحث_بودكاست تطوير الذات`'
        );
      }
      if (/^(?:بحث|حقيقي)\s+/i.test(topic)) {
        return runRealPodcastSearch({ sock, jid, m, text: topic.replace(/^(?:بحث|حقيقي)\s+/i, ''), reply, react });
      }
      await react('🎙️');
      try {
        const prompt =
          `اكتب سكريبت حلقة بودكاست مصرية كاملة وعميقة وشيقة جداً بالعامية المصرية بين مذيعين (Kareem و Nour) عن: "${topic}".\n` +
          `الشروط:\n` +
          `- 14 إلى 16 سطر حواري غني (كل سطر من 18 إلى 28 كلمة فيها أمثلة حقيقية ونصائح وحوار طبيعي).\n` +
          `- ممنوع تماماً ذكر أي إعلانات أو رعاة أو ترويج أو روابط أو أسماء قنوات خارجية؛ اسم البودكاست هو "NO & NO" فقط.\n` +
          `- ممنوع كتابة أي أوصاف مسرحية مثل (يبتسم) أو (موسيقى) أو نجوم *.\n` +
          `- اكتب كل سطر بالصيغة دي بالظبط:\n` +
          `Kareem: ...\n` +
          `Nour: ...`;
        const aiRes = await queryCustomAI('podcast', prompt, null, { historyOverride: [], saveHistory: false });
        const rawText = String(aiRes?.text || '').trim();
        const turns = [];
        for (const line of rawText.split(/\r?\n/)) {
          const m1 = line.match(/^(?:Kareem|كريم|مذيع)\s*[:：\-]\s*(.+)$/i);
          const m2 = line.match(/^(?:Nour|نور|مذيعة)\s*[:：\-]\s*(.+)$/i);
          const cleanLine = (s) => s.replace(/[*_`()\[\]]/g, '').trim();
          if (m1 && cleanLine(m1[1]).length > 2) turns.push({ speaker: 'Kareem', voice: 'ar-EG-ShakirNeural', text: cleanLine(m1[1]) });
          else if (m2 && cleanLine(m2[1]).length > 2) turns.push({ speaker: 'Nour', voice: 'ar-EG-SalmaNeural', text: cleanLine(m2[1]) });
        }
        if (!turns.length) {
          turns.push(
            { speaker: 'Kareem', voice: 'ar-EG-ShakirNeural', text: `أهلاً بيكم في حلقة جديدة من بودكاست نو أند نو، النهاردة معانا موضوع عميق ومهم جداً وهو ${topic}.` },
            { speaker: 'Nour', voice: 'ar-EG-SalmaNeural', text: `أهلاً يا كريم وأهلاً بكل اللي بيسمعونا، فعلاً موضوع ${topic} بيمس حياتنا اليومية بشكل مباشر، خلينا نبدأ من الأساس.` },
            { speaker: 'Kareem', voice: 'ar-EG-ShakirNeural', text: `أول نقطة لازم نفهمها إن الإنسان دايماً بيحتاج وقفة مع نفسه عشان يرتب أولوياته ويفهم الصورة الكبيرة.` },
            { speaker: 'Nour', voice: 'ar-EG-SalmaNeural', text: `بالظبط، واللي بيفرق شخص عن تاني هو الاستمرارية والخطوات الصغيرة اليومية مش الكلام النظري وبس.` }
          );
        }

        const scriptForGemini = turns.slice(0, 16).map(t => `${t.speaker}: ${t.text}`).join('\n');
        let ogg = await synthesizeGeminiPodcast(scriptForGemini);

        if (!ogg) {
          const mp3s = [];
          for (const t of turns.slice(0, 12)) {
            const buf = await synthesizeEdgeTTS(t.text, t.voice);
            if (buf && buf.length > 500) mp3s.push(buf);
          }
          if (mp3s.length) ogg = await concatMp3ToOggOpus(mp3s);
        }
        if (!ogg) return reply('❌ تعذر توليد الصوت للبودكاست حالياً.');

        await sock.sendMessage(jid, {
          audio: ogg,
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ خطأ في تجهيز البودكاست: ${e.message}`);
      }
    }
  },

  // 2-ب) 🔎 محرك بحث البودكاست الحقيقي (إسلامي / حياة / تطوير ذات / ثقافة)
  {
    name: 'بحث_بودكاست',
    aliases: ['بودكاست_حقيقي', 'حلقة_بودكاست', 'بودكاست_ويب'],
    category: 'search',
    desc: 'محرك بحث حقيقي لحلقات البودكاست العربية والعالمية (إسلام، حياة، تطوير ذات، إلخ) وتحميلها مباشرة',
    usage: ['.بحث_بودكاست الاسلام', '.بحث_بودكاست الحياة', '.بحث_بودكاست 2 تطوير الذات'],
    async run(ctx) {
      return runRealPodcastSearch(ctx);
    }
  },

  // 3) ⚖️ محكمة الجروب بالتصويت
  {
    name: 'محكمة',
    aliases: ['محكمه', 'قضية', 'تصويت_طرد'],
    category: 'admin',
    admin: true,
    group: true,
    botAdmin: true,
    desc: 'فتح محاكمة بتصويت حقيقي في الجروب (طرد / كتم / عفو) وتنفيذ الحكم',
    usage: ['.محكمة @عضو [السبب]', '.محكمة تنفيذ طرد @عضو', '.محكمة تنفيذ كتم @عضو'],
    async run({ sock, jid, m, g, args, target, reply, react }) {
      const sub = (args[0] || '').toLowerCase();
      if (sub === 'تنفيذ') {
        const verdict = (args[1] || '').toLowerCase();
        if (!target) return reply('⚖️ منشن العضو اللي هيتنفذ عليه الحكم.');
        const tNum = numOf(resolvePhone(target) || target);
        if (verdict === 'طرد') {
          const r = await execGroupParticipantAction(sock, jid, target, 'remove');
          return reply(r.ok ? `⚖️ *حكمت المحكمة:* تم طرد @${tNum} من المجموعة!` : '❌ تعذر تنفيذ الطرد.', [target]);
        }
        if (verdict === 'كتم') {
          g.muted ??= [];
          if (!g.muted.includes(tNum)) g.muted.push(tNum);
          saveNow();
          return reply(`⚖️ *حكمت المحكمة:* تم كتم @${tNum} داخل المجموعة!`, [target]);
        }
        return reply(`⚖️ *حكمت المحكمة:* براءة وعفو عن @${tNum}!`, [target]);
      }

      if (!target) {
        return reply('⚖️ *طريقة الاستخدام:*\nمنشن العضو لفتح محكمة تصويت عليه:\nمثال: `.محكمة @عضو إزعاج الأعضاء`');
      }
      const tNum = numOf(resolvePhone(target) || target);
      const reason = args.slice(1).join(' ').replace(/@\d+/g, '').trim() || 'مخالفة قوانين الجروب';
      await react('⚖️');
      await sock.sendMessage(jid, {
        text: `╭━━━〔 ⚖️ *جلسة محكمة عاجلة* 〕━━━╮\n│\n│ 👤 *المتهم:* @${tNum}\n│ 📌 *التهمة:* ${reason}\n│ 🗳️ *صوّت بالاستطلاع بالأسفل لتحديد الحكم!*\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
        mentions: [target]
      }, { quoted: m });
      await sock.sendMessage(jid, {
        poll: {
          name: `⚖️ ما حكم المحكمة على @${tNum}؟ (${reason})`,
          values: ['🚪 طرد من الروم', '🔇 كتم العضو', '🕊️ براءة وعفو'],
          selectableCount: 1
        }
      });
    }
  },

  // 4) 🪪 كارت المستويات والـ XP بتصميم احترافي
  {
    name: 'كارت_مستوى',
    aliases: ['بطاقة_مستوى', 'كارت_تفاعل', 'xp_card'],
    category: 'info',
    desc: 'إصدار كارت مستوى وتفاعل مرئي احترافي بصورتك ورتبتك ولقبك',
    usage: ['.كارت_مستوى', '.كارت_مستوى @عضو'],
    async run({ sock, jid, m, target, sender, pushName, isGroup, reply, react }) {
      const who = target || sender;
      const u = user(who);
      const whoNum = numOf(resolvePhone(who) || who);
      await react('🪪');
      try {
        const xp = Number(u.xp || 0);
        const lv = Number(u.level || 1);
        const nextXp = Math.pow(lv, 2) * 50;
        const prevXp = Math.pow(lv - 1, 2) * 50;
        const pct = Math.max(5, Math.min(100, Math.round(((xp - prevXp) / Math.max(1, nextXp - prevXp)) * 100)));
        const customTitle = (isGroup && db.groups?.[jid]?.shopTitles?.[whoNum]) || u.nick || 'عضو مميز';

        let rankPos = 1;
        const allUsers = Object.entries(db.users || {});
        for (const [, info] of allUsers) {
          if ((info?.xp || 0) > xp) rankPos++;
        }

        let avatarBuf = null;
        try {
          const ppUrl = await sock.profilePictureUrl(who, 'image');
          if (ppUrl) {
            const r = await fetch(ppUrl, { signal: AbortSignal.timeout(6000) });
            if (r.ok) avatarBuf = Buffer.from(await r.arrayBuffer());
          }
        } catch {}

        const barW = Math.round((pct / 100) * 500);
        const displayName = esc((who === sender ? pushName : null) || u.nick || `+${whoNum}`);
        const svg = `
<svg width="900" height="340" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#090d16"/>
      <stop offset="50%" stop-color="#111c33"/>
      <stop offset="100%" stop-color="#1e1136"/>
    </linearGradient>
    <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#06b6d4"/>
      <stop offset="100%" stop-color="#a855f7"/>
    </linearGradient>
  </defs>
  <rect width="900" height="340" rx="28" fill="url(#bg)"/>
  <rect x="14" y="14" width="872" height="312" rx="22" fill="none" stroke="#38bdf8" stroke-opacity="0.35" stroke-width="2"/>
  <circle cx="145" cy="170" r="88" fill="#1e293b" stroke="#38bdf8" stroke-width="5"/>
  <text x="145" y="188" font-size="64" font-family="Arial, sans-serif" font-weight="bold" fill="#38bdf8" text-anchor="middle">${esc(displayName.slice(0, 2).toUpperCase())}</text>
  <text x="275" y="88" font-size="34" font-family="Tahoma, Arial, sans-serif" font-weight="bold" fill="#ffffff">${displayName}</text>
  <rect x="275" y="106" width="220" height="34" rx="17" fill="#0ea5e9" fill-opacity="0.22" stroke="#38bdf8" stroke-opacity="0.5"/>
  <text x="385" y="129" font-size="18" font-family="Tahoma, Arial, sans-serif" font-weight="bold" fill="#7dd3fc" text-anchor="middle">${esc(customTitle)}</text>
  <text x="845" y="88" font-size="30" font-family="Arial, sans-serif" font-weight="bold" fill="#facc15" text-anchor="end">LVL ${lv}</text>
  <text x="845" y="128" font-size="22" font-family="Arial, sans-serif" fill="#cbd5e1" text-anchor="end">RANK #${rankPos}</text>
  <text x="275" y="195" font-size="20" font-family="Arial, sans-serif" fill="#94a3b8">XP: ${xp} / ${nextXp} (${pct}%)   •   Msgs: ${u.msgs || 0}   •   Bank: $${(u.money || 0) + (u.bank || 0)}</text>
  <rect x="275" y="218" width="500" height="26" rx="13" fill="#1e293b"/>
  <rect x="275" y="218" width="${barW}" height="26" rx="13" fill="url(#bar)"/>
  <text x="845" y="295" font-size="16" font-family="Arial, sans-serif" fill="#64748b" text-anchor="end">NO &amp; NO • LEVEL SYSTEM</text>
</svg>`;

        let card = sharp(Buffer.from(svg));
        if (avatarBuf) {
          const circleMask = Buffer.from('<svg width="166" height="166"><circle cx="83" cy="83" r="83"/></svg>');
          const av = await sharp(avatarBuf)
            .resize(166, 166, { fit: 'cover' })
            .composite([{ input: circleMask, blend: 'dest-in' }])
            .png()
            .toBuffer();
          card = card.composite([{ input: av, left: 62, top: 87 }]);
        }
        const png = await card.png().toBuffer();
        await sock.sendMessage(jid, {
          image: png,
          caption: `🪪 *كارت مستوى @${whoNum}*\n🎖️ اللقب: *${customTitle}* | ⭐ المستوى: *${lv}* | 🏆 الترتيب: *#${rankPos}*`,
          mentions: [who]
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر إنشاء كارت المستوى: ${e.message}`);
      }
    }
  },

  // 7) 🎭 رسائل الصراحة المجهولة في الجروب
  {
    name: 'رسالة_مجهولة',
    aliases: ['مجهول', 'همسة_مجهولة', 'صراحة_جروب'],
    category: 'fun',
    desc: 'إرسال رسالة صراحة مجهولة الهوية في الجروب (من الخاص أو الجروب مع حذف رسالتك)',
    usage: ['.رسالة_مجهولة الرسالة (داخل الجروب)', '.رسالة_مجهولة ربط (داخل الجروب لتلقي رسائل الخاص)', '.رسالة_مجهولة نص الرسالة (في الخاص)'],
    async run({ sock, jid, m, text, sender, isGroup, isBotAdmin, reply, react }) {
      const sNum = numOf(resolvePhone(sender) || sender);
      const msgTxt = String(text || '').trim();
      db.settings.anonTargetGroup ??= {};

      if (isGroup && ['ربط', 'تحديد', 'هنا'].includes(msgTxt.toLowerCase())) {
        db.settings.anonTargetGroup[sNum] = jid;
        saveNow();
        await react('🔗');
        return reply('🔗 تم ربط هذا الجروب برسائلك المجهولة! دلوقتي ابعت `.رسالة_مجهولة <كلامك>` في الخاص للبوت وهتتبعت هنا بسرية تامة.');
      }

      if (!msgTxt) {
        return reply('🎭 *طريقة الاستخدام:*\n• داخل الجروب: اكتب `.رسالة_مجهولة <كلامك>` (وهيمسح رسالتك لو أدمن)\n• أو اكتب `.رسالة_مجهولة ربط` في الجروب وبعدها ابعت للبوت في الخاص!');
      }

      let targetJid = jid;
      if (!isGroup) {
        targetJid = db.settings.anonTargetGroup[sNum];
        if (!targetJid) {
          return reply('ℹ️ روح الجروب اللي عاوز تبعت فيه واكتب `.رسالة_مجهولة ربط` مرة واحدة، وبعدها ابعتلي رسالتك هنا في الخاص!');
        }
      } else if (isBotAdmin) {
        await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
      }

      await sock.sendMessage(targetJid, {
        text: `╭━━━〔 🎭 *رسالة صراحة مجهولة* 〕━━━╮\n│\n│ 💬 "${msgTxt}"\n│\n│ 🕵️ _المرسل: مجهول الهوية_\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      });
      if (!isGroup) await reply('✅ تم إرسال رسالتك المجهولة إلى الجروب بنجاح! 🎭');
    }
  },

  // 8) 🛍️ متجر الروم والألقاب والتفاعل الخاص
  {
    name: 'متجر_الروم',
    aliases: ['شراء_لقب', 'تفاعل_خاص', 'حصانة_عضو'],
    category: 'bank',
    group: true,
    desc: 'شراء ألقاب مخصصة للروم، تفاعل تلقائي خاص برسائلك، أو بطاقة حصانة بفلوس البنك',
    usage: ['.متجر_الروم', '.شراء_لقب الملك', '.تفاعل_خاص 🔥', '.حصانة_عضو'],
    async run({ usedCmd, jid, g, sender, text, reply, react }) {
      const u = user(sender);
      const sNum = numOf(resolvePhone(sender) || sender);
      const cmdName = String(usedCmd || '').toLowerCase();
      const arg = String(text || '').trim();
      const totalBal = (u.money || 0) + (u.bank || 0);

      const charge = (cost) => {
        if ((u.money || 0) >= cost) { u.money -= cost; return true; }
        if ((u.money || 0) + (u.bank || 0) >= cost) {
          const rem = cost - (u.money || 0);
          u.money = 0;
          u.bank -= rem;
          return true;
        }
        return false;
      };

      if (cmdName === 'شراء_لقب') {
        if (!arg || arg.length > 24) return reply('🏷️ اكتب اللقب المطلوب (حد أقصى 24 حرف).\nمثال: `.شراء_لقب أسطورة الروم`\n💰 السعر: *$500*');
        if (!charge(500)) return reply(`❌ رصيدك لا يكفي! السعر *$500* ورصيدك الحالي *$${totalBal}*.`);
        g.shopTitles ??= {};
        g.shopTitles[sNum] = arg;
        u.nick = arg;
        saveNow();
        await react('👑');
        return reply(`👑 مبروك! تم تثبيت لقبك الجديد في الجروب: *${arg}* (خصم $500).\n💡 شوفه في \`.كارت_مستوى\``);
      }

      if (cmdName === 'تفاعل_خاص') {
        if (!arg) return reply('✨ اكتب الإيموجي اللي عاوز البوت يتفاعل بيه على رسائلك تلقائياً!\nمثال: `.تفاعل_خاص 🔥`\n💰 السعر: *$350*');
        const emoji = [...arg][0];
        if (!charge(350)) return reply(`❌ رصيدك لا يكفي! السعر *$350* ورصيدك الحالي *$${totalBal}*.`);
        g.memberReacts ??= {};
        g.memberReacts[sNum] = emoji;
        saveNow();
        await react(emoji);
        return reply(`✅ تم تفعيل التفاعل التلقائي الخاص بك (${emoji}) في الجروب مقابل *$350*!`);
      }

      if (cmdName === 'حصانة_عضو') {
        if (!charge(1000)) return reply(`❌ رصيدك لا يكفي! السعر *$1000* ورصيدك الحالي *$${totalBal}*.`);
        u.inv ??= {};
        u.inv.immunity = (u.inv.immunity || 0) + 1;
        saveNow();
        await react('🛡️');
        return reply(`🛡️ تم شراء *بطاقة حصانة* بنجاح! رصيد بطاقاتك: *${u.inv.immunity}*`);
      }

      return reply(
        `╭━━━〔 🛍️ *متجر الروم التفاعلي* 〕━━━╮\n` +
        `│ 💰 رصيدك المتاح: *$${totalBal}*\n│\n` +
        `│ 👑 \`.شراء_لقب <اللقب>\` — *$500*\n` +
        `│    (يظهر في كارت مستواك بالروم)\n` +
        `│ ✨ \`.تفاعل_خاص <إيموجي>\` — *$350*\n` +
        `│    (البوت يتفاعل مع كلامك تلقائياً)\n` +
        `│ 🛡️ \`.حصانة_عضو\` — *$1000*\n` +
        `│    (بطاقة حصانة في الحقيبة)\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 9) 🎮 ألعاب جماعية مطوّرة بجوائز بنك فورية
  {
    name: 'سباق_الايموجي',
    aliases: ['تحدي_الايموجي', 'تحدي_السرعة'],
    category: 'games',
    group: true,
    desc: 'مسابقة تخمين الإيموجي أو سرعة الكتابة بجوائز مالية فورية للبنك',
    usage: ['.سباق_الايموجي', '.تحدي_السرعة'],
    async run({ usedCmd, jid, reply, react }) {
      if (games.has(jid)) {
        return reply('⏳ فيه جولة شغالة بالفعل في الجروب! جاوبوا عليها الأول.');
      }
      const isSpeed = String(usedCmd || '').includes('سرعة') || String(usedCmd || '').includes('السرعة');
      await react('🎮');

      if (isSpeed) {
        const phrase = SPEED_WORDS[randInt(0, SPEED_WORDS.length - 1)];
        const prize = randInt(150, 350);
        games.set(jid, {
          type: 'speed_word',
          answer: phrase,
          prize,
          until: Date.now() + 35000,
          async onMessage(msgTxt, ctx) {
            if (msgTxt.trim() === phrase) {
              games.delete(jid);
              const u = user(ctx.sender);
              u.money = (u.money || 0) + prize;
              saveNow();
              await ctx.reply(`🏆 *أسرع كاتب!* @${numOf(ctx.sender)} كتب الجملة صح وفاز بـ *$${prize}*! 🎉`, [ctx.sender]);
              return true;
            }
            return false;
          }
        });
        setTimeout(() => { if (games.get(jid)?.type === 'speed_word') games.delete(jid); }, 36000);
        return reply(`⚡ *تحدي السرعة!* أول واحد يكتب الجملة دي بالظبط خلال 35 ثانية يكسب *$${prize}*:\n\n📝 *${phrase}*`);
      }

      const item = EMOJI_CHALLENGES[randInt(0, EMOJI_CHALLENGES.length - 1)];
      const prize = randInt(200, 400);
      games.set(jid, {
        type: 'emoji_race',
        answer: item.answer,
        prize,
        until: Date.now() + 45000,
        async onMessage(msgTxt, ctx) {
          const clean = msgTxt.trim().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه');
          const target = item.answer.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه');
          if (clean.includes(target)) {
            games.delete(jid);
            const u = user(ctx.sender);
            u.money = (u.money || 0) + prize;
            saveNow();
            await ctx.reply(`🎉 *إجابة صحيحة!* @${numOf(ctx.sender)} خمنها (*${item.answer}*) وكسب *$${prize}*! 💰`, [ctx.sender]);
            return true;
          }
          return false;
        }
      });
      setTimeout(() => { if (games.get(jid)?.type === 'emoji_race') games.delete(jid); }, 46000);
      return reply(`🎬 *سباق الإيموجي!* خمن المقصود واكسب *$${prize}*:\n\n${item.emojis}\n\n💡 *تلميح:* ${item.hint} (المدة 45 ثانية)`);
    }
  },

  // 10) 🎬 بوستر فيلم أو غلاف ألبوم بصورتك
  {
    name: 'بوستر',
    aliases: ['بوستر_فيلم', 'غلاف_البوم', 'poster'],
    category: 'photo',
    desc: 'تحويل صورتك إلى بوستر فيلم سينمائي أو غلاف ألبوم موسيقي فاخر',
    usage: ['رد على صورة واكتب: .بوستر اسم الفيلم', '.غلاف_البوم اسم الألبوم'],
    async run({ usedCmd, sock, jid, m, text, getMedia, reply, react }) {
      const media = await getMedia(['imageMessage']).catch(() => null);
      if (!media?.buffer) {
        return reply('🎬 *رد على صورة أو ابعت صورة* واكتب:\n`.بوستر فارس الظلام` أو `.غلاف_البوم ليالي القاهرة`');
      }
      await react('🎬');
      try {
        const isAlbum = String(usedCmd || '').includes('غلاف') || String(usedCmd || '').includes('البوم');
        const title = esc(String(text || (isAlbum ? 'NO & NO ALBUM' : 'THE LEGEND')).trim().slice(0, 28));
        const W = isAlbum ? 800 : 720;
        const H = isAlbum ? 800 : 1080;

        const baseImg = await sharp(media.buffer)
          .resize(W, H, { fit: 'cover', position: 'centre' })
          .modulate({ saturation: 1.15, brightness: 0.92 })
          .toBuffer();

        const overlaySvg = isAlbum
          ? `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
               <defs>
                 <linearGradient id="g" x1="0" y1="0.4" x2="0" y2="1">
                   <stop offset="0%" stop-color="#000" stop-opacity="0"/>
                   <stop offset="100%" stop-color="#000" stop-opacity="0.88"/>
                 </linearGradient>
               </defs>
               <rect width="${W}" height="${H}" fill="url(#g)"/>
               <rect x="26" y="26" width="${W - 52}" height="${H - 52}" fill="none" stroke="#ffffff" stroke-opacity="0.35" stroke-width="2"/>
               <text x="50" y="72" font-size="18" font-family="Arial, sans-serif" letter-spacing="4" fill="#f8fafc">NO &amp; NO RECORDS • DELUXE EDITION</text>
               <text x="400" y="695" font-size="52" font-family="Tahoma, Arial, sans-serif" font-weight="bold" fill="#ffffff" text-anchor="middle">${title}</text>
               <text x="400" y="742" font-size="20" font-family="Arial, sans-serif" letter-spacing="6" fill="#38bdf8" text-anchor="middle">OFFICIAL SOUNDTRACK • 2027</text>
             </svg>`
          : `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
               <defs>
                 <linearGradient id="g" x1="0" y1="0.35" x2="0" y2="1">
                   <stop offset="0%" stop-color="#000" stop-opacity="0"/>
                   <stop offset="100%" stop-color="#000" stop-opacity="0.93"/>
                 </linearGradient>
               </defs>
               <rect width="${W}" height="${H}" fill="url(#g)"/>
               <text x="360" y="78" font-size="20" font-family="Arial, sans-serif" letter-spacing="6" fill="#facc15" text-anchor="middle">★★★★★   NO &amp; NO PICTURES   ★★★★★</text>
               <text x="360" y="905" font-size="56" font-family="Tahoma, Arial, sans-serif" font-weight="bold" fill="#ffffff" text-anchor="middle">${title}</text>
               <text x="360" y="960" font-size="22" font-family="Arial, sans-serif" letter-spacing="5" fill="#cbd5e1" text-anchor="middle">COMING SOON • IN CINEMAS &amp; IMAX</text>
               <text x="360" y="1025" font-size="14" font-family="Arial, sans-serif" letter-spacing="2" fill="#94a3b8" text-anchor="middle">DIRECTED BY NO &amp; NO STUDIOS  •  PRODUCED IN EGYPT  •  DOLBY ATMOS</text>
             </svg>`;

        const out = await sharp(baseImg)
          .composite([{ input: Buffer.from(overlaySvg), top: 0, left: 0 }])
          .jpeg({ quality: 92 })
          .toBuffer();

        await sock.sendMessage(jid, {
          image: out,
          caption: isAlbum ? `🎵 *غلاف الألبوم:* ${title}` : `🎬 *بوستر الفيلم:* ${title}`
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر تصميم البوستر: ${e.message}`);
      }
    }
  }
];
