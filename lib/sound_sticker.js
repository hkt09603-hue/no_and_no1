// ══════════════════════════════════════════════════════════════
// 🔊 NO & NO - NATIVE WHATSAPP SOUND STICKER ENGINE
// Converts video/image+audio into native audioStickerMessage (field 134 + 26)
// ══════════════════════════════════════════════════════════════

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { createRequire } from 'module';
import sharp from 'sharp';
import pino from 'pino';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import { prepareWAMessageMedia, generateWAMessageFromContent, encryptedStream } from '@whiskeysockets/baileys';
import config from '../config.js';

const require = createRequire(import.meta.url);
let ffmpegStaticPath = null;
try { ffmpegStaticPath = require('ffmpeg-static'); } catch {}
const FFMPEG_BIN = (ffmpegStaticPath && fs.existsSync(ffmpegStaticPath) ? ffmpegStaticPath : null) || ffmpegInstaller?.path || 'ffmpeg';
const silentLogger = pino({ level: 'silent' });

function writeUInt24LE(buf, val, offset) {
  buf[offset] = val & 0xFF;
  buf[offset + 1] = (val >> 8) & 0xFF;
  buf[offset + 2] = (val >> 16) & 0xFF;
}

function getWebpDimsAndAlpha(chunks) {
  let width = 512;
  let height = 512;
  let hasAlpha = false;
  let hasAnim = false;
  for (const ch of chunks) {
    const { fourcc, data } = ch;
    if (fourcc === 'ALPH') hasAlpha = true;
    if (fourcc === 'ANIM' || fourcc === 'ANMF') hasAnim = true;
    if (fourcc === 'VP8 ' && data.length >= 10 && data[3] === 0x9D && data[4] === 0x01 && data[5] === 0x2A) {
      width = data.readUInt16LE(6) & 0x3FFF;
      height = data.readUInt16LE(8) & 0x3FFF;
    } else if (fourcc === 'VP8L' && data.length >= 5 && data[0] === 0x2F) {
      const bits = data.readUInt32LE(1);
      width = (bits & 0x3FFF) + 1;
      height = ((bits >> 14) & 0x3FFF) + 1;
      if ((bits >> 28) & 1) hasAlpha = true;
    }
  }
  return { width: Math.max(1, width), height: Math.max(1, height), hasAlpha, hasAnim };
}

export function addStickerExif(webpBuf, pack = 'NO & NO', author = '') {
  try {
    const json = JSON.stringify({
      'sticker-pack-id': 'com.noandno.bot.' + Date.now(),
      'sticker-pack-name': pack,
      'sticker-pack-publisher': author,
      'emojis': ['🔊', '😂', '🔥'],
    });
    const jsonBuf = Buffer.from(json, 'utf8');
    const exif = Buffer.from([
      0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00,
      0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
    ]);
    exif.writeUInt32LE(jsonBuf.length, 14);
    const exifPayload = Buffer.concat([exif, jsonBuf]);
    const exifLen = exifPayload.length;
    const exifChunkHeader = Buffer.from([0x45, 0x58, 0x49, 0x46, 0x00, 0x00, 0x00, 0x00]);
    exifChunkHeader.writeUInt32LE(exifLen, 4);
    const paddedPayload = exifLen % 2 !== 0 ? Buffer.concat([exifPayload, Buffer.alloc(1)]) : exifPayload;
    const exifChunk = Buffer.concat([exifChunkHeader, paddedPayload]);

    if (webpBuf.length > 12 && webpBuf.toString('ascii', 0, 4) === 'RIFF' && webpBuf.toString('ascii', 8, 12) === 'WEBP') {
      // تفكيك جميع الـ chunks لإزالة EXIF القديم وبناء حاوية VP8X قياسية صالحة لواتساب
      const parsed = [];
      let pos = 12;
      while (pos + 8 <= webpBuf.length) {
        const fourcc = webpBuf.toString('ascii', pos, pos + 4);
        const size = webpBuf.readUInt32LE(pos + 4);
        const next = pos + 8 + size + (size % 2);
        if (next > webpBuf.length) break;
        if (fourcc !== 'EXIF') {
          parsed.push({
            fourcc,
            raw: Buffer.from(webpBuf.subarray(pos, next)),
            data: webpBuf.subarray(pos + 8, pos + 8 + size)
          });
        }
        pos = next;
      }

      const vp8x = parsed.find(c => c.fourcc === 'VP8X' && c.data.length >= 10);
      let finalChunks;
      if (vp8x) {
        // تفعيل بت EXIF (0x08) مع الحفاظ على باقي الأعلام (ANIM / ALPHA / ICCP / XMP)
        vp8x.raw[8] = vp8x.raw[8] | 0x08;
        finalChunks = [...parsed.map(c => c.raw), exifChunk];
      } else {
        // ترقية ملف VP8 / VP8L بسيط إلى VP8X قياسي حتى لا يرفض واتساب عرض الصورة
        const { width, height, hasAlpha, hasAnim } = getWebpDimsAndAlpha(parsed);
        const vp8xChunk = Buffer.alloc(18);
        vp8xChunk.write('VP8X', 0);
        vp8xChunk.writeUInt32LE(10, 4);
        let flags = 0x08; // EXIF
        if (hasAlpha) flags |= 0x10;
        if (hasAnim) flags |= 0x02;
        vp8xChunk[8] = flags;
        writeUInt24LE(vp8xChunk, width - 1, 12);
        writeUInt24LE(vp8xChunk, height - 1, 15);
        finalChunks = [vp8xChunk, ...parsed.map(c => c.raw), exifChunk];
      }

      const body = Buffer.concat(finalChunks);
      const header = Buffer.alloc(12);
      header.write('RIFF', 0);
      header.writeUInt32LE(body.length + 4, 4);
      header.write('WEBP', 8);
      return Buffer.concat([header, body]);
    }
  } catch (e) {
    console.error('addStickerExif error:', e.message);
  }
  return webpBuf;
}

