// ══════════════════════════════════════════════════════════════
// 🎨📸 NO & NO — قسم تعديل الصور والفلاتر بالذكاء الاصطناعي (AI Photo Studio)
// تعديل ذكي بـ Gemini Vision + Flux AI | فلاتر فورية حقيقية بـ Sharp
// ══════════════════════════════════════════════════════════════

import sharp from 'sharp';
import { queryMultimodalAI } from '../../lib/no_ai_engine.js';

const NO_IMG_MSG =
  '📸 *ابعت صورة أو اعمل رد (Reply) على صورة* مع الأمر!\n' +
  '💡 مثال: رد على أي صورة واكتب: *.فلتر سينمائي* أو *.تعديل_صورة خلي الخلفية ليل ومطر*';

async function getInputImage(getMedia) {
  const media = await getMedia(['imageMessage', 'stickerMessage']);
  if (!media || !media.buffer) return null;
  return media;
}

const HF_KONTEXT_HOST = 'https://black-forest-labs-flux-1-kontext-dev.hf.space';

async function translateEditToEnglish(userId, arabicInstruction) {
  const txt = String(arabicInstruction || '').trim();
  if (!txt) return '';
  // إذا كان النص إنجليزي بالفعل نرجعه مباشرة لتوفير الوقت
  if (!/[\u0600-\u06FF]/.test(txt)) return txt;
  try {
    const res = await queryMultimodalAI(
      userId,
      `Translate this image editing instruction into one short, precise English command for FLUX.1-Kontext image editor (preserve faces and people unless asked to change them). Output ONLY the English instruction, no quotes or extras:\n"${txt}"`,
      null,
      { historyOverride: [], saveHistory: false }
    );
    const out = String(res?.text || '').trim().replace(/^["'`]+|["'`]+$/g, '');
    if (out && out.length > 2 && !/عذراً|تعذر|مشغولة/.test(out)) return out;
  } catch {}
  return txt;
}

async function editImageWithFluxKontext(media, englishInstruction, { steps = 28, guidance = 3.0 } = {}) {
  const hfToken = process.env.HF_TOKEN;
  if (!hfToken || hfToken.length < 10) return { ok: false, reason: 'no_token' };

  try {
    // تجهيز الصورة بصيغة JPEG مناسبة وسريعة للرفع
    const jpgBuf = await sharp(media.buffer)
      .rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();

    const form = new FormData();
    form.append('files', new Blob([jpgBuf], { type: 'image/jpeg' }), 'input.jpg');

    const upRes = await fetch(`${HF_KONTEXT_HOST}/gradio_api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hfToken}` },
      body: form,
      signal: AbortSignal.timeout(25000)
    });
    if (!upRes.ok) return { ok: false, reason: `upload_${upRes.status}` };
    const upPaths = await upRes.json();
    const remotePath = upPaths?.[0];
    if (!remotePath) return { ok: false, reason: 'no_upload_path' };

    const prompt = `${englishInstruction}. Relight the people, faces, hair, and clothing naturally so the lighting, shadows, warm/cool ambient bounce light, rim light, and color grading blend seamlessly with the new environment and background. Maintain photographic realism with natural grain and depth of field. Keep the exact same people, faces, identities, expressions, poses, and clothing unchanged unless specifically requested to change them.`;

    const callRes = await fetch(`${HF_KONTEXT_HOST}/gradio_api/call/infer`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hfToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        data: [
          { path: remotePath, meta: { _type: 'gradio.FileData' } },
          prompt,
          0,
          true,
          guidance,
          steps
        ]
      }),
      signal: AbortSignal.timeout(20000)
    });
    if (!callRes.ok) return { ok: false, reason: `call_${callRes.status}` };
    const callData = await callRes.json();
    const eventId = callData?.event_id;
    if (!eventId) return { ok: false, reason: 'no_event_id' };

    const sseRes = await fetch(`${HF_KONTEXT_HOST}/gradio_api/call/infer/${eventId}`, {
      headers: { Authorization: `Bearer ${hfToken}` },
      signal: AbortSignal.timeout(95000)
    });
    if (!sseRes.ok) return { ok: false, reason: `sse_${sseRes.status}` };
    const sseText = await sseRes.text();

    if (sseText.includes('event: error')) {
      const mErr = sseText.match(/event:\s*error\s*\ndata:\s*(.+)/);
      const errMsg = mErr?.[1]?.trim() || 'space_error';
      return { ok: false, reason: errMsg };
    }

    const completeMatch = sseText.match(/event:\s*complete\s*\ndata:\s*(\[[\s\S]*?\])\s*(?:\n|$)/);
    if (!completeMatch) return { ok: false, reason: 'incomplete_sse' };

    const parsed = JSON.parse(completeMatch[1]);
    const imgInfo = parsed?.[0];
    const resultUrl = imgInfo?.url || (imgInfo?.path ? `${HF_KONTEXT_HOST}/gradio_api/file=${imgInfo.path}` : null);
    if (!resultUrl) return { ok: false, reason: 'no_result_url' };

    const dlRes = await fetch(resultUrl, {
      headers: { Authorization: `Bearer ${hfToken}` },
      signal: AbortSignal.timeout(30000)
    });
    if (!dlRes.ok) return { ok: false, reason: `dl_${dlRes.status}` };
    const rawOut = Buffer.from(await dlRes.arrayBuffer());
    const jpegOut = await sharp(rawOut).jpeg({ quality: 94, mozjpeg: true }).toBuffer();

    return { ok: true, buffer: jpegOut, model: 'FLUX.1-Kontext-Dev' };
  } catch (e) {
    return { ok: false, reason: e?.message || 'exception' };
  }
}

