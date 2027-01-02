// ══════════════════════════════════════════════════════════════
// 👑 NO & NO — منسق الإذاعة الرسمية من المطور
// ══════════════════════════════════════════════════════════════

export function formatDeveloperBroadcast(text) {
  const body = String(text || '').trim();
  const timeStr = new Date().toLocaleTimeString('ar-EG', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit'
  });
  return (
    `╭━━━〔 👑 *بيان وإذاعة رسمية من المطور* 👑 〕━━━╮\n` +
    `│ 🛡️ *المرسل:* إدارة ومطور بوت *NO & NO*\n` +
    `│ 🕒 *الوقت:* ${timeStr}\n` +
    `├━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┤\n\n` +
    `${body}\n\n` +
    `╰━━━〔 ⚡ *NO & NO • DEVELOPER BROADCAST* 〕━━━╯`
  );
}

export function buildDeveloperBroadcastPayload(text, extra = {}) {
  const formatted = formatDeveloperBroadcast(text);
  return {
    text: formatted,
    ...extra
  };
}
