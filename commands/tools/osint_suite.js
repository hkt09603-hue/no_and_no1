// ══════════════════════════════════════════════════════════════
// 🕵️‍♂️ NO & NO — OSINT, Account/Phone Intel & Digital Forensics Suite
// أدوات استخبارات وفحص رقمي حقيقية 100% من السيرفر (بدون API مدفوع)
// ══════════════════════════════════════════════════════════════

import dns from 'dns/promises';
import crypto from 'crypto';
import { performance } from 'perf_hooks';
import { downloadMediaMessage } from '../../lib/baileys.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36';

const DISPOSABLE_DOMAINS = new Set([
  'tempmail.com', 'temp-mail.org', '10minutemail.com', 'guerrillamail.com', 'mailinator.com',
  'yopmail.com', 'throwawaymail.com', 'sharklasers.com', 'trashmail.com', 'getnada.com',
  'dispostable.com', 'maildrop.cc', 'fakeinbox.com', 'mintemail.com', 'emailondeck.com',
  'moakt.com', 'tmpmail.org', 'tmpmail.net', 'mailnesia.com', 'tempail.com', 'burnermail.io',
  'inboxkitten.com', 'dropmail.me', 'mytemp.email', 'mohmal.com'
]);

const COUNTRY_CODES = [
  ['20', 'مصر 🇪🇬', 'Africa/Cairo'],
  ['966', 'السعودية 🇸🇦', 'Asia/Riyadh'],
  ['971', 'الإمارات 🇦🇪', 'Asia/Dubai'],
  ['965', 'الكويت 🇰🇼', 'Asia/Kuwait'],
  ['974', 'قطر 🇶🇦', 'Asia/Qatar'],
  ['973', 'البحرين 🇧🇭', 'Asia/Bahrain'],
  ['968', 'عُمان 🇴🇲', 'Asia/Muscat'],
  ['962', 'الأردن 🇯🇴', 'Asia/Amman'],
  ['970', 'فلسطين 🇵🇸', 'Asia/Gaza'],
  ['961', 'لبنان 🇱🇧', 'Asia/Beirut'],
  ['963', 'سوريا 🇸🇾', 'Asia/Damascus'],
  ['964', 'العراق 🇮🇶', 'Asia/Baghdad'],
  ['967', 'اليمن 🇾🇪', 'Asia/Aden'],
  ['218', 'ليبيا 🇱🇾', 'Africa/Tripoli'],
  ['216', 'تونس 🇹🇳', 'Africa/Tunis'],
  ['213', 'الجزائر 🇩🇿', 'Africa/Algiers'],
  ['212', 'المغرب 🇲🇦', 'Africa/Casablanca'],
  ['249', 'السودان 🇸🇩', 'Africa/Khartoum'],
  ['222', 'موريتانيا 🇲🇷', 'Africa/Nouakchott'],
  ['252', 'الصومال SO', 'Africa/Mogadishu'],
  ['90', 'تركيا 🇹🇷', 'Europe/Istanbul'],
  ['44', 'بريطانيا 🇬🇧', 'Europe/London'],
  ['49', 'ألمانيا 🇩🇪', 'Europe/Berlin'],
  ['33', 'فرنسا 🇫🇷', 'Europe/Paris'],
  ['39', 'إيطاليا 🇮🇹', 'Europe/Rome'],
  ['34', 'إسبانيا 🇪🇸', 'Europe/Madrid'],
  ['31', 'هولندا 🇳🇱', 'Europe/Amsterdam'],
  ['7', 'روسيا / كازاخستان 🇷🇺', 'Europe/Moscow'],
  ['1', 'أمريكا / كندا 🇺🇸', 'America/New_York'],
  ['91', 'الهند 🇮🇳', 'Asia/Kolkata'],
  ['92', 'باكستان 🇵🇰', 'Asia/Karachi'],
  ['62', 'إندونيسيا 🇮🇩', 'Asia/Jakarta'],
  ['60', 'ماليزيا 🇲🇾', 'Asia/Kuala_Lumpur'],
  ['234', 'نيجيريا 🇳🇬', 'Africa/Lagos'],
  ['27', 'جنوب أفريقيا 🇿🇦', 'Africa/Johannesburg'],
  ['55', 'البرازيل 🇧🇷', 'America/Sao_Paulo'],
  ['52', 'المكسيك 🇲🇽', 'America/Mexico_City'],
  ['86', 'الصين 🇨🇳', 'Asia/Shanghai'],
  ['81', 'اليابان 🇯🇵', 'Asia/Tokyo'],
  ['82', 'كوريا الجنوبية 🇰🇷', 'Asia/Seoul'],
].sort((a, b) => b[0].length - a[0].length);

