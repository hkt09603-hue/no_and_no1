// ══════════════════════════════════════════════════════════════
// 🤝 NO & NO — نظام منع التضارب الذكي (الأولوية المطلقة للبوت الأدمن)
// ══════════════════════════════════════════════════════════════

import { numOf, ids, resolvePhone } from './utils.js';
import { db } from './db.js';
import config from '../config.js';

function getBotIds(sock, fallbackNum = '') {
  const raw = [
    sock?.user?.id,
    sock?.user?.lid,
    sock?.authState?.creds?.me?.id,
    sock?.authState?.creds?.me?.lid,
    fallbackNum
  ].filter(Boolean);
  return [...new Set(raw.flatMap(x => [numOf(x), resolvePhone(x)]).filter(Boolean))];
}

function isBotEligible(botNum) {
  if (!botNum) return false;
  const paused = Array.isArray(db.settings?.pausedSubBots) ? db.settings.pausedSubBots : [];
  if (paused.includes(botNum)) return false;
  const cfg = db.settings?.subBotConfigs?.[botNum] || {};
  if (cfg.ghost) return false;
  if (cfg.expiresAt && Date.now() > cfg.expiresAt) return false;
  return true;
}

/**
 * ينتخب البوت الوحيد المسموح له بالرد في الجروب:
 * 1) إذا يوجد بوت واحد أو أكثر أدمن في الجروب: البوت الأدمن فقط (والأولوية للأساسي إن كان أدمن، ثم أصغر رقم فرعي أدمن).
 * 2) إذا لا يوجد أي بوت أدمن في الجروب: البوت الأساسي إن كان متواجداً، وإلا أول بوت فرعي نشط بالترتيب.
 */
export function electGroupSpeaker(meta, activeSubBots, currentSock = null) {
  const mainSock = global.__activeMainSock || null;
  const mainNum = numOf(mainSock?.user?.id || config.botNumber || '');
  const currentNum = numOf(currentSock?.user?.id || currentSock?.authState?.creds?.me?.id || '');

  const candidates = [];
  const seen = new Set();

  // البوت الأساسي
  if (mainSock && mainNum && isBotEligible(mainNum)) {
    seen.add(mainNum);
    candidates.push({ num: mainNum, isMain: true, ids: getBotIds(mainSock, mainNum) });
  }

  // البوتات الفرعية النشطة
  if (activeSubBots && typeof activeSubBots.entries === 'function') {
    for (const [phone, entry] of activeSubBots.entries()) {
      const sock = entry?.sock || entry;
      const bNum = numOf(sock?.user?.id || sock?.authState?.creds?.me?.id || phone);
      if (!bNum || seen.has(bNum)) continue;
      if (entry?.status && !['open', 'connected', 'active'].includes(String(entry.status).toLowerCase()) && !sock?.user?.id) continue;
      if (!isBotEligible(bNum)) continue;
      seen.add(bNum);
      candidates.push({ num: bNum, isMain: bNum === mainNum, ids: getBotIds(sock, bNum) });
    }
  }

  // ضمان وجود البوت الحالي ضمن المرشحين لو لم يكن مسجلاً في الخريطة
  if (currentSock && currentNum && !seen.has(currentNum) && isBotEligible(currentNum)) {
    seen.add(currentNum);
    candidates.push({ num: currentNum, isMain: currentNum === mainNum, ids: getBotIds(currentSock, currentNum) });
  }

  const participants = Array.isArray(meta?.participants) ? meta.participants : [];
  if (!participants.length) {
    return {
      speakerNum: currentNum || candidates[0]?.num || null,
      currentNum,
      isMain: false,
      isAdminBot: false,
      adminBots: [],
      memberBots: [],
      totalBotsInGroup: 0,
      reason: 'no-meta'
    };
  }

  const adminBots = [];
  const memberBots = [];

  for (const bot of candidates) {
    const part = participants.find(p => {
      const pNums = ids(p).flatMap(id => [numOf(id), resolvePhone(id)]).filter(Boolean);
      return pNums.some(n => bot.ids.includes(n));
    });
    if (!part) continue;
    const info = { num: bot.num, isMain: bot.isMain, admin: Boolean(part.admin), role: part.admin || 'member' };
    if (info.admin) adminBots.push(info);
    else memberBots.push(info);
  }

  const sortPriority = (a, b) => {
    if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
    // superadmin قبل admin العادي
    if ((a.role === 'superadmin') !== (b.role === 'superadmin')) return a.role === 'superadmin' ? -1 : 1;
    return String(a.num).localeCompare(String(b.num));
  };

  adminBots.sort(sortPriority);
  memberBots.sort(sortPriority);
  const totalBotsInGroup = adminBots.length + memberBots.length;

  if (adminBots.length > 0) {
    const win = adminBots[0];
    return {
      speakerNum: win.num,
      currentNum,
      isMain: win.isMain,
      isAdminBot: true,
      adminBots,
      memberBots,
      totalBotsInGroup,
      reason: 'admin-priority'
    };
  }

  if (memberBots.length > 0) {
    const win = memberBots[0];
    return {
      speakerNum: win.num,
      currentNum,
      isMain: win.isMain,
      isAdminBot: false,
      adminBots,
      memberBots,
      totalBotsInGroup,
      reason: 'member-fallback'
    };
  }

  return {
    speakerNum: currentNum || null,
    currentNum,
    isMain: currentNum === mainNum,
    isAdminBot: false,
    adminBots: [],
    memberBots: [],
    totalBotsInGroup,
    reason: 'not-found'
  };
}
