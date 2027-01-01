#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const TARGET = path.resolve(
  __dirname,
  '..',
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'WAProto',
  'index.js'
);

const DEFAULTS_TARGET = path.resolve(
  __dirname,
  '..',
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Defaults',
  'index.js'
);

function patchDefaultsStickerPack() {
  if (!fs.existsSync(DEFAULTS_TARGET)) return;
  let def = fs.readFileSync(DEFAULTS_TARGET, 'utf8').replace(/\r\n/g, '\n');
  let changed = false;
  if (!def.includes("'sticker-pack': '/mms/sticker-pack'")) {
    def = def.replace(
      "    sticker: '/mms/image',\n",
      "    sticker: '/mms/image',\n    'sticker-pack': '/mms/sticker-pack',\n"
    );
    changed = true;
  }
  if (!def.includes("'sticker-pack': 'Sticker Pack'")) {
    def = def.replace(
      "    sticker: 'Image',\n",
      "    sticker: 'Image',\n    'sticker-pack': 'Sticker Pack',\n"
    );
    changed = true;
  }
  if (changed) {
    fs.writeFileSync(DEFAULTS_TARGET, def, 'utf8');
    console.log('[patch] Patched Baileys Defaults with sticker-pack media mapping.');
  }
}

const MESSAGE_EDITS = [
  {
    name: 'Message.prototype.audioStickerMessage',
    anchor: '        Message.prototype.associatedChildMessage = null;\n',
    insert: '        Message.prototype.audioStickerMessage = null;\n',
  },
  {
    name: 'Message.prototype._audioStickerMessage',
    anchor:
      '        Object.defineProperty(Message.prototype, "_associatedChildMessage", {\n' +
      '            get: $util.oneOfGetter($oneOfFields = ["associatedChildMessage"]),\n' +
      '            set: $util.oneOfSetter($oneOfFields)\n' +
      '        });\n',
    insert:
      '\n        Object.defineProperty(Message.prototype, "_audioStickerMessage", {\n' +
      '            get: $util.oneOfGetter($oneOfFields = ["audioStickerMessage"]),\n' +
      '            set: $util.oneOfSetter($oneOfFields)\n' +
      '        });\n',
  },
  {
    name: 'Message.encode audioStickerMessage',
    anchor:
      '            if (message.associatedChildMessage != null && Object.hasOwnProperty.call(message, "associatedChildMessage"))\n' +
      '                $root.proto.Message.FutureProofMessage.encode(message.associatedChildMessage, writer.uint32(/* id 91, wireType 2 =*/730).fork()).ldelim();\n',
    insert:
      '            if (message.audioStickerMessage != null && Object.hasOwnProperty.call(message, "audioStickerMessage"))\n' +
      '                $root.proto.Message.FutureProofMessage.encode(message.audioStickerMessage, writer.uint32(/* id 134, wireType 2 =*/1074).fork()).ldelim();\n',
  },
  {
    name: 'Message.decode audioStickerMessage',
    anchor:
      '                case 91: {\n' +
      '                        message.associatedChildMessage = $root.proto.Message.FutureProofMessage.decode(reader, reader.uint32());\n' +
      '                        break;\n' +
      '                    }\n',
    insert:
      '                case 134: {\n' +
      '                        message.audioStickerMessage = $root.proto.Message.FutureProofMessage.decode(reader, reader.uint32());\n' +
      '                        break;\n' +
      '                    }\n',
  },
  {
    name: 'Message.fromObject audioStickerMessage',
    anchor:
      '            if (object.associatedChildMessage != null) {\n' +
      '                if (typeof object.associatedChildMessage !== "object")\n' +
      '                    throw TypeError(".proto.Message.associatedChildMessage: object expected");\n' +
      '                message.associatedChildMessage = $root.proto.Message.FutureProofMessage.fromObject(object.associatedChildMessage);\n' +
      '            }\n',
    insert:
      '            if (object.audioStickerMessage != null) {\n' +
      '                if (typeof object.audioStickerMessage !== "object")\n' +
      '                    throw TypeError(".proto.Message.audioStickerMessage: object expected");\n' +
      '                message.audioStickerMessage = $root.proto.Message.FutureProofMessage.fromObject(object.audioStickerMessage);\n' +
      '            }\n',
  },
  {
    name: 'Message.toObject audioStickerMessage',
    anchor:
      '            if (message.associatedChildMessage != null && message.hasOwnProperty("associatedChildMessage")) {\n' +
      '                object.associatedChildMessage = $root.proto.Message.FutureProofMessage.toObject(message.associatedChildMessage, options);\n' +
      '                if (options.oneofs)\n' +
      '                    object._associatedChildMessage = "associatedChildMessage";\n' +
      '            }\n',
    insert:
      '            if (message.audioStickerMessage != null && message.hasOwnProperty("audioStickerMessage")) {\n' +
      '                object.audioStickerMessage = $root.proto.Message.FutureProofMessage.toObject(message.audioStickerMessage, options);\n' +
      '                if (options.oneofs)\n' +
      '                    object._audioStickerMessage = "audioStickerMessage";\n' +
      '            }\n',
  },
];