function cleanDomain(input = '') {
  return String(input || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .toLowerCase();
}

function cleanPhone(input = '') {
  return String(input || '').replace(/\D/g, '');
}

function detectCountry(digits) {
  for (const [code, label, tz] of COUNTRY_CODES) {
    if (digits.startsWith(code)) return { code, label, tz };
  }
  return null;
}

function detectMagicBytes(buf) {
  if (!buf || buf.length < 4) return 'غير معروف (ملف صغير جداً)';
  const hex = buf.slice(0, 12).toString('hex').toLowerCase();
  if (hex.startsWith('4d5a')) return '⚠️ ملف تنفيذي Windows (EXE / DLL)!';
  if (hex.startsWith('7f454c46')) return '⚠️ ملف تنفيذي Linux (ELF)!';
  if (hex.startsWith('504b0304')) return 'ZIP / APK / DOCX / XLSX';
  if (hex.startsWith('25504446')) return 'PDF Document';
  if (hex.startsWith('89504e47')) return 'PNG Image';
  if (hex.startsWith('ffd8ff')) return 'JPEG Image';
  if (hex.startsWith('47494638')) return 'GIF Image';
  if (hex.startsWith('52494646') && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'WEBP Image';
  if (hex.startsWith('52494646') && buf.slice(8, 12).toString('ascii') === 'WAVE') return 'WAV Audio';
  if (hex.startsWith('494433') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return 'MP3 Audio';
  if (hex.startsWith('4f676753')) return 'OGG / Opus Audio';
  if (hex.slice(8, 16) === '66747970') return 'MP4 / M4A / MOV Media';
  if (hex.startsWith('526172211a07')) return 'RAR Archive';
  if (hex.startsWith('377abcaf271c')) return '7-Zip Archive';
  if (hex.startsWith('1f8b08')) return 'GZIP Archive';
  if (hex.startsWith('2321')) return '⚠️ Shell Script (#!)';
  if (buf.slice(0, 64).toString('utf8').toLowerCase().includes('<script')) return '⚠️ نص يحتوي على HTML/Script';
  return 'Binary / نص عام غير مصنف';
}

function getQuotedMsgObject(m) {
  const ctx = m?.message?.extendedTextMessage?.contextInfo
    || m?.message?.imageMessage?.contextInfo
    || m?.message?.videoMessage?.contextInfo
    || m?.message?.documentMessage?.contextInfo
    || m?.message?.audioMessage?.contextInfo;
  if (!ctx?.quotedMessage) return null;
  return {
    key: {
      remoteJid: m.key.remoteJid,
      id: ctx.stanzaId,
      participant: ctx.participant,
      fromMe: false
    },
    message: ctx.quotedMessage
  };
}

function fmtDate(ms) {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' });
  } catch {
    return new Date(ms).toISOString();
  }
}

export default [
  // ══════════ 1. استطلاع الدومينات والشبكات (المختارة: 1، 4، 6) ══════════
  {
    name: 'نطاقات_فرعية',
    aliases: ['سبدومين', 'subdomains', 'crt'],
    category: 'tools',
    desc: 'استخراج النطاقات الفرعية (Subdomains) لأي دومين من شهادات SSL عبر crt.sh',
    usage: ['.نطاقات_فرعية example.com'],
    async run({ text, reply, react }) {
      const domain = cleanDomain(text);
      if (!domain || !domain.includes('.')) {
        return reply('🛰️ اكتب الدومين بعد الأمر:\nمثال: `.نطاقات_فرعية github.com`');
      }
      await react('🛰️');
      try {
        const res = await fetch(`https://crt.sh/?q=${encodeURIComponent('%.' + domain)}&output=json`, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(15000)
        });
        if (!res.ok) return reply(`❌ سيرفر crt.sh رجع كود ${res.status}، جرب تاني بعد ثواني.`);
        const data = await res.json();
        const set = new Set();
        for (const row of (Array.isArray(data) ? data : [])) {
          for (const line of String(row.name_value || '').split('\n')) {
            const sub = line.trim().toLowerCase().replace(/^\*\./, '');
            if (sub && sub.endsWith(domain)) set.add(sub);
          }
        }
        const list = [...set].sort();
        if (!list.length) return reply(`ℹ️ مفيش نطاقات فرعية مسجلة للدومين \`${domain}\`.`);
        const shown = list.slice(0, 40).map((s, i) => `│ ${i + 1}. \`${s}\``).join('\n');
        const extra = list.length > 40 ? `\n│ ... و *${list.length - 40}* نطاق إضافي.` : '';
        return reply(`╭━━━〔 🛰️ *استطلاع النطاقات الفرعية* 〕━━━╮\n│ 🌐 الدومين: *${domain}*\n│ 📦 الإجمالي: *${list.length}*\n│\n${shown}${extra}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
      } catch (e) {
        return reply(`❌ تعذر جلب النطاقات: ${e.message}`);
      }
    }
  },

  {
    name: 'كشف_ip',
    aliases: ['معلومات_ip', 'asn', 'ipintel'],
    category: 'tools',
    desc: 'كشف بيانات الـ IP أو الدومين (الدولة، ISP، ASN، وهل Proxy/Hosting)',
    usage: ['.كشف_ip 1.1.1.1', '.كشف_ip google.com'],
    async run({ text, reply, react }) {
      const target = cleanDomain(text);
      if (!target) return reply('🌍 اكتب IP أو دومين:\nمثال: `.كشف_ip 8.8.8.8` أو `.كشف_ip cloudflare.com`');
      await react('🌍');
      try {
        let ip = target;
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(target) && !target.includes(':')) {
          const looked = await dns.lookup(target);
          ip = looked.address;
        }
        const res = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,message,country,regionName,city,isp,org,as,proxy,hosting,mobile,timezone,query`, {
          signal: AbortSignal.timeout(10000)
        });
        const d = await res.json();
        if (d.status !== 'success') return reply(`❌ تعذر الكشف: ${d.message || 'هدف غير صالح'}`);
        return reply(
          `╭━━━〔 🌍 *استخبارات IP / ASN* 〕━━━╮\n` +
          `│ 🎯 الهدف: *${target}*\n` +
          `│ 🔢 IP: \`${d.query}\`\n` +
          `│ 🏳️ الدولة: *${d.country || '—'}* (${d.regionName || '—'} / ${d.city || '—'})\n` +
          `│ 🕒 التوقيت: *${d.timezone || '—'}*\n` +
          `│ 🏢 المزود (ISP): *${d.isp || '—'}*\n` +
          `│ 🧩 المؤسسة: *${d.org || '—'}*\n` +
          `│ 📡 ASN: \`${d.as || '—'}\`\n` +
          `│ 🛡️ Proxy/VPN: *${d.proxy ? 'نعم ⚠️' : 'لا'}* | Hosting: *${d.hosting ? 'نعم' : 'لا'}* | Mobile: *${d.mobile ? 'نعم' : 'لا'}*\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch (e) {
        return reply(`❌ خطأ في الكشف: ${e.message}`);
      }
    }
  },

  {
    name: 'قياس_سيرفر',
    aliases: ['سرعة_موقع', 'ttfb', 'bench_url'],
    category: 'tools',
    desc: 'قياس سرعة استجابة أي موقع (DNS + TTFB + زمن التحميل + كود الحالة)',
    usage: ['.قياس_سيرفر https://google.com'],
    async run({ text, reply, react }) {
      const raw = (text || '').trim();
      if (!raw) return reply('⚡ اكتب رابط أو دومين:\nمثال: `.قياس_سيرفر https://example.com`');
      const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      await react('⚡');
      try {
        const parsed = new URL(url);
        const t0 = performance.now();
        let ip = '—';
        let dnsMs = 0;
        try {
          const r = await dns.lookup(parsed.hostname);
          ip = r.address;
          dnsMs = Math.round(performance.now() - t0);
        } catch {}

        const t1 = performance.now();
        const res = await fetch(url, {
          headers: { 'User-Agent': UA },
          redirect: 'follow',
          signal: AbortSignal.timeout(12000)
        });
        const ttfbMs = Math.round(performance.now() - t1);
        await res.text().catch(() => '');
        const totalMs = Math.round(performance.now() - t0);
        const server = res.headers.get('server') || res.headers.get('x-powered-by') || 'غير معلن';
        const ctype = (res.headers.get('content-type') || '—').split(';')[0];

        return reply(
          `╭━━━〔 ⚡ *تقرير قياس السيرفر* 〕━━━╮\n` +
          `│ 🌐 الموقع: *${parsed.hostname}*\n` +
          `│ 🔢 IP: \`${ip}\`\n` +
          `│ 📶 الحالة: *HTTP ${res.status}*\n` +
          `│ 🧭 زمن DNS: *${dnsMs} ms*\n` +
          `│ ⏱️ TTFB (أول بايت): *${ttfbMs} ms*\n` +
          `│ 🏁 الزمن الكلي: *${totalMs} ms*\n` +
          `│ 🖥️ السيرفر: *${server}*\n` +
          `│ 📄 النوع: \`${ctype}\`\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch (e) {
        return reply(`❌ فشل القياس: ${e.message}`);
      }
    }
  },

  // ══════════ 2. استخبارات أرقام واتساب ══════════
  {
    name: 'كشف_واتساب',
    aliases: ['فحص_واتساب', 'wacheck', 'wainfo'],
    category: 'tools',
    desc: 'كشف رقم على واتساب (حالة التسجيل، البايو وتاريخه، الصورة، ونوع الحساب)',
    usage: ['.كشف_واتساب +201000000000'],
    async run({ sock, jid, m, text, target, reply, react }) {
      const digits = cleanPhone(text || target || '');
      if (digits.length < 8) return reply('📱 اكتب الرقم بكود الدولة أو اعمل منشن:\nمثال: `.كشف_واتساب +201012345678`');
      await react('🔍');
      try {
        const res = await sock.onWhatsApp(digits);
        const info = res?.[0];
        if (!info?.exists) {
          return reply(`❌ الرقم \`+${digits}\` **مش مسجل** على واتساب.`);
        }
        const targetJid = info.jid;
        const country = detectCountry(digits);
        let bio = 'مخفي / غير متاح';
        let bioDate = '—';
        try {
          const st = await sock.fetchStatus(targetJid);
          if (st?.status) bio = st.status;
          if (st?.setAt) bioDate = fmtDate(st.setAt);
        } catch {}
        let biz = null;
        try {
          biz = await sock.getBusinessProfile(targetJid);
        } catch {}
        let pfp = null;
        try {
          pfp = await sock.profilePictureUrl(targetJid, 'image');
        } catch {}

        const cap =
          `╭━━━〔 📱 *كشف حساب واتساب* 〕━━━╮\n` +
          `│ ✅ الحالة: *مسجل على واتساب*\n` +
          `│ ☎️ الرقم: \`+${digits}\`\n` +
          `│ 🏳️ الدولة: *${country?.label || 'غير محددة'}*\n` +
          `│ 🏷️ النوع: *${biz ? 'WhatsApp Business 🏢' : 'حساب شخصي 👤'}*\n` +
          `│ 📝 البايو: *${bio}*\n` +
          `│ 📅 تحديث البايو: *${bioDate}*\n` +
          `${biz?.category ? `│ 🗂️ الفئة: *${biz.category}*\n` : ''}` +
          `${biz?.email ? `│ 📧 الإيميل: *${biz.email}*\n` : ''}` +
          `${biz?.website?.length ? `│ 🌐 الموقع: ${biz.website[0]}\n` : ''}` +
          `│ 🔗 رابط مباشر: https://wa.me/${digits}\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
        if (pfp) {
          return await sock.sendMessage(jid, { image: { url: pfp }, caption: cap }, { quoted: m });
        }
        return reply(cap);
      } catch (e) {
        return reply(`❌ تعذر كشف الرقم: ${e.message}`);
      }
    }
  },

  {
    name: 'فحص_بيزنس',
    aliases: ['بيزنس_واتساب', 'bizcheck'],
    category: 'tools',
    desc: 'سحب بيانات بروفايل واتساب بيزنس كاملة (الفئة، الوصف، الإيميل، العنوان، الموقع)',
    usage: ['.فحص_بيزنس +201000000000'],
    async run({ sock, text, target, reply, react }) {
      const digits = cleanPhone(text || target || '');
      if (digits.length < 8) return reply('🏢 اكتب الرقم بكود الدولة:\nمثال: `.فحص_بيزنس +201012345678`');
      await react('🏢');
      try {
        const check = await sock.onWhatsApp(digits);
        const info = check?.[0];
        if (!info?.exists) return reply(`❌ الرقم \`+${digits}\` مش مسجل على واتساب.`);
        const biz = await sock.getBusinessProfile(info.jid).catch(() => null);
        if (!biz) return reply(`ℹ️ الرقم \`+${digits}\` حساب **شخصي عادي** (مش Business).`);
        return reply(
          `╭━━━〔 🏢 *بيانات WhatsApp Business* 〕━━━╮\n` +
          `│ ☎️ الرقم: \`+${digits}\`\n` +
          `│ 🗂️ الفئة: *${biz.category || '—'}*\n` +
          `│ 📝 الوصف: *${biz.description || '—'}*\n` +
          `│ 📍 العنوان: *${biz.address || '—'}*\n` +
          `│ 📧 الإيميل: *${biz.email || '—'}*\n` +
          `│ 🌐 المواقع: *${(biz.website || []).join(' | ') || '—'}*\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch (e) {
        return reply(`❌ تعذر جلب بروفايل البيزنس: ${e.message}`);
      }
    }
  },

  {
    name: 'فحص_ارقام',
    aliases: ['فرز_ارقام', 'bulkwa'],
    category: 'tools',
    desc: 'فحص حتى 20 رقم دفعة واحدة وفرز المسجل على واتساب عن غير المسجل',
    usage: ['.فحص_ارقام +201000000001 +201000000002'],
    async run({ sock, text, reply, react }) {
      const nums = [...new Set(String(text || '').match(/\+?\d[\d\s\-]{7,16}/g) || [])]
        .map(cleanPhone)
        .filter(n => n.length >= 8 && n.length <= 15)
        .slice(0, 20);
      if (!nums.length) return reply('📋 ابعت الأرقام (حتى 20 رقم):\nمثال:\n`.فحص_ارقام 201012345678 201112345678`');
      await react('📋');
      try {
        const res = await sock.onWhatsApp(...nums);
        const foundSet = new Set((res || []).filter(r => r?.exists).map(r => cleanPhone(r.jid)));
        const valid = nums.filter(n => foundSet.has(n));
        const invalid = nums.filter(n => !foundSet.has(n));
        return reply(
          `╭━━━〔 📋 *فرز أرقام واتساب (${nums.length})* 〕━━━╮\n` +
          `│ ✅ مسجل (${valid.length}):\n${valid.length ? valid.map(n => `│   • \`+${n}\``).join('\n') : '│   —'}\n│\n` +
          `│ ❌ غير مسجل (${invalid.length}):\n${invalid.length ? invalid.map(n => `│   • \`+${n}\``).join('\n') : '│   —'}\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch (e) {
        return reply(`❌ خطأ في الفحص الجماعي: ${e.message}`);
      }
    }
  },

  {
    name: 'تحليل_رقم',
    aliases: ['كشف_كود', 'phoneinfo', 'numinfo'],
    category: 'tools',
    desc: 'تحليل رقم الهاتف (الدولة، كود الاتصال، التوقيت، طول الرقم، وروابط مباشرة)',
    usage: ['.تحليل_رقم +201012345678'],
    async run({ text, target, reply, react }) {
      const digits = cleanPhone(text || target || '');
      if (digits.length < 7) return reply('📞 اكتب الرقم بكود الدولة:\nمثال: `.تحليل_رقم +201012345678`');
      await react('📞');
      const country = detectCountry(digits);
      const validLen = digits.length >= 9 && digits.length <= 15;
      let carrierHint = 'غير محدد';
      if (digits.startsWith('2010')) carrierHint = 'Vodafone Egypt (غالباً)';
      else if (digits.startsWith('2011')) carrierHint = 'e& / Etisalat Egypt (غالباً)';
      else if (digits.startsWith('2012')) carrierHint = 'Orange Egypt (غالباً)';
      else if (digits.startsWith('2015')) carrierHint = 'WE Telecom Egypt (غالباً)';
      return reply(
        `╭━━━〔 📞 *تحليل رقم الهاتف* 〕━━━╮\n` +
        `│ ☎️ الصيغة الدولية: \`+${digits}\`\n` +
        `│ 🏳️ الدولة: *${country?.label || 'غير معروفة'}*\n` +
        `│ 🔑 الكود: *+${country?.code || '?'}*\n` +
        `│ 🕒 التوقيت: *${country?.tz || '—'}*\n` +
        `│ 📶 الشبكة التقديرية: *${carrierHint}*\n` +
        `│ 📏 الطول: *${digits.length}* رقم (${validLen ? 'صيغة دولية سليمة ✅' : 'طول غير معتاد ⚠️'})\n` +
        `│ 💬 واتساب: https://wa.me/${digits}\n` +
        `│ ✈️ تليجرام: https://t.me/+${digits}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // ══════════ 3. استخبارات الحسابات واليوزرات (Public OSINT) ══════════
  {
    name: 'كشف_يوزر',
    aliases: ['يوزر_osint', 'فحص_حساب', 'osint_user'],
    category: 'tools',
    desc: 'البحث عن أي يوزر عبر 16 منصة عامة وإظهار الحسابات الموجودة بروابطها',
    usage: ['.كشف_يوزر torvalds'],
    async run({ text, reply, react }) {
      const u = String(text || '').trim().replace(/^@/, '');
      if (!u || !/^[a-zA-Z0-9._-]{2,40}$/.test(u)) {
        return reply('👤 اكتب اليوزر صح (حروف/أرقام إنجليزي):\nمثال: `.كشف_يوزر octocat`');
      }
      await react('🕵️');
      const platforms = [
        ['GitHub', `https://github.com/${u}`],
        ['GitLab', `https://gitlab.com/${u}`],
        ['Reddit', `https://www.reddit.com/user/${u}/about.json`],
        ['Dev.to', `https://dev.to/api/users/by_username?url=${u}`],
        ['Medium', `https://medium.com/@${u}`],
        ['npm', `https://www.npmjs.com/~${u}`],
        ['PyPI', `https://pypi.org/user/${u}/`],
        ['Keybase', `https://keybase.io/${u}`],
        ['DockerHub', `https://hub.docker.com/v2/users/${u}/`],
        ['Replit', `https://replit.com/@${u}`],
        ['Hashnode', `https://hashnode.com/@${u}`],
        ['CodePen', `https://codepen.io/${u}`],
        ['Steam', `https://steamcommunity.com/id/${u}`],
        ['SoundCloud', `https://soundcloud.com/${u}`],
        ['Pinterest', `https://www.pinterest.com/${u}/`],
        ['Telegram', `https://t.me/${u}`],
      ];
      const checks = await Promise.allSettled(platforms.map(async ([name, url]) => {
        const res = await fetch(url, {
          method: 'GET',
          headers: { 'User-Agent': UA },
          redirect: 'follow',
          signal: AbortSignal.timeout(6500)
        });
        if (name === 'Telegram') {
          if (!res.ok) return null;
          const html = await res.text();
          if (!html.includes('tgme_page_title')) return null;
          return { name, url };
        }
        if (name === 'Steam') {
          if (!res.ok) return null;
          const html = await res.text();
          if (html.includes('The specified profile could not be found')) return null;
          return { name, url };
        }
        if (res.status === 200) {
          return { name, url: name === 'Reddit' ? `https://www.reddit.com/user/${u}` : name === 'Dev.to' ? `https://dev.to/${u}` : name === 'DockerHub' ? `https://hub.docker.com/u/${u}` : url };
        }
        return null;
      }));
      const found = checks.map(c => c.status === 'fulfilled' ? c.value : null).filter(Boolean);
      if (!found.length) return reply(`ℹ️ مفيش حسابات عامة مؤكدة باليوزر \`${u}\` في المنصات المفحوصة.`);
      const lines = found.map((f, i) => `│ ${i + 1}. ✅ *${f.name}*\n│    ${f.url}`).join('\n');
      return reply(
        `╭━━━〔 🕵️‍♂️ *نتائج كشف اليوزر: ${u}* 〕━━━╮\n` +
        `│ 🎯 وُجد في *${found.length}* من أصل *${platforms.length}* منصة\n│\n` +
        `${lines}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  {
    name: 'كشف_تليجرام',
    aliases: ['تليجرام_كشف', 'tginfo', 'tgosint'],
    category: 'tools',
    desc: 'سحب البيانات العامة لأي حساب أو قناة أو جروب تليجرام من t.me',
    usage: ['.كشف_تليجرام telegram'],
    async run({ sock, jid, m, text, reply, react }) {
      const u = String(text || '').trim().replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '').split(/[/?]/)[0];
      if (!u) return reply('✈️ اكتب يوزر تليجرام:\nمثال: `.كشف_تليجرام telegram`');
      await react('✈️');
      try {
        const res = await fetch(`https://t.me/${encodeURIComponent(u)}`, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(10000)
        });
        const html = await res.text();
        const pick = (prop) => {
          const mt = html.match(new RegExp(`<meta property="${prop}" content="([^"]*)"`, 'i'));
          return mt ? mt[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim() : '';
        };
        const title = pick('og:title');
        const desc = pick('og:description');
        const img = pick('og:image');
        const extraMatch = html.match(/<div class="tgme_page_extra">([^<]+)<\/div>/i);
        const extra = extraMatch ? extraMatch[1].trim() : '';
        if (!title || title.toLowerCase().startsWith('telegram: contact @')) {
          return reply(`❌ اليوزر \`@${u}\` غير موجود أو بدون بروفايل عام.`);
        }
        const cap =
          `╭━━━〔 ✈️ *كشف تليجرام* 〕━━━╮\n` +
          `│ 👤 الاسم: *${title}*\n` +
          `│ 🔗 اليوزر: \`@${u}\`\n` +
          `${extra ? `│ 👥 الإحصائية: *${extra}*\n` : ''}` +
          `${desc ? `│ 📝 البايو: *${desc.slice(0, 300)}*\n` : ''}` +
          `│ 🌐 الرابط: https://t.me/${u}\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
        if (img && img.startsWith('http') && !img.includes('telegram.org/img/t_logo')) {
          return await sock.sendMessage(jid, { image: { url: img }, caption: cap }, { quoted: m });
        }
        return reply(cap);
      } catch (e) {
        return reply(`❌ تعذر كشف تليجرام: ${e.message}`);
      }
    }
  },

  {
    name: 'كشف_جيتهاب',
    aliases: ['جيتهاب_كشف', 'ghinfo', 'ghosint'],
    category: 'tools',
    desc: 'ملف استخباراتي كامل لأي حساب GitHub (مستودعات، متابعين، لغات، نشاط)',
    usage: ['.كشف_جيتهاب torvalds'],
    async run({ sock, jid, m, text, reply, react }) {
      const u = String(text || '').trim().replace(/^@/, '').replace(/^https?:\/\/github\.com\//i, '').split('/')[0];
      if (!u) return reply('🐙 اكتب يوزر GitHub:\nمثال: `.كشف_جيتهاب torvalds`');
      await react('🐙');
      try {
        const [uRes, rRes] = await Promise.all([
          fetch(`https://api.github.com/users/${encodeURIComponent(u)}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) }),
          fetch(`https://api.github.com/users/${encodeURIComponent(u)}/repos?sort=updated&per_page=10`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) })
        ]);
        if (!uRes.ok) return reply(`❌ حساب GitHub \`${u}\` غير موجود.`);
        const usr = await uRes.json();
        const repos = rRes.ok ? await rRes.json() : [];
        const langs = [...new Set((Array.isArray(repos) ? repos : []).map(r => r.language).filter(Boolean))].slice(0, 6);
        const topRepos = (Array.isArray(repos) ? repos : []).slice(0, 4).map(r => `│   • *${r.name}* (⭐ ${r.stargazers_count || 0})`).join('\n');
        const cap =
          `╭━━━〔 🐙 *استخبارات GitHub* 〕━━━╮\n` +
          `│ 👤 الاسم: *${usr.name || usr.login}* (\`@${usr.login}\`)\n` +
          `│ 📝 البايو: *${usr.bio || '—'}*\n` +
          `│ 🌍 الموقع: *${usr.location || '—'}* | 🏢 الشركة: *${usr.company || '—'}*\n` +
          `│ 📦 المستودعات: *${usr.public_repos}* | 👥 متابعين: *${usr.followers}* | يتابع: *${usr.following}*\n` +
          `│ 💻 اللغات: *${langs.join('، ') || '—'}*\n` +
          `│ 📅 تاريخ الإنشاء: *${fmtDate(usr.created_at)}*\n` +
          `${topRepos ? `│ 🔝 أحدث المشاريع:\n${topRepos}\n` : ''}` +
          `│ 🔗 ${usr.html_url}\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
        if (usr.avatar_url) {
          return await sock.sendMessage(jid, { image: { url: usr.avatar_url }, caption: cap }, { quoted: m });
        }
        return reply(cap);
      } catch (e) {
        return reply(`❌ تعذر كشف GitHub: ${e.message}`);
      }
    }
  },

  {
    name: 'كشف_ريديت',
    aliases: ['ريديت_كشف', 'rdinfo', 'rdosint'],
    category: 'tools',
    desc: 'كشف بيانات أي حساب Reddit عام (الكارما، تاريخ الإنشاء، الحالة)',
    usage: ['.كشف_ريديت spez'],
    async run({ text, reply, react }) {
      const u = String(text || '').trim().replace(/^u\//i, '').replace(/^@/, '');
      if (!u) return reply('👽 اكتب يوزر Reddit:\nمثال: `.كشف_ريديت spez`');
      await react('👽');
      try {
        const res = await fetch(`https://www.reddit.com/user/${encodeURIComponent(u)}/about.json`, {
          headers: { 'User-Agent': 'NO_AND_NO_BOT/5.0' },
          signal: AbortSignal.timeout(10000)
        });
        if (!res.ok) return reply(`❌ حساب Reddit \`u/${u}\` غير موجود أو موقوف.`);
        const d = (await res.json())?.data;
        if (!d) return reply('❌ تعذر قراءة بيانات الحساب.');
        return reply(
          `╭━━━〔 👽 *استخبارات Reddit* 〕━━━╮\n` +
          `│ 👤 الحساب: *u/${d.name}*\n` +
          `│ 📅 تاريخ الإنشاء: *${fmtDate((d.created_utc || 0) * 1000)}*\n` +
          `│ ⭐ الكارما الكلية: *${(d.total_karma || 0).toLocaleString()}* (بوست: ${d.link_karma || 0} | تعليق: ${d.comment_karma || 0})\n` +
          `│ 🛡️ موثّق: *${d.verified ? 'نعم' : 'لا'}* | أدمن: *${d.is_employee ? 'نعم' : 'لا'}*\n` +
          `│ 📝 الوصف: *${d.subreddit?.public_description || '—'}*\n` +
          `│ 🔗 https://reddit.com/u/${d.name}\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch (e) {
        return reply(`❌ تعذر كشف Reddit: ${e.message}`);
      }
    }
  },

  {
    name: 'كشف_ديسكورد',
    aliases: ['ديسكورد_id', 'snowflake', 'dcinfo'],
    category: 'tools',
    desc: 'فك Discord Snowflake ID ومعرفة تاريخ وساعة إنشاء الحساب أو السيرفر بدقة',
    usage: ['.كشف_ديسكورد 80351110224678912'],
    async run({ text, reply, react }) {
      const id = String(text || '').replace(/\D/g, '');
      if (id.length < 16 || id.length > 21) {
        return reply('🎮 اكتب Discord ID صحيح (17–19 رقم):\nمثال: `.كشف_ديسكورد 80351110224678912`');
      }
      await react('🎮');
      try {
        const DISCORD_EPOCH = 1420070400000n;
        const sf = BigInt(id);
        const tsMs = Number((sf >> 22n) + DISCORD_EPOCH);
        const ageDays = Math.floor((Date.now() - tsMs) / 86400000);
        const worker = Number((sf & 0x3E0000n) >> 17n);
        const proc = Number((sf & 0x1F000n) >> 12n);
        const inc = Number(sf & 0xFFFn);
        return reply(
          `╭━━━〔 🎮 *تحليل Discord Snowflake* 〕━━━╮\n` +
          `│ 🆔 المعرف: \`${id}\`\n` +
          `│ 📅 تاريخ الإنشاء: *${fmtDate(tsMs)}*\n` +
          `│ ⏳ العمر: *${ageDays} يوم* (~${(ageDays / 365.25).toFixed(1)} سنة)\n` +
          `│ ⚙️ Worker: \`${worker}\` | Process: \`${proc}\` | Seq: \`${inc}\`\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch (e) {
        return reply(`❌ معرف غير صالح: ${e.message}`);
      }
    }
  },

  {
    name: 'كشف_كيبيس',
    aliases: ['كيبيس', 'kbinfo'],
    category: 'tools',
    desc: 'سحب الحسابات الموثقة ومفاتيح PGP المرتبطة بأي يوزر على Keybase',
    usage: ['.كشف_كيبيس chris'],
    async run({ text, reply, react }) {
      const u = String(text || '').trim().replace(/^@/, '');
      if (!u) return reply('🔐 اكتب يوزر Keybase:\nمثال: `.كشف_كيبيس chris`');
      await react('🔐');
      try {
        const res = await fetch(`https://keybase.io/_/api/1.0/user/lookup.json?usernames=${encodeURIComponent(u)}`, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(10000)
        });
        const data = await res.json();
        const them = data?.them?.[0];
        if (!them) return reply(`❌ اليوزر \`${u}\` غير موجود على Keybase.`);
        const proofs = (them.proofs_summary?.all || []).slice(0, 10).map(p => `│   • *${p.proof_type}:* ${p.nametag}`).join('\n');
        const fp = them.public_keys?.primary?.key_fingerprint || '—';
        return reply(
          `╭━━━〔 🔐 *استخبارات Keybase* 〕━━━╮\n` +
          `│ 👤 اليوزر: *${them.basics?.username}*\n` +
          `│ 📝 الاسم الكامل: *${them.profile?.full_name || '—'}*\n` +
          `│ 🌍 المكان: *${them.profile?.location || '—'}*\n` +
          `│ 🗝️ PGP: \`${String(fp).slice(0, 20)}...\`\n` +
          `${proofs ? `│ ✅ حسابات موثقة:\n${proofs}\n` : ''}` +
          `│ 🔗 https://keybase.io/${them.basics?.username}\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch (e) {
        return reply(`❌ تعذر كشف Keybase: ${e.message}`);
      }
    }
  },

  {
    name: 'كشف_جرافاتار',
    aliases: ['جرافاتار', 'gravcheck'],
    category: 'tools',
    desc: 'فحص ارتباط إيميل بحساب Gravatar وجلب الصورة والروابط العامة',
    usage: ['.كشف_جرافاتار email@example.com'],
    async run({ sock, jid, m, text, reply, react }) {
      const email = String(text || '').trim().toLowerCase();
      if (!email.includes('@')) return reply('📧 اكتب الإيميل:\nمثال: `.كشف_جرافاتار test@example.com`');
      await react('📧');
      try {
        const md5 = crypto.createHash('md5').update(email).digest('hex');
        const res = await fetch(`https://en.gravatar.com/${md5}.json`, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(10000)
        });
        if (!res.ok) return reply(`ℹ️ الإيميل \`${email}\` ملوش بروفايل عام على Gravatar.`);
        const entry = (await res.json())?.entry?.[0];
        if (!entry) return reply('ℹ️ لا توجد بيانات عامة.');
        const accs = (entry.accounts || []).slice(0, 8).map(a => `│   • *${a.shortname}:* ${a.url}`).join('\n');
        const cap =
          `╭━━━〔 🌐 *كشف Gravatar* 〕━━━╮\n` +
          `│ 📧 الإيميل: \`${email}\`\n` +
          `│ 👤 الاسم: *${entry.displayName || entry.preferredUsername || '—'}*\n` +
          `│ 🌍 المكان: *${entry.currentLocation || '—'}*\n` +
          `│ 📝 الوصف: *${entry.aboutMe || '—'}*\n` +
          `${accs ? `│ 🔗 حسابات مربوطة:\n${accs}\n` : ''}` +
          `│ 🌐 ${entry.profileUrl || `https://gravatar.com/${md5}`}\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
        const avatar = entry.thumbnailUrl ? `${entry.thumbnailUrl}?s=400` : null;
        if (avatar) return await sock.sendMessage(jid, { image: { url: avatar }, caption: cap }, { quoted: m });
        return reply(cap);
      } catch (e) {
        return reply(`❌ تعذر الفحص: ${e.message}`);
      }
    }
  },

  // ══════════ 4. فحص الملفات والروابط والتشفير (Digital Forensics) ══════════
  {
    name: 'كشف_تصيد',
    aliases: ['فحص_تصيد', 'phishcheck'],
    category: 'tools',
    desc: 'تحليل أي رابط لكشف حيل التصيد والاحتيال (Punycode، IP، @، نطاقات مشبوهة)',
    usage: ['.كشف_تصيد https://example.com'],
    async run({ text, reply, react }) {
      const raw = (text || '').trim();
      if (!raw) return reply('🛡️ اكتب الرابط لفحصه:\nمثال: `.كشف_تصيد https://example.com`');
      await react('🛡️');
      try {
        const u = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
        let score = 0;
        const flags = [];
        if (u.protocol !== 'https:') { score += 2; flags.push('لا يستخدم تشفير HTTPS ⚠️'); }
        if (u.hostname.startsWith('xn--') || u.hostname.includes('.xn--')) { score += 4; flags.push('حروف مزورة Punycode/IDN 🚨'); }
        if (/^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname)) { score += 3; flags.push('الرابط يعتمد على IP مباشر بدل دومين ⚠️'); }
        if (raw.includes('@')) { score += 4; flags.push('خدعة علامة @ لإخفاء الدومين الحقيقي 🚨'); }
        const subs = u.hostname.split('.').length - 2;
        if (subs >= 3) { score += 2; flags.push(`كثرة النطاقات الفرعية (${subs}) ⚠️`); }
        const suspTlds = ['.zip', '.mov', '.tk', '.ml', '.ga', '.cf', '.gq', '.xyz', '.top', '.click', '.support', '.security'];
        if (suspTlds.some(t => u.hostname.toLowerCase().endsWith(t))) { score += 2; flags.push('امتداد دومين شائع في الروابط المشبوهة ⚠️'); }
        if (raw.length > 100) { score += 1; flags.push('رابط طويل جداً بشكل مريب'); }
        const risk = score >= 5 ? '🔴 خطورة عالية (تجنب فتحه!)' : score >= 2 ? '🟡 مشبوه (افتح بحذر)' : '🟢 آمن مبدئياً';
        return reply(
          `╭━━━〔 🛡️ *فحص تصيد / Phishing* 〕━━━╮\n` +
          `│ 🌐 الدومين: \`${u.hostname}\`\n` +
          `│ 📊 التقييم: *${risk}* (${score}/10)\n` +
          `│ 🔎 المؤشرات:\n${flags.length ? flags.map(f => `│   • ${f}`).join('\n') : '│   • لا توجد علامات تصيد واضحة ✅'}\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch {
        return reply('❌ الرابط غير صالح للفحص.');
      }
    }
  },

  {
    name: 'بصمة_ملف',
    aliases: ['هاش_ملف', 'filehash', 'magicbytes'],
    category: 'tools',
    desc: 'حساب MD5/SHA1/SHA256 لأي ملف مرسل + كشف نوعه الحقيقي من Magic Bytes',
    usage: ['رد على أي ملف أو صورة أو فيديو واكتب .بصمة_ملف'],
    async run({ sock, m, reply, react }) {
      const qObj = getQuotedMsgObject(m);
      if (!qObj) return reply('🧪 اعمل **رد** على أي ملف أو صورة أو فيديو واكتب `.بصمة_ملف`');
      await react('🧪');
      try {
        const buf = await downloadMediaMessage(qObj, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage });
        const md5 = crypto.createHash('md5').update(buf).digest('hex');
        const sha1 = crypto.createHash('sha1').update(buf).digest('hex');
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        const realType = detectMagicBytes(buf);
        const kb = (buf.length / 1024).toFixed(1);
        return reply(
          `╭━━━〔 🧪 *تحليل وبصمة الملف* 〕━━━╮\n` +
          `│ 💾 الحجم: *${kb} KB*\n` +
          `│ 🔍 النوع الحقيقي (Magic Bytes):\n│   *${realType}*\n` +
          `│ 🧬 MD5:\n│   \`${md5}\`\n` +
          `│ 🧬 SHA-1:\n│   \`${sha1}\`\n` +
          `│ 🧬 SHA-256:\n│   \`${sha256}\`\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch (e) {
        return reply(`❌ فشل تحليل الملف: ${e.message}`);
      }
    }
  },

  {
    name: 'فك_jwt',
    aliases: ['jwt', 'decode_jwt'],
    category: 'tools',
    desc: 'فك أي JSON Web Token وعرض الـ Header والـ Payload وتاريخ الانتهاء',
    usage: ['.فك_jwt <token>'],
    async run({ text, quotedText, reply, react }) {
      const tok = String(text || quotedText || '').trim().replace(/^Bearer\s+/i, '');
      const parts = tok.split('.');
      if (parts.length < 2) return reply('🔓 ابعت توكن JWT صالح:\nمثال: `.فك_jwt eyJhbG...`');
      await react('🔓');
      try {
        const b64 = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
        const header = JSON.parse(b64(parts[0]));
        const payload = JSON.parse(b64(parts[1]));
        const expStatus = payload.exp
          ? (payload.exp * 1000 < Date.now() ? `منتهي ❌ (${fmtDate(payload.exp * 1000)})` : `ساري ✅ (${fmtDate(payload.exp * 1000)})`)
          : 'بدون تاريخ انتهاء';
        return reply(
          `╭━━━〔 🔓 *فك توكن JWT* 〕━━━╮\n` +
          `│ ⏳ الصلاحية: *${expStatus}*\n` +
          `│ 📌 Header:\n\`\`\`${JSON.stringify(header, null, 2)}\`\`\`\n` +
          `│ 📦 Payload:\n\`\`\`${JSON.stringify(payload, null, 2).slice(0, 1200)}\`\`\`\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch (e) {
        return reply(`❌ تعذر فك الـ JWT: ${e.message}`);
      }
    }
  },

  {
    name: 'فحص_ايميل',
    aliases: ['كشف_ايميل', 'emailcheck'],
    category: 'tools',
    desc: 'فحص الإيميل (كشف الوهمي/المؤقت + سجلات MX / SPF / DMARC للدومين)',
    usage: ['.فحص_ايميل test@gmail.com'],
    async run({ text, reply, react }) {
      const email = String(text || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return reply('📧 اكتب إيميل صحيح:\nمثال: `.فحص_ايميل user@gmail.com`');
      }
      await react('📧');
      const domain = email.split('@')[1];
      const isTemp = DISPOSABLE_DOMAINS.has(domain);
      let mx = [];
      let spf = 'غير موجود ❌';
      let dmarc = 'غير موجود ❌';
      try { mx = (await dns.resolveMx(domain)).sort((a, b) => a.priority - b.priority).slice(0, 3); } catch {}
      try {
        const txts = (await dns.resolveTxt(domain)).map(a => a.join(''));
        const s = txts.find(t => t.toLowerCase().startsWith('v=spf1'));
        if (s) spf = 'مفعل ✅';
      } catch {}
      try {
        const dtxts = (await dns.resolveTxt(`_dmarc.${domain}`)).map(a => a.join(''));
        if (dtxts.some(t => t.toLowerCase().startsWith('v=dmarc1'))) dmarc = 'مفعل ✅';
      } catch {}
      return reply(
        `╭━━━〔 📧 *فحص أمان الإيميل* 〕━━━╮\n` +
        `│ ✉️ الإيميل: \`${email}\`\n` +
        `│ 🎭 مؤقت/وهمي؟: *${isTemp ? 'نعم ⚠️ (Disposable)' : 'لا (دومين عادي) ✅'}*\n` +
        `│ 📬 سجلات MX: *${mx.length ? mx.map(m => m.exchange).join(', ') : 'غير موجود ❌'}*\n` +
        `│ 🛡️ SPF: *${spf}* | DMARC: *${dmarc}*\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // ══════════ 5. أدوات مطورين سريعة ══════════
  {
    name: 'فحص_api',
    aliases: ['apitest', 'req'],
    category: 'tools',
    desc: 'إرسال طلب GET حقيقي لأي API وعرض كود الحالة والزمن والـ JSON منسق',
    usage: ['.فحص_api https://api.github.com/zen'],
    async run({ text, reply, react }) {
      const url = String(text || '').trim();
      if (!/^https?:\/\//i.test(url)) return reply('⚡ اكتب رابط API:\nمثال: `.فحص_api https://api.github.com/zen`');
      await react('⚡');
      try {
        const t0 = performance.now();
        const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
        const ms = Math.round(performance.now() - t0);
        const body = await res.text();
        let pretty = body;
        try { pretty = JSON.stringify(JSON.parse(body), null, 2); } catch {}
        return reply(
          `╭━━━〔 ⚡ *نتيجة فحص API* 〕━━━╮\n` +
          `│ 📶 Status: *${res.status} ${res.statusText}*\n` +
          `│ ⏱️ الزمن: *${ms} ms*\n` +
          `│ 📄 Content-Type: \`${(res.headers.get('content-type') || '—').split(';')[0]}\`\n` +
          `│ 📦 الرد:\n\`\`\`${pretty.slice(0, 1200)}\`\`\`\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      } catch (e) {
        return reply(`❌ فشل الطلب: ${e.message}`);
      }
    }
  },

  {
    name: 'تحويل_بيانات',
    aliases: ['encode_decode', 'تشفير_نص'],
    category: 'tools',
    desc: 'تحويل النصوص بين Base64 / Hex / URL / SHA-256',
    usage: ['.تحويل_بيانات b64enc hello', '.تحويل_بيانات b64dec aGVsbG8=', '.تحويل_بيانات sha256 hello'],
    async run({ args, text, reply }) {
      const mode = (args[0] || '').toLowerCase();
      const val = text.slice(mode.length).trim();
      if (!mode || !val) {
        return reply(
          `╭━━━〔 🔁 *تحويل وتشفير البيانات* 〕━━━╮\n` +
          `│ • \`.تحويل_بيانات b64enc <نص>\`\n` +
          `│ • \`.تحويل_بيانات b64dec <كود>\`\n` +
          `│ • \`.تحويل_بيانات hexenc <نص>\`\n` +
          `│ • \`.تحويل_بيانات hexdec <هيكس>\`\n` +
          `│ • \`.تحويل_بيانات urlenc <نص>\`\n` +
          `│ • \`.تحويل_بيانات urldec <رابط>\`\n` +
          `│ • \`.تحويل_بيانات sha256 <نص>\`\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      }
      try {
        let out = '';
        if (mode === 'b64enc') out = Buffer.from(val, 'utf8').toString('base64');
        else if (mode === 'b64dec') out = Buffer.from(val, 'base64').toString('utf8');
        else if (mode === 'hexenc') out = Buffer.from(val, 'utf8').toString('hex');
        else if (mode === 'hexdec') out = Buffer.from(val, 'hex').toString('utf8');
        else if (mode === 'urlenc') out = encodeURIComponent(val);
        else if (mode === 'urldec') out = decodeURIComponent(val);
        else if (mode === 'sha256') out = crypto.createHash('sha256').update(val).digest('hex');
        else return reply('❌ نوع تحويل غير معروف، اكتب `.تحويل_بيانات` لعرض الصيغ.');
        return reply(`✅ *النتيجة (${mode}):*\n\`\`\`${out.slice(0, 2000)}\`\`\``);
      } catch (e) {
        return reply(`❌ خطأ في التحويل: ${e.message}`);
      }
    }
  }
];
