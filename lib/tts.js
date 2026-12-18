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
  const tts = new MsEdgeTTS();
  await tts.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(String(text || '').slice(0, 1200));
  const chunks = [];
  for await (const c of audioStream) chunks.push(c);
  return Buffer.concat(chunks);
}