const STICKER_MESSAGE_EDITS = [
  {
    name: 'StickerMessage.prototype.audioMessage',
    anchor: '            StickerMessage.prototype.accessibilityLabel = null;\n',
    insert: '            StickerMessage.prototype.audioMessage = null;\n',
  },
  {
    name: 'StickerMessage.prototype._audioMessage',
    anchor:
      '            Object.defineProperty(StickerMessage.prototype, "_accessibilityLabel", {\n' +
      '                get: $util.oneOfGetter($oneOfFields = ["accessibilityLabel"]),\n' +
      '                set: $util.oneOfSetter($oneOfFields)\n' +
      '            });\n',
    insert:
      '\n            Object.defineProperty(StickerMessage.prototype, "_audioMessage", {\n' +
      '                get: $util.oneOfGetter($oneOfFields = ["audioMessage"]),\n' +
      '                set: $util.oneOfSetter($oneOfFields)\n' +
      '            });\n',
  },
  {
    name: 'StickerMessage.encode audioMessage',
    anchor:
      '                if (message.accessibilityLabel != null && Object.hasOwnProperty.call(message, "accessibilityLabel"))\n' +
      '                    writer.uint32(/* id 22, wireType 2 =*/178).string(message.accessibilityLabel);\n',
    insert:
      '                if (message.audioMessage != null && Object.hasOwnProperty.call(message, "audioMessage"))\n' +
      '                    $root.proto.Message.AudioMessage.encode(message.audioMessage, writer.uint32(/* id 26, wireType 2 =*/210).fork()).ldelim();\n',
  },
  {
    name: 'StickerMessage.decode audioMessage',
    anchor:
      '                    case 22: {\n' +
      '                            message.accessibilityLabel = reader.string();\n' +
      '                            break;\n' +
      '                        }\n',
    insert:
      '                    case 26: {\n' +
      '                            message.audioMessage = $root.proto.Message.AudioMessage.decode(reader, reader.uint32());\n' +
      '                            break;\n' +
      '                        }\n',
  },
  {
    name: 'StickerMessage.fromObject audioMessage',
    anchor: '                if (object.accessibilityLabel != null)\n                    message.accessibilityLabel = String(object.accessibilityLabel);\n',
    insert:
      '                if (object.audioMessage != null) {\n' +
      '                    if (typeof object.audioMessage !== "object")\n' +
      '                        throw TypeError(".proto.Message.StickerMessage.audioMessage: object expected");\n' +
      '                    message.audioMessage = $root.proto.Message.AudioMessage.fromObject(object.audioMessage);\n' +
      '                }\n',
  },
  {
    name: 'StickerMessage.toObject audioMessage',
    anchor:
      '                if (message.accessibilityLabel != null && message.hasOwnProperty("accessibilityLabel")) {\n' +
      '                    object.accessibilityLabel = message.accessibilityLabel;\n' +
      '                    if (options.oneofs)\n' +
      '                        object._accessibilityLabel = "accessibilityLabel";\n' +
      '                }\n',
    insert:
      '                if (message.audioMessage != null && message.hasOwnProperty("audioMessage")) {\n' +
      '                    object.audioMessage = $root.proto.Message.AudioMessage.toObject(message.audioMessage, options);\n' +
      '                    if (options.oneofs)\n' +
      '                        object._audioMessage = "audioMessage";\n' +
      '                }\n',
  },
];

function applyEdits(source, edits) {
  let out = source;
  for (const edit of edits) {
    const first = out.indexOf(edit.anchor);
    if (first === -1) throw new Error(`Anchor not found for "${edit.name}"`);
    const second = out.indexOf(edit.anchor, first + 1);
    if (second !== -1) throw new Error(`Anchor matched multiple times for "${edit.name}"`);
    out = out.slice(0, first + edit.anchor.length) + edit.insert + out.slice(first + edit.anchor.length);
  }
  return out;
}