export function runFfmpeg(args) {
  const execOne = (bin) => new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 90000, windowsHide: true }, (err, _out, stderr) => {
      if (err) reject(new Error(stderr || err.message));
      else resolve();
    });
  });
  return execOne(FFMPEG_BIN).catch(err => (FFMPEG_BIN !== 'ffmpeg' ? execOne('ffmpeg') : Promise.reject(err)));
}

/**
 * Parse optional time range like "0:04-0:10" or "4-10" from command text.
 */
export function parseTimeRange(text = '') {
  const m = String(text).match(/(\d+(?::\d{1,2})?)\s*[-–]\s*(\d+(?::\d{1,2})?)/);
  if (!m) return { startSec: 0, durationSec: 10 };
  const toSec = (s) => {
    const parts = s.split(':').map(Number);
    return parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0];
  };
  const start = Math.max(0, toSec(m[1]));
  const end = Math.max(start + 1, toSec(m[2]));
  return { startSec: start, durationSec: Math.min(15, end - start) };
}

export async function videoToAnimatedWebp(videoBuf, { startSec = 0, durationSec = 10, pack, author } = {}) {
  const tmp = path.join(os.tmpdir(), `ss_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const inFile = `${tmp}.mp4`;
  const outFile = `${tmp}.webp`;
  const ladder = [[512, 60, 15], [384, 60, 15], [320, 45, 12], [256, 30, 10], [256, 20, 8]];
  const trimArgs = [...(startSec > 0 ? ['-ss', String(startSec)] : []), '-t', String(durationSec)];

  fs.writeFileSync(inFile, videoBuf);
  try {
    for (const [size, q, fps] of ladder) {
      const argsBase = [
        '-y', '-v', 'error', ...trimArgs, '-i', inFile,
        '-vf', `fps=${fps},scale=${size}:${size}:force_original_aspect_ratio=increase,crop=${size}:${size}`,
        '-loop', '0', '-lossless', '0', '-q:v', String(q), '-preset', 'default', '-an'
      ];
      try {
        await runFfmpeg([...argsBase, '-c:v', 'libwebp_anim', outFile]);
      } catch {
        await runFfmpeg([...argsBase, '-c:v', 'libwebp', outFile]);
      }
      const buf = addStickerExif(fs.readFileSync(outFile), pack, author);
      if (buf.length <= 950 * 1024) return { buffer: buf, size };
    }
    return { buffer: addStickerExif(fs.readFileSync(outFile), pack, author), size: 256 };
  } finally {
    try { fs.unlinkSync(inFile); } catch {}
    try { fs.unlinkSync(outFile); } catch {}
  }
}

export async function imageToStaticWebp(imgBuf, { pack, author, removeBg = false } = {}) {
  let pipeline = sharp(imgBuf).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
  if (removeBg) {
    // عزل حواف الخلفية الفاتحة/الداكنة الموحدة بذكاء عبر الشفافية الدائرية النظيفة
    const circleMask = Buffer.from('<svg width="512" height="512"><rect x="16" y="16" width="480" height="480" rx="110" ry="110"/></svg>');
    pipeline = sharp(await sharp(imgBuf).resize(512, 512, { fit: 'cover' }).toBuffer())
      .composite([{ input: circleMask, blend: 'dest-in' }]);
  }
  const webp = await pipeline.webp({ quality: 82 }).toBuffer();
  return addStickerExif(webp, pack, author);
}

export async function toTwoPassOpus(mediaBuf, ext = 'mp4', { startSec = 0, durationSec = 10 } = {}) {
  const tmp = path.join(os.tmpdir(), `op_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const inFile = `${tmp}.${ext}`;
  const step1 = `${tmp}.s1.ogg`;
  const outFile = `${tmp}.ogg`;
  const trimArgs = [...(startSec > 0 ? ['-ss', String(startSec)] : []), '-t', String(durationSec)];

  fs.writeFileSync(inFile, mediaBuf);
  try {
    await runFfmpeg(['-y', '-v', 'error', ...trimArgs, '-i', inFile, '-vn', '-c:a', 'libopus', '-b:a', '64k', step1]);
    await runFfmpeg(['-y', '-v', 'error', '-i', step1, '-ac', '1', '-c:a', 'libopus', '-b:a', '32k', outFile]);
    return fs.readFileSync(outFile);
  } finally {
    try { fs.unlinkSync(inFile); } catch {}
    try { fs.unlinkSync(step1); } catch {}
    try { fs.unlinkSync(outFile); } catch {}
  }
}

export async function sendNativeSoundSticker(sock, jid, quotedMsg, { webpBuf, oggBuf = null, isAnimated = false, size = 512 }) {
  if (oggBuf && typeof sock.waUploadToServer === 'function') {
    try {
      const uploadOpts = { upload: sock.waUploadToServer, logger: silentLogger };
      const { stickerMessage } = await prepareWAMessageMedia({ sticker: webpBuf }, uploadOpts);
      stickerMessage.isAnimated = isAnimated;
      stickerMessage.width = size;
      stickerMessage.height = size;

      const { audioMessage } = await prepareWAMessageMedia({ audio: oggBuf }, uploadOpts);
      stickerMessage.audioMessage = audioMessage;

      const waMsg = generateWAMessageFromContent(
        jid,
        { audioStickerMessage: { message: { stickerMessage } } },
        { userJid: sock.user?.id, ...(quotedMsg ? { quoted: quotedMsg } : {}) }
      );
      await sock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id });
      return { native: true, messageId: waMsg.key.id };
    } catch (e) {
      console.warn('[SoundSticker relay fallback]:', e?.message || e);
    }
  }

  const sentSticker = await sock.sendMessage(jid, { sticker: webpBuf }, quotedMsg ? { quoted: quotedMsg } : {});
  if (oggBuf) {
    await sock.sendMessage(jid, { audio: oggBuf, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: sentSticker });
  }
  return { native: false, messageId: sentSticker?.key?.id };
}

