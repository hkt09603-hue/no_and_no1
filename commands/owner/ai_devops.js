import config from '../../config.js';
import { db, save, saveNow } from '../../lib/db.js';
import { getErrors } from '../../lib/logs.js';
import { queryCustomAI } from '../../lib/no_ai_engine.js';

export default [
  {
    name: 'تحليل_الأخطاء',
    aliases: ['فحص_الأخطاء', 'ai_errors'],
    category: 'owner',
    owner: true,
    desc: 'تحليل آخر أخطاء السيرفر بالذكاء الاصطناعي وتقديم السبب والحل — للمطور فقط',
    usage: ['.تحليل_الأخطاء'],
    async run({ reply, react }) {
      await react('🧠');
      const errs = getErrors(10);
      const { serverLogs } = await import('../../lib/subbot_server.js');
      const recentWarn = (serverLogs || []).filter(l => l.includes('⚠️') || l.includes('خطأ')).slice(-15);
      if (!errs.length && !recentWarn.length) return reply('✅ لا توجد أخطاء مسجلة حالياً في السيرفر.');
      const raw = [
        ...errs.map(e => `[${e.where}] ${e.message}`),
        ...recentWarn
      ].join('\n').slice(0, 3500);
      const prompt = `حلل هذه الأخطاء في بوت واتساب Node.js (Baileys) ولخّص السبب الجذري والحل العملي بالعربية في نقاط قصيرة:\n${raw}`;
      const ans = await queryCustomAI('dev_err_analyzer', prompt, '1');
      return reply(`🧠 *تحليل الأخطاء بالذكاء الاصطناعي:*\n\n${ans}`);
    }
  },
  {
    name: 'توليد_أمر',
    aliases: ['اصنع_أمر', 'gen_cmd'],
    category: 'owner',
    owner: true,
    desc: 'توليد مسودة كود أمر جديد متوافق مع هيكل البوت بالذكاء الاصطناعي — للمطور فقط',
    usage: ['.توليد_أمر أمر يحسب العمر من تاريخ الميلاد'],
    async run({ text, reply, react }) {
      const idea = (text || '').trim();
      if (!idea) return reply('💡 اكتب وصف الفكرة: `.توليد_أمر أمر يحسب العمر من تاريخ الميلاد`');
      await react('⚙️');
      const prompt = `اكتب كود JavaScript ESM لأمر بوت واتساب (Baileys) متوافق مع هذا الهيكل فقط بدون أي شرح طويل:\nexport default [{ name: '...', aliases: [], category: 'tools', desc: '...', async run({ sock, m, jid, args, text, reply }) { ... } }];\nالفكرة: ${idea}`;
      const code = await queryCustomAI('dev_cmd_gen', prompt, '1');
      return reply(`🧩 *مسودة الكود المقترحة:*\n\n${code}`);
    }
  },
  {
    name: 'تلخيص_جروب',
    aliases: ['ملخص_الجروب', 'summarize_group'],
    category: 'owner',
    owner: true,
    group: true,
    desc: 'تلخيص آخر 50-100 رسالة في الجروب بالذكاء الاصطناعي — للمطور فقط',
    usage: ['.تلخيص_جروب 60'],
    async run({ jid, args, reply, react }) {
      await react('📝');
      const count = Math.max(10, Math.min(100, parseInt(args[0]) || 50));
      const hist = (global.__groupMsgHistory?.[jid] || []).slice(0, count).reverse();
      if (!hist.length) return reply('ℹ️ لا توجد رسائل مخزنة كافية في ذاكرة الجروب حتى الآن.');
      const textBlob = hist.map(x => `${x.name}: ${x.text}`).join('\n').slice(0, 4000);
      const ans = await queryCustomAI(`sum_${jid}`, `لخّص أهم ما دار في هذه المحادثة في نقاط سريعة وواضحة بالعربية:\n${textBlob}`, '1');
      return reply(`📝 *ملخص آخر ${hist.length} رسالة في الجروب:*\n\n${ans}`);
    }
  },
  {
    name: 'مراقب_ذكي',
    aliases: ['فلتر_ذكي', 'smart_mod'],
    category: 'owner',
    owner: true,
    group: true,
    desc: 'تفعيل/إيقاف المراقب الذكي بالـ AI لاكتشاف الاحتيال والروابط المموهة — للمطور فقط',
    usage: ['.مراقب_ذكي تشغيل', '.مراقب_ذكي إيقاف'],
    async run({ g, args, reply, react }) {
      const a = (args[0] || '').toLowerCase();
      if (['تشغيل', 'on', '1'].includes(a)) { g.smartMod = true; save(); await react('🛡️'); return reply('🛡️ تم *تفعيل المراقب الذكي (AI)* في هذا الجروب بنجاح!'); }
      if (['إيقاف', 'ايقاف', 'off', '0'].includes(a)) { g.smartMod = false; save(); await react('⭕'); return reply('⭕ تم *إيقاف المراقب الذكي* في هذا الجروب.'); }
      return reply(`🛡️ حالة المراقب الذكي: *${g.smartMod ? 'مفعّل ✅' : 'متوقف ❌'}*\nالاستخدام: \`.مراقب_ذكي تشغيل\` أو \`إيقاف\``);
    }
  },
  {
    name: 'ai_تبديل',
    aliases: ['تبديل_ai', 'switch_ai'],
    category: 'owner',
    owner: true,
    desc: 'تبديل مزود الذكاء الاصطناعي الأساسي (groq / gemini / pollinations / auto) — للمطور فقط',
    usage: ['.ai_تبديل groq', '.ai_تبديل gemini', '.ai_تبديل auto'],
    async run({ args, reply, react }) {
      const p = (args[0] || '').toLowerCase().trim();
      const allowed = ['auto', 'groq', 'gemini', 'pollinations'];
      if (!allowed.includes(p)) {
        return reply(`🤖 المزود الحالي: *${db.settings?.aiConfig?.provider || 'auto'}*\nالمتاح: \`auto\`, \`groq\`, \`gemini\`, \`pollinations\``);
      }
      db.settings.aiConfig ??= {};
      db.settings.aiConfig.provider = p;
      saveNow();
      await react('🤖');
      return reply(`✅ تم تحويل أولوية الذكاء الاصطناعي إلى: *${p.toUpperCase()}*`);
    }
  },
  {
    name: 'ai_كوتا',
    aliases: ['كوتا_ai', 'ai_quota'],
    category: 'owner',
    owner: true,
    desc: 'تحديد الحد اليومي لاستخدام الذكاء الاصطناعي لكل مستخدم عادي (0 = بلا حد) — للمطور فقط',
    usage: ['.ai_كوتا 20'],
    async run({ args, reply, react }) {
      const n = parseInt(args[0]);
      if (isNaN(n) || n < 0) {
        return reply(`📊 الحد اليومي الحالي: *${db.settings?.aiDailyLimit || 0}* (0 = مفتوح)\nمثال: \`.ai_كوتا 15\``);
      }
      db.settings.aiDailyLimit = n;
      saveNow();
      await react('📊');
      return reply(n === 0 ? '♾️ تم فتح كوتا الذكاء الاصطناعي للجميع بلا حدود.' : `✅ تم تحديد الحد اليومي للـ AI بـ *${n}* طلب لكل مستخدم.`);
    }
  },
  {
    name: 'فحص_مفاتيح',
    aliases: ['اختبار_المفاتيح', 'check_keys'],
    category: 'owner',
    owner: true,
    desc: 'فحص صلاحية مفاتيح Groq وGemini وVapi وRetell الحية — للمطور فقط',
    usage: ['.فحص_مفاتيح'],
    async run({ reply, react }) {
      await react('🔑');
      const groqKey = process.env.GROQ_API_KEY || config.ai?.key || '';
      const gemKey = process.env.GEMINI_API_KEY || config.ai?.geminiKey || '';
      const vapiKey = process.env.VAPI_API_KEY || '';
      const retellKey = process.env.RETELL_API_KEY || '';
      const results = [];

      if (groqKey.length > 10) {
        try {
          const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${groqKey}` }, signal: AbortSignal.timeout(6000) });
          results.push(`• *Groq:* ${r.ok ? '✅ صالح وشغال' : `❌ خطأ (${r.status})`}`);
        } catch { results.push('• *Groq:* ⚠️ انتهت المهلة'); }
      } else results.push('• *Groq:* ⚪ غير مضبوط');

      if (gemKey.length > 10) {
        try {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(gemKey)}`, { signal: AbortSignal.timeout(6000) });
          results.push(`• *Gemini:* ${r.ok ? '✅ صالح وشغال' : `❌ خطأ (${r.status})`}`);
        } catch { results.push('• *Gemini:* ⚠️ انتهت المهلة'); }
      } else results.push('• *Gemini:* ⚪ غير مضبوط');

      results.push(`• *Vapi:* ${vapiKey.length > 10 ? '🟢 متوفر' : '⚪ غير مضبوط'}`);
      results.push(`• *Retell:* ${retellKey.length > 10 ? '🟢 متوفر' : '⚪ غير مضبوط'}`);
      results.push(`• *الموديل النشط:* \`${config.ai?.model || 'default'}\``);

      return reply(`╭━━━〔 🔑 *فحص مفاتيح النظام* 〕━━━╮\n│\n${results.map(x => `│ ${x}`).join('\n')}\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
    }
  }
];
