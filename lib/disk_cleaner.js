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

function pruneSessionDir(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return 0;
  let removed = 0;
  try {
    const entries = fs.readdirSync(dirPath);
    const preKeys = [];
    const now = Date.now();
    const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

    for (const name of entries) {
      if (!name.endsWith('.json')) continue;
      const full = path.join(dirPath, name);
      if (name.startsWith('pre-key-')) {
        try {
          const st = fs.statSync(full);
          preKeys.push({ full, mtime: st.mtimeMs });
        } catch {}
      } else if (name.startsWith('sender-key-')) {
        // مفاتيح الجروبات القديمة جداً (> 7 أيام) يتم تجديدها تلقائياً عند الحاجة
        try {
          const st = fs.statSync(full);
          if (now - st.mtimeMs > SEVEN_DAYS) removed += safeUnlink(full);
        } catch {}
      }
    }

    // الإبقاء على أحدث 35 pre-key فقط لكل بوت لتوفير المساحة والـ inodes
    if (preKeys.length > 35) {
      preKeys.sort((a, b) => b.mtime - a.mtime);
      for (const old of preKeys.slice(35)) {
        removed += safeUnlink(old.full);
      }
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

  // 3) تنظيف مفاتيح الجلسات المتراكمة (Main + SubBots)
  const sessionRoots = [
    path.join(process.cwd(), 'session'),
    path.join(volBase, 'session'),
    path.join(volBase, 'sub_sessions'),
    path.join(process.cwd(), 'sub_sessions'),
    path.join(process.cwd(), 'sessions')
  ];

  for (const root of sessionRoots) {
    try {
      if (!fs.existsSync(root)) continue;
      const st = fs.statSync(root);
      if (!st.isDirectory()) continue;
      if (path.basename(root) === 'session') {
        removed += pruneSessionDir(root);
      } else {
        for (const sub of fs.readdirSync(root)) {
          const subPath = path.join(root, sub);
          try {
            if (!fs.statSync(subPath).isDirectory()) continue;
            const credsPath = path.join(subPath, 'creds.json');
            if (!fs.existsSync(credsPath)) {
              const subSt = fs.statSync(subPath);
              if (now - subSt.mtimeMs > 24 * 60 * 60 * 1000) {
                removed += safeRmDir(subPath);
                continue;
              }
            }
            removed += pruneSessionDir(subPath);
          } catch {}
        }
      }
    } catch {}
  }

  if (removed > 0) {
    console.log(`🧹 [منظف القرص] تم تحرير ${removed} ملف زائد بنجاح لمنع ENOSPC.`);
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
