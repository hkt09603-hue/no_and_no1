import 'dotenv/config';

export default {
  botName: 'NO & NO',
  developer: 'no and no',
  prefix: '.',
  botNumber: process.env.BOT_NUMBER || '201149712084',
  owners: [...new Set(
    (process.env.OWNERS
      ? process.env.OWNERS.split(',').map(s => s.trim()).filter(Boolean)
      : ['201016842557', '201036042537', '201225622948', '201149712084', '279981150236798', '201924162879501']
    )
  )],
  coOwners: (process.env.CO_OWNERS || '201558446307').split(',').map(s => s.trim()).filter(Boolean),
  devPasscode: process.env.DEV_PASSCODE || 'noandno12',

  // قناة واتساب الرسمية للتحديثات والأوامر الجديدة
  channelLink: 'https://whatsapp.com/channel/0029VbBvRjeHrDZmSEd8sV12',
  groupLink: process.env.GROUP_LINK || 'https://chat.whatsapp.com/FuJKSNWnmjN3YfzGb9Y8SZ',
  channelInviteCode: '0029VbBvRjeHrDZmSEd8sV12',
  newsletterJid: '120363402690998648@newsletter',
  newsletterName: 'no and no',

  // صورة البنر لقائمة الأوامر (يمكن تغييرها برابط صورتك المفضلة)
  menuBanner: process.env.MENU_BANNER || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1000&auto=format&fit=crop&q=80',

  // أوامر الذكاء الاصطناعي: المفتاح يقرأ من متغيرات البيئة فقط
  ai: {
    geminiKey: process.env.GEMINI_API_KEY || '',
    url: process.env.GROQ_API_URL || 'https://api.groq.com/openai/v1/chat/completions',
    key: process.env.GROQ_API_KEY || '',
    model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
  },

  ytdlp: 'yt-dlp',
};