async function editImageWithGemini(media, editInstruction) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.length < 15) return { ok: false, reason: 'no_key' };

  const mime = String(media.mime || 'image/jpeg').split(';')[0].trim().toLowerCase();
  const safeMime = mime.startsWith('image/') ? mime : 'image/jpeg';
  const base64 = media.buffer.toString('base64');

  const models = [
    'gemini-2.5-flash-image',
    'gemini-3.1-flash-image',
    'gemini-3.1-flash-lite-image'
  ];

  let quotaExceeded = false;
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [
              {
                text:
                  `Edit this exact photo according to the user instruction below. ` +
                  `CRITICAL: Keep the EXACT same people, faces, expressions, clothes, poses, and framing identical to the original photo. ` +
                  `Only modify what was requested: ${editInstruction}`
              },
              { inline_data: { mime_type: safeMime, data: base64 } }
            ]
          }],
          generationConfig: { responseModalities: ['IMAGE', 'TEXT'] }
        }),
        signal: AbortSignal.timeout(45000)
      });

      if (res.status === 429) {
        quotaExceeded = true;
        continue;
      }
      if (!res.ok) continue;

      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const imgPart = parts.find(p => p?.inlineData?.data);
      if (imgPart?.inlineData?.data) {
        return {
          ok: true,
          buffer: Buffer.from(imgPart.inlineData.data, 'base64'),
          model
        };
      }
    } catch {}
  }
  return { ok: false, reason: quotaExceeded ? 'quota' : 'failed' };
}

function matchLocalFilterFromInstruction(text) {
  const t = String(text || '').toLowerCase();
  if (/ليل|بليل|بالليل|مساء|ظلام|مظلم|عتم|غمق|night|dark|moody/i.test(t)) return 'ليلي';
  if (/سينما|فيلم|cinematic/i.test(t)) return 'سينمائي';
  if (/ابيض.*اسود|أبيض.*أسود|اسود.*ابيض|رمادي|b&w|black.*white|gray/i.test(t)) return 'ابيض_اسود';
  if (/عتيق|كلاسيك|سيبيا|قديم|vintage|sepia|retro/i.test(t)) return 'سيبيا';
  if (/نيون|سايبر|neon|cyber/i.test(t)) return 'نيون';
  if (/ذهب|غروب|دافي|شمس|صفار|golden|warm|sunset/i.test(t)) return 'ذهبي';
  if (/بارد|ثلج|شتاء|ازرق|أزرق|cold|cool|ice/i.test(t)) return 'بارد';
  if (/فاقع|الوان|ألوان|حيوي|مشبع|vivid|hdr|saturat/i.test(t)) return 'فاقع';
  if (/عكس|سلبي|نيجاتيف|negat|invert/i.test(t)) return 'عكس';
  if (/ناعم|باستيل|حالم|هادئ|pastel|soft|dream/i.test(t)) return 'ناعم';
  if (/بلور|ضباب|مغوش|غوش|blur/i.test(t)) return 'بلور';
  if (/رسم|زيت|لوح|كرتون|oil|paint/i.test(t)) return 'رسم';
  if (/فخم|لكس|luxury/i.test(t)) return 'فخم';
  return null;
}