function patchScopedBlock(source, startMarker, endMarker, edits) {
  const start = source.indexOf(startMarker);
  if (start === -1) throw new Error(`Block start not found: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  if (end === -1) throw new Error(`Block end not found: ${endMarker}`);
  const blockEnd = end + endMarker.length;
  const patched = applyEdits(source.slice(start, blockEnd), edits);
  return source.slice(0, start) + patched + source.slice(blockEnd);
}

function verifyRoundTrip() {
  delete require.cache[require.resolve(TARGET)];
  const { proto } = require(TARGET);
  const sample = proto.Message.fromObject({
    audioStickerMessage: {
      message: {
        stickerMessage: {
          mimetype: 'image/webp',
          isAnimated: true,
          width: 512,
          height: 512,
          audioMessage: {
            mimetype: 'audio/ogg; codecs=opus',
            seconds: 4,
          },
        },
      },
    },
  });
  const encoded = proto.Message.encode(sample).finish();
  const decoded = proto.Message.decode(encoded);
  const innerAudio = decoded.audioStickerMessage?.message?.stickerMessage?.audioMessage;
  if (!innerAudio || innerAudio.mimetype !== 'audio/ogg; codecs=opus' || innerAudio.seconds !== 4) {
    throw new Error('Protobuf round-trip verification failed');
  }
}

function ensureLinuxBinaries() {
  try {
    const ff = require('@ffmpeg-installer/ffmpeg');
    if (ff?.path && fs.existsSync(ff.path) && process.platform !== 'win32') {
      fs.chmodSync(ff.path, 0o755);
    }
  } catch {}
  try {
    const ffStatic = require('ffmpeg-static');
    if (ffStatic && fs.existsSync(ffStatic) && process.platform !== 'win32') {
      fs.chmodSync(ffStatic, 0o755);
    }
  } catch {}

  if (process.platform === 'linux') {
    const localYtdlp = path.resolve(__dirname, '..', 'yt-dlp');
    if (!fs.existsSync(localYtdlp)) {
      const { execSync } = require('child_process');
      let hasSys = false;
      try { execSync('which yt-dlp', { stdio: 'ignore' }); hasSys = true; } catch {}
      if (!hasSys) {
        console.log('[patch] Downloading yt-dlp binary for Linux...');
        fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp')
          .then(r => r.ok ? r.arrayBuffer() : null)
          .then(ab => {
            if (ab) {
              fs.writeFileSync(localYtdlp, Buffer.from(ab));
              fs.chmodSync(localYtdlp, 0o755);
              console.log('[patch] yt-dlp Linux binary installed!');
            }
          })
          .catch(() => {});
      }
    }
  }
}

function main() {
  ensureLinuxBinaries();
  patchDefaultsStickerPack();
  if (!fs.existsSync(TARGET)) {
    console.warn('[patch] Baileys WAProto not found, skipping.');
    return;
  }
  const original = fs.readFileSync(TARGET, 'utf8').replace(/\r\n/g, '\n');
  const has134 = original.includes('Message.prototype.audioStickerMessage');
  const has26 = original.includes('StickerMessage.prototype.audioMessage');
  if (has134 && has26) {
    verifyRoundTrip();
    console.log('[patch] Baileys WAProto already supports audioStickerMessage (134) + audioMessage (26).');
    return;
  }
  try {
    let content = original;
    if (!has134) content = applyEdits(content, MESSAGE_EDITS);
    if (!has26) {
      content = patchScopedBlock(
        content,
        'Message.StickerMessage = (function() {',
        'return StickerMessage;\n        })();',
        STICKER_MESSAGE_EDITS
      );
    }
    fs.writeFileSync(TARGET, content, 'utf8');
    verifyRoundTrip();
    console.log('[patch] Patched Baileys WAProto with audioStickerMessage (134) + StickerMessage.audioMessage (26). Verified!');
  } catch (e) {
    console.warn('[patch] WAProto patch skipped for this Baileys version (safe to continue):', e.message);
  }
}

async function ensureYtDlpLinux() {
  if (process.platform !== 'linux') return;
  const ytPath = path.resolve(__dirname, '..', 'yt-dlp');
  if (fs.existsSync(ytPath) && fs.statSync(ytPath).size > 1000000) return;
  try {
    console.log('[patch] Downloading yt-dlp_linux for Railway...');
    const res = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux', {
      redirect: 'follow',
      signal: AbortSignal.timeout(25000)
    });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 1000000) {
        fs.writeFileSync(ytPath, buf);
        fs.chmodSync(ytPath, 0o755);
        console.log('[patch] yt-dlp_linux installed successfully!');
      }
    }
  } catch (e) {
    console.log('[patch] yt-dlp_linux download skipped:', e.message);
  }
}

Promise.resolve().then(async () => {
  try {
    main();
    await ensureYtDlpLinux();
  } catch (err) {
    console.error('[patch] Failed:', err.message);
    process.exit(1);
  }
});
