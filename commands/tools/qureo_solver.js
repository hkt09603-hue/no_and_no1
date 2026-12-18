import http from 'http';
import https from 'https';
import tls from 'tls';
import config from '../../config.js';
import { db, saveNow } from '../../lib/db.js';
import { queryCustomAI } from '../../lib/no_ai_engine.js';

const QUREO_SYSTEM = `أنت خبير متخصص في منهج منصة كيريو (Qureo) للبرمجة والذكاء الاصطناعي للصف الأول الثانوي في مصر واختبارات TOFAS.
عند حل أي سؤال:
1) أعطِ الإجابة النهائية أو الكود الصحيح الجاهز للنسخ مباشرة.
2) في الأسئلة البرمجية (JavaScript غالباً في كيريو)، التزم بصياغة console.log() والمتغيرات let/const والجمل الشرطية والحلقات والمصفوفات كما في منصة Qureo.
3) اذكر الناتج المتوقع (Output) واشرح الفكرة في سطرين فقط بالعربية بشكل واضح وبسيط.`;

function getQureoProxy() {
  return process.env.QUREO_PROXY_URL || db.settings?.qureoProxy || '';
}

function proxiedFetch(targetUrl, opts = {}, proxyUrl = '') {
  if (!proxyUrl) return fetch(targetUrl, opts);
  return new Promise((resolve, reject) => {
    try {
      const p = new URL(proxyUrl);
      const t = new URL(targetUrl);
      const auth = p.username ? 'Basic ' + Buffer.from(`${decodeURIComponent(p.username)}:${decodeURIComponent(p.password || '')}`).toString('base64') : '';
      const connReq = http.request({
        host: p.hostname,
        port: Number(p.port) || 8080,
        method: 'CONNECT',
        path: `${t.hostname}:${t.port || 443}`,
        headers: auth ? { 'Proxy-Authorization': auth } : {}
      });
      connReq.setTimeout(15000, () => { connReq.destroy(new Error('Proxy CONNECT timeout')); });
      connReq.on('connect', (res, socket) => {
        if (res.statusCode !== 200) {
          socket.destroy();
          return reject(new Error(`Proxy CONNECT failed (${res.statusCode})`));
        }
        const tlsSocket = tls.connect({ socket, servername: t.hostname });
        const agent = new https.Agent({ keepAlive: false });
        agent.createConnection = () => tlsSocket;
        const req = https.request({
          hostname: t.hostname,
          port: t.port || 443,
          path: t.pathname + t.search,
          method: opts.method || 'GET',
          headers: { ...(opts.headers || {}), Host: t.hostname },
          agent
        }, (resp) => {
          const chunks = [];
          resp.on('data', c => chunks.push(c));
          resp.on('end', () => {
            const buf = Buffer.concat(chunks);
            const rawSetCookies = resp.headers['set-cookie'] || [];
            resolve({
              status: resp.statusCode,
              ok: resp.statusCode >= 200 && resp.statusCode < 300,
              headers: {
                get: (k) => {
                  const v = resp.headers[String(k).toLowerCase()];
                  return Array.isArray(v) ? v[0] : (v ?? null);
                },
                getSetCookie: () => Array.isArray(rawSetCookies) ? rawSetCookies : [rawSetCookies]
              },
              text: async () => buf.toString('utf8'),
              json: async () => JSON.parse(buf.toString('utf8'))
            });
          });
        });
        req.setTimeout(20000, () => req.destroy(new Error('Request timeout')));
        req.on('error', reject);
        if (opts.body) req.write(opts.body);
        req.end();
      });
      connReq.on('error', reject);
      connReq.end();
    } catch (e) {
      reject(e);
    }
  });
}

function createQureoClient() {
  const jar = new Map();
  const proxyUrl = getQureoProxy();
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const saveCookies = (res) => {
    for (const sc of (res.headers.getSetCookie?.() || [])) {
      const [nv] = sc.split(';');
      const idx = nv.indexOf('=');
      if (idx > 0) jar.set(nv.slice(0, idx).trim(), nv.slice(idx + 1).trim());
    }
  };
  const qReq = async (url, opts = {}) => {
    let cur = url;
    for (let i = 0; i < 8; i++) {
      const cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
      const res = await proxiedFetch(cur, {
        ...opts,
        redirect: 'manual',
        headers: {
          'User-Agent': UA,
          Accept: 'application/json, text/plain, */*',
          ...(opts.headers || {}),
          ...(cookie ? { Cookie: cookie } : {})
        },
        signal: AbortSignal.timeout(20000)
      }, proxyUrl);
      saveCookies(res);
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        cur = new URL(res.headers.get('location'), cur).toString();
        opts = { method: 'GET' };
        continue;
      }
      return res;
    }
  };
  return { jar, qReq };
}