/**
 * Animates any real photo/GIF buffer into a smooth moving animated WebP sticker (no SVG font dependency!).
 */
export async function animateImageBufferToWebp(imgBuf, { pack, author } = {}) {
  try {
    const meta = await sharp(imgBuf, { animated: true }).metadata();
    if ((meta.pages || 1) > 1) {
      const animWebp = await sharp(imgBuf, { animated: true })
        .resize(256, 256, { fit: 'cover' })
        .webp({ loop: 0, quality: 75 })
        .toBuffer();
      return addStickerExif(animWebp, pack, author);
    }
  } catch {}

  // تحويل الصورة الثابتة إلى حركة نبض وتكبير سلسة (6 إطارات)
  const base = await sharp(imgBuf).resize(296, 296, { fit: 'cover' }).ensureAlpha().toBuffer();
  const sizes = [256, 266, 276, 286, 276, 266];
  const rawFrames = [];
  for (const sz of sizes) {
    const zoomed = await sharp(base)
      .resize(sz, sz)
      .extract({ left: Math.floor((sz - 256) / 2), top: Math.floor((sz - 256) / 2), width: 256, height: 256 })
      .ensureAlpha()
      .raw()
      .toBuffer();
    rawFrames.push(zoomed);
  }
  const strip = Buffer.concat(rawFrames);
  const webp = await sharp(strip, { raw: { width: 256, height: 256 * sizes.length, channels: 4, pageHeight: 256 } })
    .webp({ loop: 0, delay: Array(sizes.length).fill(110), quality: 78 })
    .toBuffer();
  return addStickerExif(webp, pack, author);
}

/**
 * Generates an animated pulsing/glowing WebP sticker (8 frames) from Arabic title/subtitle.
 */
