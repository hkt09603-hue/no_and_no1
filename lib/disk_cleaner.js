// ══════════════════════════════════════════════════════════════
// 🧹 NO & NO — منظف المساحة والملفات المؤقتة التلقائي (Anti-ENOSPC)
// ══════════════════════════════════════════════════════════════

import fs from 'fs';
import os from 'os';
import path from 'path';

function safeUnlink(p) {
  try { fs.unlinkSync(p); return 1; } catch { return 0; }
}

function safeRmDir(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); return 1; } catch { return 0; }
}

function getDirSizeAndCount(dirPath, depth = 0) {
  let bytes = 0;
  let files = 0;
  try {
    for (const name of fs.readdirSync(dirPath)) {
      const full = path.join(dirPath, name);
      try {
        const st = fs.statSync(full);
        if (st.isFile()) {
          bytes += st.size;
          files++;
        } else if (st.isDirectory() && depth < 2) {
          const sub = getDirSizeAndCount(full, depth + 1);
          bytes += sub.bytes;
          files += sub.files;
        }
      } catch {}
    }
  } catch {}
  return { bytes, files };
}

function pruneSessionDir(dirPath, emergency = false, prefixStats = null) {
  if (!dirPath || !fs.existsSync(dirPath)) return 0;
  let removed = 0;
  try {
    const entries = fs.readdirSync(dirPath);
    const preKeys = [];
    const senderKeys = [];
    const sessions = [];
    const now = Date.now();
    const maxPreKeys = emergency ? 15 : 25;
    const maxSenderKeys = emergency ? 40 : 100;
    const maxSessions = emergency ? 180 : 500;

    for (const name of entries) {
      if (prefixStats) {
        const pfx = name.split('-')[0] || name;
        prefixStats[pfx] = (prefixStats[pfx] || 0) + 1;
      }
      const full = path.join(dirPath, name);
      if (name.endsWith('.tmp')) {
        try {
          const st = fs.statSync(full);
          if (now - st.mtimeMs > 15000) removed += safeUnlink(full);
        } catch {}
        continue;
      }
      if (name === 'creds.json' || name.startsWith('app-state-sync-key-')) continue;
      if (name.startsWith('pre-key-')) {
        try {
          const st = fs.statSync(full);
          preKeys.push({ full, mtime: st.mtimeMs });
        } catch {}
      } else if (name.startsWith('sender-key-') && !name.startsWith('sender-key-memory-')) {
        try {
          const st = fs.statSync(full);
          senderKeys.push({ full, mtime: st.mtimeMs });
        } catch {}
      } else if (name.startsWith('session-')) {
        try {
          const st = fs.statSync(full);
          sessions.push({ full, mtime: st.mtimeMs });
        } catch {}
      } else if (emergency) {
        // في وضع الطوارئ نحذف أي ملفات كاش أخرى (lid-mapping, device-list, tctoken, sender-key-memory, app-state-sync-version)
        removed += safeUnlink(full);
      } else {
        try {
          const st = fs.statSync(full);
          if (now - st.mtimeMs > 6 * 3600 * 1000) removed += safeUnlink(full);
        } catch {}
      }
    }

    if (preKeys.length > maxPreKeys) {
      preKeys.sort((a, b) => b.mtime - a.mtime);
      for (const old of preKeys.slice(maxPreKeys)) removed += safeUnlink(old.full);
    }
    if (senderKeys.length > maxSenderKeys) {
      senderKeys.sort((a, b) => b.mtime - a.mtime);
      for (const old of senderKeys.slice(maxSenderKeys)) removed += safeUnlink(old.full);
    }
    if (sessions.length > maxSessions) {
      sessions.sort((a, b) => b.mtime - a.mtime);
      for (const old of sessions.slice(maxSessions)) removed += safeUnlink(old.full);
    }
  } catch {}
  return removed;
}

