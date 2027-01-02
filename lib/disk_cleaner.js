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
    const senderKeys = [];
    const staleOther = [];
    const now = Date.now();
    const TWO_DAYS = 2 * 24 * 60 * 60 * 1000;
    const THREE_DAYS = 3 * 24 * 60 * 60 * 1000;

    for (const name of entries) {
      const full = path.join(dirPath, name);
      if (name.endsWith('.tmp')) {
        removed += safeUnlink(full);
        continue;
      }
      if (!name.endsWith('.json') || name === 'creds.json') continue;
      if (name.startsWith('pre-key-')) {
        try {
          const st = fs.statSync(full);
          preKeys.push({ full, mtime: st.mtimeMs });
        } catch {}
      } else if (name.startsWith('sender-key-')) {
        try {
          const st = fs.statSync(full);
          if (now - st.mtimeMs > TWO_DAYS) removed += safeUnlink(full);
          else senderKeys.push({ full, mtime: st.mtimeMs });
        } catch {}
      } else if (name.startsWith('lid-mapping-') || name.startsWith('device-list-') || name.startsWith('session-')) {
        try {
          const st = fs.statSync(full);
          if (now - st.mtimeMs > THREE_DAYS) staleOther.push({ full, mtime: st.mtimeMs });
        } catch {}
      }
    }

    // الإبقاء على أحدث 20 pre-key فقط لكل بوت
    if (preKeys.length > 20) {
      preKeys.sort((a, b) => b.mtime - a.mtime);
      for (const old of preKeys.slice(20)) removed += safeUnlink(old.full);
    }
    // الإبقاء على أحدث 120 sender-key لكل بوت
    if (senderKeys.length > 120) {
      senderKeys.sort((a, b) => b.mtime - a.mtime);
      for (const old of senderKeys.slice(120)) removed += safeUnlink(old.full);
    }
    // حذف ملفات الـ LID/Session/Device القديمة جداً (> 3 أيام) بحد أقصى 400 في كل دورة
    if (staleOther.length > 0) {
      staleOther.sort((a, b) => a.mtime - b.mtime);
      for (const old of staleOther.slice(0, 400)) removed += safeUnlink(old.full);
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

  // تنظيف ملفات db.json.tmp إن وجدت
  try {
    const tmpDb = path.join(volBase, 'db.json.tmp');
    if (fs.existsSync(tmpDb)) removed += safeUnlink(tmpDb);
  } catch {}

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

  try {
    const st = fs.statfsSync?.(volBase);
    const freeMb = st ? Math.round((st.bavail * st.bsize) / (1024 * 1024)) : '?';
    if (removed > 0 || (typeof freeMb === 'number' && freeMb < 100)) {
      console.log(`🧹 [منظف القرص] تم تحرير ${removed} ملف | المساحة المتاحة على القرص: ${freeMb} MB`);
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
