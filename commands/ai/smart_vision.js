// ══════════════════════════════════════════════════════════════
// 📄 مود الفحص الذكي وحل الامتحانات وتلخيص الملفات (Smart Vision)
// ══════════════════════════════════════════════════════════════

import { queryMultimodalAI } from '../../lib/no_ai_engine.js';

const SOLVE_SYSTEM = 'أنت أستاذ ومعلم ذكي وخبير في كافة المواد (رياضيات، علوم، لغات، برمجة، فيزياء، كيمياء). قم بحل السؤال أو ورقة الامتحان أو المسألة الموجودة في النص أو الصورة أو الفيديو أو الفويس أو الملف بدقة متناهية مع شرح خطوات الحل بالتفصيل وباللغة العربية المبسطة والواضحة.';

export default [
  {
    name: 'حل',
    aliases: ['امتحان', 'واجب', 'حل_امتحان', 'solve', 'مسألة'],
    desc: 'حل ورقة امتحان، مسألة رياضيات، فيديو، فويس، ملف PDF أو كود برمجي بالتفصيل والخطوات',
    async run({ sock, jid, m, getMedia, quotedText, text, restText, sender, reply }) {
      await sock.sendMessage(jid, { react: { text: '🧠', key: m.key } }).catch(() => {});

      let media = null;
      try {
        media = await getMedia(['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage']);
      } catch (e) {
        return reply(`❌ تعذر تحميل المرفق: ${e.message}`);
      }

      const question = (text || restText || quotedText || '').trim();
      if (!media && !question) {
        return reply(
          '📝 *المساعد الذكي لحل الامتحانات والواجبات*\n\n' +
          '▫️ ابعت أو رد على *صورة / فيديو / فويس / ملف (PDF أو نص/كود)* واكتب: *.حل*\n' +
          '▫️ أو اكتب المسألة مباشرة: *.حل اوجد ناتج تكامل 2x بالنسبة لـ x*'
        );
      }

      const prompt = question || 'قم بحل المسألة أو الأسئلة الموجودة في هذا المرفق بالتفصيل مع خطوات الحل والإجابة النهائية.';
      const res = await queryMultimodalAI(sender || jid, prompt, media, {
        systemOverride: SOLVE_SYSTEM,
        historyOverride: [],
        saveHistory: false
      });

      if (res?.error) {
        return reply(res.error);
      }

      const solution = res?.text || 'عذراً، لم أتمكن من استخراج الحل في الوقت الحالي، يرجى إعادة المحاولة.';
      const tag = res?.mediaLabel ? ` (${res.mediaLabel})` : '';
      const header = `╭━━━〔 🎓 *الحل النموذجي والشرح${tag}* 〕━━━╮\n│\n`;
      const footer = `\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;
      return reply(header + solution + footer);
    }
  }
];
