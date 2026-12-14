import fs from 'fs';
import os from 'os';
import path from 'path';
import { ask } from '../ai/old_ai.js';
import { db, save } from '../../lib/db.js';
import { numOf, resolvePhone } from '../../lib/utils.js';

// WMO weather interpretation codes
const WEATHER_CODES = {
  0: '☀️ سماء صافية مشمسة',
  1: '🌤️ صافٍ إلى غائم جزئياً',
  2: '⛅ غائم جزئياً',
  3: '☁️ غائم كلياً',
  45: '🌫️ ضباب خفيف',
  48: '🌫️ ضباب كثيف مع صقيع',
  51: '🌦️ رذاذ مطر خفيف',
  53: '🌦️ رذاذ مطر معتدل',
  55: '🌧️ رذاذ مطر كثيف',
  61: '🌧️ أمطار خفيفة',
  63: '🌧️ أمطار معتدلة',
  65: '🌧️⛈️ أمطار غزيرة وقوية',
  71: '🌨️ تساقط ثلوج خفيفة',
  73: '🌨️ تساقط ثلوج معتدلة',
  75: '❄️ تساقط ثلوج كثيفة',
  80: '🌦️ زخات مطر خفيفة',
  81: '🌧️ زخات مطر متوسطة',
  82: '⛈️ زخات مطر عنيفة',
  95: '⛈️ عواصف رعدية',
  96: '⛈️🌨️ عواصف رعدية مصحوبة بالبَرَد'
};

