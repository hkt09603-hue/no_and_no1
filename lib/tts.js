import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import ffmpegStatic from 'ffmpeg-static';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import config from '../config.js';
import { db, save } from './db.js';
import { numOf } from './utils.js';

const execFileAsync = promisify(execFile);
const FFMPEG_BIN = (ffmpegStatic && fs.existsSync(ffmpegStatic))
  ? ffmpegStatic
  : ((ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path)) ? ffmpegInstaller.path : 'ffmpeg');

async function pcmToMp3OrOgg(pcmBuf, format = 'mp3') {
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const tmpIn = path.join(os.tmpdir(), `gtts_in_${id}.pcm`);
  const tmpOut = path.join(os.tmpdir(), `gtts_out_${id}.${format}`);
  try {
    fs.writeFileSync(tmpIn, pcmBuf);
    const codecArgs = format === 'ogg'
      ? ['-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on', '-ar', '24000', '-ac', '1']
      : ['-c:a', 'libmp3lame', '-b:a', '64k', '-ar', '24000', '-ac', '1'];
    await execFileAsync(FFMPEG_BIN, [
      '-y', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', tmpIn,
      ...codecArgs,
      tmpOut
    ], { timeout: 60000 });
    return fs.existsSync(tmpOut) ? fs.readFileSync(tmpOut) : null;
  } finally {
    try { fs.rmSync(tmpIn, { force: true }); } catch {}
    try { fs.rmSync(tmpOut, { force: true }); } catch {}
  }
}

export async function synthesizeGeminiTTS(text, voiceName = 'Charon', format = 'mp3') {
  const key = process.env.GEMINI_API_KEY || config.geminiApiKey;
  if (!key) return null;
  const clean = String(text || '').slice(0, 1500).trim();
  if (!clean) return null;
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${key}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `Read naturally in Egyptian Arabic:\n${clean}` }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName } }
          }
        }
      }),
      signal: AbortSignal.timeout(30000)
    });
    const j = await r.json();
    const b64 = j?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!b64) return null;
    return await pcmToMp3OrOgg(Buffer.from(b64, 'base64'), format);
  } catch {
    return null;
  }
}

export async function synthesizeGeminiPodcast(dialogueScript) {
  const key = process.env.GEMINI_API_KEY || config.geminiApiKey;
  if (!key) return null;
  const clean = String(dialogueScript || '').slice(0, 4500).trim();
  if (!clean) return null;
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${key}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `TTS the following natural Egyptian Arabic podcast conversation:\n${clean}` }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            multiSpeakerVoiceConfig: {
              speakerVoiceConfigs: [
                { speaker: 'Kareem', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } } },
                { speaker: 'Nour', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } }
              ]
            }
          }
        }
      }),
      signal: AbortSignal.timeout(90000)
    });
    const j = await r.json();
    const b64 = j?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!b64) return null;
    return await pcmToMp3OrOgg(Buffer.from(b64, 'base64'), 'ogg');
  } catch {
    return null;
  }
}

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
  // 1) Gemini 2.5 Flash Native TTS (أعلى جودة صوتية واقعية وبدون روبوت)
  const gemVoice = String(voiceName).toLowerCase().includes('salma') || String(voiceName).toLowerCase().includes('zariyah')
    ? 'Aoede'
    : 'Charon';
  const gemBuf = await synthesizeGeminiTTS(clean, gemVoice, 'mp3');
  if (gemBuf && gemBuf.length > 500) return gemBuf;

  // 2) MsEdgeTTS fallback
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
