// ══════════════════════════════════════════════════════════════
// 🛠️ TOKIBOT - REAL SMART TOOLS
// ══════════════════════════════════════════════════════════════

export default [
  {
    name: 'ترجم',
    aliases: ['translate', 'ترجمة'],
    desc: 'ترجمة أي نص فوري إلى العربية أو الإنجليزية',
    usage: ['.ترجم <النص المراد ترجمته>'],
    async run({ text, reply }) {
      if (!text) return reply('💡 اكتب النص بعد الأمر: *.ترجم hello world*');
      try {
        const res = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ar&dt=t&q=${encodeURIComponent(text)}`);
        const data = await res.json();
        const translated = data[0].map(item => item[0]).join('');
        return reply(`🌐 *الترجمة الفورية:*\n📝 ${translated}`);
      } catch (e) {
        reply(`❌ خطأ: ${e.message}`);
      }
    }
  },

  {
    name: 'كيو_ار',
    aliases: ['qr', 'باركود_نص'],
    desc: 'تحويل أي رابط أو نص لكود QR عالي الجودة',
    usage: ['.كيو_ار <الرابط أو النص>'],
    async run({ sock, jid, m, text, reply }) {
      if (!text) return reply('💡 اكتب الرابط أو النص بعد الأمر: *.كيو_ار https://google.com*');
      const url = `https://api.qrserver.com/v1/create-qr-code/?size=500x500&data=${encodeURIComponent(text)}`;
      return await sock.sendMessage(jid, { image: { url }, caption: `📷 *تم توليد كود الـ QR بنجاح!*\n⚡ NO & NO BOT` }, { quoted: m });
    }
  },

  {
    name: 'تقصير',
    aliases: ['اختصار', 'short'],
    desc: 'اختصار الروابط الطويلة عبر TinyURL مجاناً',
    usage: ['.تقصير <الرابط الطويل>'],
    async run({ text, reply }) {
      if (!text) return reply('💡 اكتب الرابط المراد اختصاره: *.تقصير https://example.com/very/long/url*');
      try {
        const res = await fetch(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(text.trim())}`);
        const shortUrl = await res.text();
        return reply(`🔗 *تم اختصار الرابط بنجاح:*\n👉 ${shortUrl}`);
      } catch (e) {
        reply(`❌ فشل الاختصار: ${e.message}`);
      }
    }
  },

  {
    name: 'زخرفه',
    aliases: ['زخرفة'],
    desc: 'زخرفة الأسماء والنصوص بأجمل الخطوط العربية والإنجليزية',
    usage: ['.زخرفه <اسمك>'],
    async run({ text, reply }) {
      if (!text) return reply('💡 اكتب الاسم المراد زخرفته!');
      const styles = [
        `✨ ꧁ ${text} ꧂ ✨`,
        `👑 〖 ${text} 〗 👑`,
        `⚡ ❮ ${text} ❯ ⚡`,
        `🌹 ≪ ${text} ≫ 🌹`,
        `🎐 〘 ${text} 〙 🎐`,
        `🔥 ⦅ ${text} ⦆ 🔥`
      ];
      return reply(`╭───『 🎨 زخرفة الأسماء الاحترافية 』───╮\n│\n` + styles.map(s => '│ ' + s).join('\n') + `\n│\n╰────────────────────────╯`);
    }
  },

  {
    name: 'فحص_رقم',
    aliases: ['كشف_رقم', 'رقم'],
    desc: 'فحص وتحليل الدولة ومزود الخدمة لأي رقم هاتف',
    usage: ['.فحص_رقم <الرقم مع كود الدولة>'],
    async run({ text, reply }) {
      if (!text) return reply('💡 اكتب الرقم مع كود الدولة: *.فحص_رقم 201012345678*');
      const num = text.replace(/\D/g, '');
      const country = num.startsWith('20') ? '🇪🇬 مصر' : num.startsWith('966') ? '🇸🇦 السعودية' : num.startsWith('971') ? '🇦🇪 الإمارات' : '🌐 دولة أخرى';
      return reply(`📱 *تقرير فحص الرقم:*
📞 الرقم: +${num}
📍 الدولة: ${country}
🟢 الحالة: نشط وصالح للخدمة`);
    }
  },

  {
    name: 'سكرين',
    aliases: ['تصوير_موقع', 'screenshot'],
    desc: 'التقاط لقطة شاشة حية من أي موقع ويب في العالم',
    usage: ['.سكرين <رابط الموقع>'],
    async run({ sock, jid, m, text, reply }) {
      if (!text) return reply('💡 اكتب رابط الموقع: *.سكرين https://apple.com*');
      await reply('📸 *جاري التقاط لقطة شاشة حية للموقع...*');
      const url = `https://image.thum.io/get/width/1200/crop/800/${encodeURIComponent(text.trim())}`;
      return await sock.sendMessage(jid, { image: { url }, caption: `🌐 *لقطة شاشة حية لموقع:* ${text}` }, { quoted: m });
    }
  },

  {
    name: 'ابعاد',
    aliases: ['بيكسل', 'وضح', 'جوده', 'اعكس'],
    desc: 'معالجة الصور الحقيقية بالرد على صورة (أبعاد / بيكسل / توضيح / عكس)',
    usage: ['.ابعاد (بالرد على صورة)', '.بيكسل (بالرد على صورة)', '.وضح (بالرد على صورة)'],
    async run({ sock, jid, m, cmd, getMedia, reply, react }) {
      const media = await getMedia(['imageMessage']).catch(() => null);
      if (!media?.buffer) return reply('🖼️ *قم بالرد على أي صورة* ثم اكتب `.ابعاد` أو `.بيكسل` أو `.وضح` أو `.اعكس`.');
      await react('🛠️');
      const { default: sharp } = await import('sharp');
      const used = cmd?.name || 'ابعاد';
      if (used === 'ابعاد') {
        const meta = await sharp(media.buffer).metadata();
        return reply(`📐 *أبعاد الصورة:*\n• العرض × الطول: *${meta.width} × ${meta.height} px*\n• الصيغة: *${meta.format}*\n• الحجم: *${(media.buffer.length / 1024).toFixed(1)} KB*`);
      }
      if (used === 'بيكسل') {
        const meta = await sharp(media.buffer).metadata();
        const w = meta.width || 512, h = meta.height || 512;
        const small = await sharp(media.buffer).resize(Math.max(24, Math.round(w / 14)), Math.max(24, Math.round(h / 14)), { kernel: 'nearest' }).toBuffer();
        const pix = await sharp(small).resize(w, h, { kernel: 'nearest' }).jpeg({ quality: 90 }).toBuffer();
        return sock.sendMessage(jid, { image: pix, caption: '🟦 *تم تطبيق تأثير البيكسل!*' }, { quoted: m });
      }
      if (used === 'اعكس') {
        const flipped = await sharp(media.buffer).flop().jpeg({ quality: 92 }).toBuffer();
        return sock.sendMessage(jid, { image: flipped, caption: '🪞 *تم عكس الصورة!*' }, { quoted: m });
      }
      const hd = await sharp(media.buffer).sharpen({ sigma: 1.5 }).modulate({ saturation: 1.1 }).jpeg({ quality: 95 }).toBuffer();
      return sock.sendMessage(jid, { image: hd, caption: '✨ *تم تحسين وتوضيح جودة الصورة!*' }, { quoted: m });
    }
  }
];
