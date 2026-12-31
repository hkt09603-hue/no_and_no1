// ══════════════════════════════════════════════════════════════
// 📥 TOKIBOT - REAL MEDIA & SPECIALIZED DOWNLOADERS
// ══════════════════════════════════════════════════════════════

import config from '../../config.js';
import { isUrl } from '../../lib/utils.js';

export default [
  {
    name: 'بين',
    aliases: ['بينترست', 'بينت', 'pinterest', 'pindl', 'pinsearch'],
    desc: 'بحث وتحميل صور وخلفيات وإيديت من Pinterest',
    usage: ['.بين <كلمات البحث>'],
    async run({ sock, jid, m, text, reply }) {
      if (!text) return reply('💡 *طريقة الاستخدام:*\n.بين <اسم ما تبحث عنه>\n\n📌 مثال: *.بين انمي جوجو* أو *.بين خلفيات دارك*');
      await reply(`🔍 *جاري البحث في بنترست عن [ ${text} ]...*`);
      try {
        let imgUrl = null;
        // 1) محاولة API siputzx أولاً
        try {
          const res = await fetch(`https://api.siputzx.my.id/api/s/pinterest?query=${encodeURIComponent(text)}`, { signal: AbortSignal.timeout(7000) });
          if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data?.data?.length > 0) {
              const img = data.data[Math.floor(Math.random() * Math.min(10, data.data.length))];
              imgUrl = typeof img === 'string' ? img : (img.images_url || img.url);
            }
          }
        } catch {}

        // 2) بديل موثوق: Bing Images (يدعم صور Pinterest بجودة عالية)
        if (!imgUrl) {
          const bRes = await fetch(`https://www.bing.com/images/search?q=${encodeURIComponent(text + ' pinterest')}&form=HDRSC2`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36' },
            signal: AbortSignal.timeout(10000),
          });
          if (bRes.ok) {
            const html = await bRes.text();
            const urls = [...html.matchAll(/murl&quot;:&quot;(https?:\/\/[^&"]+\.(?:jpg|jpeg|png|webp)[^&"]*)&quot;/gi)]
              .map(x => x[1].replace(/&amp;/g, '&'));
            if (urls.length > 0) {
              imgUrl = urls[Math.floor(Math.random() * Math.min(8, urls.length))];
            }
          }
        }

        if (imgUrl) {
          return await sock.sendMessage(jid, {
            image: { url: imgUrl },
            caption: `📌 *نتيجة البحث في بنترست عن:* "${text}"\n⚡ NO & NO BOT`
          }, { quoted: m });
        }
        return reply('❌ لم يتم العثور على صور مطابقة.');
      } catch (e) {
        reply(`❌ خطأ: ${e.message}`);
      }
    }
  },

  {
    name: 'ميديافاير',
    aliases: ['ميديا_فاير', 'mediafire', 'mf'],
    desc: 'تحميل ملفات MediaFire وإرسالها مباشرة',
    usage: ['.ميديافاير <الرابط>'],
    async run({ sock, jid, m, text, reply, react }) {
      if (!text || !isUrl(text)) return reply('💡 *طريقة الاستخدام:*\n.ميديافاير <رابط ملف ميديا فاير>');
      await react('⏳');
      try {
        const html = await (await fetch(text.trim(), { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) })).text();
        const match = html.match(/https:\/\/download\d+\.mediafire\.com\/[^"'\s<>]+/);
        if (!match) return reply('❌ تعذر استخراج رابط التحميل المباشر من MediaFire.');
        const dlUrl = match[0].replace(/&amp;/g, '&');
        const fileName = decodeURIComponent(dlUrl.split('/').pop().split('?')[0] || 'mediafire_file');
        const res = await fetch(dlUrl, { signal: AbortSignal.timeout(60000) });
        if (!res.ok) return reply('❌ فشل تنزيل الملف من خادم MediaFire.');
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 90 * 1024 * 1024) {
          return reply(`⚠️ حجم الملف (${(buf.length / 1024 / 1024).toFixed(1)}MB) أكبر من حد واتساب.\n🔗 رابط التحميل المباشر:\n${dlUrl}`);
        }
        await sock.sendMessage(jid, { document: buf, mimetype: 'application/octet-stream', fileName }, { quoted: m });
        await react('✅');
      } catch (e) {
        return reply(`❌ خطأ في تحميل MediaFire: ${e.message}`);
      }
    }
  },

  {
    name: 'سبوتيفاي',
    aliases: ['spotify', 'سبوتي', 'سبوتيفاي_تحميل'],
    desc: 'بحث وتحميل الأغاني كاملة بصيغة صوت عالية الجودة',
    usage: ['.سبوتيفاي <اسم الأغنية أو رابط سبوتيفاي>'],
    async run({ sock, jid, m, text, reply, react }) {
      if (!text) return reply('💡 اكتب اسم الأغنية بعد الأمر: *.سبوتيفاي تملي معاك*');
      await react('⏳');
      await reply(`🎵 *جاري البحث وتحميل "${text}" كاملة...* 🎧`);
      try {
        const fs = await import('fs');
        const { fetchFile } = await import('./download.js');
        const file = await fetchFile('audio', text.trim());
        try {
          const buf = fs.default.readFileSync(file);
          const safeName = text.trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().slice(0, 40) || 'spotify';
          await sock.sendMessage(jid, {
            audio: buf,
            mimetype: 'audio/mpeg',
            ptt: false,
            fileName: `${safeName}.mp3`
          }, { quoted: m });
          await react('✅');
        } finally {
          try { fs.default.rmSync(file, { force: true }); } catch {}
        }
      } catch (e) {
        return reply(`❌ تعذر جلب المقطع الصوتي: ${e.message}`);
      }
    }
  },

  {
    name: 'جيتهاب',
    aliases: ['github', 'جيت', 'git', 'تحميل_جيت', 'gitclone'],
    desc: 'تحميل مستودعات GitHub كملف مضغوط Zip',
    usage: ['.جيتهاب <username/repo>'],
    async run({ sock, jid, m, text, reply }) {
      if (!text) return reply('💡 *طريقة الاستخدام:*\n.جيتهاب <اسم المستخدم/المستودع>\n\n📌 مثال: *.جيتهاب torvalds/linux*');
      const parts = text.trim().replace(/^https?:\/\/github\.com\//i, '').split('/');
      if (parts.length < 2) return reply('❌ اكتب اسم الحساب واسم المستودع، مثل: facebook/react');
      const zipUrl = `https://api.github.com/repos/${parts[0]}/${parts[1]}/zipball`;
      return reply(`📦 *رابط تحميل مستودع GitHub المباشر:*\n🔗 ${zipUrl}\n⚡ حجم خفيف وتحميل فوري.`);
    }
  },

  {
    name: 'بحث_تيك',
    aliases: ['ttsearch', 'searchtiktok', 'tsearch'],
    desc: 'بحث مقاطع تيك توك وتحميلها وإرسالها مباشرة',
    usage: ['.بحث_تيك <موضوع البحث>'],
    async run({ sock, jid, m, text, reply, react }) {
      if (!text) return reply('💡 اكتب ما تريد البحث عنه في تيك توك!');
      await react('⏳');
      try {
        const res = await fetch(`https://www.tikwm.com/api/feed/search?keywords=${encodeURIComponent(text.trim())}&count=5`, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(10000)
        });
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('json')) {
          const data = await res.json();
          const vid = data?.data?.videos?.[0];
          if (vid?.play) {
            await sock.sendMessage(jid, {
              video: { url: vid.play },
              caption: `🎬 *نتيجة تيك توك:* ${vid.title || text}\n⚡ NO & NO`
            }, { quoted: m });
            await react('✅');
            return;
          }
        }
      } catch {}
      try {
        const fs = await import('fs');
        const { fetchFile } = await import('./download.js');
        let targetQuery = `${text.trim()} shorts`;
        try {
          const dmRes = await fetch(`https://api.dailymotion.com/videos?search=${encodeURIComponent(text.trim())}&limit=3&fields=id,title,url`, { signal: AbortSignal.timeout(7000) });
          const dmData = dmRes.ok ? await dmRes.json() : null;
          if (dmData?.list?.[0]?.url) targetQuery = dmData.list[0].url;
        } catch {}
        const file = await fetchFile('video', targetQuery);
        try {
          const buf = fs.default.readFileSync(file);
          await sock.sendMessage(jid, { video: buf, caption: `🎬 *نتيجة البحث:* ${text}\n⚡ NO & NO` }, { quoted: m });
          await react('✅');
        } finally {
          try { fs.default.rmSync(file, { force: true }); } catch {}
        }
      } catch (e) {
        return reply(`❌ تعذر جلب فيديو تيك توك حالياً: ${e.message}`);
      }
    }
  },

  {
    name: 'ريديت',
    aliases: ['reddit', 'rd'],
    desc: 'تحميل فيديوهات وبوستات Reddit',
    usage: ['.ريديت <رابط البوست>'],
    async run({ sock, jid, m, text, reply, react }) {
      if (!text || !isUrl(text)) return reply('💡 أرسل رابط بوست Reddit بعد الأمر!');
      await react('⏳');
      try {
        const fs = await import('fs');
        const { fetchFile } = await import('./download.js');
        const file = await fetchFile('video', text.trim());
        try {
          const buf = fs.default.readFileSync(file);
          await sock.sendMessage(jid, { video: buf, caption: '📥 *تم التحميل من Reddit بنجاح!* ⚡' }, { quoted: m });
          await react('✅');
        } finally {
          try { fs.default.rmSync(file, { force: true }); } catch {}
        }
      } catch (e) {
        return reply(`❌ تعذر التحميل من Reddit: ${e.message}`);
      }
    }
  },

  {
    name: 'انمي',
    aliases: ['مشاهدة', 'انمي_حلقات', 'انمي_تحميل'],
    desc: 'جلب معلومات وتقييم وحلقات أي أنمي من MyAnimeList',
    usage: ['.انمي <اسم الأنمي>'],
    async run({ sock, jid, m, text, reply }) {
      if (!text) return reply('💡 اكتب اسم الأنمي: *.انمي One Piece* أو *.انمي Attack on Titan*');
      try {
        const gql = `query($s:String){Media(search:$s,type:ANIME){title{romaji english}episodes status averageScore seasonYear description(asHtml:false) siteUrl coverImage{large}}}`;
        const ar = await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ query: gql, variables: { s: text.trim() } }),
          signal: AbortSignal.timeout(10000)
        }).catch(() => null);
        const mAni = ar?.ok ? (await ar.json().catch(() => null))?.data?.Media : null;
        if (mAni) {
          const desc = String(mAni.description || '').replace(/<[^>]+>/g, '').trim().slice(0, 260);
          const cap = `╭━━━〔 🎌 *${mAni.title?.romaji || mAni.title?.english}* 〕━━━╮\n│ ⭐ *التقييم:* ${mAni.averageScore ? (mAni.averageScore / 10).toFixed(1) : '—'} / 10\n│ 📺 *الحلقات:* ${mAni.episodes || 'مستمر'} | *الحالة:* ${mAni.status || '—'}\n│ 📅 *السنة:* ${mAni.seasonYear || '—'}\n│ 📖 *القصة:* ${desc}...\n│ 🔗 ${mAni.siteUrl}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
          if (mAni.coverImage?.large) return sock.sendMessage(jid, { image: { url: mAni.coverImage.large }, caption: cap }, { quoted: m });
          return reply(cap);
        }
        const res = await fetch(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(text.trim())}&limit=1`, { signal: AbortSignal.timeout(12000) });
        const d = await res.json();
        const a = d?.data?.[0];
        if (!a) return reply(`❌ لم يتم العثور على أنمي باسم "${text}".`);
        const cap = `╭━━━〔 🎌 *${a.title}* 〕━━━╮
│ ⭐ *التقييم:* ${a.score || '—'} / 10
│ 📺 *الحلقات:* ${a.episodes || 'مستمر'} | *الحالة:* ${a.status || '—'}
│ 📅 *السنة:* ${a.year || '—'}
│ 📖 *القصة:* ${(a.synopsis || '').slice(0, 260)}...
│ 🔗 ${a.url}
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
        if (a.images?.jpg?.large_image_url) {
          return sock.sendMessage(jid, { image: { url: a.images.jpg.large_image_url }, caption: cap }, { quoted: m });
        }
        return reply(cap);
      } catch (e) {
        return reply(`❌ خطأ في جلب بيانات الأنمي: ${e.message}`);
      }
    }
  },

  {
    name: 'مانجا',
    aliases: ['مانهوا', 'مانها', 'ويبتون', 'كوميكس', 'روايات'],
    desc: 'جلب معلومات وفصول أي مانجا أو مانهوا من MyAnimeList',
    usage: ['.مانجا <اسم المانجا>'],
    async run({ sock, jid, m, text, reply }) {
      if (!text) return reply('💡 اكتب اسم المانجا: *.مانجا Solo Leveling*');
      try {
        const gql = `query($s:String){Media(search:$s,type:MANGA){title{romaji english}chapters status averageScore description(asHtml:false) siteUrl coverImage{large}}}`;
        const ar = await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ query: gql, variables: { s: text.trim() } }),
          signal: AbortSignal.timeout(10000)
        }).catch(() => null);
        const mAni = ar?.ok ? (await ar.json().catch(() => null))?.data?.Media : null;
        if (mAni) {
          const desc = String(mAni.description || '').replace(/<[^>]+>/g, '').trim().slice(0, 260);
          const cap = `╭━━━〔 📖 *${mAni.title?.romaji || mAni.title?.english}* 〕━━━╮\n│ ⭐ *التقييم:* ${mAni.averageScore ? (mAni.averageScore / 10).toFixed(1) : '—'} / 10\n│ 📚 *الفصول:* ${mAni.chapters || 'مستمرة'} | *الحالة:* ${mAni.status || '—'}\n│ 📖 *القصة:* ${desc}...\n│ 🔗 ${mAni.siteUrl}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
          if (mAni.coverImage?.large) return sock.sendMessage(jid, { image: { url: mAni.coverImage.large }, caption: cap }, { quoted: m });
          return reply(cap);
        }
        const res = await fetch(`https://api.jikan.moe/v4/manga?q=${encodeURIComponent(text.trim())}&limit=1`, { signal: AbortSignal.timeout(12000) });
        const d = await res.json();
        const mg = d?.data?.[0];
        if (!mg) return reply(`❌ لم يتم العثور على مانجا باسم "${text}".`);
        const cap = `╭━━━〔 📖 *${mg.title}* 〕━━━╮
│ ⭐ *التقييم:* ${mg.score || '—'} / 10
│ 📚 *الفصول:* ${mg.chapters || 'مستمرة'} | *الحالة:* ${mg.status || '—'}
│ 📖 *القصة:* ${(mg.synopsis || '').slice(0, 260)}...
│ 🔗 ${mg.url}
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
        if (mg.images?.jpg?.large_image_url) {
          return sock.sendMessage(jid, { image: { url: mg.images.jpg.large_image_url }, caption: cap }, { quoted: m });
        }
        return reply(cap);
      } catch (e) {
        return reply(`❌ خطأ في جلب بيانات المانجا: ${e.message}`);
      }
    }
  },

  {
    name: 'مسلسل',
    aliases: ['فيلم', 'tvshow'],
    desc: 'جلب معلومات وتقييم وصورة أي مسلسل أو عمل درامي من TVMaze',
    usage: ['.مسلسل <اسم المسلسل>'],
    async run({ sock, jid, m, text, reply }) {
      if (!text) return reply('💡 اكتب اسم المسلسل: *.مسلسل Breaking Bad*');
      try {
        const res = await fetch(`https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(text.trim())}`, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) return reply(`❌ لم يتم العثور على مسلسل باسم "${text}".`);
        const s = await res.json();
        const summary = String(s.summary || '').replace(/<[^>]+>/g, '').trim().slice(0, 260);
        const cap = `┏━━━〔 🎬 *${s.name}* 〕━━━┓\n┃ ⭐ *التقييم:* ${s.rating?.average || '—'} / 10\n┃ 🎭 *التصنيف:* ${(s.genres || []).join('، ') || '—'}\n┃ 📺 *الحالة:* ${s.status || '—'}\n┃ 📖 *القصة:* ${summary}...\n┃ 🔗 ${s.url || ''}\n┗━━━━━━━━━━━━━━━━━━━━━━━━━┛`;
        if (s.image?.original || s.image?.medium) {
          return sock.sendMessage(jid, { image: { url: s.image.original || s.image.medium }, caption: cap }, { quoted: m });
        }
        return reply(cap);
      } catch (e) {
        return reply(`❌ خطأ في جلب بيانات المسلسل: ${e.message}`);
      }
    }
  },

  {
    name: 'apk',
    aliases: ['تطبيق'],
    desc: 'بحث وتحميل تطبيقات وألعاب أندرويد APK برابط مباشر من Aptoide',
    usage: ['.apk Telegram'],
    async run({ sock, jid, m, text, reply, react }) {
      if (!text) return reply('💡 اكتب اسم التطبيق: *.apk Telegram*');
      await react('📱');
      try {
        const res = await fetch(`https://ws75.aptoide.com/api/7/apps/search?query=${encodeURIComponent(text.trim())}&limit=1`, { signal: AbortSignal.timeout(12000) });
        const data = await res.json();
        const app = data?.datalist?.list?.[0];
        if (!app?.file?.path) return reply(`❌ لم يتم العثور على تطبيق "${text}".`);
        const sizeMB = ((app.size || 0) / 1048576).toFixed(1);
        const cap = `╭━━━〔 📱 *${app.name}* 〕━━━╮\n│ 📦 الحزمة: \`${app.package}\`\n│ 🏷️ الإصدار: *${app.file?.vername || '—'}*\n│ 💾 الحجم: *${sizeMB} MB*\n│ 🔗 رابط APK المباشر:\n│ ${app.file.path}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
        if (app.icon) {
          await sock.sendMessage(jid, { image: { url: app.icon }, caption: cap }, { quoted: m });
        } else {
          await reply(cap);
        }
        if ((app.size || 0) > 0 && app.size <= 45 * 1024 * 1024) {
          const apkRes = await fetch(app.file.path, { signal: AbortSignal.timeout(45000) });
          if (apkRes.ok) {
            const buf = Buffer.from(await apkRes.arrayBuffer());
            await sock.sendMessage(jid, { document: buf, mimetype: 'application/vnd.android.package-archive', fileName: `${app.name}.apk` }, { quoted: m });
          }
        }
        await react('✅');
      } catch (e) {
        return reply(`❌ تعذر جلب التطبيق: ${e.message}`);
      }
    }
  },

  {
    name: 'تحميل_فيلم',
    aliases: ['فيلم_تحميل', 'تحميل_مسلسل', 'movie_dl', 'series_dl'],
    desc: 'بحث وتحميل فيديو الفيلم/المسلسل (حتى حد واتساب 85MB) أو جلب روابط التحميل المباشر والمشاهدة',
    usage: ['.تحميل_فيلم Night of the Living Dead', '.تحميل_مسلسل Breaking Bad'],
    async run({ sock, jid, m, text, cmd, usedCmd, reply, react }) {
      if (!text) return reply('🎬 اكتب اسم الفيلم أو المسلسل:\nمثال: `.تحميل_فيلم Inception` أو `.تحميل_مسلسل Breaking Bad`');
      await react('🎬');
      const q = text.trim();
      const isSeries = String(usedCmd || cmd?.name || '').includes('مسلسل');
      try {
        // 1. محاولة جلب ملف فيديو MP4 مباشر من Archive.org (أقل من 80MB لإرساله على واتساب)
        let sentVideo = false;
        try {
          const aSearch = await fetch(`https://archive.org/advancedsearch.php?q=mediatype:movies+AND+format:MPEG4+AND+title:(${encodeURIComponent(q)})&fl[]=identifier,title&rows=3&output=json`, { signal: AbortSignal.timeout(8000) });
          const aJson = aSearch.ok ? await aSearch.json().catch(() => null) : null;
          for (const doc of (aJson?.response?.docs || [])) {
            const metaRes = await fetch(`https://archive.org/metadata/${doc.identifier}/files`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
            const metaJson = metaRes?.ok ? await metaRes.json().catch(() => null) : null;
            const mp4 = (metaJson?.result || [])
              .filter(f => f.name?.endsWith('.mp4') && Number(f.size) > 200000 && Number(f.size) <= 80 * 1024 * 1024)
              .sort((a, b) => Number(b.size) - Number(a.size))[0];
            if (mp4) {
              const dlUrl = `https://archive.org/download/${doc.identifier}/${encodeURIComponent(mp4.name)}`;
              const sizeMB = (Number(mp4.size) / 1048576).toFixed(1);
              await reply(`⏳ *تم إيجاد فيديو (${doc.title || q} — ${sizeMB} MB)*.. جاري الرفع على واتساب...`);
              const vidRes = await fetch(dlUrl, { signal: AbortSignal.timeout(60000) });
              if (vidRes.ok) {
                const buf = Buffer.from(await vidRes.arrayBuffer());
                if (buf.length <= 15 * 1024 * 1024) {
                  await sock.sendMessage(jid, { video: buf, caption: `🎬 *${doc.title || q}*\n💾 ${sizeMB} MB` }, { quoted: m });
                } else {
                  await sock.sendMessage(jid, { document: buf, mimetype: 'video/mp4', fileName: `${doc.title || q}.mp4`, caption: `🎬 *${doc.title || q}* (${sizeMB} MB)` }, { quoted: m });
                }
                sentVideo = true;
                break;
              }
            }
          }
        } catch {}

        if (!isSeries) {
          const yRes = await fetch(`https://yts.lt/api/v2/list_movies.json?query_term=${encodeURIComponent(q)}&limit=1`, { signal: AbortSignal.timeout(10000) }).catch(() => null);
          const yData = yRes?.ok ? await yRes.json().catch(() => null) : null;
          const mv = yData?.data?.movies?.[0];
          if (mv) {
            const tors = (mv.torrents || []).slice(0, 3).map(t => `│ 📥 *${t.quality} (${t.size}):* ${t.url}`).join('\n');
            const cap = `╭━━━〔 🎬 *${mv.title_long || mv.title}* 〕━━━╮\n` +
              `│ ⭐ *التقييم:* ${mv.rating || '—'} / 10\n` +
              `│ 🎭 *التصنيف:* ${(mv.genres || []).join('، ') || '—'}\n` +
              `│ ⏱️ *المدة:* ${mv.runtime || '—'} دقيقة\n` +
              `${tors ? tors + '\n' : ''}` +
              `│ 🌐 *مشاهدة / ترجمة:* https://vidsrc.xyz/embed/movie/${mv.imdb_code || ''}\n` +
              `${sentVideo ? '' : '│ ⚠️ _الأفلام الكاملة (700MB–2GB) تتجاوز حد واتساب (~90MB)، استخدم الروابط أعلاه._\n'}` +
              `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
            if (mv.large_cover_image || mv.medium_cover_image) {
              return sock.sendMessage(jid, { image: { url: mv.large_cover_image || mv.medium_cover_image }, caption: cap }, { quoted: m });
            }
            return reply(cap);
          }
        }
        const tvRes = await fetch(`https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(10000) }).catch(() => null);
        if (tvRes?.ok) {
          const s = await tvRes.json();
          const imdbId = s.externals?.imdb || '';
          const summary = String(s.summary || '').replace(/<[^>]+>/g, '').trim().slice(0, 200);
          const cap = `╭━━━〔 📺 *${s.name}* 〕━━━╮\n` +
            `│ ⭐ *التقييم:* ${s.rating?.average || '—'} / 10\n` +
            `│ 🎭 *التصنيف:* ${(s.genres || []).join('، ') || '—'}\n` +
            `│ 📖 *القصة:* ${summary}...\n` +
            `${imdbId ? `│ 🎬 *روابط المشاهدة:* https://vidsrc.xyz/embed/tv/${imdbId}\n` : ''}` +
            `│ 🔗 *المعلومات:* ${s.url}\n` +
            `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
          if (s.image?.original || s.image?.medium) {
            return sock.sendMessage(jid, { image: { url: s.image.original || s.image.medium }, caption: cap }, { quoted: m });
          }
          return reply(cap);
        }
        if (sentVideo) return;
        return reply(`❌ لم يتم العثور على "${q}" في قواعد الأفلام والمسلسلات.`);
      } catch (e) {
        return reply(`❌ خطأ في جلب بيانات الفيلم/المسلسل: ${e.message}`);
      }
    }
  },

  {
    name: 'traidmod',
    aliases: ['ترايد', 'ترايدمود'],
    desc: 'تحميل الألعاب والتطبيقات المهكرة',
    usage: ['.ترايد <اسم اللعبة>'],
    async run({ text, reply }) { return reply(`⚡ متجر التعديل: جاري البحث عن نسخة مهكرة من "${text || 'اللعبة'}"...`); }
  }
];