async function aiPickChoice(questionText, choices) {
  try {
    const cleanQ = String(questionText || '').replace(/\[\[\/?(bdi|copy|bold)\]\]/g, '').trim();
    const opts = choices.map((c, idx) => `${idx + 1}) ${String(c.content || '').replace(/\[\[\/?(bdi|copy|bold)\]\]/g, '').trim()}`).join('\n');
    const ans = await queryCustomAI('qureo_ai_mcq', `أجب برقم الخيار الصحيح فقط (1 أو 2 أو 3 أو 4) لهذا السؤال في JavaScript:\n${cleanQ}\n${opts}`, '1');
    const num = parseInt(String(ans || '').match(/[1-4]/)?.[0] || '1') - 1;
    return choices[Math.max(0, Math.min(choices.length - 1, num))]?.id || choices[0].id;
  } catch {
    return choices[0].id;
  }
}

async function aiWriteCode(questionText, initCode) {
  try {
    const cleanQ = String(questionText || '').replace(/\[\[\/?(bdi|copy|bold)\]\]/g, '').trim();
    const ans = await queryCustomAI('qureo_ai_code', `اكتب كود JavaScript الصحيح فقط بدون markdown أو backticks لحل هذا التمرين في منصة كيريو:\n${cleanQ}\nالكود المبدئي:\n${initCode || ''}`, '1');
    const cleaned = String(ans || '').replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
    return cleaned || initCode || 'console.log("");';
  } catch {
    return initCode || 'console.log("");';
  }
}

async function solveImageWithGemini(buf, mime, questionText) {
  const key = process.env.GEMINI_API_KEY || config.ai?.geminiKey;
  if (!key || key.length < 15) return null;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: `${QUREO_SYSTEM}\n\nحل سؤال منصة كيريو الموجود في الصورة:\n${questionText || 'اكتب الحل الصحيح والكود الجاهز للنسخ والناتج المتوقع.'}` },
            { inline_data: { mime_type: mime || 'image/jpeg', data: buf.toString('base64') } }
          ]
        }]
      }),
      signal: AbortSignal.timeout(25000)
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  } catch {
    return null;
  }
}

