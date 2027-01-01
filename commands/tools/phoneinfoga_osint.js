// ══════════════════════════════════════════════════════════════
// 🛰️ NO & NO — PhoneInfoga OSINT Suite (فحص أرقام من المصادر المفتوحة)
// يشمل: تحليل محلي + شركات اتصالات + فحص واتساب + OVH + Numverify + جميع Google Dorks
// ══════════════════════════════════════════════════════════════

const COUNTRY_DB = [
  { code: '20', iso: 'EG', name: 'مصر 🇪🇬', tz: 'Africa/Cairo (UTC+2/+3)', len: [10] },
  { code: '966', iso: 'SA', name: 'السعودية 🇸🇦', tz: 'Asia/Riyadh (UTC+3)', len: [9] },
  { code: '971', iso: 'AE', name: 'الإمارات 🇦🇪', tz: 'Asia/Dubai (UTC+4)', len: [9] },
  { code: '965', iso: 'KW', name: 'الكويت 🇰🇼', tz: 'Asia/Kuwait (UTC+3)', len: [8] },
  { code: '974', iso: 'QA', name: 'قطر 🇶🇦', tz: 'Asia/Qatar (UTC+3)', len: [8] },
  { code: '973', iso: 'BH', name: 'البحرين 🇧🇭', tz: 'Asia/Bahrain (UTC+3)', len: [8] },
  { code: '968', iso: 'OM', name: 'عُمان 🇴🇲', tz: 'Asia/Muscat (UTC+4)', len: [8] },
  { code: '962', iso: 'JO', name: 'الأردن 🇯🇴', tz: 'Asia/Amman (UTC+3)', len: [9] },
  { code: '961', iso: 'LB', name: 'لبنان 🇱🇧', tz: 'Asia/Beirut (UTC+2/+3)', len: [7, 8] },
  { code: '963', iso: 'SY', name: 'سوريا 🇸🇾', tz: 'Asia/Damascus (UTC+3)', len: [9] },
  { code: '964', iso: 'IQ', name: 'العراق 🇮🇶', tz: 'Asia/Baghdad (UTC+3)', len: [10] },
  { code: '967', iso: 'YE', name: 'اليمن 🇾🇪', tz: 'Asia/Aden (UTC+3)', len: [9] },
  { code: '970', iso: 'PS', name: 'فلسطين 🇵🇸', tz: 'Asia/Gaza (UTC+2/+3)', len: [9] },
  { code: '249', iso: 'SD', name: 'السودان 🇸🇩', tz: 'Africa/Khartoum (UTC+2)', len: [9] },
  { code: '218', iso: 'LY', name: 'ليبيا 🇱🇾', tz: 'Africa/Tripoli (UTC+2)', len: [9] },
  { code: '216', iso: 'TN', name: 'تونس 🇹🇳', tz: 'Africa/Tunis (UTC+1)', len: [8] },
  { code: '213', iso: 'DZ', name: 'الجزائر 🇩🇿', tz: 'Africa/Algiers (UTC+1)', len: [9] },
  { code: '212', iso: 'MA', name: 'المغرب 🇲🇦', tz: 'Africa/Casablanca (UTC+1)', len: [9] },
  { code: '90', iso: 'TR', name: 'تركيا 🇹🇷', tz: 'Europe/Istanbul (UTC+3)', len: [10] },
  { code: '44', iso: 'GB', name: 'بريطانيا 🇬🇧', tz: 'Europe/London (UTC+0/+1)', len: [10] },
  { code: '33', iso: 'FR', name: 'فرنسا 🇫🇷', tz: 'Europe/Paris (UTC+1/+2)', len: [9] },
  { code: '49', iso: 'DE', name: 'ألمانيا 🇩🇪', tz: 'Europe/Berlin (UTC+1/+2)', len: [10, 11] },
  { code: '39', iso: 'IT', name: 'إيطاليا 🇮🇹', tz: 'Europe/Rome (UTC+1/+2)', len: [9, 10] },
  { code: '34', iso: 'ES', name: 'إسبانيا 🇪🇸', tz: 'Europe/Madrid (UTC+1/+2)', len: [9] },
  { code: '31', iso: 'NL', name: 'هولندا 🇳🇱', tz: 'Europe/Amsterdam (UTC+1/+2)', len: [9] },
  { code: '48', iso: 'PL', name: 'بولندا 🇵🇱', tz: 'Europe/Warsaw (UTC+1/+2)', len: [9] },
  { code: '7', iso: 'RU', name: 'روسيا/كازاخستان 🇷🇺', tz: 'Europe/Moscow (UTC+3)', len: [10] },
  { code: '1', iso: 'US', name: 'أمريكا/كندا 🇺🇸🇨🇦', tz: 'America/New_York (UTC-5/-4)', len: [10] },
  { code: '91', iso: 'IN', name: 'الهند 🇮🇳', tz: 'Asia/Kolkata (UTC+5:30)', len: [10] },
  { code: '92', iso: 'PK', name: 'باكستان 🇵🇰', tz: 'Asia/Karachi (UTC+5)', len: [10] },
  { code: '62', iso: 'ID', name: 'إندونيسيا 🇮🇩', tz: 'Asia/Jakarta (UTC+7)', len: [9, 10, 11, 12] },
  { code: '63', iso: 'PH', name: 'الفلبين 🇵🇭', tz: 'Asia/Manila (UTC+8)', len: [10] },
  { code: '856', iso: 'LA', name: 'لاوس 🇱🇦', tz: 'Asia/Vientiane (UTC+7)', len: [8, 9, 10] },
  { code: '234', iso: 'NG', name: 'نيجيريا 🇳🇬', tz: 'Africa/Lagos (UTC+1)', len: [10] },
  { code: '252', iso: 'SO', name: 'الصومال 🇸🇴', tz: 'Africa/Mogadishu (UTC+3)', len: [8, 9] }
].sort((a, b) => b.code.length - a.code.length);