export default [
  // 1. Live Weather Command
  {
    name: 'طقس',
    aliases: ['weather', 'الطقس', 'جو'],
    category: 'tools',
    desc: 'معرفة حالة الطقس الحية لأي مدينة أو محافظة: /طقس القاهرة',
    async run({ sock, m, args, reply, react }) {
      const city = args.join(' ').trim() || 'Cairo';
      try {
        await react('🌤️');
        // Geocode city
        const geoRes = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=ar`);
        const geoData = await geoRes.json();

        if (!geoData.results || geoData.results.length === 0) {
          return reply(`❌ تعذر العثور على مدينة أو محافظة باسم: *${city}*.\nيرجى كتابة الاسم بشكل صحيح (مثال: /طقس القاهرة أو /طقس الإسكندرية أو /طقس الرياض).`);
        }

        const loc = geoData.results[0];
        const weatherRes = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current_weather=true&timezone=auto`);
        const weatherData = await weatherRes.json();
        const current = weatherData.current_weather;

        const weatherDesc = WEATHER_CODES[current.weathercode] || '🌤️ معتدل';
        const isDayIcon = current.is_day ? '☀️ نهاراً' : '🌙 ليلاً';

        const text =
`╭━━━〔 🌤️ النشرة الجوية الحية 〕━━━╮
┃ 📍 المدينة: *${loc.name}* (${loc.country || ''})
┃ 🌡️ درجة الحرارة: *${current.temperature}°C*
┃ 📜 الحالة: *${weatherDesc}*
┃ 🌬️ سرعة الرياح: *${current.windspeed} كم/ساعة*
┃ 🧭 اتجاه الرياح: *${current.winddirection}°*
┃ 🕒 التوقيت: *${isDayIcon}* (${current.time.split('T')[1] || ''})
╰━━━━━━━━━━━━━━━━━━━━╯
✨ _بيانات الأرصاد الجوية دقيقة ومحدثة آنياً_`;

        reply(text);
      } catch (err) {
        console.error('Weather error:', err);
        reply('⚠️ حدث خطأ أثناء جلب بيانات الطقس، حاول مرة أخرى لاحقاً.');
      }
    }
  },

  // 2. Barcode & QR Code Generator
  

  // 3. Shorten URL Command
  

  // 4. Live Currency & Exchange Rates
  

  // 5. Live Gold Price Egypt
  

  // 6. AI Chef / Recipe
  {
    name: 'طبخة',
    aliases: ['recipe', 'اكلة', 'وصفة', 'شيف'],
    category: 'tools',
    desc: 'وصفات طبخ وأفكار أكل سريعة بالذكاء الاصطناعي: /طبخة مكرونة بالبشاميل',
    async run({ args, reply, react }) {
      const food = args.join(' ').trim();
      if (!food) {
        return reply('🍳 اكتب اسم الأكلة أو المكونات اللي عندك:\nمثال: */طبخة شاورما فراخ* أو */طبخة عندي بيض وجبنة وطماطم اعمل ايه؟*');
      }
      try {
        await react('👨‍🍳');
        const system = 'أنت شيف محترف مصري ولطيف. قدم وصفة سريعة، واضحة ومكتوبة بالعامية المصرية الودية تشمل: المكونات المضبوطة، خطوات التحضير بالترتيب 1 2 3، وسر الصنعة أو نصيحة ذهبية.';
        const prompt = `عايز وصفة أو فكرة لـ: ${food}`;
        const aiResponse = await ask(system, prompt);
        reply(`👨‍🍳 *الشيف نو آند نو يقدم لك:*\n\n${aiResponse}`);
      } catch (err) {
        console.error('Chef error:', err);
        reply('⚠️ عذراً، الشيف مشغول حالياً، جرب كمان شوية!');
      }
    }
  },

  // 7. AI Programmer / Code Helper
  {
    name: 'برمجة',
    aliases: ['code', 'كود', 'مبرمج'],
    category: 'tools',
    desc: 'مساعد برمجي متقدم: يكتب كود، يصلح أخطاء، أو يشرح أي خوارزمية',
    async run({ args, reply, react }) {
      const query = args.join(' ').trim();
      if (!query) {
        return reply('💻 اكتب المشكلة البرمجية أو الكود المطلوب:\nمثال: */برمجة كود بايثون لتحميل فيديو يوتيوب*');
      }
      try {
        await react('💻');
        const system = 'أنت مهندس برمجيات أول محترف وخبير في جميع لغات البرمجة (Python, JavaScript, TypeScript, C++, Java, Dart, PHP, HTML/CSS). اشرح باختصار شديد وضع الكود داخل Code Block مع التعليقات التوضيحية.';
        const aiResponse = await ask(system, query);
        reply(`💻 *حل المبرمج الذكي:*\n\n${aiResponse}`);
      } catch (err) {
        console.error('Code error:', err);
        reply('⚠️ تعذر توليد الكود، حاول مرة أخرى.');
      }
    }
  },

  // 8. صياد اليوزرات الثلاثية المتاحة (للمطور فقط - تيليجرام وواتساب والمنصات)
  {
    name: 'يوزر_ثلاثي',
    aliases: ['يوزرات_ثلاثية', 'ثلاثي', 'صيد_يوزر', 'فحص_يوزر', 'user3'],
    category: 'tools',
    owner: true,
    desc: 'البحث الحي عن يوزرات ثلاثية/خماسية فاضية (تيليجرام / تيك توك / جيتهب / روبلوكس) — للمطور فقط',
    usage: ['.يوزر_ثلاثي', '.يوزر_ثلاثي تيلي 5', '.يوزر_ثلاثي فحص x9q'],
    async run({ args, reply, react }) {
      const a0 = (args[0] || '').trim().toLowerCase();
      const a1 = (args[1] || '').trim().replace(/^@/, '');

      if (['ايقاف', 'وقف', 'stop'].includes(a0)) {
        if (global.__activeUsernameHunt) {
          global.__activeUsernameHunt.stopped = true;
          return reply('🛑 *تم إيقاف فحص اليوزرات الجاري.*');
        }
        return reply('ℹ️ لا يوجد فحص يوزرات شغال حالياً.');
      }

      if (['سجل', 'السجل', 'history', 'المحفوظة'].includes(a0)) {
        const list = Array.isArray(db.settings?.foundUsernames) ? db.settings.foundUsernames : [];
        if (!list.length) {
          return reply('📭 *سجل اليوزرات المصيدة فارغ حالياً.*\nابدأ الفحص بـ `.يوزر_ثلاثي` وسيتم حفظ كل يوزر متاح تلقائياً هنا.');
        }
        const recent = list.slice(-30).reverse();
        const lines = recent.map((it, i) => `│ ${i + 1}. \`@${it.u}\` (${it.platform})`).join('\n');
        return reply(
          `╭━━━〔 💎 *سجل اليوزرات المصيدة (${list.length})* 〕━━━╮\n│\n${lines}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n💡 للمسح اكتب: \`.يوزر_ثلاثي مسح_السجل\``
        );
      }

      if (['مسح_السجل', 'clear_history'].includes(a0)) {
        if (!db.settings) db.settings = {};
        db.settings.foundUsernames = [];
        save();
        return reply('🗑️ *تم مسح سجل اليوزرات المصيدة.*');
      }

      const checkTelegramDetail = async (u) => {
        try {
          const tRes = await fetch(`https://t.me/${u}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(7000) });
          if (tRes.status === 429) return { free: false, rateLimited: true, reason: 'ضغط مؤقت' };
          if (!tRes.ok) return { free: false, reason: 'خطأ اتصال' };
          const html = await tRes.text();
          if (html.includes('tgme_page_title') || html.includes('tgme_page_extra')) {
            return { free: false, reason: 'مستخدم بالفعل ❌' };
          }
          // نفحص Fragment فقط بعد التأكد أن t.me فاضي لتخفيف الضغط وتجنب الحظر
          const fRes = await fetch(`https://fragment.com/username/${u}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(7000) }).catch(() => null);
          if (fRes && fRes.ok) {
            const fHtml = await fRes.text();
            const fStatus = (fHtml.match(/tm-status-[a-z-]+[^>]*>([^<]+)</i)?.[1] || '').trim();
            if (/for sale|available|auction/i.test(fStatus)) {
              return { free: false, reason: `مرفوع على Fragment (${fStatus}) 💰` };
            }
            if (/sold|taken/i.test(fStatus)) {
              return { free: false, reason: `محجوز (${fStatus}) ❌` };
            }
            if (/unavailable/i.test(fStatus)) {
              return { free: true, reason: u.length >= 5 ? 'متاح مجاناً للتسجيل ✅' : 'متاح ثلاثي غير مستخدم وغير مرفوع على Fragment ✅' };
            }
          }
          return { free: true, reason: 'غير مستخدم ✅' };
        } catch {
          return { free: false, reason: 'تعذر الفحص' };
        }
      };

      const checkOne = async (platform, u) => {
        try {
          if (platform === 'telegram') return await checkTelegramDetail(u);
          if (platform === 'github') {
            const r = await fetch(`https://github.com/${u}`, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
            return { free: r.status === 404, rateLimited: r.status === 429 };
          }
          if (platform === 'roblox') {
            const r = await fetch(`https://auth.roblox.com/v1/usernames/validate?username=${encodeURIComponent(u)}&birthday=2000-01-01`, { signal: AbortSignal.timeout(5000) });
            if (!r.ok) return { free: false, rateLimited: r.status === 429 };
            const d = await r.json();
            return { free: d?.code === 0 };
          }
          if (platform === 'tiktok') {
            const r = await fetch(`https://www.tiktok.com/@${u}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(6000) });
            if (r.status === 404) return { free: true };
            if (r.status === 429) return { free: false, rateLimited: true };
            const html = await r.text();
            return { free: html.includes('"statusCode":10221') || html.includes("Couldn't find this account") };
          }
        } catch {}
        return { free: false };
      };

      if (['واتس', 'واتساب', 'wa', 'whatsapp'].includes(a0)) {
        return reply(
          `ℹ️ *تنبيه مهم بخصوص يوزرات الواتساب:*\n` +
          `واتساب لا يتيح حتى الآن أي واجهة عامة لفحص توفر اليوزرات (` + '`@username`' + `) من الخارج لأن الحسابات ما زالت مرتبطة بأرقام الهواتف وميزة اليوزرات قيد الإطلاق التدريجي داخل التطبيق فقط.\n\n` +
          `💡 أما في **تيليجرام** فالأمر يفحص حياً بهدوء (+1000 يوزر) ويستبعد Fragment:\n` +
          `▫️ \`.يوزر_ثلاثي\` (فحص هادئ حتى 1200 يوزر)\n` +
          `▫️ \`.يوزر_ثلاثي ايقاف\` (لإيقاف الفحص)\n` +
          `▫️ \`.يوزر_ثلاثي فحص abc\` (فحص أي يوزر بدقة)`
        );
      }

      // فحص يوزر محدد على كل المنصات
      if (['فحص', 'check'].includes(a0) && a1) {
        await react('🔎');
        const [tgInfo, tt, gh, rb] = await Promise.all([
          checkTelegramDetail(a1),
          checkOne('tiktok', a1),
          checkOne('github', a1),
          checkOne('roblox', a1)
        ]);
        return reply(
`╭━━━〔 🔎 *فحص اليوزر: @${a1}* 〕━━━╮
│
│ ✈️ *Telegram:* ${tgInfo.reason}
│ 🎵 *TikTok:* ${tt.free ? 'متاح وفاضي ✅' : 'محجوز ❌'}
│ 🐙 *GitHub:* ${gh.free ? 'متاح وفاضي ✅' : 'محجوز ❌'}
│ 🎮 *Roblox:* ${rb.free ? 'متاح وفاضي ✅' : 'محجوز ❌'}
│
╰━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      }

      if (global.__activeUsernameHunt && !global.__activeUsernameHunt.stopped) {
        return reply(`⏳ يوجد فحص شغال حالياً (تم فحص ${global.__activeUsernameHunt.checked} / ${global.__activeUsernameHunt.total}).\nلإيقافه اكتب: \`.يوزر_ثلاثي ايقاف\``);
      }

      let platform = 'telegram';
      let pLabel = 'Telegram ✈️';
      if (['تيك', 'تيكتوك', 'tiktok', 'tt'].includes(a0)) { platform = 'tiktok'; pLabel = 'TikTok 🎵'; }
      else if (['روبلوكس', 'roblox', 'rb'].includes(a0)) { platform = 'roblox'; pLabel = 'Roblox 🎮'; }
      else if (['جيتهب', 'جيت', 'github', 'gh'].includes(a0)) { platform = 'github'; pLabel = 'GitHub 🐙'; }

      if (platform === 'telegram' && args.some(x => String(x).trim() === '3')) {
        return reply(
          `ℹ️ *معلومة مؤكدة:* كل يوزرات تيليجرام الـ 3 أحرف (و4 أحرف) محجوزة لمنصة *Fragment* بالفلوس ولا توجد أي يوزرات ثلاثية مجانية على تيليجرام.\n` +
          `✅ للتسجيل المجاني في تيليجرام اكتب \`.يوزر_ثلاثي\` (يبحث في 5 أحرف غير مرفوعة على Fragment)،\n` +
          `✅ وللثلاثي الحقيقي اكتب: \`.يوزر_ثلاثي جيتهب\` أو \`.يوزر_ثلاثي روبلوكس\``
        );
      }

      const customCount = args.map(x => parseInt(x, 10)).find(n => !isNaN(n) && n >= 50 && n <= 5000);
      const totalToScan = customCount || 1200;
      const len = platform === 'telegram' ? 5 : 3;
      const lettersOnly = args.some(x => ['حروف', 'letters'].includes(String(x).toLowerCase()));
      const joinedMode = args.some(x => ['متصل', 'joined'].includes(String(x).toLowerCase()));
      const repeatMode = args.some(x => ['تكرار', 'مميز', 'repeat', 'rare'].includes(String(x).toLowerCase()));
      const chars = lettersOnly ? 'abcdefghijklmnopqrstuvwxyz' : 'abcdefghijklmnopqrstuvwxyz0123456789';
      const firstChars = 'abcdefghijklmnopqrstuvwxyz';
      const genUser = () => {
        const c1 = firstChars[Math.floor(Math.random() * firstChars.length)];
        if (platform === 'telegram' && !joinedMode) {
          if (repeatMode) {
            const c2 = chars[Math.floor(Math.random() * chars.length)];
            return Math.random() < 0.65 ? `${c1}_${c2}_${c1}` : `${c1}_${c1}_${c2}`;
          }
          const c2 = chars[Math.floor(Math.random() * chars.length)];
          const c3 = chars[Math.floor(Math.random() * chars.length)];
          return `${c1}_${c2}_${c3}`;
        }
        let out = c1;
        for (let i = 1; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
        return out;
      };

      const hunt = { stopped: false, checked: 0, total: totalToScan, found: [] };
      global.__activeUsernameHunt = hunt;

      const styleDesc = platform === 'telegram'
        ? (joinedMode
          ? 'خماسي متصل مجاني غير مرفوع على Fragment'
          : (repeatMode ? 'نمط تكرار نادر (@a_5_a / @a_a_5) غير مرفوع على Fragment' : 'ثلاثي مفصول بـ _ (مثل @s_5_n) مجاني غير مرفوع على Fragment'))
        : 'ثلاثي مجاني';

      await react('🎯');
      await reply(
        `🎯 *بدأ الفحص الهادئ والمستقر على ${pLabel}!*\n` +
        `🔎 المستهدف: *${totalToScan}* يوزر (${styleDesc})\n` +
        `🐢 السرعة: *هادئة* (دفعات صغيرة لتجنب الحظر)\n` +
        `📩 هيبعتلك أي يوزرات يلاقيها أول بأول، وللإيقاف اكتب: \`.يوزر_ثلاثي ايقاف\``
      );

      (async () => {
        const tested = new Set();
        let unsentBatch = [];
        let lastProgressAt = 0;
        try {
          while (!hunt.stopped && hunt.checked < totalToScan && hunt.found.length < 25) {
            const batch = [];
            let guard = 0;
            while (batch.length < 4 && hunt.checked + batch.length < totalToScan && guard < 100) {
              guard++;
              const u = genUser();
              if (!tested.has(u)) { tested.add(u); batch.push(u); }
            }
            if (!batch.length) break;
            const results = await Promise.all(batch.map(async u => ({ u, ...(await checkOne(platform, u)) })));
            hunt.checked += batch.length;
            let hitRateLimit = false;
            for (const r of results) {
              if (r.rateLimited) hitRateLimit = true;
              if (r.free && !hunt.found.includes(r.u)) {
                hunt.found.push(r.u);
                unsentBatch.push(r.u);
                if (!db.settings) db.settings = {};
                if (!Array.isArray(db.settings.foundUsernames)) db.settings.foundUsernames = [];
                if (!db.settings.foundUsernames.some(x => x.u === r.u && x.platform === platform)) {
                  db.settings.foundUsernames.push({ u: r.u, platform, at: Date.now() });
                  if (db.settings.foundUsernames.length > 100) db.settings.foundUsernames = db.settings.foundUsernames.slice(-100);
                  save();
                }
              }
            }
            if (unsentBatch.length >= 5) {
              const list = unsentBatch.map((u, i) => `│ ${i + 1}. \`@${u}\` ✅`).join('\n');
              unsentBatch = [];
              await reply(`🎯 *دفعة يوزرات متاحة الآن (${pLabel}) [${hunt.checked}/${totalToScan}]:*\n\n${list}`);
            } else if (hunt.checked - lastProgressAt >= 200 && hunt.checked < totalToScan) {
              lastProgressAt = hunt.checked;
              await reply(`⏳ *تقدم الفحص (${pLabel}):* تم فحص *${hunt.checked} / ${totalToScan}* | متاح حتى الآن: *${hunt.found.length}*`);
            }
            await new Promise(r => setTimeout(r, hitRateLimit ? 3500 : 850));
          }
          if (unsentBatch.length) {
            const list = unsentBatch.map((u, i) => `│ ${i + 1}. \`@${u}\` ✅`).join('\n');
            await reply(`🎯 *يوزرات متاحة (${pLabel}):*\n\n${list}`);
          }
          await reply(
            `✅ *انتهى الفحص الهادئ على ${pLabel}!*\n` +
            `🔎 تم فحص: *${hunt.checked}* يوزر\n` +
            `💎 إجمالي المتاح الذي تم صيده: *${hunt.found.length}*`
          );
        } finally {
          hunt.stopped = true;
          if (global.__activeUsernameHunt === hunt) global.__activeUsernameHunt = null;
        }
      })();
      return;
    }
  },

  // 9. فحص أرقام واتساب المميزة بأمان (للمطور فقط)
  {
    name: 'رقم_واتس',
    aliases: ['فحص_رقم', 'صيد_رقم', 'checknum'],
    category: 'tools',
    owner: true,
    desc: 'فحص هل رقم واتساب (أو مجموعة أرقام مميزة بحد أقصى 15) مسجل على واتساب أم لا بأمان',
    usage: ['.رقم_واتس 201012345678', '.رقم_واتس 201012345678 201112223334'],
    async run({ sock, args, reply, react }) {
      const nums = args
        .map(a => {
          let p = String(a).replace(/\D/g, '');
          if (p.startsWith('01') && p.length === 11) p = '2' + p;
          return p;
        })
        .filter(p => p.length >= 10 && p.length <= 15)
        .slice(0, 15);

      if (!nums.length) {
        return reply('💡 *الاستخدام (بحد أقصى 15 رقم لحماية البوت من الحظر):*\n`.رقم_واتس 201012345678`\nأو عدة أرقام مفصولة بمسافة.');
      }

      await react('📱');
      const lines = [];
      for (const n of nums) {
        try {
          const [res] = await sock.onWhatsApp(`${n}@s.whatsapp.net`);
          lines.push(`│ 📱 *+${n}* — ${res?.exists ? 'مسجل على واتساب 🟢' : 'غير مسجل (فاضي) ⚪'}`);
        } catch {
          lines.push(`│ 📱 *+${n}* — تعذر الفحص ⚠️`);
        }
        if (nums.length > 1) await new Promise(r => setTimeout(r, 900));
      }
      return reply(`╭━━━〔 📱 *فحص أرقام واتساب الآمن* 〕━━━╮\n│\n${lines.join('\n')}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  },

  // 10. القائمة السوداء العامة والطرد الفوري للمخربين (للمطور فقط)
  {
    name: 'بلاك_ليست',
    aliases: ['قائمة_سوداء', 'مخرب', 'blacklist'],
    category: 'tools',
    owner: true,
    desc: 'إدارة القائمة السوداء العامة (طرد تلقائي + حذف رسائل من كل الجروبات) — للمطور فقط',
    usage: ['.بلاك_ليست 201012345678', '.بلاك_ليست طرد 201012345678', '.بلاك_ليست حذف 201012345678', '.بلاك_ليست عرض'],
    async run({ sock, m, args, reply, react }) {
      if (!db.settings) db.settings = {};
      if (!Array.isArray(db.settings.banned)) db.settings.banned = [];
      const sub = (args[0] || '').trim().toLowerCase();

      const extractTarget = () => {
        const quoted = m.message?.extendedTextMessage?.contextInfo?.participant;
        const mentioned = m.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
        const raw = args.slice(['طرد', 'kick', 'حذف', 'ازالة', 'فك', 'remove', 'del'].includes(sub) ? 1 : 0).join('') || quoted || mentioned || '';
        let p = numOf(raw).replace(/\D/g, '');
        if (p.startsWith('01') && p.length === 11) p = '2' + p;
        return p;
      };

      if (!sub || ['عرض', 'list', 'القائمة'].includes(sub)) {
        if (!db.settings.banned.length) {
          return reply('🟢 *القائمة السوداء العامة فارغة حالياً.*\nلإضافة مخرب: `.بلاك_ليست 201012345678` أو `.بلاك_ليست طرد <الرقم>`');
        }
        const rows = db.settings.banned.map((n, i) => `│ ${i + 1}. \`+${numOf(n)}\``).join('\n');
        return reply(`╭━━━〔 🚫 *القائمة السوداء العامة (${db.settings.banned.length})* 〕━━━╮\n│\n${rows}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
      }

      if (['حذف', 'ازالة', 'فك', 'remove', 'del'].includes(sub)) {
        const target = extractTarget();
        if (!target) return reply('💡 اكتب الرقم المراد رفعه من القائمة السوداء، مثال: `.بلاك_ليست حذف 201012345678`');
        const before = db.settings.banned.length;
        db.settings.banned = db.settings.banned.filter(b => numOf(b) !== target);
        save();
        if (db.settings.banned.length === before) return reply(`ℹ️ الرقم \`+${target}\` غير موجود في القائمة السوداء.`);
        return reply(`✅ تم رفع \`+${target}\` من القائمة السوداء العامة.`);
      }

      const target = extractTarget();
      if (!target || target.length < 7) {
        return reply('💡 اكتب الرقم أو اعمل ريبلاي على رسالة المخرب:\n`.بلاك_ليست 201012345678`\n`.بلاك_ليست طرد 201012345678` (طرد فوري من كل الجروبات)');
      }

      if (!db.settings.banned.some(b => numOf(b) === target)) {
        db.settings.banned.push(target);
        save();
      }

      await react('🚫');
      if (['طرد', 'kick'].includes(sub)) {
        let kickedCount = 0;
        try {
          const groups = await sock.groupFetchAllParticipating();
          const targetJid = `${target}@s.whatsapp.net`;
          for (const [gId, meta] of Object.entries(groups || {})) {
            const hasTarget = meta.participants?.some(pt => numOf(pt.id) === target || numOf(pt.phoneNumber || '') === target);
            if (hasTarget) {
              await sock.groupParticipantsUpdate(gId, [targetJid], 'remove').then(() => { kickedCount++; }).catch(() => {});
            }
          }
        } catch {}
        return reply(`🚫 *تم إدراج \`+${target}\` في القائمة السوداء العامة!*\n🧹 تم طرده فوراً من *${kickedCount}* جروب، وأي جروب يدخله مستقبلاً سيتم طرده وحذف رسائله تلقائياً.`);
      }

      return reply(`🚫 *تم إدراج \`+${target}\` في القائمة السوداء العامة.*\nسيتم حذف رسائله وطرده تلقائياً من أي جروب يظهر فيه.`);
    }
  },

  // 11. نبض النظام وتقرير الصحة الفوري (للمطور فقط)
  {
    name: 'نبض_النظام',
    aliases: ['حالة_السيرفر', 'pulse', 'health'],
    category: 'tools',
    owner: true,
    desc: 'تقرير فوري عن صحة البوت، الفرعيات، الذاكرة، والقائمة السوداء — للمطور فقط',
    usage: ['.نبض_النظام'],
    async run({ reply, react }) {
      await react('📡');
      const upSec = Math.floor(process.uptime());
      const hrs = Math.floor(upSec / 3600);
      const mins = Math.floor((upSec % 3600) / 60);
      const ramMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
      const subCount = Object.keys(db.settings?.subBots || {}).length;
      const bannedCount = (db.settings?.banned || []).length;
      const savedUsers = (db.settings?.foundUsernames || []).length;
      const huntState = global.__activeUsernameHunt && !global.__activeUsernameHunt.stopped
        ? `شغال (${global.__activeUsernameHunt.checked}/${global.__activeUsernameHunt.total})`
        : 'متوقف';

      return reply(
`╭━━━〔 📡 *نبض النظام المباشر — NO & NO* 〕━━━╮
│
│ ⏱️ *وقت التشغيل:* ${hrs} ساعة و ${mins} دقيقة
│ 🧠 *استهلاك الذاكرة (RAM):* ${ramMb} MB
│ 🤖 *البوتات الفرعية المسجلة:* ${subCount}
│ 🚫 *القائمة السوداء العامة:* ${bannedCount} رقم
│ 🎯 *فحص اليوزرات:* ${huntState}
│ 💎 *سجل اليوزرات المصيدة:* ${savedUsers} يوزر
│
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 12. اختصارات روابط المنصات السريعة
  {
    name: 'اختصارات',
    aliases: ['روابط_المنصه', 'منصه', 'shortlinks'],
    category: 'tools',
    desc: 'عرض الروابط المختصرة السريعة للموقع ولوحة التحكم وصفحة الربط',
    usage: ['.اختصارات'],
    async run({ reply, react }) {
      await react('🔗');
      const base = `https://${process.env.RAILWAY_PUBLIC_DOMAIN || 'noandno1-production.up.railway.app'}`;
      return reply(
`╭━━━〔 🔗 *الاختصارات السريعة لمنصة NO & NO* 〕━━━╮
│
│ 🌐 *الموقع العام:*
│    ${base}/go
│ 📷 *صفحة الربط المباشر (QR):*
│    ${base}/link  (أو ${base}/pair)
│ 🤖 *تنصيب بوت فرعي:*
│    ${base}/sub
│
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 13. وضع الطوارئ (قفل البوت للمطور فقط بضغطة واحدة)
  {
    name: 'طوارئ',
    aliases: ['lockdown', 'قفل_البوت'],
    category: 'tools',
    owner: true,
    desc: 'تفعيل أو إيقاف وضع الطوارئ (يرد على المطور فقط) — للمطور فقط',
    usage: ['.طوارئ', '.طوارئ فتح'],
    async run({ args, reply, react }) {
      if (!db.settings) db.settings = {};
      const a = (args[0] || '').trim().toLowerCase();
      const unlock = ['فتح', 'off', 'ايقاف', 'open'].includes(a) || (a === '' && db.settings.mode === 'private');
      db.settings.mode = unlock ? 'public' : 'private';
      save();
      await react(unlock ? '🔓' : '🔒');
      return reply(
        unlock
          ? '🔓 *تم إيقاف وضع الطوارئ!* البوت الآن في الوضع العام ويرد على الجميع.'
          : '🔒 *تم تفعيل وضع الطوارئ!* البوت الآن مغلق ولن يرد إلا على المطور الأساسي فقط.'
      );
    }
  },

  // 14. تنظيف شامل للكاش والملفات المؤقتة (للمطور فقط)
  {
    name: 'تنظيف_شامل',
    aliases: ['deep_clean', 'تنظيف_السيرفر'],
    category: 'tools',
    owner: true,
    desc: 'تنظيف الملفات المؤقتة وتحرير الذاكرة فوراً — للمطور فقط',
    usage: ['.تنظيف_شامل'],
    async run({ reply, react }) {
      await react('🧹');
      let count = 0;
      const tmpDir = path.join(os.tmpdir(), 'no-and-no-bot');
      if (fs.existsSync(tmpDir)) {
        for (const f of fs.readdirSync(tmpDir)) {
          try { fs.unlinkSync(path.join(tmpDir, f)); count++; } catch {}
        }
      }
      if (global.gc) try { global.gc(); } catch {}
      const ramMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
      return reply(`🧹 *تم التنظيف الشامل بنجاح!*\n📁 الملفات المؤقتة المحذوفة: *${count}*\n🧠 استهلاك الذاكرة الحالي: *${ramMb} MB*`);
    }
  },

  // 15. إضافة عدة أرقام للجروب دفعة واحدة بأمان
  {
    name: 'اضف_اعضاء',
    aliases: ['اضافة_اعضاء', 'اضف_ارقام', 'add_multi', 'addall'],
    category: 'group',
    group: true,
    admin: true,
    botAdmin: true,
    desc: 'إضافة عدة أرقام للجروب دفعة واحدة (مفصولة بمسافة أو فاصلة أو سطر، أو بالريبلاي على قائمة أرقام)',
    usage: ['.اضف_اعضاء 201012345678 201122334455', '.اضف_اعضاء (بالريبلاي على رسالة فيها أرقام)'],
    async run({ sock, m, jid, text, reply, react }) {
      const quotedTxt = m.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation
        || m.message?.extendedTextMessage?.contextInfo?.quotedMessage?.extendedTextMessage?.text
        || '';
      const rawInput = (text || '').trim() || quotedTxt;

      // استخراج اليوزرات (@username) والأرقام حتى لو كانت ملزقة ببعض أو بها مسافات
      const foundUsernames = [...new Set((rawInput.match(/@[a-zA-Z0-9_.]{3,}/g) || []))];
      const withoutUsernames = rawInput.replace(/@[a-zA-Z0-9_.]{3,}/g, ' ');
      const numSet = new Set();
      const egRegex = /(?:\+?20|0)?\s*(1[0125])\s*(\d\s*\d\s*\d\s*\d\s*\d\s*\d\s*\d\s*\d)/g;
      const consumed = withoutUsernames.replace(egRegex, (_, p1, p2) => {
        numSet.add('20' + p1 + p2.replace(/\s+/g, ''));
        return ' ';
      });
      for (const tok of consumed.split(/[\s,،\n+]+/)) {
        const d = tok.replace(/\D/g, '');
        if (d.length >= 10 && d.length <= 15) numSet.add(d);
      }
      const nums = [...numSet].slice(0, 200);

      // محاولة حل اليوزرنيم إذا كانت الدالة متوفرة أو مسجلة مسبقاً في الداتابيز
      const unresolvedUsernames = [];
      for (const u of foundUsernames) {
        const cleanU = u.replace(/^@/, '').toLowerCase();
        const mapped = db.settings?.usernameMap?.[cleanU];
        if (mapped && /^\d{10,15}$/.test(mapped)) {
          if (nums.length < 200 && !nums.includes(mapped)) nums.push(mapped);
        } else if (typeof sock.resolveUsername === 'function') {
          try {
            const resolved = await sock.resolveUsername(cleanU);
            const rNum = String(resolved?.jid || resolved || '').split('@')[0].replace(/\D/g, '');
            if (rNum.length >= 10 && rNum.length <= 15 && nums.length < 200) nums.push(rNum);
            else unresolvedUsernames.push(u);
          } catch {
            unresolvedUsernames.push(u);
          }
        } else {
          unresolvedUsernames.push(u);
        }
      }

      if (!nums.length && !unresolvedUsernames.length) {
        return reply('💡 *الاستخدام:* الصق الأرقام (حتى لو ملزقة أو بها مسافات) أو اعمل ريبلاي على رسالة فيها أرقام:\n`.اضف_اعضاء +20 10 12345678 +20 11 22334455`');
      }

      if (!nums.length && unresolvedUsernames.length) {
        return reply(
          `⚠️ *تنبيه بخصوص الإضافة عبر اليوزرنيم:*\n` +
          `مكتبة واتساب الحالية (Baileys 6.7.22) لا تدعم تحويل \`@username\` إلى رقم تلقائياً بعد.\n\n` +
          `📝 *اليوزرات المذكورة (${unresolvedUsernames.length}):*\n${unresolvedUsernames.join(' ')}`
        );
      }

      await react('➕');
      await reply(`⏳ *جاري إضافة ${nums.length} عضو إلى الجروب (وضع الحماية القصوى 🛡️: فاصل 45–75 ثانية لكل عضو + استراحة 3–4 دقائق كل 5 أعضاء)...*`);

      let added = 0;
      let already = 0;
      let privacy = 0;
      let done = 0;
      let consecutiveHardFails = 0;
      let stoppedEarly = false;
      for (const n of nums) {
        try {
          const res = await sock.groupParticipantsUpdate(jid, [`${n}@s.whatsapp.net`], 'add');
          const st = String(res?.[0]?.status || '');
          if (st === '200' || !st) {
            added++;
            consecutiveHardFails = 0;
          } else if (st === '409') {
            already++;
            consecutiveHardFails = 0;
          } else if (st === '403' || st === '404') {
            privacy++;
          } else {
            privacy++;
            consecutiveHardFails++;
          }
        } catch {
          privacy++;
          consecutiveHardFails++;
        }
        done++;
        if (consecutiveHardFails >= 6) {
          stoppedEarly = true;
          break;
        }
        if (done < nums.length) {
          if (done % 5 === 0) {
            await reply(`⏳ *تقدم الإضافة:* ${done}/${nums.length} (تمت إضافة: ${added}) — استراحة أمان 3–4 دقائق...`);
            await new Promise(r => setTimeout(r, 180000 + Math.floor(Math.random() * 60000)));
          } else {
            await new Promise(r => setTimeout(r, 45000 + Math.floor(Math.random() * 30000)));
          }
        }
      }

      return reply(
        `╭━━━〔 ➕ *تقرير إضافة الأعضاء الجماعية* 〕━━━╮\n` +
        `│\n` +
        `│ ✅ *تمت إضافتهم:* ${added}\n` +
        `│ ℹ️ *موجودون مسبقاً:* ${already}\n` +
        `│ 🔒 *خصوصية/تعذر:* ${privacy}\n` +
        (stoppedEarly ? `│ 🛡️ *إيقاف وقائي:* توقف تلقائياً بعد 5 حالات رفض متتالية لحماية الرقم!\n` : '') +
        (unresolvedUsernames.length ? `│ ⚠️ *يوزرات تخطاها النظام (${unresolvedUsernames.length}):* ${unresolvedUsernames.join(' ')}\n│   _(واتساب لا يدعم الإضافة باليوزرنيم برمجياً بعد)_\n` : '') +
        `│\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 15b. نقل أعضاء من جروب لآخر عبر ID الجروب (للمطور)
  {
    name: 'نقل_اعضاء',
    aliases: ['نقل_الأعضاء', 'transfer_members'],
    category: 'group',
    owner: true,
    desc: 'سحب أعضاء من جروب معين وإضافتهم لجروب آخر بالـ ID (حتى 200 عضو في المرة) — للمطور فقط',
    usage: ['.نقل_اعضاء 120363xxxx@g.us (داخل الجروب الهدف)', '.نقل_اعضاء <من_ID> <الى_ID>'],
    async run({ sock, jid, args, isGroup, reply, react }) {
      const srcGid = (args[0] || '').trim();
      const tgtGid = (args[1] || (isGroup ? jid : '')).trim();
      if (!srcGid.endsWith('@g.us') || !tgtGid.endsWith('@g.us')) {
        return reply('💡 *الاستخدام:*\n`.نقل_اعضاء <ID_الجروب_المصدر>` (وأنت داخل الجروب الهدف)\nأو: `.نقل_اعضاء <ID_المصدر> <ID_الهدف>`');
      }
      await react('🚚');
      const srcMeta = await sock.groupMetadata(srcGid);
      const tgtMeta = await sock.groupMetadata(tgtGid);
      const existing = new Set((tgtMeta?.participants || []).map(pt => String(pt.phoneNumber || resolvePhone(pt.id) || numOf(pt.id) || '').replace(/\D/g, '')));
      const myNum = numOf(sock.user?.id || '').replace(/\D/g, '');
      const toAdd = [...new Set(
        (srcMeta?.participants || [])
          .map(pt => String(pt.phoneNumber || resolvePhone(pt.id) || numOf(pt.id) || '').replace(/\D/g, ''))
          .filter(n => n.length >= 10 && n.length <= 15 && n !== myNum && !existing.has(n))
      )].slice(0, 200);

      if (!toAdd.length) return reply('ℹ️ كل أعضاء الجروب المصدر موجودون بالفعل في الجروب الهدف!');
      await reply(`🚚 *بدأ نقل ${toAdd.length} عضو (وضع الحماية القصوى 🛡️)*\nمن: *${srcMeta.subject}*\nإلى: *${tgtMeta.subject}*\n⏳ فاصل 45–75 ثانية لكل عضو + استراحة 3–4 دقائق كل 5 أعضاء...`);

      let added = 0;
      let privacy = 0;
      let consecutiveHardFails = 0;
      let stoppedEarly = false;
      for (let i = 0; i < toAdd.length; i++) {
        const n = toAdd[i];
        try {
          const res = await sock.groupParticipantsUpdate(tgtGid, [`${n}@s.whatsapp.net`], 'add');
          const st = String(res?.[0]?.status || '');
          if (st === '200' || !st) {
            added++;
            consecutiveHardFails = 0;
          } else if (st === '403' || st === '404' || st === '409') {
            if (st === '403' || st === '404') privacy++;
          } else {
            privacy++;
            consecutiveHardFails++;
          }
        } catch {
          privacy++;
          consecutiveHardFails++;
        }
        if (consecutiveHardFails >= 6) {
          stoppedEarly = true;
          break;
        }
        if (i + 1 < toAdd.length) {
          const delayMs = ((i + 1) % 5 === 0)
            ? (180000 + Math.floor(Math.random() * 60000))
            : (45000 + Math.floor(Math.random() * 30000));
          await new Promise(r => setTimeout(r, delayMs));
        }
      }
      return reply(
        `✅ *انتهى نقل الأعضاء!*\n➕ تمت إضافة: *${added}*\n🔒 خصوصية/تعذر: *${privacy}*` +
        (stoppedEarly ? `\n🛡️ *إيقاف وقائي:* توقف تلقائياً بعد 5 حالات رفض متتالية لحماية الرقم من الحظر!` : '')
      );
    }
  },

  // 16. سحب أرقام أعضاء الجروب جاهزة للنسخ والإضافة
  {
    name: 'سحب_ارقام',
    aliases: ['ارقام_الجروب', 'getnums'],
    category: 'group',
    group: true,
    admin: true,
    desc: 'استخراج أرقام أعضاء الجروب الحالي جاهزة للنسخ أو لاستخدامها مع .اضف_اعضاء',
    usage: ['.سحب_ارقام'],
    async run({ sock, jid, reply, react }) {
      await react('📋');
      const meta = await sock.groupMetadata(jid);
      const nums = [...new Set(
        (meta?.participants || [])
          .map(p => {
            const raw = p.phoneNumber || resolvePhone(p.id) || numOf(p.id);
            return String(raw || '').replace(/\D/g, '');
          })
          .filter(n => n.length >= 10 && n.length <= 15)
      )];
      if (!nums.length) return reply('❌ لم أتمكن من استخراج أرقام واضحة في هذا الجروب.');
      return reply(`📋 *أرقام أعضاء الجروب (${nums.length} عضو):*\n\n${nums.join(' ')}`);
    }
  },

  // 17. فحص وإنعاش البوتات الفرعية المتجمدة (للمطور فقط)
  {
    name: 'إنعاش_الفرعيات',
    aliases: ['انعاش_الفرعيات', 'فحص_الفرعيات', 'heal_subs'],
    category: 'tools',
    owner: true,
    desc: 'فحص كل البوتات الفرعية وإعادة تنشيط أي بوت متجمد لا يرد — للمطور فقط',
    usage: ['.إنعاش_الفرعيات'],
    async run({ reply, react }) {
      await react('🩺');
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      let healthy = 0;
      let restarted = 0;
      const details = [];
      for (const [p, b] of activeSubBots.entries()) {
        const isOpen = Boolean(b?.connected && b?.sock && (b.sock.ws?.isOpen ?? (b.sock.ws?.readyState === 1)));
        if (isOpen) {
          try {
            if (typeof b.sock.uploadPreKeys === 'function') await b.sock.uploadPreKeys(20).catch(() => {});
            await b.sock.sendPresenceUpdate('available');
            healthy++;
            details.push(`│ 🟢 *+${p}* — سليم ونشط`);
            continue;
          } catch {}
        }
        restarted++;
        details.push(`│ 🩹 *+${p}* — كان متجمداً (تم إنعاشه)`);
        try { b?.sock?.end?.(); } catch {}
      }
      if (!details.length) return reply('ℹ️ لا توجد بوتات فرعية نشطة حالياً.');
      return reply(
        `╭━━━〔 🩺 *تقرير فحص وإنعاش الفرعيات* 〕━━━╮\n│\n${details.join('\n')}\n│\n│ ✅ سليم: ${healthy} | 🩹 تم إنعاشه: ${restarted}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 18. تقرير وتحليل ذكي شامل للجروب
  {
    name: 'تقرير_الجروب',
    aliases: ['تحليل_الجروب', 'group_report'],
    category: 'group',
    group: true,
    admin: true,
    desc: 'تقرير شامل لإحصائيات الجروب، المشرفين، حالة الحماية، وأكثر المتفاعلين',
    usage: ['.تقرير_الجروب'],
    async run({ sock, jid, g, reply, react }) {
      await react('📊');
      const meta = await sock.groupMetadata(jid);
      const parts = meta?.participants || [];
      const admins = parts.filter(p => p.admin).length;
      const stats = g?.dailyStats || {};
      const top = Object.entries(stats).sort((a, b) => b[1] - a[1]).slice(0, 5);
      const topLines = top.length
        ? top.map(([u, c], i) => `│   ${i + 1}. +${u} (${c} رسالة)`).join('\n')
        : '│   لا يوجد تفاعل مسجل اليوم بعد';
      const flag = v => v ? 'مفعل ✅' : 'معطل ⚪';

      return reply(
`╭━━━〔 📊 *التقرير الشامل: ${meta.subject || 'الجروب'}* 〕━━━╮
│
│ 👥 *الأعضاء:* ${parts.length} | 🛡️ *المشرفون:* ${admins}
│ 🔗 *منع الروابط:* ${flag(g?.antilink)}
│ 🛡️ *حماية المشرفين:* ${flag(g?.antidemote !== false)}
│ 🌍 *منع الوهمي:* ${flag(g?.antifake)}
│ ⚡ *مكافحة السبام:* ${flag(g?.antispam)}
│
│ 🏆 *أكثر الأعضاء تفاعلاً اليوم:*
${topLines}
│
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 19. تذكير ذكي بالوقت (دقائق / ساعات)
  {
    name: 'تذكير',
    aliases: ['منبه', 'remind'],
    category: 'tools',
    desc: 'ضبط تذكير تلقائي يصلك بعد مدة محددة (مثال: .تذكير 10د شيك على السيرفر)',
    usage: ['.تذكير 10د نشر البوست', '.تذكير 1س مراجعة الجروب'],
    async run({ sock, m, jid, args, reply, react }) {
      const timeRaw = (args[0] || '').trim().toLowerCase();
      const note = args.slice(1).join(' ').trim();
      const match = timeRaw.match(/^(\d+)(د|س|ث|m|h|s)?$/i);
      if (!match || !note) {
        return reply('⏰ *الاستخدام:* `.تذكير <المدة> <النص>`\nأمثلة: `.تذكير 10د مراجعة الطلبات` أو `.تذكير 2س بث الجروب`');
      }
      const val = parseInt(match[1], 10);
      const unit = (match[2] || 'د').toLowerCase();
      const mult = ['س', 'h'].includes(unit) ? 3600000 : (['ث', 's'].includes(unit) ? 1000 : 60000);
      const ms = Math.min(Math.max(val * mult, 5000), 24 * 3600000);
      await react('⏰');
      await reply(`⏰ *تم ضبط التذكير!* سأذكرك بعد *${val}${unit}* بـ: _${note}_`);
      setTimeout(() => {
        sock.sendMessage(jid, { text: `🔔 *تذكير مجدول لك:*\n📌 ${note}` }, { quoted: m }).catch(() => {});
      }, ms);
    }
  },

  // 20. رسالة بالتدمير الذاتي (تُحذف تلقائياً بعد X ثواني)
  {
    name: 'مؤقت_حذف',
    aliases: ['تدمير_ذاتي', 'self_destruct'],
    category: 'tools',
    desc: 'إرسال رسالة تُحذف تلقائياً من الشات بعد عدد ثوانٍ محدد (5 إلى 120 ثانية)',
    usage: ['.مؤقت_حذف 15 كود الخصم هو NO2030'],
    async run({ sock, jid, args, reply }) {
      const sec = Math.min(Math.max(parseInt(args[0], 10) || 15, 5), 120);
      const msgTxt = args.slice(1).join(' ').trim();
      if (!msgTxt) return reply('💣 *الاستخدام:* `.مؤقت_حذف <الثواني> <الرسالة>`\nمثال: `.مؤقت_حذف 15 رسالة سرية`');
      const sent = await sock.sendMessage(jid, { text: `💣 *رسالة مؤقتة (ستُحذف بعد ${sec} ثانية):*\n\n${msgTxt}` });
      if (sent?.key) {
        setTimeout(() => {
          sock.sendMessage(jid, { delete: sent.key }).catch(() => {});
        }, sec * 1000);
      }
    }
  },

  // 21. نسخ إعدادات الحماية وتطبيقها على كل الجروبات (للمطور)
  {
    name: 'نسخ_اعدادات',
    aliases: ['تعميم_الحماية', 'copy_settings'],
    category: 'owner',
    group: true,
    owner: true,
    desc: 'نسخ إعدادات حماية الجروب الحالي وتطبيقها على كل الجروبات دفعة واحدة — للمطور فقط',
    usage: ['.نسخ_اعدادات'],
    async run({ sock, g, reply, react }) {
      await react('🛡️');
      const groups = await sock.groupFetchAllParticipating();
      const ids = Object.keys(groups || {});
      if (!db.groups) db.groups = {};
      for (const id of ids) {
        if (!db.groups[id]) db.groups[id] = {};
        db.groups[id].antilink = Boolean(g?.antilink);
        db.groups[id].antidemote = g?.antidemote !== false;
        db.groups[id].antifake = Boolean(g?.antifake);
        db.groups[id].antispam = Boolean(g?.antispam);
      }
      save();
      return reply(`🛡️ *تم تعميم إعدادات حماية هذا الجروب على ${ids.length} جروب بنجاح!*`);
    }
  },

  // 22. رادار البحث في الرسائل الحية (للمطور)
  {
    name: 'رادار_النصوص',
    aliases: ['بحث_الرادار', 'chat_radar'],
    category: 'tools',
    owner: true,
    desc: 'البحث عن أي كلمة أو رقم داخل سجل رسائل الرادار الحية — للمطور فقط',
    usage: ['.رادار_النصوص رابط', '.رادار_النصوص 2010'],
    async run({ text, reply, react }) {
      const q = (text || '').trim().toLowerCase();
      const feed = Array.isArray(global.__liveMsgFeed) ? global.__liveMsgFeed : [];
      if (!feed.length) return reply('📡 الرادار فارغ حالياً.');
      const hits = q
        ? feed.filter(x => (x.text || '').toLowerCase().includes(q) || (x.sender || '').includes(q) || (x.pushName || '').toLowerCase().includes(q))
        : feed;
      if (!hits.length) return reply(`❌ لا توجد رسائل تطابق: *${q}*`);
      await react('📡');
      const lines = hits.slice(0, 15).map((x, i) => `│ ${i + 1}. *${x.pushName}* (${x.sender})\n│    💬 ${x.text}`).join('\n');
      return reply(`╭━━━〔 📡 *نتائج رادار النصوص (${hits.length})* 〕━━━╮\n│\n${lines}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  },

  // 23. إزالة علامة التوجيه (إعادة إرسال أي رسالة كرسالة أصلية نظيفة)
  {
    name: 'فك_التوجيه',
    aliases: ['بدون_توجيه', 'clean_forward'],
    category: 'tools',
    desc: 'إعادة إرسال أي رسالة أو وسائط بالريبلاي بدون علامة (محوّلة) أو شريط القناة',
    usage: ['.فك_التوجيه (بالريبلاي على أي رسالة)'],
    async run({ sock, m, jid, reply, react }) {
      const qm = m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      if (!qm) return reply('💡 اعمل ريبلاي على أي رسالة نصية أو صورة أو فيديو واكتب `.فك_التوجيه`.');
      await react('✨');
      const txt = qm.conversation || qm.extendedTextMessage?.text || qm.imageMessage?.caption || qm.videoMessage?.caption || '';
      if (qm.imageMessage || qm.videoMessage || qm.audioMessage || qm.stickerMessage || qm.documentMessage) {
        const { downloadMediaMessage } = await import('../../lib/baileys.js');
        const buf = await downloadMediaMessage({ key: m.key, message: qm }, 'buffer', {}).catch(() => null);
        if (buf) {
          if (qm.imageMessage) return sock.sendMessage(jid, { image: buf, caption: txt });
          if (qm.videoMessage) return sock.sendMessage(jid, { video: buf, caption: txt });
          if (qm.audioMessage) return sock.sendMessage(jid, { audio: buf, mimetype: 'audio/mpeg', ptt: Boolean(qm.audioMessage.ptt) });
          if (qm.stickerMessage) return sock.sendMessage(jid, { sticker: buf });
          if (qm.documentMessage) return sock.sendMessage(jid, { document: buf, mimetype: qm.documentMessage.mimetype || 'application/octet-stream', fileName: qm.documentMessage.fileName || 'file' });
        }
      }
      if (!txt) return reply('❌ لم أجد نصاً أو وسائط صالحة لإعادة إرسالها.');
      return sock.sendMessage(jid, { text: txt });
    }
  },

  // 24. كارت تعريفي فخم للجروب بالصورة والرابط والوصف
  {
    name: 'كارت_الجروب',
    aliases: ['بطاقة_الجروب', 'group_card'],
    category: 'group',
    group: true,
    desc: 'عرض كارت تعريفي أنيق للجروب بالصورة والرابط والوصف وعدد الأعضاء',
    usage: ['.كارت_الجروب'],
    async run({ sock, jid, reply, react }) {
      await react('🪪');
      const meta = await sock.groupMetadata(jid);
      let inv = 'غير متاح (تحتاج صلاحية مشرف)';
      try { inv = 'https://chat.whatsapp.com/' + await sock.groupInviteCode(jid); } catch {}
      let pfp = null;
      try { pfp = await sock.profilePictureUrl(jid, 'image'); } catch {}
      const caption =
        `╭━━━〔 🪪 *بطاقة الجروب الرسمية* 〕━━━╮\n` +
        `│ 🏷️ *الاسم:* ${meta.subject || '—'}\n` +
        `│ 👥 *الأعضاء:* ${(meta.participants || []).length}\n` +
        `│ 🔗 *الرابط:* ${inv}\n` +
        `│ 📝 *الوصف:*\n│ ${(meta.desc || 'لا يوجد وصف').slice(0, 220)}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
      if (pfp) return sock.sendMessage(jid, { image: { url: pfp }, caption }).catch(() => reply(caption));
      return reply(caption);
    }
  },

  // 25. بث شامل عبر البوت الأساسي + كل البوتات الفرعية معاً (للمطور)
  {
    name: 'بث_مخصص',
    aliases: ['بث_شامل', 'custom_bc'],
    category: 'owner',
    owner: true,
    desc: 'إرسال بث إعلاني لكل جروبات البوت الأساسي وكل البوتات الفرعية المتصلة — للمطور فقط',
    usage: ['.بث_مخصص السلام عليكم تم تحديث البوت'],
    async run({ sock, text, reply, react }) {
      const msg = (text || '').trim();
      if (!msg) return reply('📢 *الاستخدام:* `.بث_مخصص <نص الرسالة>`');
      await react('📢');
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      const socks = [sock];
      for (const [, b] of activeSubBots.entries()) {
        if (b?.connected && b?.sock) socks.push(b.sock);
      }
      const sentGroups = new Set();
      let ok = 0;
      for (const s of socks) {
        const gs = await s.groupFetchAllParticipating().catch(() => ({}));
        for (const gid of Object.keys(gs || {})) {
          if (sentGroups.has(gid)) continue;
          sentGroups.add(gid);
          await s.sendMessage(gid, { text: msg }).then(() => { ok++; }).catch(() => {});
          await new Promise(r => setTimeout(r, 1400));
        }
      }
      return reply(`📢 *تم إرسال البث الشامل بنجاح!*\n👥 عدد الجروبات التي استلمت البث: *${ok}*`);
    }
  },

  // 26. توحيد صورة البروفايل لكل البوتات الفرعية (للمطور)
  {
    name: 'تغيير_صورة_الكل',
    aliases: ['توحيد_صورة_الفرعي', 'all_pfp'],
    category: 'owner',
    owner: true,
    desc: 'تغيير صورة بروفايل البوت الأساسي وكل البوتات الفرعية المتصلة بالريبلاي على صورة — للمطور فقط',
    usage: ['.تغيير_صورة_الكل (بالريبلاي على صورة)'],
    async run({ sock, m, reply, react }) {
      const qm = m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      if (!qm?.imageMessage) return reply('🖼️ اعمل ريبلاي على صورة واكتب `.تغيير_صورة_الكل`.');
      await react('🖼️');
      const { downloadMediaMessage } = await import('../../lib/baileys.js');
      const buf = await downloadMediaMessage({ key: m.key, message: qm }, 'buffer', {}).catch(() => null);
      if (!buf) return reply('❌ تعذر تحميل الصورة.');
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      let updated = 0;
      const allSocks = [sock];
      for (const [, b] of activeSubBots.entries()) {
        if (b?.connected && b?.sock) allSocks.push(b.sock);
      }
      for (const s of allSocks) {
        const myJid = s.user?.id?.split(':')[0] + '@s.whatsapp.net';
        await s.updateProfilePicture(myJid, buf).then(() => { updated++; }).catch(() => {});
      }
      return reply(`🖼️ *تم توحيد صورة البروفايل بنجاح في ${updated} بوت (أساسي + فرعيات)!*`);
    }
  },

  // 27. طرد مخرب من كل الجروبات + إدراجه بالقائمة السوداء فوراً (للمطور)
  {
    name: 'طرد_مخرب',
    aliases: ['طرد_عام', 'global_kick'],
    category: 'owner',
    owner: true,
    desc: 'طرد رقم معين من كل جروبات البوت الأساسي والفرعيات + حظره في القائمة السوداء — للمطور فقط',
    usage: ['.طرد_مخرب 201012345678', '.طرد_مخرب (بالريبلاي على رسالة المخرب)'],
    async run({ sock, m, args, reply, react }) {
      const quoted = m.message?.extendedTextMessage?.contextInfo?.participant;
      const mentioned = m.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
      let target = (args.join('') || quoted || mentioned || '').split('@')[0].split(':')[0].replace(/\D/g, '');
      if (target.startsWith('01') && target.length === 11) target = '2' + target;
      if (!target || target.length < 7) return reply('💡 اكتب الرقم أو اعمل ريبلاي على المخرب: `.طرد_مخرب 201012345678`');
      await react('🔨');
      if (!db.settings) db.settings = {};
      if (!Array.isArray(db.settings.banned)) db.settings.banned = [];
      if (!db.settings.banned.some(b => numOf(b) === target)) {
        db.settings.banned.push(target);
        save();
      }
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      const allSocks = [sock];
      for (const [, b] of activeSubBots.entries()) {
        if (b?.connected && b?.sock) allSocks.push(b.sock);
      }
      let kicked = 0;
      const tJid = `${target}@s.whatsapp.net`;
      for (const s of allSocks) {
        const gs = await s.groupFetchAllParticipating().catch(() => ({}));
        for (const [gid, meta] of Object.entries(gs || {})) {
          const hit = (meta.participants || []).find(p => numOf(p.phoneNumber || resolvePhone(p.id) || p.id) === target);
          if (hit) {
            await s.groupParticipantsUpdate(gid, [hit.id || tJid], 'remove').then(() => { kicked++; }).catch(() => {});
          }
        }
      }
      return reply(`🔨 *تم سحق المخرب \`+${target}\`!*\n🚫 أُدرج في القائمة السوداء العامة.\n🧹 تم طرده من *${kicked}* جروب (عبر الأساسي والفرعيات).`);
    }
  },

  // 28. كشف معلومات أي جروب عبر الرابط أو الـ ID (للمطور)
  {
    name: 'كشف_جروب',
    aliases: ['معلومات_رابط', 'inspect_group'],
    category: 'owner',
    owner: true,
    desc: 'استخراج تفاصيل أي جروب (الاسم، الأعضاء، الوصف، ID) من رابط الدعوة أو الـ ID — للمطور فقط',
    usage: ['.كشف_جروب https://chat.whatsapp.com/xxxx', '.كشف_جروب 120363xxxx@g.us'],
    async run({ sock, text, reply, react }) {
      const q = (text || '').trim();
      if (!q) return reply('🔍 اكتب رابط الجروب أو الـ ID: `.كشف_جروب https://chat.whatsapp.com/...`');
      await react('🔍');
      let info;
      if (q.includes('chat.whatsapp.com/')) {
        const code = q.split('chat.whatsapp.com/')[1].split(/[?\s/]/)[0];
        info = await sock.groupGetInviteInfo(code);
      } else if (q.endsWith('@g.us')) {
        info = await sock.groupMetadata(q);
      } else {
        return reply('❌ الصيغة غير صحيحة. أدخل رابط دعوة واتساب أو ID ينتهي بـ `@g.us`.');
      }
      return reply(
        `╭━━━〔 🔍 *كشف استخباراتي للجروب* 〕━━━╮\n` +
        `│ 🏷️ *الاسم:* ${info.subject || '—'}\n` +
        `│ 🆔 *ID:* \`${info.id || '—'}\`\n` +
        `│ 👥 *الأعضاء:* ${info.size || (info.participants || []).length || '—'}\n` +
        `│ 📝 *الوصف:* ${(info.desc || 'لا يوجد').slice(0, 200)}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 29. أمر تست شيك للجميع لفحص جاهزية البوت
  {
    name: 'تست',
    aliases: ['test', 'تيست', 'تجربه', 'تجربة'],
    category: 'info',
    desc: 'فحص جاهزية البوت وسرعة الاستجابة برسالة أنيقة للجميع',
    usage: ['.تست'],
    async run({ sock, reply, react }) {
      const t0 = Date.now();
      await react('⚡');
      const ms = Math.max(1, Date.now() - t0);
      const upSec = Math.floor(process.uptime());
      const hrs = Math.floor(upSec / 3600);
      const mins = Math.floor((upSec % 3600) / 60);
      const botTag = (sock.user?.id || '').split(':')[0].split('@')[0];
      return reply(
`╭━━━〔 ⚡ *NO & NO • SYSTEM ONLINE* 〕━━━╮
│
│ 🟢 *الحالة:* البوت شغال ومتصل بكفاءة 24/7
│ 🚀 *الاستجابة:* ${ms} ms
│ ⏱️ *مدة التشغيل:* ${hrs} س و ${mins} د
│ 🤖 *رقم البوت:* +${botTag || '—'}
│ 📜 *للقائمة الكاملة:* اكتب *.اوامر*
│
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 30. توحيد البايو لكل البوتات (الأساسي + الفرعيات) — للمطور
  {
    name: 'توحيد_البايو_الكل',
    aliases: ['تغيير_البايو_الكل', 'all_bio'],
    category: 'owner',
    owner: true,
    desc: 'تغيير البايو (الحالة) للبوت الأساسي وكل البوتات الفرعية دفعة واحدة — للمطور فقط',
    usage: ['.توحيد_البايو_الكل ⚡ NO & NO BOT 2030'],
    async run({ sock, text, reply, react }) {
      const bio = (text || '').trim();
      if (!bio) return reply('📝 اكتب البايو الجديد: `.توحيد_البايو_الكل ⚡ NO & NO BOT`');
      await react('📝');
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      const socks = [sock, ...[...activeSubBots.values()].filter(b => b?.connected && b?.sock).map(b => b.sock)];
      let ok = 0;
      for (const s of socks) await s.updateProfileStatus(bio).then(() => { ok++; }).catch(() => {});
      return reply(`✅ *تم تحديث البايو في ${ok} بوت بنجاح!*`);
    }
  },

  // 31. توحيد الاسم لكل البوتات (الأساسي + الفرعيات) — للمطور
  {
    name: 'توحيد_الاسم_الكل',
    aliases: ['تغيير_الاسم_الكل', 'all_name'],
    category: 'owner',
    owner: true,
    desc: 'تغيير اسم البروفايل للبوت الأساسي وكل البوتات الفرعية دفعة واحدة — للمطور فقط',
    usage: ['.توحيد_الاسم_الكل ⚔️ NO & NO'],
    async run({ sock, text, reply, react }) {
      const nm = (text || '').trim();
      if (!nm) return reply('✏️ اكتب الاسم الجديد: `.توحيد_الاسم_الكل ⚔️ NO & NO`');
      await react('✏️');
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      const socks = [sock, ...[...activeSubBots.values()].filter(b => b?.connected && b?.sock).map(b => b.sock)];
      let ok = 0;
      for (const s of socks) await s.updateProfileName(nm).then(() => { ok++; }).catch(() => {});
      return reply(`✅ *تم توحيد الاسم إلى "${nm}" في ${ok} بوت!*`);
    }
  },

  // 32. خروج من كل الجروبات التي البوت ليس مشرفاً فيها — للمطور
  {
    name: 'خروج_غير_مشرف_الكل',
    aliases: ['خروج_الكل', 'leave_non_admin'],
    category: 'owner',
    owner: true,
    desc: 'مغادرة كل الجروبات التي البوت (الأساسي والفرعيات) ليس مشرفاً فيها — للمطور فقط',
    usage: ['.خروج_غير_مشرف_الكل'],
    async run({ sock, reply, react }) {
      await react('🚪');
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      const socks = [sock, ...[...activeSubBots.values()].filter(b => b?.connected && b?.sock).map(b => b.sock)];
      let left = 0;
      for (const s of socks) {
        const myNum = numOf(s.user?.id || '');
        const myLid = numOf(s.user?.lid || '');
        const gs = await s.groupFetchAllParticipating().catch(() => ({}));
        for (const [gid, meta] of Object.entries(gs || {})) {
          const me = (meta.participants || []).find(p => numOf(p.id) === myNum || numOf(p.id) === myLid || numOf(p.phoneNumber || '') === myNum);
          if (!me?.admin) {
            await s.groupLeave(gid).then(() => { left++; }).catch(() => {});
          }
        }
      }
      return reply(`🚪 *تم تنظيف ومغادرة ${left} جروب (بدون صلاحية إشراف)!*`);
    }
  },

  // 33. تنظيف وحذف الفرعيات الميتة من السيرفر والداتابيز — للمطور
  {
    name: 'تنظيف_الميتين',
    aliases: ['مسح_المفصولة', 'clean_dead_subs'],
    category: 'owner',
    owner: true,
    desc: 'حذف كل البوتات الفرعية المفصولة أو الميتة من الداتابيز نهائياً — للمطور فقط',
    usage: ['.تنظيف_الميتين'],
    async run({ reply, react }) {
      await react('💣');
      const { activeSubBots, SESSIONS_DIR } = await import('../../lib/subbot_server.js');
      const subs = db.settings?.subBots || {};
      let purged = 0;
      for (const p of Object.keys(subs)) {
        const live = activeSubBots.get(p);
        if (!live || !live.connected) {
          delete subs[p];
          try { fs.rmSync(path.join(SESSIONS_DIR, `sub_${p}`), { recursive: true, force: true }); } catch {}
          purged++;
        }
      }
      save();
      return reply(`💣 *تم مسح وتنظيف ${purged} بوت فرعي ميت/مفصول نهائياً!*`);
    }
  },

  // 34. عرض كل الجروبات وأرقام الـ ID في الأساسي والفرعيات — للمطور
  {
    name: 'كل_الجروبات',
    aliases: ['قائمة_كل_الجروبات', 'all_groups_ids'],
    category: 'owner',
    owner: true,
    desc: 'عرض أسماء و IDs وأعداد أعضاء كل الجروبات المتصلة بالأساسي والفرعيات — للمطور فقط',
    usage: ['.كل_الجروبات'],
    async run({ sock, reply, react }) {
      await react('📋');
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      const socks = [sock, ...[...activeSubBots.values()].filter(b => b?.connected && b?.sock).map(b => b.sock)];
      const seen = new Map();
      for (const s of socks) {
        const gs = await s.groupFetchAllParticipating().catch(() => ({}));
        for (const [gid, meta] of Object.entries(gs || {})) {
          if (!seen.has(gid)) seen.set(gid, `${meta.subject || 'بدون اسم'} (${(meta.participants || []).length}) — \`${gid}\``);
        }
      }
      const list = [...seen.values()];
      if (!list.length) return reply('ℹ️ لا توجد جروبات حالياً.');
      return reply(`╭━━━〔 📋 *كل الجروبات (${list.length})* 〕━━━╮\n│\n${list.slice(0, 35).map((x, i) => `│ ${i + 1}. ${x}`).join('\n')}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  },

  // 35. إرسال رسالة لجروب محدد بالـ ID مباشرة — للمطور
  {
    name: 'ارسل_لجروب',
    aliases: ['بث_جروب_محدد', 'send_to_gid'],
    category: 'owner',
    owner: true,
    desc: 'إرسال رسالة أو إعلان لأي جروب بالـ ID مباشرة من الخاص — للمطور فقط',
    usage: ['.ارسل_لجروب 120363xxxx@g.us السلام عليكم'],
    async run({ sock, args, reply, react }) {
      const gid = (args[0] || '').trim();
      const msg = args.slice(1).join(' ').trim();
      if (!gid.endsWith('@g.us') || !msg) return reply('✉️ *الاستخدام:* `.ارسل_لجروب <ID_الجروب> <النص>`');
      await react('✉️');
      await sock.sendMessage(gid, { text: msg });
      return reply(`✅ *تم إرسال رسالتك إلى الجروب:* \`${gid}\``);
    }
  },

  // 36. سحب روابط كل الجروبات التي البوت أدمن فيها — للمطور
  {
    name: 'كل_الروابط',
    aliases: ['سحب_روابط_الكل', 'all_group_links'],
    category: 'owner',
    owner: true,
    desc: 'استخراج روابط الدعوة لكل الجروبات التي البوت الأساسي والفرعيات مشرفون فيها — للمطور فقط',
    usage: ['.كل_الروابط'],
    async run({ sock, reply, react }) {
      await react('🔗');
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      const socks = [sock, ...[...activeSubBots.values()].filter(b => b?.connected && b?.sock).map(b => b.sock)];
      const links = [];
      const seen = new Set();
      for (const s of socks) {
        const gs = await s.groupFetchAllParticipating().catch(() => ({}));
        for (const [gid, meta] of Object.entries(gs || {})) {
          if (seen.has(gid)) continue;
          seen.add(gid);
          try {
            const code = await s.groupInviteCode(gid);
            if (code) links.push(`│ • *${meta.subject}*\n│   https://chat.whatsapp.com/${code}`);
          } catch {}
        }
      }
      if (!links.length) return reply('❌ لا توجد جروبات متاح سحب رابطها (تحتاج صلاحية أدمن).');
      return reply(`╭━━━〔 🔗 *روابط الجروبات (${links.length})* 〕━━━╮\n│\n${links.slice(0, 25).join('\n')}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  },

  // 37. ترقية المطور أو رقم محدد في كل جروبات الأساسي والفرعيات — للمطور
  {
    name: 'ترقية_مطور_الكل',
    aliases: ['ارفعني_الكل', 'promote_dev_all'],
    category: 'owner',
    owner: true,
    desc: 'ترقية رقمك (أو رقم تحدده) مشرفاً في كل جروبات الأساسي والفرعيات — للمطور فقط',
    usage: ['.ترقية_مطور_الكل', '.ترقية_مطور_الكل 201012345678'],
    async run({ sock, sender, args, reply, react }) {
      let target = (args[0] || numOf(resolvePhone(sender) || sender)).replace(/\D/g, '');
      if (target.startsWith('01') && target.length === 11) target = '2' + target;
      if (target.length < 7) return reply('💡 اكتب الرقم: `.ترقية_مطور_الكل 201012345678`');
      await react('👑');
      const { activeSubBots } = await import('../../lib/subbot_server.js');
      const socks = [sock, ...[...activeSubBots.values()].filter(b => b?.connected && b?.sock).map(b => b.sock)];
      let promoted = 0;
      for (const s of socks) {
        const gs = await s.groupFetchAllParticipating().catch(() => ({}));
        for (const [gid, meta] of Object.entries(gs || {})) {
          const hit = (meta.participants || []).find(p => numOf(p.phoneNumber || resolvePhone(p.id) || p.id) === target);
          if (hit && !hit.admin) {
            await s.groupParticipantsUpdate(gid, [hit.id], 'promote').then(() => { promoted++; }).catch(() => {});
          }
        }
      }
      return reply(`👑 *تمت ترقية \`+${target}\` مشرفاً في ${promoted} جروب!*`);
    }
  }
];