export default [
  {
    name: 'كيريو',
    aliases: ['qureo', 'حل_كيريو', 'منصة_كيريو'],
    category: 'tools',
    desc: 'حل أسئلة ودروس منصة كيريو (Qureo) كتابةً أو بالريبلاي على سكرين شوت السؤال',
    usage: ['.كيريو ما ناتج let x = 5; console.log(x * 2);', '.كيريو (بالريبلاي على صورة السؤال)'],
    async run({ text, quotedText, getMedia, reply, react }) {
      await react('💻');
      const media = await getMedia(['imageMessage']).catch(() => null);
      const q = (text || quotedText || '').trim();

      if (media?.buffer) {
        const visionAns = await solveImageWithGemini(media.buffer, media.mime, q);
        if (visionAns) return reply(`💻 *حل سؤال منصة كيريو (من الصورة):*\n\n${visionAns}`);
        if (!q) return reply('⚠️ تعذر قراءة الصورة حالياً، انسخ نص السؤال واكتبه بعد `.كيريو` وسأحله فوراً.');
      }

      if (!q) {
        return reply(
          `╭━━━〔 💻 *مساعد منصة كيريو (Qureo)* 〕━━━╮\n` +
          `│ • *.كيريو <السؤال>* — حل أي سؤال أو بالريبلاي على صورة\n` +
          `│ • *.كيريو_كود <المطلوب>* — كتابة كود جاهز لمحرر كيريو\n` +
          `│ • *.كيريو_تصحيح <الكود>* — إصلاح أخطاء الكود فوراً\n` +
          `│ • *.كيريو_فصل <رقم>* — ملخص وأهم أكواد الفصل\n` +
          `│ • *.كيريو_توفاس* — تدريب وحل على نظام TOFAS\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      }

      const ans = await queryCustomAI('qureo_solver', `${QUREO_SYSTEM}\n\nالسؤال:\n${q}`, '1');
      return reply(`💻 *حل منصة كيريو:*\n\n${ans}`);
    }
  },
  {
    name: 'كيريو_كود',
    aliases: ['كود_كيريو', 'qureo_code'],
    category: 'tools',
    desc: 'كتابة كود JavaScript جاهز للنسخ والتشغيل داخل محرر منصة كيريو',
    usage: ['.كيريو_كود اطبع الأرقام الزوجية من 2 إلى 10'],
    async run({ text, quotedText, reply, react }) {
      const req = (text || quotedText || '').trim();
      if (!req) return reply('⌨️ *الاستخدام:* `.كيريو_كود <وصف المطلوب>`');
      await react('⌨️');
      const ans = await queryCustomAI('qureo_code', `${QUREO_SYSTEM}\n\nاكتب كود JavaScript مطابق لمحرر منصة كيريو لهذا المطلوب مع الناتج:\n${req}`, '1');
      return reply(`⌨️ *كود كيريو الجاهز:*\n\n${ans}`);
    }
  },
  {
    name: 'كيريو_تصحيح',
    aliases: ['تصحيح_كيريو', 'qureo_fix'],
    category: 'tools',
    desc: 'اكتشاف وتصحيح أخطاء الكود البرمجي في منصة كيريو مع شرح الخطأ',
    usage: ['.كيريو_تصحيح for(i=0; i<5; i++ { console.log(i) }'],
    async run({ text, quotedText, reply, react }) {
      const code = (text || quotedText || '').trim();
      if (!code) return reply('🔧 *الاستخدام:* `.كيريو_تصحيح <الكود>` (أو بالريبلاي على الكود)');
      await react('🔧');
      const ans = await queryCustomAI('qureo_fix', `${QUREO_SYSTEM}\n\nصحح الأخطاء في هذا الكود وأعطني الكود الصحيح الجاهز للنسخ:\n${code}`, '1');
      return reply(`🔧 *تصحيح كود كيريو:*\n\n${ans}`);
    }
  },
  {
    name: 'كيريو_فصل',
    aliases: ['فصل_كيريو', 'qureo_chapter'],
    category: 'tools',
    desc: 'ملخص وأهم قواعد وأكواد أي فصل من فصول منصة كيريو (1 إلى 20)',
    usage: ['.كيريو_فصل 5'],
    async run({ args, text, reply, react }) {
      const ch = (text || args[0] || '').trim();
      if (!ch) return reply('📘 *الاستخدام:* `.كيريو_فصل <رقم أو اسم الفصل>` (مثال: `.كيريو_فصل 4`)');
      await react('📘');
      const ans = await queryCustomAI('qureo_chapter', `${QUREO_SYSTEM}\n\nاشرح بإيجاز أهم قواعد وأكواد الفصل (${ch}) في منهج كيريو مصر مع مثال عملي وسؤال تدريبي محلول.`, '1');
      return reply(`📘 *ملخص كيريو — الفصل ${ch}:*\n\n${ans}`);
    }
  },
  {
    name: 'كيريو_توفاس',
    aliases: ['توفاس', 'tofas'],
    category: 'tools',
    desc: 'توليد سؤال تدريبي بنظام اختبار توفاس (TOFAS) لمنصة كيريو مع الحل والشرح',
    usage: ['.كيريو_توفاس', '.كيريو_توفاس حلقات التكرار'],
    async run({ text, reply, react }) {
      await react('📝');
      const topic = (text || '').trim() || 'المتغيرات والشروط والحلقات والمصفوفات في JavaScript';
      const ans = await queryCustomAI('qureo_tofas', `${QUREO_SYSTEM}\n\nأنشئ سؤالين تدريبين بنمط اختبار TOFAS (سؤال تتبع كود وسؤال اختياري) حول: ${topic}، واكتب الإجابة الصحيحة أسفلهما.`, '1');
      return reply(`📝 *تدريب اختبار TOFAS (كيريو):*\n\n${ans}`);
    }
  },
  {
    name: 'كيريو_فحص',
    aliases: ['كيريو_حالة', 'qureo_status'],
    category: 'tools',
    desc: 'فحص تقدم الطالب في منصة كيريو (عدد الفصول PERFECT والماس المتبقي) بدون تعديل أي حل',
    usage: ['.كيريو_فحص 468469458 DKrC5e!T'],
    async run({ args, reply, react }) {
      const studentId = (args[0] || '').trim();
      const password = (args[1] || '').trim();
      if (!studentId || !password) return reply('📊 *الاستخدام:* `.كيريو_فحص <كود_الطالب> <كلمة_المرور>`');
      await react('📊');
      const { jar, qReq } = createQureoClient();
      const loginRes = await qReq('https://me-portal.qureo.education/oauth2/password-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://me-portal.qureo.education', Referer: 'https://me-portal.qureo.education/login' },
        body: JSON.stringify({ student_id: studentId, password })
      });
      if (!jar.has('egy_student_access_token')) {
        const cfErr = loginRes?.headers?.get('x-cache')?.includes('Error from cloudfront');
        return reply(cfErr ? '🌍 *بوابة كيريو تمنع الدخول من IP السيرفر (خارج مصر / CloudFront Geo-Block).* يلزم تشغيل البوت من سيرفر مصري أو عبر بروكسي مصري.' : '❌ فشل تسجيل الدخول. تأكد من كود الطالب وكلمة المرور.');
      }

      const ui = await (await qReq('https://me-tp.qureo.education/oauth2/userinfo')).json().catch(() => null);
      const courseId = ui?.selected_course?.content_id || ui?.available_courses?.[0]?.content_id || 'javascript_ar';
      const courseInfo = await (await qReq(`https://me-tp.qureo.education/api/study/courses/${courseId}`)).json().catch(() => ({}));
      const sectionId = courseInfo?.basic_section?.id || 5;
      const diamond = await (await qReq(`https://me-tp.qureo.education/api/study/students/courses/${courseId}/diamond`)).text().catch(() => '0');
      const secData = await (await qReq(`https://me-tp.qureo.education/api/study/sections/${sectionId}`)).json().catch(() => ({}));
      const doneList = await (await qReq(`https://me-tp.qureo.education/api/study/students/sections/${sectionId}/chapters`)).json().catch(() => []);
      const chapters = (secData?.chapters || []).sort((a, b) => a.seq - b.seq);
      const doneMap = new Map((Array.isArray(doneList) ? doneList : []).map(d => [d.chapter_id, d]));
      const perf = chapters.filter(c => { const st = doneMap.get(c.id); return st && st.best_correct_count >= c.question_count; }).length;
      const rem = chapters.filter(c => { const st = doneMap.get(c.id); return !st || st.best_correct_count < c.question_count; }).map(c => c.seq);

      return reply(
        `╭━━━〔 📊 *حالة حساب كيريو (${studentId})* 〕━━━╮\n` +
        `│ 📘 الكورس: *${courseInfo?.course?.name || courseId}*\n` +
        `│ 💎 الماس (Diamonds): *${diamond}*\n` +
        `│ 🏆 الفصول PERFECT: *${perf} / ${chapters.length}*\n` +
        `│ ⏳ المتبقي: *${rem.length ? rem.slice(0, 15).join(', ') : 'لا يوجد (مكتمل بالكامل ✅)'}*\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },
  {
    name: 'كيريو_حل',
    aliases: ['كيريو_اوتو', 'qureo_solve', 'حل_منصة_كيريو'],
    category: 'tools',
    desc: 'تسجيل الدخول لحساب الطالب في منصة كيريو وحل الفصول بالذكاء الاصطناعي مع فاصل زمني آمن حتى PERFECT',
    usage: ['.كيريو_حل 468469458 DKrC5e!T', '.كيريو_حل 468469458 DKrC5e!T 33 42'],
    async run({ args, reply, react }) {
      const studentId = (args[0] || '').trim();
      const password = (args[1] || '').trim();
      const fromSeq = parseInt(args[2]) || 1;
      const toSeq = parseInt(args[3]) || 99;
      if (!studentId || !password) {
        return reply(
          `╭━━━〔 🎓 *حل منصة كيريو الذكي (Qureo AI)* 〕━━━╮\n` +
          `│\n` +
          `│ 📝 للحل التلقائي بالذكاء الاصطناعي:\n` +
          `│ \`.كيريو_حل <كود_الطالب> <كلمة_المرور>\`\n` +
          `│\n` +
          `│ 🎯 لتحديد فصول معينة:\n` +
          `│ \`.كيريو_حل 468469458 DKrC5e!T 33 42\`\n` +
          `│\n` +
          `│ 📊 لفحص التقدم فقط بدون تعديل:\n` +
          `│ \`.كيريو_فحص 468469458 DKrC5e!T\`\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        );
      }
      await react('🎓');
      const { jar, qReq } = createQureoClient();
      const loginRes = await qReq('https://me-portal.qureo.education/oauth2/password-login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://me-portal.qureo.education',
          Referer: 'https://me-portal.qureo.education/login'
        },
        body: JSON.stringify({ student_id: studentId, password })
      });
      if (!jar.has('egy_student_access_token')) {
        const cfErr = loginRes?.headers?.get('x-cache')?.includes('Error from cloudfront');
        return reply(cfErr
          ? '🌍 *بوابة كيريو تمنع الدخول من IP السيرفر (خارج مصر / CloudFront Geo-Block).* يلزم تشغيل البوت من سيرفر/بروكسي مصري.'
          : `❌ فشل تسجيل الدخول لحساب *${studentId}*. تأكد من كود الطالب وكلمة المرور (${loginRes?.status || 'ERR'}).`);
      }

      const ui = await (await qReq('https://me-tp.qureo.education/oauth2/userinfo')).json().catch(() => null);
      const courseId = ui?.selected_course?.content_id || ui?.available_courses?.[0]?.content_id || 'javascript_ar';
      const courseInfo = await (await qReq(`https://me-tp.qureo.education/api/study/courses/${courseId}`)).json().catch(() => ({}));
      const sectionId = courseInfo?.basic_section?.id || 5;
      const secData = await (await qReq(`https://me-tp.qureo.education/api/study/sections/${sectionId}`)).json().catch(() => ({}));
      const doneList = await (await qReq(`https://me-tp.qureo.education/api/study/students/sections/${sectionId}/chapters`)).json().catch(() => []);

      const chapters = (secData?.chapters || []).filter(c => c.seq >= fromSeq && c.seq <= toSeq).sort((a, b) => a.seq - b.seq);
      const doneMap = new Map((Array.isArray(doneList) ? doneList : []).map(d => [d.chapter_id, d]));

      const pending = chapters.filter(c => {
        const st = doneMap.get(c.id);
        return !st || st.best_correct_count < c.question_count;
      });

      if (pending.length > 0) {
        await reply(`🤖 *تم تسجيل الدخول بنجاح (${studentId})!*\n📚 جاري حل *${pending.length}* فصل بالذكاء الاصطناعي مع فاصل زمني آمن بين كل فصل...`);
      }

      const putJson = (url, body) => qReq(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Origin: 'https://me-tp.qureo.education', Referer: 'https://me-tp.qureo.education/' },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      const sleep = ms => new Promise(r => setTimeout(r, ms));

      let aiFirstTryHits = 0;
      for (let ci = 0; ci < pending.length; ci++) {
        const ch = pending[ci];
        try {
          // فتح وإنهاء كل دروس الفصل (Lectures) تلقائياً لفتح الاختبار
          const chMeta = await (await qReq(`https://me-tp.qureo.education/api/study/chapters/${ch.id}`)).json().catch(() => ({}));
          const lectures = (chMeta?.lectures || []).sort((a, b) => a.seq - b.seq);
          for (const lec of lectures) {
            await putJson(`https://me-tp.qureo.education/api/study/students/lectures/${lec.id}`, {});
            await sleep(200);
            await putJson(`https://me-tp.qureo.education/api/study/students/lectures/${lec.id}/complete`, {});
            await sleep(200);
          }

          await putJson(`https://me-tp.qureo.education/api/study/students/chapters/${ch.id}/test`);
          const questions = await (await qReq(`https://me-tp.qureo.education/api/study/chapters/${ch.id}/test`)).json().catch(() => []);
          if (!Array.isArray(questions) || !questions.length) continue;

          const solutions = [];
          let anyWrong = false;
          for (const item of questions) {
            const q = item.question;
            if (!q) continue;
            if (q.type === 'choice' && item.choices?.length) {
              const aiChoiceId = await aiPickChoice(q.content, item.choices);
              const r = await (await putJson(`https://me-tp.qureo.education/api/study/students/review-questions/${q.id}/answer/choice`, { choice_id: aiChoiceId })).json().catch(() => ({}));
              const right = r?.result?.choices?.find(x => x.correct)?.choice?.id || aiChoiceId;
              if (r?.result?.correct) aiFirstTryHits++;
              else anyWrong = true;
              solutions.push({ type: 'choice', qid: q.id, val: right });
            } else {
              const initCode = item.descriptions?.[0]?.code || '';
              const aiCode = await aiWriteCode(q.content, initCode);
              const r = await (await putJson(`https://me-tp.qureo.education/api/study/students/review-questions/${q.id}/answer/description`, { answer_code: aiCode })).json().catch(() => ({}));
              const right = r?.result?.model_answer || aiCode;
              if (r?.result?.correct) aiFirstTryHits++;
              else anyWrong = true;
              solutions.push({ type: 'description', qid: q.id, val: right });
            }
            await sleep(350);
          }

          if (anyWrong && solutions.length) {
            await sleep(900);
            await putJson(`https://me-tp.qureo.education/api/study/students/chapters/${ch.id}/test`);
            for (const s of solutions) {
              if (s.type === 'choice') {
                await putJson(`https://me-tp.qureo.education/api/study/students/review-questions/${s.qid}/answer/choice`, { choice_id: s.val });
              } else {
                await putJson(`https://me-tp.qureo.education/api/study/students/review-questions/${s.qid}/answer/description`, { answer_code: s.val });
              }
              await sleep(250);
            }
          }
          // فاصل زمني طبيعي بين كل فصل والتاني (2.5 إلى 4.5 ثانية)
          if (ci < pending.length - 1) {
            await sleep(2500 + Math.floor(Math.random() * 2000));
          }
        } catch {}
      }

      const finalDone = await (await qReq(`https://me-tp.qureo.education/api/study/students/sections/${sectionId}/chapters`)).json().catch(() => []);
      const diamond = await (await qReq(`https://me-tp.qureo.education/api/study/students/courses/${courseId}/diamond`)).text().catch(() => '0');
      const finalMap = new Map((Array.isArray(finalDone) ? finalDone : []).map(d => [d.chapter_id, d]));
      const lines = chapters.map(c => {
        const st = finalMap.get(c.id);
        const isPerf = st && st.best_correct_count >= c.question_count;
        return `│ • ${isPerf ? '✅' : '⏳'} فصل ${c.seq} (${isPerf ? 'PERFECT' : `${st?.best_correct_count || 0}/${c.question_count}`})`;
      });
      const perfectCount = chapters.filter(c => {
        const st = finalMap.get(c.id);
        return st && st.best_correct_count >= c.question_count;
      }).length;

      return reply(
        `╭━━━〔 🎉 *تم إنهاء ${courseInfo?.course?.name || 'JavaScript'}!* 〕━━━╮\n` +
        `│ 👤 كود الطالب: *${studentId}*\n` +
        `│ 🏆 النتيجة: *${perfectCount} / ${chapters.length}* فصل (PERFECT)\n` +
        `│ 💎 الماس: *${diamond}*${aiFirstTryHits ? ` | 🤖 إصابات AI من أول مرة: *${aiFirstTryHits}*` : ''}\n` +
        `│\n` +
        `│ 📝 *ملخص النشاط:*\n` +
        `${lines.slice(-15).join('\n')}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },
  {
    name: 'كيريو_بروكسي',
    aliases: ['بروكسي_كيريو', 'qureo_proxy'],
    category: 'owner',
    owner: true,
    desc: 'ربط أو حذف بروكسي HTTP مصري لتشغيل أوامر كيريو من Railway — للمطور فقط',
    usage: ['.كيريو_بروكسي http://user:pass@ip:port', '.كيريو_بروكسي حذف'],
    async run({ args, reply, react }) {
      const p = (args[0] || '').trim();
      if (!p) {
        const cur = getQureoProxy();
        return reply(`🌐 البروكسي الحالي لكيريو: ${cur ? 'مربوط ✅' : 'غير مضبوط ❌'}\nلإضافة بروكسي: \`.كيريو_بروكسي http://user:pass@ip:port\``);
      }
      if (['حذف', 'off', 'del'].includes(p.toLowerCase())) {
        db.settings.qureoProxy = '';
        saveNow();
        return reply('🗑️ تم حذف بروكسي كيريو.');
      }
      if (!/^https?:\/\//i.test(p)) return reply('❌ الصيغة الصحيحة: `http://user:pass@ip:port` أو `http://ip:port`');
      db.settings.qureoProxy = p;
      saveNow();
      await react('🌐');
      return reply('✅ تم حفظ البروكسي المصري لبوابة كيريو بنجاح! جرّب الآن `.كيريو_فحص`.');
    }
  }
];