export function cleanVolumeAndTemp() {
  let removed = 0;
  const now = Date.now();

  // 1) تنظيف ملفات os.tmpdir() المؤقتة (صوت/فيديو/صور/ملصقات أقدم من 5 دقائق)
  try {
    const tmpDir = os.tmpdir();
    for (const name of fs.readdirSync(tmpDir)) {
      if (/^(?:tg_|pod_|gtts_|ss_|yt_|dl_|sticker_|flux_|ffmpeg_)/i.test(name) ||
          /\.(?:mp3|mp4|webm|webp|pcm|ogg|wav|m4a)$/i.test(name)) {
        const full = path.join(tmpDir, name);
        try {
          const st = fs.statSync(full);
          if (st.isFile() && now - st.mtimeMs > 5 * 60 * 1000) {
            removed += safeUnlink(full);
          }
        } catch {}
      }
    }
  } catch {}

  // 2) تنظيف النسخ الاحتياطية القديمة (الاحتفاظ بأحدث نسختين فقط)
  const volBase = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.cwd();
  for (const bDir of [
    path.join(process.cwd(), 'data', 'backups'),
    path.join(process.cwd(), 'backups'),
    path.join(volBase, 'backups')
  ]) {
    try {
      if (!fs.existsSync(bDir)) continue;
      const files = fs.readdirSync(bDir)
        .map(n => ({ n, full: path.join(bDir, n), st: fs.statSync(path.join(bDir, n)) }))
        .filter(x => x.st.isFile())
        .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
      for (const old of files.slice(2)) {
        removed += safeUnlink(old.full);
      }
    } catch {}
  }

  // 3) تنظيف مفاتيح الجلسات المتراكمة (Main + SubBots) بما فيها subbot_sessions على Railway Volume
  const sessionRoots = [
    path.join(process.cwd(), 'session'),
    path.join(volBase, 'session'),
    path.join(volBase, 'subbot_sessions'),
    path.join(volBase, 'sub_sessions'),
    path.join(process.cwd(), 'subbot_sessions'),
    path.join(process.cwd(), 'sub_sessions'),
    path.join(process.cwd(), 'sessions')
  ];

  // تنظيف ملفات db.json.tmp وملفات الميديا/الأرشيف المهملة في volBase
  let emergency = false;
  try {
    const stFs = fs.statfsSync?.(volBase);
    const freeMbNow = stFs ? Math.round((stFs.bavail * stFs.bsize) / (1024 * 1024)) : 999;
    const freeInodesNow = stFs && typeof stFs.ffree === 'number' ? stFs.ffree : 999999;
    emergency = freeMbNow < 80 || freeInodesNow < 20000;
  } catch {}

  try {
    for (const name of fs.readdirSync(volBase)) {
      const full = path.join(volBase, name);
      if (name === 'db.json.tmp' || /\.(?:tmp|log|zip|tar|gz|mp4|mp3|webm|webp|pcm|ogg|wav)$/i.test(name) || name.startsWith('core.')) {
        removed += safeUnlink(full);
      }
    }
  } catch {}

  const prefixStats = {};
  let subDirCount = 0;
  for (const root of sessionRoots) {
    try {
      if (!fs.existsSync(root)) continue;
      const st = fs.statSync(root);
      if (!st.isDirectory()) continue;
      if (path.basename(root) === 'session') {
        removed += pruneSessionDir(root, emergency, prefixStats);
      } else {
        for (const sub of fs.readdirSync(root)) {
          const subPath = path.join(root, sub);
          try {
            if (!fs.statSync(subPath).isDirectory()) continue;
            subDirCount++;
            const credsPath = path.join(subPath, 'creds.json');
            if (!fs.existsSync(credsPath)) {
              const subSt = fs.statSync(subPath);
              if (emergency || now - subSt.mtimeMs > 24 * 60 * 60 * 1000) {
                removed += safeRmDir(subPath);
                continue;
              }
            }
            removed += pruneSessionDir(subPath, emergency, prefixStats);
          } catch {}
        }
      }
    } catch {}
  }

  try {
    const st = fs.statfsSync?.(volBase);
    const freeMb = st ? Math.round((st.bavail * st.bsize) / (1024 * 1024)) : '?';
    const freeInodes = st && typeof st.ffree === 'number' ? st.ffree : '?';
    let topTxt = '';
    if ((typeof freeMb === 'number' && freeMb < 60) || (typeof freeInodes === 'number' && freeInodes < 15000)) {
      const topPfx = Object.entries(prefixStats).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k}:${v}`).join(', ');
      topTxt = ` | مجلدات:${subDirCount} | أنواع:[${topPfx}]`;
    }
    if (removed > 0 || (typeof freeMb === 'number' && freeMb < 100) || (typeof freeInodes === 'number' && freeInodes < 20000)) {
      console.log(`🧹 [منظف القرص] تم تحرير ${removed} ملف | المتاح: ${freeMb} MB | inodes: ${freeInodes}${topTxt}`);
    }
  } catch {
    if (removed > 0) console.log(`🧹 [منظف القرص] تم تحرير ${removed} ملف زائد بنجاح لمنع ENOSPC.`);
  }
  return removed;
}

export function startDiskCleanerLoop() {
  cleanVolumeAndTemp();
  if (!global.__diskCleanerInterval) {
    global.__diskCleanerInterval = setInterval(() => {
      try { cleanVolumeAndTemp(); } catch {}
    }, 10 * 60 * 1000);
  }
}
