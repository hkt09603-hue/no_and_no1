import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { db, save } from './db.js';
import { numOf } from './utils.js';

export const VOICES = {
  شاكر: 'ar-EG-ShakirNeural',
  shakir: 'ar-EG-ShakirNeural',
  سلمى: 'ar-EG-SalmaNeural',
  سلمي: 'ar-EG-SalmaNeural',
  salma: 'ar-EG-SalmaNeural',
  حامد: 'ar-SA-HamedNeural',
  زارية: 'ar-SA-ZariyahNeural',
};

export function getUserVoice(jid) {
  const k = numOf(jid);
  const v = db.users?.[k]?.ttsVoice;
  return VOICES[v] || v || 'ar-EG-ShakirNeural';
}

export function setUserVoice(jid, voiceKey) {
  const k = numOf(jid);
  db.users[k] ??= {};
  const mapped = VOICES[String(voiceKey || '').toLowerCase().trim()];
  if (!mapped) return null;
  db.users[k].ttsVoice = mapped;
  save();
  return mapped;
}

export async function synthesizeEdgeTTS(text, voiceName = 'ar-EG-ShakirNeural') {
  const clean = String(text || '').slice(0, 1200).trim();
  if (!clean) return null;
  try {
    const tts = new MsEdgeTTS();
    await tts.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(clean);
    const chunks = [];
    for await (const c of audioStream) chunks.push(c);
    const buf = Buffer.concat(chunks);
    if (buf.length > 500) return buf;
  } catch {}
  // Google TTS fallback
  const parts = clean.match(/.{1,180}(\s|$)/g) || [clean.slice(0, 180)];
  const bufs = [];
  for (const part of parts.slice(0, 6)) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=ar&client=tw-ob&q=${encodeURIComponent(part.trim())}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) }).catch(() => null);
    if (res?.ok) bufs.push(Buffer.from(await res.arrayBuffer()));
  }
  return bufs.length ? Buffer.concat(bufs) : null;
}
