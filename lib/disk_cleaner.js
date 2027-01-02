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

function pruneSessionDir(dirPath, emergency = false) {
  if (!dirPath || !fs.existsSync(dirPath)) return 0;
  let removed = 0;
  try {
    const entries = fs.readdirSync(dirPath);
    const preKeys = [];
    const senderKeys = [];
    const staleOther = [];
    const now = Date.now();
    const senderMaxAge = emergency ? 2 * 3600 * 1000 : 2 * 24 * 3600 * 1000;
    const otherMaxAge = emergency ? 0 : 6 * 3600 * 1000;
    const sessionMaxAge = emergency ? 2 * 3600 * 1000 : 24 * 3600 * 1000;
    const maxPreKeys = emergency ? 10 : 20;
    const maxSenderKeys = emergency ? 30 : 80;

    for (const name of entries) {
      const full = path.join(dirPath, name);
      if (name.endsWith('.tmp')) {
        removed += safeUnlink(full);
        continue;
      }
      if (!name.endsWith('.json') || name === 'creds.json' || name.startsWith('app-state-sync-key-')) continue;
      if (name.startsWith('pre-key-')) {
        try {
          const st = fs.statSync(full);
          preKeys.push({ full, mtime: st.mtimeMs });
        } catch {}
      } else if (name.startsWith('sender-key-')) {
        try {
          const st = fs.statSync(full);
          if (now - st.mtimeMs > senderMaxAge) removed += safeUnlink(full);
          else senderKeys.push({ full, mtime: st.mtimeMs });
        } catch {}
      } else if (
        name.startsWith('lid-mapping-') ||
        name.startsWith('device-list-') ||
        name.startsWith('tctoken-')
      ) {
        if (otherMaxAge === 0) {
          removed += safeUnlink(full);
        } else {
          try {
            const st = fs.statSync(full);
            if (now - st.mtimeMs > otherMaxAge) staleOther.push({ full, mtime: st.mtimeMs });
          } catch {}
        }
      } else if (name.startsWith('session-')) {
        try {
          const st = fs.statSync(full);
          if (now - st.mtimeMs > sessionMaxAge) staleOther.push({ full, mtime: st.mtimeMs });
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
    if (staleOther.length > 0) {
      staleOther.sort((a, b) => a.mtime - b.mtime);
      const cap = emergency ? staleOther.length : 1500;
      for (const old of staleOther.slice(0, cap)) removed += safeUnlink(old.full);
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

  for (const root of sessionRoots) {
    try {
      if (!fs.existsSync(root)) continue;
      const st = fs.statSync(root);
      if (!st.isDirectory()) continue;
      if (path.basename(root) === 'session') {
        removed += pruneSessionDir(root, emergency);
      } else {
        for (const sub of fs.readdirSync(root)) {
          const subPath = path.join(root, sub);
          try {
            if (!fs.statSync(subPath).isDirectory()) continue;
            const credsPath = path.join(subPath, 'creds.json');
            if (!fs.existsSync(credsPath)) {
              const subSt = fs.statSync(subPath);
              if (emergency || now - subSt.mtimeMs > 24 * 60 * 60 * 1000) {
                removed += safeRmDir(subPath);
                continue;
              }
            }
            removed += pruneSessionDir(subPath, emergency);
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
      const top = fs.readdirSync(volBase).map(n => {
        const p = path.join(volBase, n);
        const s = fs.statSync(p);
        if (s.isFile()) return { n, mb: +(s.size / (1024 * 1024)).toFixed(1), files: 1 };
        const d = getDirSizeAndCount(p, 0);
        return { n: n + '/', mb: +(d.bytes / (1024 * 1024)).toFixed(1), files: d.files };
      }).sort((a, b) => b.files - a.files).slice(0, 5);
      topTxt = ' | أكبر مجلدات: ' + top.map(x => `${x.n}=${x.mb}MB(${x.files})`).join(', ');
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