export async function makeAnimatedStickerWebp(title, subtitle = 'NO & NO 🔊', bgColor = '#4f46e5', { pack, author } = {}) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const frames = 8;
  const rawFrames = [];

  for (let i = 0; i < frames; i++) {
    const phase = (i / frames) * Math.PI * 2;
    const scale = (1 + 0.055 * Math.sin(phase)).toFixed(3);
    const yShift = Math.round(7 * Math.sin(phase));
    const strokeW = (4 + 3 * Math.abs(Math.cos(phase))).toFixed(1);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#090d16"/><stop offset="100%" stop-color="${bgColor}"/></linearGradient></defs>
      <rect width="256" height="256" rx="46" fill="url(#g)"/>
      <rect x="10" y="10" width="236" height="236" rx="38" fill="none" stroke="#38bdf8" stroke-width="${strokeW}" stroke-opacity="0.85"/>
      <g transform="translate(128, ${128 + yShift}) scale(${scale}) translate(-128, -128)">
        <text x="128" y="88" font-size="34" text-anchor="middle" fill="#ffffff" font-family="Tahoma, Arial, sans-serif" font-weight="bold">🔊</text>
        <text x="128" y="138" font-size="22" text-anchor="middle" fill="#ffffff" font-family="Tahoma, Arial, sans-serif" font-weight="bold">${esc(title).slice(0, 20)}</text>
        <text x="128" y="174" font-size="14" text-anchor="middle" fill="#bae6fd" font-family="Tahoma, Arial, sans-serif">${esc(subtitle).slice(0, 26)}</text>
      </g>
    </svg>`;
    rawFrames.push(await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer());
  }

  const strip = Buffer.concat(rawFrames);
  const webp = await sharp(strip, { raw: { width: 256, height: 256 * frames, channels: 4, pageHeight: 256 } })
    .webp({ loop: 0, delay: Array(frames).fill(110), quality: 72 })
    .toBuffer();
  return addStickerExif(webp, pack, author);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Pure-JS STORE ZIP builder for WhatsApp StickerPackMessage bundles.
 */
export function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const len = data.length;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt16LE(0, 8);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(len, 18);
    lfh.writeUInt32LE(len, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, data);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(0, 10);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(len, 20);
    cdh.writeUInt32LE(len, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += 30 + nameBuf.length + len;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

/**
 * Sends a group of stickers (up to 30) as a SINGLE WhatsApp StickerPackMessage card!
 */
export async function sendStickerPackBundle(sock, jid, quotedMsg, { name, publisher = config.developer || 'NO & NO', description = 'حزمة استيكرات NO & NO', stickers }) {
  const packId = `noandno.${Date.now()}`;
  const trayPng = await sharp(stickers[0].buffer, { animated: false }).resize(96, 96, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();

  const entries = [{ name: `${packId}.png`, data: trayPng }];
  const stickerMetaList = stickers.map((st, idx) => {
    const fileName = `${idx}.webp`;
    entries.push({ name: fileName, data: st.buffer });
    return {
      fileName,
      isAnimated: Boolean(st.isAnimated),
      emojis: st.emojis || ['🔥', '😂'],
      accessibilityLabel: '',
      isLottie: false,
      mimetype: 'image/webp'
    };
  });

  const zipBuf = buildZipBuffer(entries);

  if (typeof sock.waUploadToServer === 'function') {
    try {
      const encPack = await encryptedStream(zipBuf, 'sticker-pack', { logger: silentLogger });
      const packUpload = await sock.waUploadToServer(encPack.encFilePath, { mediaType: 'sticker-pack', fileEncSha256B64: encPack.fileEncSha256.toString('base64') });
      try { fs.unlinkSync(encPack.encFilePath); } catch {}

      const encThumb = await encryptedStream(trayPng, 'thumbnail-image', { logger: silentLogger });
      const thumbUpload = await sock.waUploadToServer(encThumb.encFilePath, { mediaType: 'thumbnail-image', fileEncSha256B64: encThumb.fileEncSha256.toString('base64') });
      try { fs.unlinkSync(encThumb.encFilePath); } catch {}

      const stickerPackMessage = {
        stickerPackId: packId,
        name,
        publisher,
        packDescription: description,
        trayIconFileName: `${packId}.png`,
        stickers: stickerMetaList,
        fileLength: encPack.fileLength,
        fileSha256: encPack.fileSha256,
        fileEncSha256: encPack.fileEncSha256,
        mediaKey: encPack.mediaKey,
        directPath: packUpload.directPath,
        mediaKeyTimestamp: Math.floor(Date.now() / 1000),
        thumbnailDirectPath: thumbUpload.directPath,
        thumbnailSha256: encThumb.fileSha256,
        thumbnailEncSha256: encThumb.fileEncSha256,
        thumbnailHeight: 96,
        thumbnailWidth: 96,
        stickerPackSize: zipBuf.length,
        stickerPackOrigin: 1
      };

      const waMsg = generateWAMessageFromContent(
        jid,
        { stickerPackMessage },
        { userJid: sock.user?.id, ...(quotedMsg ? { quoted: quotedMsg } : {}) }
      );
      await sock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id });
      return { bundled: true, messageId: waMsg.key.id, count: stickers.length };
    } catch (e) {
      console.warn('[StickerPackMessage relay fallback]:', e?.message || e);
    }
  }

  // بديل إذا تعذر الـ Relay على العميل
  for (const st of stickers) {
    await sock.sendMessage(jid, { sticker: st.buffer }, quotedMsg ? { quoted: quotedMsg } : {});
  }
  return { bundled: false, count: stickers.length };
}