function parsePhoneLocal(rawInput) {
  let digits = String(rawInput || '').replace(/[^\d+]/g, '').replace(/^\+/, '').replace(/^00/, '');
  // تحويل أرقام مصر المحلية 01xxxxxxxxx تلقائياً لصيغة دولية
  if (/^01[0125]\d{8}$/.test(digits)) digits = '20' + digits.slice(1);
  if (digits.length < 7 || digits.length > 15) return null;

  const country = COUNTRY_DB.find(c => digits.startsWith(c.code)) || null;
  const national = country ? digits.slice(country.code.length) : digits;

  let carrier = 'غير محددة محلياً';
  let lineType = 'غير معروف';

  if (country?.iso === 'EG') {
    if (/^10\d{8}$/.test(national)) { carrier = 'Vodafone Egypt (فودافون)'; lineType = 'محمول (Mobile)'; }
    else if (/^11\d{8}$/.test(national)) { carrier = 'e& Egypt (اتصالات)'; lineType = 'محمول (Mobile)'; }
    else if (/^12\d{8}$/.test(national)) { carrier = 'Orange Egypt (اورنج)'; lineType = 'محمول (Mobile)'; }
    else if (/^15\d{8}$/.test(national)) { carrier = 'WE / Telecom Egypt (وي)'; lineType = 'محمول (Mobile)'; }
    else if (/^[23]\d{7,8}$/.test(national)) { carrier = 'Telecom Egypt (أرضي)'; lineType = 'أرضي (Landline)'; }
  } else if (country?.iso === 'SA') {
    if (/^5[035]/.test(national)) { carrier = 'STC'; lineType = 'محمول (Mobile)'; }
    else if (/^5[46]/.test(national)) { carrier = 'Mobily'; lineType = 'محمول (Mobile)'; }
    else if (/^5[89]/.test(national)) { carrier = 'Zain KSA'; lineType = 'محمول (Mobile)'; }
    else if (/^57/.test(national)) { carrier = 'Virgin/Lebara/Salam'; lineType = 'محمول (MVNO)'; }
  } else if (country?.iso === 'AE') {
    if (/^5[046]/.test(national)) { carrier = 'e& UAE (اتصالات)'; lineType = 'محمول (Mobile)'; }
    else if (/^5[258]/.test(national)) { carrier = 'du'; lineType = 'محمول (Mobile)'; }
  } else if (country?.iso === 'YE') {
    if (/^77/.test(national)) { carrier = 'Yemen Mobile'; lineType = 'محمول (Mobile)'; }
    else if (/^78/.test(national)) { carrier = 'Yemen Mobile / YOU'; lineType = 'محمول (Mobile)'; }
    else if (/^73/.test(national)) { carrier = 'YOU (MTN سابقاً)'; lineType = 'محمول (Mobile)'; }
    else if (/^71/.test(national)) { carrier = 'Sabafon'; lineType = 'محمول (Mobile)'; }
  } else if (country?.iso === 'SD') {
    if (/^9[12]/.test(national)) { carrier = 'Zain Sudan'; lineType = 'محمول (Mobile)'; }
    else if (/^9[06]/.test(national)) { carrier = 'MTN Sudan'; lineType = 'محمول (Mobile)'; }
    else if (/^1[0-9]/.test(national)) { carrier = 'Sudani'; lineType = 'محمول (Mobile)'; }
  } else if (country?.iso === 'JO') {
    if (/^79/.test(national)) { carrier = 'Zain Jordan'; lineType = 'محمول (Mobile)'; }
    else if (/^78/.test(national)) { carrier = 'Umniah'; lineType = 'محمول (Mobile)'; }
    else if (/^77/.test(national)) { carrier = 'Orange Jordan'; lineType = 'محمول (Mobile)'; }
  }

  const localFormat = (country?.iso === 'EG' && national.length === 10)
    ? `0${national}`
    : (country ? `0${national}` : digits);

  const grouped = national.length >= 9
    ? `${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`
    : national;

  const validLen = country ? country.len.includes(national.length) : (digits.length >= 8 && digits.length <= 15);

  return {
    raw: digits,
    e164: `+${digits}`,
    intl: country ? `+${country.code} ${grouped}` : `+${digits}`,
    local: localFormat,
    dashed: country ? `+${country.code}-${national}` : digits,
    country,
    national,
    carrier,
    lineType,
    validLen
  };
}