async function generateImageFromPrompt(englishPrompt, width = 1024, height = 1024) {
  const seed = Math.floor(Math.random() * 99999999);
  const encoded = encodeURIComponent(englishPrompt.trim());

  const models = ['flux', 'turbo'];
  for (const model of models) {
    try {
      const url = `https://image.pollinations.ai/prompt/${encoded}?model=${model}&width=${width}&height=${height}&nologo=true&seed=${seed}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(40000)
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 5000) {
          return { buffer: buf, engine: model === 'flux' ? 'Flux Ultra-HD' : 'Turbo Fast AI' };
        }
      }
    } catch {}
  }
  throw new Error('تعذر توليد الصورة المعدّلة حالياً، جرب مرة أخرى بعد ثوانٍ.');
}

async function describeImageForPrompt(userId, media, instruction) {
  const res = await queryMultimodalAI(userId, instruction, media, {
    systemOverride:
      'You are an expert AI image-to-image prompt engineer for Flux and Midjourney. ' +
      'Carefully inspect the attached image and output ONLY a single detailed English image generation prompt (no Arabic, no intro, no quotes, no markdown). ' +
      'Preserve the subject identity, pose, clothing, framing, and key visual details accurately while applying the requested transformation/edit.',
    historyOverride: [],
    saveHistory: false
  });
  if (res?.error || !res?.text) {
    throw new Error(res?.error || 'تعذر تحليل الصورة بالذكاء الاصطناعي حالياً.');
  }
  return String(res.text)
    .replace(/^(here is|prompt|image prompt|result):?\s*/i, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
}

async function applyRealisticNight(buf) {
  const meta = await sharp(buf).metadata();
  const w = meta.width || 1024;
  const h = meta.height || 1024;

  // طبقة قاعدة: خفض الإضاءة بواقعية مع الحفاظ التام على حدة الوجوه والتفاصيل
  const base = await sharp(buf)
    .gamma(1.4)
    .modulate({ brightness: 0.72, saturation: 0.80 })
    .linear(1.18, -14)
    .recomb([
      [0.78, 0.05, 0.07],
      [0.05, 0.86, 0.10],
      [0.08, 0.14, 1.18]
    ])
    .toBuffer();

  // طبقة إضاءة ليلية زرقاء متدرجة + vignette ناعم (بدون أي blur أو تغويش على الصورة)
  const skyGrad = Buffer.from(`
    <svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="nightSky" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#050b24" stop-opacity="0.72"/>
          <stop offset="40%" stop-color="#0b1a40" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="#070d1f" stop-opacity="0.20"/>
        </linearGradient>
        <radialGradient id="vig" cx="50%" cy="52%" r="68%">
          <stop offset="48%" stop-color="#000000" stop-opacity="0"/>
          <stop offset="100%" stop-color="#020510" stop-opacity="0.55"/>
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#nightSky)"/>
      <rect width="100%" height="100%" fill="url(#vig)"/>
    </svg>
  `);

  return sharp(base)
    .composite([{ input: skyGrad, blend: 'over' }])
    .sharpen({ sigma: 1.0, m1: 0.8, m2: 1.6 })
    .jpeg({ quality: 95, mozjpeg: true })
    .toBuffer();
}

async function applyRealisticCinematic(buf) {
  const meta = await sharp(buf).metadata();
  const w = meta.width || 1024;
  const h = meta.height || 1024;

  const base = await sharp(buf)
    .modulate({ brightness: 0.95, saturation: 1.16 })
    .linear(1.22, -16)
    .recomb([
      [1.06, 0.04, -0.02],
      [0.02, 1.00, 0.03],
      [-0.04, 0.06, 1.12]
    ])
    .toBuffer();

  const overlay = Buffer.from(`
    <svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="cvig" cx="50%" cy="50%" r="72%">
          <stop offset="55%" stop-color="#000000" stop-opacity="0"/>
          <stop offset="100%" stop-color="#091018" stop-opacity="0.45"/>
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#cvig)"/>
    </svg>
  `);

  return sharp(base)
    .composite([{ input: overlay, blend: 'over' }])
    .sharpen(1.15)
    .jpeg({ quality: 94, mozjpeg: true })
    .toBuffer();
}

async function applyRealisticGolden(buf) {
  const meta = await sharp(buf).metadata();
  const w = meta.width || 1024;
  const h = meta.height || 1024;

  const base = await sharp(buf)
    .modulate({ brightness: 1.03, saturation: 1.28 })
    .linear(1.1, -6)
    .recomb([
      [1.16, 0.06, 0],
      [0.04, 1.02, 0],
      [0, 0.02, 0.80]
    ])
    .toBuffer();

  const sunGrad = Buffer.from(`
    <svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="sun" cx="78%" cy="15%" r="75%">
          <stop offset="0%" stop-color="#ffb347" stop-opacity="0.34"/>
          <stop offset="55%" stop-color="#ff8c42" stop-opacity="0.10"/>
          <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#sun)"/>
    </svg>
  `);

  return sharp(base)
    .composite([{ input: sunGrad, blend: 'screen' }])
    .sharpen(0.9)
    .jpeg({ quality: 94, mozjpeg: true })
    .toBuffer();
}

async function applyRealisticNeon(buf) {
  const meta = await sharp(buf).metadata();
  const w = meta.width || 1024;
  const h = meta.height || 1024;

  const base = await sharp(buf)
    .gamma(1.2)
    .modulate({ brightness: 0.88, saturation: 1.55 })
    .linear(1.24, -16)
    .toBuffer();

  const neonGrad = Buffer.from(`
    <svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="cyber" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#00f0ff" stop-opacity="0.28"/>
          <stop offset="50%" stop-color="#7c3aed" stop-opacity="0.14"/>
          <stop offset="100%" stop-color="#ff2a9d" stop-opacity="0.28"/>
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#cyber)"/>
    </svg>
  `);

  return sharp(base)
    .composite([{ input: neonGrad, blend: 'soft-light' }])
    .sharpen(1.3)
    .jpeg({ quality: 94, mozjpeg: true })
    .toBuffer();
}

async function applyBokehPortrait(buf, sigma = 14) {
  const meta = await sharp(buf).metadata();
  const w = meta.width || 1024;
  const h = meta.height || 1024;

  const blurred = await sharp(buf).blur(sigma).toBuffer();
  // قناع دائري: المركز واضح (أبيض) والحواف مغبّشة (أسود)
  const maskSvg = Buffer.from(`
    <svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="focus" cx="50%" cy="46%" r="52%">
          <stop offset="45%" stop-color="white" stop-opacity="1"/>
          <stop offset="100%" stop-color="white" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#focus)"/>
    </svg>
  `);
  const sharpCut = await sharp(buf)
    .ensureAlpha()
    .composite([{ input: maskSvg, blend: 'dest-in' }])
    .toBuffer();

  return sharp(blurred)
    .composite([{ input: sharpCut, blend: 'over' }])
    .jpeg({ quality: 94, mozjpeg: true })
    .toBuffer();
}

async function applyPixelate(buf, level = 24) {
  const meta = await sharp(buf).metadata();
  const w = meta.width || 1024;
  const h = meta.height || 1024;
  const block = Math.max(4, Math.min(80, Number(level) || 24));
  const sw = Math.max(8, Math.round(w / block));
  const sh = Math.max(8, Math.round(h / block));
  return sharp(buf)
    .resize(sw, sh, { fit: 'fill', kernel: 'nearest' })
    .resize(w, h, { fit: 'fill', kernel: 'nearest' })
    .jpeg({ quality: 92 })
    .toBuffer();
}

async function applyGlitchRGB(buf) {
  const { data: raw, info } = await sharp(buf)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width: w, height: h, channels: ch } = info;
  const shift = Math.max(6, Math.round(w * 0.018));
  const out = Buffer.from(raw);

  for (let y = 0; y < h; y++) {
    const rowOff = y * w * ch;
    for (let x = 0; x < w; x++) {
      const dst = rowOff + x * ch;
      const rx = Math.min(w - 1, x + shift);
      const bx = Math.max(0, x - shift);
      out[dst] = raw[rowOff + rx * ch];         // R shifted
      out[dst + 2] = raw[rowOff + bx * ch + 2]; // B shifted
    }
  }

  return sharp(out, { raw: { width: w, height: h, channels: ch } })
    .modulate({ saturation: 1.25 })
    .jpeg({ quality: 92 })
    .toBuffer();
}

async function applyFilmGrain(buf) {
  const meta = await sharp(buf).metadata();
  const w = meta.width || 1024;
  const h = meta.height || 1024;
  const noise = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = Math.floor(Math.random() * 255);
    noise[i * 4] = v;
    noise[i * 4 + 1] = v;
    noise[i * 4 + 2] = v;
    noise[i * 4 + 3] = 36;
  }
  const grainLayer = await sharp(noise, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
  return sharp(buf)
    .modulate({ saturation: 0.92 })
    .linear(1.08, -6)
    .composite([{ input: grainLayer, blend: 'overlay' }])
    .jpeg({ quality: 92 })
    .toBuffer();
}

async function applyGlassBlur(buf) {
  const meta = await sharp(buf).metadata();
  const w = meta.width || 1024;
  const h = meta.height || 1024;
  const glass = await sharp(buf).blur(18).modulate({ brightness: 1.06, saturation: 1.15 }).toBuffer();
  const vig = Buffer.from(`
    <svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="rgba(255,255,255,0.12)"/>
    </svg>
  `);
  return sharp(glass).composite([{ input: vig, blend: 'over' }]).jpeg({ quality: 92 }).toBuffer();
}

const FILTERS = {
  سينمائي: {
    label: '🎬 سينمائي (Cinematic)',
    apply: applyRealisticCinematic
  },
  ابيض_اسود: {
    label: '🖤 أبيض وأسود (B&W Dramatic)',
    apply: (buf) =>
      sharp(buf)
        .grayscale()
        .normalize()
        .linear(1.25, -18)
        .sharpen(1.1)
        .jpeg({ quality: 92 })
        .toBuffer()
  },
  رمادي: {
    label: '🖤 أبيض وأسود ناعم',
    apply: (buf) =>
      sharp(buf).grayscale().modulate({ brightness: 1.03 }).jpeg({ quality: 92 }).toBuffer()
  },
  سيبيا: {
    label: '📜 كلاسيك عتيق (Sepia Vintage)',
    apply: (buf) =>
      sharp(buf)
        .grayscale()
        .tint({ r: 214, g: 175, b: 120 })
        .modulate({ brightness: 1.02 })
        .linear(1.08, -6)
        .jpeg({ quality: 92 })
        .toBuffer()
  },
  نيون: {
    label: '⚡ نيون سايبربانك (Neon Cyber)',
    apply: applyRealisticNeon
  },
  ذهبي: {
    label: '🌅 دافي ذهبي (Golden Hour)',
    apply: applyRealisticGolden
  },
  بارد: {
    label: '❄️ بارد ثلجي (Ice Cool)',
    apply: (buf) =>
      sharp(buf)
        .modulate({ brightness: 1.02, saturation: 0.92 })
        .tint({ r: 195, g: 222, b: 255 })
        .linear(1.08, -5)
        .jpeg({ quality: 92 })
        .toBuffer()
  },
  ليلي: {
    label: '🌙 ليلي واقعي (Realistic Night)',
    apply: applyRealisticNight
  },
  فاقع: {
    label: '🌈 ألوان فاقعة (Vivid HDR)',
    apply: (buf) =>
      sharp(buf)
        .normalize()
        .modulate({ brightness: 1.04, saturation: 1.6 })
        .sharpen(1.5)
        .jpeg({ quality: 92 })
        .toBuffer()
  },
  عكس: {
    label: '🔄 عكس الألوان (Negative)',
    apply: (buf) => sharp(buf).negate({ alpha: false }).jpeg({ quality: 92 }).toBuffer()
  },
  ناعم: {
    label: '🌸 باستيل ناعم (Soft Dreamy)',
    apply: (buf) =>
      sharp(buf)
        .modulate({ brightness: 1.12, saturation: 0.82 })
        .gamma(1.15)
        .blur(0.7)
        .jpeg({ quality: 92 })
        .toBuffer()
  },
  بلور: {
    label: '💧 ضبابي / تغبيش (Blur)',
    apply: (buf) => sharp(buf).blur(10).jpeg({ quality: 92 }).toBuffer()
  },
  تغبيش_خفيف: {
    label: '🌫️ تغبيش خفيف (Soft Blur)',
    apply: (buf) => sharp(buf).blur(4).jpeg({ quality: 92 }).toBuffer()
  },
  تغبيش_قوي: {
    label: '🫥 تغبيش قوي / تشويش كامل (Heavy Blur)',
    apply: (buf) => sharp(buf).blur(28).jpeg({ quality: 92 }).toBuffer()
  },
  بورتريه: {
    label: '📷 بورتريه / عزل حواف (Portrait Bokeh)',
    apply: (buf) => applyBokehPortrait(buf, 14)
  },
  زجاجي: {
    label: '🪟 زجاج مصنفر (Frosted Glass)',
    apply: applyGlassBlur
  },
  بكسل: {
    label: '🟩 بكسلة / مربعات (Pixelate Censor)',
    apply: (buf) => applyPixelate(buf, 24)
  },
  غليتش: {
    label: '📺 غليتش RGB (Glitch)',
    apply: applyGlitchRGB
  },
  تشويش: {
    label: '🎞️ تحبيب فيلمي (Film Grain / Noise)',
    apply: applyFilmGrain
  },
  رسم: {
    label: '✏️ رسم زيتي ناعم (Painterly)',
    apply: (buf) =>
      sharp(buf)
        .median(5)
        .modulate({ saturation: 1.45, brightness: 1.03 })
        .sharpen(2.2)
        .jpeg({ quality: 92 })
        .toBuffer()
  },
  فخم: {
    label: '👑 فخم غامق (Dark Luxury)',
    apply: (buf) =>
      sharp(buf)
        .modulate({ brightness: 0.88, saturation: 0.78 })
        .linear(1.28, -22)
        .sharpen(1.4)
        .jpeg({ quality: 94 })
        .toBuffer()
  }
};

const FILTER_ALIASES = {
  cinematic: 'سينمائي',
  'أبيض_وأسود': 'ابيض_اسود',
  bw: 'ابيض_اسود',
  gray: 'رمادي',
  grey: 'رمادي',
  classic: 'سيبيا',
  vintage: 'سيبيا',
  عتيق: 'سيبيا',
  كلاسيك: 'سيبيا',
  sepia: 'سيبيا',
  neon: 'نيون',
  سايبر: 'نيون',
  cyber: 'نيون',
  warm: 'ذهبي',
  دافي: 'ذهبي',
  gold: 'ذهبي',
  cold: 'بارد',
  ثلجي: 'بارد',
  ice: 'بارد',
  dark: 'ليلي',
  مظلم: 'ليلي',
  vivid: 'فاقع',
  hdr: 'فاقع',
  الوان: 'فاقع',
  negate: 'عكس',
  negative: 'عكس',
  سلبي: 'عكس',
  pastel: 'ناعم',
  باستيل: 'ناعم',
  blur: 'بلور',
  تغبيش: 'بلور',
  ضبابي: 'بلور',
  softblur: 'تغبيش_خفيف',
  heavyblur: 'تغبيش_قوي',
  bokeh: 'بورتريه',
  بوكيه: 'بورتريه',
  portrait: 'بورتريه',
  glass: 'زجاجي',
  مصنفر: 'زجاجي',
  pixel: 'بكسل',
  pixelate: 'بكسل',
  مربعات: 'بكسل',
  تشفير: 'بكسل',
  glitch: 'غليتش',
  rgb: 'غليتش',
  noise: 'تشويش',
  grain: 'تشويش',
  تحبيب: 'تشويش',
  oil: 'رسم',
  كرتوني: 'رسم',
  luxury: 'فخم',
  تعتيم: 'فخم'
};

function resolveFilterKey(raw) {
  const k = String(raw || '').trim().toLowerCase().replace(/\s+/g, '_');
  if (FILTERS[k]) return k;
  if (FILTER_ALIASES[k]) return FILTER_ALIASES[k];
  return null;
}

export default [
  // 0. قائمة قسم تعديل الصور والفلاتر
  {
    name: 'استوديو_الصور',
    aliases: ['اوامر_الصور', 'تعديل_صور', 'فلاتر_ذكية', 'photo_studio'],
    desc: 'عرض جميع أوامر قسم تعديل الصور والفلاتر بالذكاء الاصطناعي',
    usage: ['.استوديو_الصور'],
    async run({ reply }) {
      const filterNames = Object.keys(FILTERS).map(f => `\`${f}\``).join(' • ');
      return reply(
        `╭━━━〔 🎨 *استوديو تعديل الصور والفلاتر AI* 〕━━━╮\n` +
        `│\n` +
        `│ 🤖 *أوامر الذكاء الاصطناعي:*\n` +
        `│ • *.تعديل_صورة <وصف التعديل>* — تعديل الصورة بالكلام\n` +
        `│ • *.تحويل_انمي* — تحويل صورتك لرسم أنمي\n` +
        `│ • *.تحويل_كرتون* — تحويل صورتك لستايل 3D بيكسار\n` +
        `│ • *.وصف_صورة* — استخراج وصف وبرومبت AI للصورة\n` +
        `│\n` +
        `│ ✨ *تحسين وتعديل فوري (HD):*\n` +
        `│ • *.تحسين_صورة* — رفع الجودة والوضوح والإضاءة\n` +
        `│ • *.حدة* — زيادة حدة وتفاصيل الصورة\n` +
        `│ • *.مراية* — عكس الصورة أفقياً\n` +
        `│ • *.تدوير <90/180/270>* — لف الصورة\n` +
        `│\n` +
        `│ 🎭 *الفلاتر الجاهزة السريعة:*\n` +
        `│ • *.فلتر <الاسم>* — تطبيق أي فلتر فوري\n` +
        `│ • *.سينمائي* | *.ابيض_اسود* | *.سيبيا* | *.نيون* | *.بلور*\n` +
        `│ • *.بورتريه* | *.بكسل* | *.غليتش* | *.زجاجي* | *.تشويش*\n` +
        `│\n` +
        `│ 🎨 *أسماء الفلاتر المتاحة:*\n` +
        `│ ${filterNames}\n` +
        `│\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n` +
        `💡 _ابعت أي صورة أو اعمل رد عليها مع الأمر._`
      );
    }
  },

  // 1. تعديل الصورة بوصف نصي (FLUX.1-Kontext-Dev يحافظ على الوجوه والأشخاص الحقيقيين 100%)
  {
    name: 'تعديل_صورة',
    aliases: ['عدل_صورة', 'تعديل_ذكي', 'ai_edit', 'ايديت_ذكي'],
    desc: 'تعديل أي صورة بالذكاء الاصطناعي مع الحفاظ على الأشخاص والوجوه الحقيقية',
    usage: ['رد على صورة واكتب: .تعديل_صورة خلي الصورة بليل'],
    async run({ sock, jid, m, sender, text, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      const editReq = String(text || '').trim();
      if (!editReq) {
        return reply(
          '💡 اكتب التعديل اللي عايزه بعد الأمر!\n' +
          'مثال: رد على صورة واكتب:\n*.تعديل_صورة خلي الصورة بليل*'
        );
      }

      await react('🎨');
      await reply('⏳ *جاري تعديل صورتك بالذكاء الاصطناعي (حفاظ كامل على الوجوه)...* قد يستغرق 20-35 ثانية.');

      // 1) المحاولة الأولى: FLUX.1-Kontext-Dev المجاني عبر HuggingFace Token
      const enInstruction = await translateEditToEnglish(sender || jid, editReq);
      const kontextEdit = await editImageWithFluxKontext(media, enInstruction);
      if (kontextEdit.ok && kontextEdit.buffer) {
        await sock.sendMessage(jid, {
          image: kontextEdit.buffer,
          caption:
            `✨ *تم تعديل الصورة بنجاح (حفاظ كامل على الوجوه)!*\n` +
            `📝 *التعديل:* ${editReq}\n` +
            `⚡ *المحرك:* ${kontextEdit.model} (Free AI)`
        }, { quoted: m });
        await react('✅');
        return;
      }

      // 2) المحاولة الثانية: تعديل Gemini الحقيقي مباشرة بالبكسل (لو توفرت حصة)
      const aiEdit = await editImageWithGemini(media, editReq);
      if (aiEdit.ok && aiEdit.buffer) {
        await sock.sendMessage(jid, {
          image: aiEdit.buffer,
          caption:
            `✨ *تم تعديل الصورة بنجاح (حفاظ كامل على الوجوه)!*\n` +
            `📝 *التعديل:* ${editReq}\n` +
            `⚡ *المحرك:* ${aiEdit.model}`
        }, { quoted: m });
        await react('✅');
        return;
      }

      // 3) بديل فوري واقعي بـ Sharp يحافظ على نفس الأشخاص والوجوه 100% لتعديلات الإضاءة والألوان
      const localKey = matchLocalFilterFromInstruction(editReq);
      if (localKey && FILTERS[localKey]) {
        try {
          const out = await FILTERS[localKey].apply(media.buffer);
          await sock.sendMessage(jid, {
            image: out,
            caption:
              `✨ *تم تعديل إضاءة وألوان صورتك الأصلية (نفس الأشخاص 100%)!*\n` +
              `📝 *الطلب:* ${editReq}\n` +
              `🎭 *الفلتر المطبق:* ${FILTERS[localKey].label}`
          }, { quoted: m });
          await react('✅');
          return;
        } catch (e) {
          await react('❌');
          return reply(`❌ تعذر تطبيق التعديل: ${e.message}`);
        }
      }

      await react('⚠️');
      return reply(
        `⚠️ تعذر تنفيذ التعديل التوليدي حالياً (${kontextEdit.reason || 'ضغط على السيرفر'}).\n` +
        `💡 جرب مرة تانية بعد لحظات، أو استخدم الفلاتر الفورية: \`.استوديو_الصور\``
      );
    }
  },

  // 2. تحويل الصورة لأنمي بالذكاء الاصطناعي (FLUX.1-Kontext يحافظ على الملامح)
  {
    name: 'تحويل_انمي',
    aliases: ['لانمي', 'صورة_انمي', 'to_anime', 'فلتر_انمي'],
    desc: 'تحويل أي صورة إلى ستايل أنمي ياباني فاخر مع الحفاظ على ملامح الأشخاص',
    usage: ['رد على صورة واكتب: .تحويل_انمي'],
    async run({ sock, jid, m, sender, text, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);

      await react('🌸');
      await reply('⏳ *جاري تحويل الصورة إلى أنمي (مع الحفاظ على ملامحكم)...*');

      try {
        const extra = text ? ` Extra style: ${await translateEditToEnglish(sender || jid, text)}.` : '';
        const kontext = await editImageWithFluxKontext(
          media,
          `Transform this exact photo into a stunning Japanese anime illustration (Makoto Shinkai aesthetic, clean lineart, vibrant cinematic lighting, rich background). Keep every person's face identity, hair, outfit, pose, and position exact.${extra}`
        );
        if (kontext.ok && kontext.buffer) {
          await sock.sendMessage(jid, {
            image: kontext.buffer,
            caption: `🌸 *تم تحويل صورتك إلى أنمي!*\n⚡ *المحرك:* ${kontext.model}`
          }, { quoted: m });
          await react('✨');
          return;
        }

        const prompt = await describeImageForPrompt(
          sender || jid,
          media,
          `Recreate this exact image as a stunning high-budget Japanese anime illustration (Makoto Shinkai aesthetic, clean crisp lineart, vibrant cinematic lighting, expressive anime eyes, rich detailed background). Keep the subject's hair, outfit, pose, and composition.${extra}`
        );
        const { buffer, engine } = await generateImageFromPrompt(prompt);
        await sock.sendMessage(jid, {
          image: buffer,
          caption: `🌸 *تم تحويل صورتك إلى أنمي!*\n⚡ *المحرك:* Gemini Vision + ${engine}`
        }, { quoted: m });
        await react('✨');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر التحويل لأنمي: ${e.message}`);
      }
    }
  },

  // 3. تحويل الصورة لكرتون 3D بيكسار بالذكاء الاصطناعي (FLUX.1-Kontext يحافظ على الملامح)
  {
    name: 'تحويل_كرتون',
    aliases: ['لكرتون', 'بيكسار', 'to_cartoon', 'فلتر_كرتون'],
    desc: 'تحويل أي صورة إلى ستايل كرتون 3D (Pixar / Disney) مع الحفاظ على الملامح',
    usage: ['رد على صورة واكتب: .تحويل_كرتون'],
    async run({ sock, jid, m, sender, text, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);

      await react('🧸');
      await reply('⏳ *جاري تحويل الصورة إلى ستايل كرتون 3D بيكسار (مع الحفاظ على ملامحكم)...*');

      try {
        const extra = text ? ` Extra style: ${await translateEditToEnglish(sender || jid, text)}.` : '';
        const kontext = await editImageWithFluxKontext(
          media,
          `Transform this exact photo into a high-quality 3D Pixar Disney animated movie render (soft global illumination, expressive stylized features, smooth textures, vibrant lighting). Keep every person's identity, hair, outfit, pose, and position exact.${extra}`
        );
        if (kontext.ok && kontext.buffer) {
          await sock.sendMessage(jid, {
            image: kontext.buffer,
            caption: `🧸 *تم تحويل صورتك إلى ستايل 3D بيكسار!*\n⚡ *المحرك:* ${kontext.model}`
          }, { quoted: m });
          await react('✨');
          return;
        }

        const prompt = await describeImageForPrompt(
          sender || jid,
          media,
          `Recreate this exact image as a high-quality 3D Pixar / Disney animated movie render (soft global illumination, expressive stylized features, smooth textures, vibrant colorful cinematic lighting). Keep the subject's pose, hair, outfit, and framing.${extra}`
        );
        const { buffer, engine } = await generateImageFromPrompt(prompt);
        await sock.sendMessage(jid, {
          image: buffer,
          caption: `🧸 *تم تحويل صورتك إلى ستايل 3D بيكسار!*\n⚡ *المحرك:* Gemini Vision + ${engine}`
        }, { quoted: m });
        await react('✨');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر التحويل لكرتون: ${e.message}`);
      }
    }
  },

  // 4. وصف وتحليل الصورة واستخراج برومبت AI
  {
    name: 'وصف_صورة',
    aliases: ['برومبت_صورة', 'img2prompt', 'حلل_صورة'],
    desc: 'تحليل أي صورة واستخراج وصف عربي + برومبت إنجليزي جاهز لتوليد مثلها',
    usage: ['رد على صورة واكتب: .وصف_صورة'],
    async run({ jid, sender, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);

      await react('🔍');
      const res = await queryMultimodalAI(
        sender || jid,
        'حلل هذه الصورة واكتب:\n1) وصفاً دقيقاً ومختصراً بالعربية (العناصر، الإضاءة، الألوان، الجو العام).\n2) برومبت احترافي بالإنجليزية (Prompt) جاهز للنسخ لتوليد صورة مشابهة في Midjourney أو Flux.',
        media,
        { historyOverride: [], saveHistory: false }
      );
      if (res?.error) {
        await react('❌');
        return reply(res.error);
      }
      await react('✅');
      return reply(
        `╭━━━〔 🔍 *تحليل وبرومبت الصورة* 〕━━━╮\n\n${res.text}\n\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 5. تحسين جودة الصورة HD (محلي فوري بـ Sharp)
  {
    name: 'تحسين_صورة',
    aliases: ['تحسين_جودة', 'وضح_صورة', 'upscale', 'جودة_hd', 'hd_صورة'],
    desc: 'تحسين جودة ووضوح وإضاءة وألوان الصورة تلقائياً بجودة عالية',
    usage: ['رد على صورة واكتب: .تحسين_صورة'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);

      await react('✨');
      try {
        const meta = await sharp(media.buffer).metadata();
        const w = meta.width || 800;
        const h = meta.height || 800;
        const scale = Math.min(2, 2048 / Math.max(w, h));
        const targetW = Math.max(w, Math.round(w * scale));

        const out = await sharp(media.buffer)
          .resize({ width: targetW, withoutEnlargement: false, kernel: 'lanczos3' })
          .normalize()
          .modulate({ brightness: 1.03, saturation: 1.12 })
          .sharpen({ sigma: 1.1, m1: 0.9, m2: 2.0 })
          .jpeg({ quality: 95, mozjpeg: true })
          .toBuffer();

        await sock.sendMessage(jid, {
          image: out,
          caption: `✨ *تم تحسين جودة الصورة بنجاح!*\n📐 الدقة الجديدة: ${targetW}px | 🎯 وضع HD Pro`
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر تحسين الصورة: ${e.message}`);
      }
    }
  },

  // 6. أمر الفلاتر الموحد (.فلتر <اسم الفلتر>)
  {
    name: 'فلتر',
    aliases: ['فلاتر', 'فلتر_صورة', 'filter'],
    desc: 'تطبيق 14 فلتر احترافي فوري على أي صورة',
    usage: ['.فلتر', '.فلتر سينمائي', '.فلتر نيون'],
    async run({ sock, jid, m, args, getMedia, reply, react }) {
      const key = resolveFilterKey(args?.[0]);
      if (!key) {
        const list = Object.entries(FILTERS)
          .map(([k, v]) => `│ • \`.فلتر ${k}\` — ${v.label}`)
          .join('\n');
        return reply(
          `╭━━━〔 🎭 *قائمة الفلاتر الجاهزة* 〕━━━╮\n│\n${list}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n` +
          `💡 رد على أي صورة واكتب اسم الفلتر، مثال: *.فلتر سينمائي*`
        );
      }

      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);

      await react('🎭');
      try {
        const out = await FILTERS[key].apply(media.buffer);
        await sock.sendMessage(jid, {
          image: out,
          caption: `✨ *تم تطبيق الفلتر:* ${FILTERS[key].label}`
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر تطبيق الفلتر: ${e.message}`);
      }
    }
  },

  // 7–14. أوامر فلاتر وتعديل سريعة ومباشرة
  {
    name: 'سينمائي',
    aliases: ['فلتر_سينمائي'],
    desc: 'تطبيق فلتر سينمائي احترافي على الصورة',
    usage: ['رد على صورة واكتب: .سينمائي'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      await react('🎬');
      const out = await FILTERS.سينمائي.apply(media.buffer);
      await sock.sendMessage(jid, { image: out, caption: `✨ ${FILTERS.سينمائي.label}` }, { quoted: m });
    }
  },
  {
    name: 'ابيض_اسود',
    aliases: ['رمادي_صورة', 'bw'],
    desc: 'تحويل الصورة إلى أبيض وأسود درامي',
    usage: ['رد على صورة واكتب: .ابيض_اسود'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      await react('🖤');
      const out = await FILTERS.ابيض_اسود.apply(media.buffer);
      await sock.sendMessage(jid, { image: out, caption: `✨ ${FILTERS.ابيض_اسود.label}` }, { quoted: m });
    }
  },
  {
    name: 'سيبيا',
    aliases: ['عتيق', 'vintage'],
    desc: 'تطبيق فلتر كلاسيكي عتيق دافئ (Sepia)',
    usage: ['رد على صورة واكتب: .سيبيا'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      await react('📜');
      const out = await FILTERS.سيبيا.apply(media.buffer);
      await sock.sendMessage(jid, { image: out, caption: `✨ ${FILTERS.سيبيا.label}` }, { quoted: m });
    }
  },
  {
    name: 'نيون',
    aliases: ['سايبربانك_فلتر'],
    desc: 'تطبيق فلتر نيون سايبربانك بألوان متوهجة',
    usage: ['رد على صورة واكتب: .نيون'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      await react('⚡');
      const out = await FILTERS.نيون.apply(media.buffer);
      await sock.sendMessage(jid, { image: out, caption: `✨ ${FILTERS.نيون.label}` }, { quoted: m });
    }
  },
  {
    name: 'بلور',
    aliases: ['ضبابي', 'تغبيش', 'blur_img'],
    desc: 'تغبيش وضبابية (Blur) بدرجة قابلة للتحديد',
    usage: ['رد على صورة واكتب: .بلور أو .تغبيش 15'],
    async run({ sock, jid, m, args, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      const sigma = Math.max(1, Math.min(50, Number(args?.[0]) || 10));
      await react('💧');
      const out = await sharp(media.buffer).blur(sigma).jpeg({ quality: 92 }).toBuffer();
      await sock.sendMessage(jid, { image: out, caption: `💧 *تم تطبيق التغبيش بدرجة:* ${sigma}` }, { quoted: m });
    }
  },
  {
    name: 'بورتريه',
    aliases: ['بوكيه', 'عزل_حواف', 'bokeh'],
    desc: 'تغبيش الحواف والخلفية مع إبقاء وسط الصورة واضحاً (Portrait Bokeh)',
    usage: ['رد على صورة واكتب: .بورتريه أو .بورتريه 20'],
    async run({ sock, jid, m, args, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      const sigma = Math.max(4, Math.min(40, Number(args?.[0]) || 14));
      await react('📷');
      const out = await applyBokehPortrait(media.buffer, sigma);
      await sock.sendMessage(jid, { image: out, caption: `📷 *تم تطبيق فلتر البورتريه (بوكيه درجة ${sigma})!*` }, { quoted: m });
    }
  },
  {
    name: 'بكسل',
    aliases: ['مربعات', 'تشفير_صورة', 'pixelate'],
    desc: 'تغبيش الصورة بمربعات البكسل (Censor/Mosaic) بحجم قابل للتحديد',
    usage: ['رد على صورة واكتب: .بكسل أو .بكسل 35'],
    async run({ sock, jid, m, args, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      const level = Math.max(6, Math.min(80, Number(args?.[0]) || 24));
      await react('🟩');
      const out = await applyPixelate(media.buffer, level);
      await sock.sendMessage(jid, { image: out, caption: `🟩 *تم تطبيق تأثير البكسل (قوة ${level})!*` }, { quoted: m });
    }
  },
  {
    name: 'غليتش',
    aliases: ['تشويش_rgb', 'glitch'],
    desc: 'تأثير غليتش وتشويش ألوان RGB احترافي',
    usage: ['رد على صورة واكتب: .غليتش'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      await react('📺');
      const out = await applyGlitchRGB(media.buffer);
      await sock.sendMessage(jid, { image: out, caption: '📺 *تم تطبيق تأثير الغليتش (RGB Glitch)!*' }, { quoted: m });
    }
  },
  {
    name: 'زجاجي',
    aliases: ['مصنفر', 'frosted'],
    desc: 'تحويل الصورة لتأثير زجاج مصنفر ناعم',
    usage: ['رد على صورة واكتب: .زجاجي'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      await react('🪟');
      const out = await applyGlassBlur(media.buffer);
      await sock.sendMessage(jid, { image: out, caption: '🪟 *تم تطبيق فلتر الزجاج المصنفر!*' }, { quoted: m });
    }
  },
  {
    name: 'تشويش',
    aliases: ['تحبيب', 'film_grain'],
    desc: 'إضافة تأثير تحبيب فيلمي وتشويش كلاسيكي (Film Grain)',
    usage: ['رد على صورة واكتب: .تشويش'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      await react('🎞️');
      const out = await applyFilmGrain(media.buffer);
      await sock.sendMessage(jid, { image: out, caption: '🎞️ *تم تطبيق تأثير التحبيب الفيلمي (Film Grain)!*' }, { quoted: m });
    }
  },
  {
    name: 'حدة',
    aliases: ['sharpen_img', 'توضيح_صورة'],
    desc: 'زيادة حدة وتفاصيل الصورة بوضوح فائق',
    usage: ['رد على صورة واكتب: .حدة'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      await react('🔎');
      const out = await sharp(media.buffer).sharpen({ sigma: 1.8, m1: 1.2, m2: 3.0 }).jpeg({ quality: 94 }).toBuffer();
      await sock.sendMessage(jid, { image: out, caption: '🔎 *تم زيادة حدة وتفاصيل الصورة!*' }, { quoted: m });
    }
  },
  {
    name: 'مراية',
    aliases: ['عكس_افقي', 'mirror_img'],
    desc: 'عكس الصورة أفقياً (Mirror Flip)',
    usage: ['رد على صورة واكتب: .مراية'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      await react('🪞');
      const out = await sharp(media.buffer).flop().jpeg({ quality: 92 }).toBuffer();
      await sock.sendMessage(jid, { image: out, caption: '🪞 *تم عكس الصورة أفقياً!*' }, { quoted: m });
    }
  },
  {
    name: 'تدوير',
    aliases: ['لف_صورة', 'rotate_img'],
    desc: 'تدوير الصورة بزاوية 90 أو 180 أو 270 درجة',
    usage: ['رد على صورة واكتب: .تدوير 90'],
    async run({ sock, jid, m, args, getMedia, reply, react }) {
      const media = await getInputImage(getMedia);
      if (!media) return reply(NO_IMG_MSG);
      const deg = Number(args?.[0]) || 90;
      await react('🔄');
      const out = await sharp(media.buffer).rotate(deg).jpeg({ quality: 92 }).toBuffer();
      await sock.sendMessage(jid, { image: out, caption: `🔄 *تم تدوير الصورة بزاوية ${deg}°!*` }, { quoted: m });
    }
  }
];