function gSearch(query) {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

async function checkOVH(info) {
  try {
    if (!info.country || !['FR', 'BE', 'ES', 'DE', 'GB', 'CH', 'IT', 'PT'].includes(info.country.iso)) {
      return null;
    }
    const cc = info.country.iso.toLowerCase();
    const url = `https://api.ovh.com/1.0/telephony/number/detailedZones?country=${cc}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!res.ok) return null;
    const zones = await res.json();
    const prefix = info.national.slice(0, 6);
    const hit = Array.isArray(zones)
      ? zones.find(z => String(z.number || '').replace(/\D/g, '').startsWith(prefix.slice(0, 4)))
      : null;
    if (!hit) return { found: false };
    return {
      found: true,
      city: hit.city || '—',
      zipCode: hit.zipCode || '—',
      range: hit.number || '—'
    };
  } catch {
    return null;
  }
}

async function checkNumverify(info) {
  const key = process.env.NUMVERIFY_API_KEY;
  if (!key) return null;
  try {
    const url = `http://apilayer.net/api/validate?access_key=${encodeURIComponent(key)}&number=${encodeURIComponent(info.raw)}&format=1`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const d = await res.json();
    if (d && d.valid !== undefined) return d;
    return null;
  } catch {
    return null;
  }
}

function buildDorks(info) {
  const e = info.e164;
  const n = info.national;
  const l = info.local;
  const r = info.raw;
  const baseVariants = `("${e}" OR "${r}" OR "${l}" OR "${info.intl}" OR "${info.dashed}")`;

  return {
    general: [
      { label: 'بحث شامل بكل الصيغ', url: gSearch(baseVariants) },
      { label: 'صفحات/ملفات PDF & TXT عامة', url: gSearch(`${baseVariants} (filetype:pdf OR filetype:txt OR filetype:csv OR filetype:doc)`) },
      { label: 'صفحات الإعلانات والمبوبات', url: gSearch(`${baseVariants} (inurl:classified OR inurl:ads OR "للبيع" OR "للتواصل")`) }
    ],
    social: [
      { label: 'Facebook / فيسبوك', url: gSearch(`site:facebook.com ("${e}" OR "${l}" OR "${r}")`) },
      { label: 'Instagram / إنستجرام', url: gSearch(`site:instagram.com ("${e}" OR "${l}" OR "${r}")`) },
      { label: 'X / Twitter', url: gSearch(`(site:twitter.com OR site:x.com) ("${e}" OR "${l}" OR "${r}")`) },
      { label: 'LinkedIn / لينكدإن', url: gSearch(`site:linkedin.com ("${e}" OR "${l}" OR "${r}")`) },
      { label: 'TikTok / تيك توك', url: gSearch(`site:tiktok.com ("${e}" OR "${l}" OR "${r}")`) }
    ],
    reputation: [
      { label: 'فحص Spam / شكاوى عامة', url: gSearch(`("${e}" OR "${l}" OR "${n}") (scam OR spam OR fraud OR "نصاب" OR "بلاغ" OR "مزعج")`) },
      { label: 'ShouldIAnswer / WhoCalls', url: gSearch(`(site:shouldianswer.com OR site:whocalledme.com OR site:whocallsme.com) ("${r}" OR "${n}")`) },
      { label: 'Sync.me / Whitepages', url: gSearch(`(site:sync.me OR site:whitepages.com OR site:truecaller.com) ("${r}" OR "${e}" OR "${l}")`) }
    ],
    disposable: [
      { label: 'فحص إن كان رقم مؤقت/وهمي', url: gSearch(`("${e}" OR "${r}" OR "${n}") ("receive sms" OR "temporary phone" OR "disposable" OR "sms online")`) },
      { label: 'مواقع SMS مؤقتة شهيرة', url: gSearch(`(site:receive-smss.com OR site:quackr.io OR site:temp-number.org OR site:sms24.me) ("${r}" OR "${n}")`) }
    ],
    pastes: [
      { label: 'Pastebin / Paste Sites', url: gSearch(`(site:pastebin.com OR site:justpaste.it OR site:controlc.com OR site:rentry.co) ("${e}" OR "${l}" OR "${r}")`) },
      { label: 'GitHub / GitLab عامة', url: gSearch(`(site:github.com OR site:gitlab.com) ("${e}" OR "${r}" OR "${l}")`) }
    ],
    direct: [
      { label: 'واتساب مباشر', url: `https://wa.me/${r}` },
      { label: 'تليجرام مباشر', url: `https://t.me/+${r}` },
      { label: 'Truecaller Web (رسمي)', url: `https://www.truecaller.com/search/${(info.country?.iso || 'eg').toLowerCase()}/${encodeURIComponent(n)}` }
    ]
  };
}

export default [
  {
    name: 'phoneinfoga',
    aliases: ['فون_انفوجا', 'فحص_شامل_رقم', 'انفوجا', 'dorks_رقم'],
    desc: 'أداة PhoneInfoga الكاملة لفحص أرقام الهواتف من المصادر المفتوحة (Local + Carrier + WhatsApp + OVH + Numverify + جميع Google Dorks)',
    usage: ['.phoneinfoga +201012345678', '.فون_انفوجا 01012345678'],
    async run({ sock, text, target, reply, react }) {
      const input = (text || target || '').trim();
      if (!input) {
        return reply(
          '🛰️ *أداة PhoneInfoga OSINT الكاملة*\n\n' +
          '💡 اكتب الرقم بالصيغة الدولية أو المصرية:\n' +
          '• `.phoneinfoga +201012345678`\n' +
          '• `.فون_انفوجا 01012345678`'
        );
      }

      const info = parsePhoneLocal(input);
      if (!info) {
        return reply('❌ صيغة الرقم غير صحيحة — أدخل رقماً صحيحاً (7 إلى 15 خانة).');
      }

      await react('🛰️');

      // فحص متوازي: WhatsApp + OVH + Numverify (اختياري بمفتاح)
      const [waCheck, ovhRes, nvRes] = await Promise.all([
        sock.onWhatsApp(`${info.raw}@s.whatsapp.net`).then(r => r?.[0] || null).catch(() => null),
        checkOVH(info),
        checkNumverify(info)
      ]);

      const carrier = nvRes?.carrier || info.carrier;
      const lineType = nvRes?.line_type || info.lineType;
      const countryName = info.country?.name || nvRes?.country_name || 'غير محددة';
      const tz = info.country?.tz || '—';
      const waStatus = waCheck?.exists ? '✅ مسجّل على واتساب' : (waCheck === null ? '— غير متاح' : '❌ غير مسجّل على واتساب');
      const validStr = (nvRes?.valid ?? info.validLen) ? '✅ طول/صيغة صحيحة' : '⚠️ تحقق من طول الرقم';

      const d = buildDorks(info);

      let report =
        `╭━━━〔 🛰️ *PhoneInfoga OSINT Report* 〕━━━╮\n` +
        `│\n` +
        `│ 📱 *الرقم (E.164):* \`${info.e164}\`\n` +
        `│ 🌍 *الصيغة الدولية:* \`${info.intl}\`\n` +
        `│ 🏠 *الصيغة المحلية:* \`${info.local}\`\n` +
        `│ 🏳️ *الدولة:* ${countryName}\n` +
        `│ 📡 *شركة الاتصالات:* ${carrier}\n` +
        `│ 📞 *نوع الخط:* ${lineType}\n` +
        `│ 🕒 *المنطقة الزمنية:* ${tz}\n` +
        `│ 🔎 *التحقق:* ${validStr}\n` +
        `│ 💬 *واتساب:* ${waStatus}\n`;

      if (nvRes) {
        report += `│ 📍 *الموقع (Numverify):* ${nvRes.location || '—'}\n`;
      } else {
        report += `│ ℹ️ *Numverify:* غير مفعّل (أضف \`NUMVERIFY_API_KEY\` إن رغبت)\n`;
      }

      if (ovhRes) {
        report += ovhRes.found
          ? `│ ☎️ *OVH Telecom:* ✅ موجود (${ovhRes.city} — ${ovhRes.zipCode})\n`
          : `│ ☎️ *OVH Telecom:* غير مسجّل ضمن نطاقات OVH\n`;
      }

      report += `│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n`;

      report += `*🔗 روابط فحص رسمية مباشرة:*\n` +
        d.direct.map(x => `• ${x.label}:\n${x.url}`).join('\n') + `\n\n`;

      report += `*🌐 1) Google Dorks — بحث عام:*\n` +
        d.general.map(x => `• ${x.label}:\n${x.url}`).join('\n') + `\n\n`;

      report += `*📲 2) Google Dorks — منصات التواصل:*\n` +
        d.social.map(x => `• ${x.label}:\n${x.url}`).join('\n') + `\n\n`;

      report += `*⚠️ 3) Google Dorks — سمعة وشكاوى Spam:*\n` +
        d.reputation.map(x => `• ${x.label}:\n${x.url}`).join('\n') + `\n\n`;

      report += `*🧪 4) Google Dorks — فحص أرقام SMS المؤقتة:*\n` +
        d.disposable.map(x => `• ${x.label}:\n${x.url}`).join('\n') + `\n\n`;

      report += `*📄 5) Google Dorks — Pastes & GitHub العامة:*\n` +
        d.pastes.map(x => `• ${x.label}:\n${x.url}`).join('\n');

      await react('✅');
      return reply(report);
    }
  }
];
