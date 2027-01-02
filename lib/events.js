import sharp from 'sharp';
import { group, db } from './db.js';
import { numOf, resolvePhone, rememberLid } from './utils.js';
import { clearMeta } from '../handler.js';
import { activeSubBots } from './subbot_server.js';
import { electGroupSpeaker } from './anti_conflict.js';
import config from '../config.js';

// سجل الإجراءات الدفاعية التي قام بها البوت مؤخراً لمنع تكرار الحدث أو معاقبة نفسه (Anti-Loop Defense)
const recentDefenseActions = new Set();

const escSvg = (s) => String(s || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

async function buildWelcomeByeCard({ type = 'welcome', num, groupName, count, pfpUrl }) {
  const isWelcome = type === 'welcome';
  const c1 = isWelcome ? '#042f2e' : '#2a0a18';
  const c2 = isWelcome ? '#0f172a' : '#111827';
  const accent = isWelcome ? '#10b981' : '#f43f5e';
  const badge = isWelcome ? 'WELCOME • عضو جديد' : 'GOODBYE • مغادرة';
  const title = isWelcome ? `أهلاً بك يا +${num}` : `وداعاً +${num}`;
  const sub = isWelcome
    ? `نورت جروب ${String(groupName || '').slice(0, 26)}`
    : `غادر جروب ${String(groupName || '').slice(0, 26)}`;
  const timeStr = new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

  let avatarBuf = null;
  if (pfpUrl) {
    try {
      const r = await fetch(pfpUrl, { signal: AbortSignal.timeout(5000) });
      if (r.ok) avatarBuf = Buffer.from(await r.arrayBuffer());
    } catch {}
  }

  const svg = `
<svg width="900" height="360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="900" height="360" rx="28" fill="url(#bg)"/>
  <rect x="14" y="14" width="872" height="332" rx="22" fill="none" stroke="${accent}" stroke-opacity="0.45" stroke-width="2.5"/>
  <circle cx="150" cy="180" r="92" fill="#1e293b" stroke="${accent}" stroke-width="5"/>
  <text x="150" y="198" font-size="56" font-family="Arial, sans-serif" font-weight="bold" fill="${accent}" text-anchor="middle">${isWelcome ? '👋' : '🚶'}</text>
  <rect x="278" y="54" width="240" height="36" rx="18" fill="${accent}" fill-opacity="0.2" stroke="${accent}" stroke-opacity="0.6"/>
  <text x="398" y="78" font-size="18" font-family="Tahoma, Arial, sans-serif" font-weight="bold" fill="${accent}" text-anchor="middle">${escSvg(badge)}</text>
  <text x="278" y="145" font-size="38" font-family="Tahoma, Arial, sans-serif" font-weight="bold" fill="#ffffff">${escSvg(title)}</text>
  <text x="278" y="195" font-size="24" font-family="Tahoma, Arial, sans-serif" fill="#cbd5e1">${escSvg(sub)}</text>
  <text x="278" y="255" font-size="20" font-family="Tahoma, Arial, sans-serif" fill="#94a3b8">👥 عدد الأعضاء: ${count}   •   🕒 ${timeStr}</text>
  <text x="850" y="318" font-size="16" font-family="Arial, sans-serif" fill="#64748b" text-anchor="end">NO &amp; NO • GROUP SYSTEM</text>
</svg>`;

  let img = sharp(Buffer.from(svg));
  if (avatarBuf) {
    try {
      const mask = Buffer.from('<svg width="174" height="174"><circle cx="87" cy="87" r="87"/></svg>');
      const av = await sharp(avatarBuf).resize(174, 174, { fit: 'cover' }).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
      img = img.composite([{ input: av, left: 63, top: 93 }]);
    } catch {}
  }
  return img.jpeg({ quality: 90 }).toBuffer();
}

const fill = (tpl, { user, subject, count }) => {
  const timeStr = new Date().toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
  return tpl
    .replaceAll('{user}', '@' + numOf(user))
    .replaceAll('{group}', subject)
    .replaceAll('{count}', count)
    .replaceAll('{time}', timeStr);
};

export async function onParticipants(sock, id, participants, action, author) {
  clearMeta(id);
  const g = group(id);
  let meta;
  try {
    meta = await sock.groupMetadata(id);
  } catch {
    return;
  }
  const list = participants.map(p => (typeof p === 'string' ? p : p.phoneNumber || p.id));
  const botNum = numOf(sock.user?.id || '');

  // 🤝 منع التضارب التلقائي في أحداث الجروب (ترحيب/مغادرة/حماية): لو الجروب فيه بوتين أو أكثر، البوت الأدمن فقط يتكلم!
  const el = electGroupSpeaker(meta, activeSubBots, sock);
  if ((el.totalBotsInGroup >= 2 || db.settings?.antiConflict || g?.antiConflict) && el.speakerNum && botNum && el.speakerNum !== botNum) {
    return;
  }

  // 🛡️ مكافحة الغارات (Anti-Raid): قفل الجروب إذا دخل 5+ أعضاء خلال 10 ثوانٍ
  if (action === 'add' && g.antiRaid) {
    global.__raidMap ??= new Map();
    const now = Date.now();
    const arr = (global.__raidMap.get(id) || []).filter(t => now - t < 10000);
    for (let i = 0; i < list.length; i++) arr.push(now);
    global.__raidMap.set(id, arr);
    if (arr.length >= 5) {
      global.__raidMap.delete(id);
      g.welcome = false;
      await sock.groupSettingUpdate(id, 'announcement').catch(() => {});
      await sock.sendMessage(id, { text: '🚨 *إنذار هجوم (Anti-Raid):* الروم اتفتح عليه غارة دخول جماعي! قفلنا الروم بالضبّة ووقفنا الترحيب.' }).catch(() => {});
      return;
    }
  }

  // 📌 تثبيت الإدارة: تنزيل أي ترقية غير معتمدة فوراً
  if (action === 'promote' && g.lockedAdmins && Array.isArray(g.approvedAdmins)) {
    const ownerNums = [...config.owners, ...(config.coOwners || [])].flatMap(o => [numOf(o), resolvePhone(o)]).filter(Boolean);
    const actorNum = numOf(author || '');
    if (!ownerNums.includes(actorNum) && actorNum !== botNum) {
      const unapproved = list.filter(p => !g.approvedAdmins.includes(numOf(resolvePhone(p) || p)) && numOf(p) !== botNum);
      if (unapproved.length) {
        await sock.groupParticipantsUpdate(id, unapproved, 'demote').catch(() => {});
        await sock.sendMessage(id, { text: '📌 *تثبيت الرولات:* مين رفع ده بدون إذن؟ سحبنا منه الرول في ساعتها!' }).catch(() => {});
      }
    }
  }

  // 🛡️ درع الزرف: تنزيل أي مشرف يطرد/ينزّل أكثر من عضوين خلال 10 ثوانٍ
  if (author && (action === 'remove' || action === 'demote') && g.antiZarf) {
    const ownerNums = [...config.owners, ...(config.coOwners || [])].flatMap(o => [numOf(o), resolvePhone(o)]).filter(Boolean);
    const aNum = numOf(resolvePhone(author) || author);
    if (aNum !== botNum && !ownerNums.includes(aNum)) {
      global.__zarfMap ??= new Map();
      const key = `${id}:${aNum}`;
      const now = Date.now();
      const hits = (global.__zarfMap.get(key) || []).filter(t => now - t < 10000);
      hits.push(now);
      global.__zarfMap.set(key, hits);
      if (hits.length >= 3) {
        global.__zarfMap.delete(key);
        await sock.groupParticipantsUpdate(id, [author], 'demote').catch(() => {});
        await sock.groupSettingUpdate(id, 'announcement').catch(() => {});
        await sock.sendMessage(id, { text: `🛡️ *درع الزرف:* @${aNum} حاول يزرف الروم — اتسحب منه الرول والروم اتقفل بالضبّة!`, mentions: [author] }).catch(() => {});
        return;
      }
    }
  }

  // ══════════════════════════════════════════════════════════════
  // 🛡️ درع حماية الإدارة الفائق (Anti-Demote & Anti-Raid System)
  // حماية ذكية ومحصنة بالكامل: لا يمكن للبوت معاقبة نفسه أو المطورين
  // ══════════════════════════════════════════════════════════════
  if (author && (action === 'demote' || action === 'remove')) {
    const botIds = [
      sock.user?.id,
      sock.user?.lid,
      sock.authState?.creds?.me?.id,
      sock.authState?.creds?.me?.lid,
      config.botNumber
    ].filter(Boolean);

    const botNums = botIds.flatMap(j => [numOf(j), resolvePhone(j)]).filter(Boolean);
    const actorNum = numOf(author);
    const actorPhone = resolvePhone(author);

    // فحص شامل ومحصن لهوية البوت (بما في ذلك معرفات LID والأرقام وبصمة الجهاز)
    const isBot =
      botNums.includes(actorNum) ||
      botNums.includes(actorPhone) ||
      botIds.includes(author) ||
      author === sock.user?.id ||
      author === sock.user?.lid ||
      (botNum && author.includes(botNum));

    // فحص حصانة المطور والمساعدين
    const ownerNums = [...config.owners, ...(config.coOwners || []), ...(db.settings?.subDevs || [])]
      .flatMap(o => [numOf(o), resolvePhone(o)]).filter(Boolean);
    const isOwner = ownerNums.includes(actorNum) || ownerNums.includes(actorPhone);

    // إذا كان الحدث نتيجة إجراء دفاعي قام به البوت مؤخراً، نتجاهله فوراً لمنع حلقة تكرار الحدث (Loop Prevention)
    const isRecentDefense = list.some(p => {
      const pNum = numOf(p);
      const pPhone = resolvePhone(p);
      return recentDefenseActions.has(`${id}:${p}`) ||
             recentDefenseActions.has(`${id}:${pNum}`) ||
             recentDefenseActions.has(`${id}:${pPhone}`) ||
             recentDefenseActions.has(p) ||
             recentDefenseActions.has(pNum) ||
             recentDefenseActions.has(pPhone);
    });

    if (isRecentDefense) {
      console.log(`🛡️ [حماية الإدارة] تم تجاهل هذا الحدث لأنه ناتج عن إجراء تأديبي نفذه البوت.`);
      return;
    }

    // إذا كان الفاعل هو البوت نفسه، أو المطور، أو المساعدين: نخرج فوراً وبشكل قاطع!
    if (isBot || isOwner) {
      return;
    }

    // التحقق مما إذا كانت خاصية حماية الأدمن مفعلة في هذه المجموعة
    const antiDemoteActive = g.antidemote !== false;

    if (antiDemoteActive) {
      let shouldTrigger = false;

      if (action === 'demote') {
        shouldTrigger = true;
      } else if (action === 'remove') {
        // التحقق إذا كان العضو المطرود مشرفاً أو مسجلاً كأدمن
        const victimWasAdmin = (g.knownAdmins || []).some(a => list.some(l => numOf(l) === a || resolvePhone(l) === a));
        if (victimWasAdmin) {
          shouldTrigger = true;
        }
      }

      if (shouldTrigger) {
        console.log(`🚨 [حماية الإدارة] رصد محاولة تخريب من المشرف: ${author} في الجروب: ${id}`);

        // تسجيل هذا الإجراء في الذاكرة الدفاعية حتى لا ينخدع البوت بالحدث الناتج عنه
        const attackerKeys = [
          `${id}:${author}`,
          `${id}:${actorNum}`,
          `${id}:${actorPhone}`,
          author,
          actorNum,
          actorPhone
        ].filter(Boolean);
        attackerKeys.forEach(k => recentDefenseActions.add(k));

        list.forEach(p => {
          recentDefenseActions.add(`${id}:${p}`);
          recentDefenseActions.add(`${id}:${numOf(p)}`);
          recentDefenseActions.add(`${id}:${resolvePhone(p)}`);
        });

        setTimeout(() => {
          attackerKeys.forEach(k => recentDefenseActions.delete(k));
          list.forEach(p => {
            recentDefenseActions.delete(`${id}:${p}`);
            recentDefenseActions.delete(`${id}:${numOf(p)}`);
            recentDefenseActions.delete(`${id}:${resolvePhone(p)}`);
          });
        }, 45000);

        // 1. تنزيل الفاعل المخرب فوراً (مع التأكد القاطع أنه ليس البوت أبداً ولا المطور)
        if (!isBot && !isOwner) {
          await sock.groupParticipantsUpdate(id, [author], 'demote').catch(() => {});
        }

        // 2. قفل المجموعة لحمايتها فوراً (وضع الإعلانات)
        await sock.groupSettingUpdate(id, 'announcement').catch(() => {});

        // 3. إعادة ترقية المشرف المنكوب (المتضرر الحقيقي فقط)
        if (action === 'demote') {
          const victimsToPromote = list.filter(p => numOf(p) !== actorNum && !botNums.includes(numOf(p)));
          if (victimsToPromote.length > 0) {
            victimsToPromote.forEach(v => {
              recentDefenseActions.add(`${id}:${v}`);
              recentDefenseActions.add(`${id}:${numOf(v)}`);
            });
            await sock.groupParticipantsUpdate(id, victimsToPromote, 'promote').catch(() => {});
          }
        }

        // 4. إرسال إنذار أمني فوري في المجموعة
        const alertMsg =
          `🚨 *[درع الحماية • NO & NO SECURITY]* 🚨\n\n` +
          `⚠️ *محاولة غير مصرح بها لإسقاط مشرف:*\n` +
          `قام @${actorNum} بمحاولة ${action === 'demote' ? 'إزالة إشراف' : 'طرد مشرف'} من المجموعة بدون إذن!\n\n` +
          `🛡️ *الإجراء التلقائي:*\n` +
          `1️⃣ تم سحب الإشراف من @${actorNum} ❌\n` +
          `2️⃣ تم قفل المجموعة مؤقتاً لحمايتها 🔒\n` +
          `3️⃣ تمت إعادة الإشراف للمشرفين فوراً 🛡️\n\n` +
          `👑 *أمن المجموعة خط أحمر.*`;

        await sock.sendMessage(id, {
          text: alertMsg,
          mentions: [author, ...list]
        }).catch(() => {});

        return; // تم اتخاذ الإجراء الدفاعي وإنهاء الحدث
      }
    }
  }

  // تحديث قائمة المشرفين المعروفين للمجموعة دورياً
  if (meta?.participants) {
    g.knownAdmins = meta.participants.filter(p => p.admin).map(p => numOf(p.id));
  }

  // ══════════════════════════════════════════════════════════════
  // معالجة باقي الأحداث التقليدية (انضمام / مغادرة / ترحيب)
  // ══════════════════════════════════════════════════════════════
  for (const p of list) {
    if (action === 'add') {
      const k = numOf(p);
      if (botNum && k === botNum) {
        const webUrl = process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '';
        await sock.sendMessage(id, {
          text:
`╭━━━〔 ⚡ *NO & NO • QUANTUM 2030* 〕━━━╮
│
│ 🤖 *شكراً لإضافتي إلى مجموعة ${meta?.subject || 'المجموعة'}!*
│
│ 📌 *أهم الأوامر للبدء فوراً:*
│ ▫️ *.اوامر* — عرض جميع الأقسام والخدمات
│ ▫️ *.دليل_البوت* — شرح سريع لأشهر المميزات
│ ▫️ *.نشر_البوت* — كارت مشاركة البوت لأصدقائك
│ ▫️ *.تنصيب* — عمل بوت فرعي خاص برقمك مجاناً${webUrl ? `\n│ 🌐 *الموقع:* ${webUrl}` : ''}
│
│ 💡 _يرجى ترقيتي لمشرف (Admin) لتفعيل أوامر الحماية والإدارة._
╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        }).catch(() => {});
        continue;
      }
      // فحص القائمة السوداء العامة (Global Blacklist)
      const globalBanned = Array.isArray(db.settings?.banned) ? db.settings.banned.map(b => numOf(b)) : [];
      const resolvedP = resolvePhone(p);
      if (globalBanned.includes(k) || (resolvedP && globalBanned.includes(resolvedP))) {
        await sock.groupParticipantsUpdate(id, [p], 'remove').catch(() => {});
        await sock.sendMessage(id, {
          text: `╭━━━〔 🚫 *القائمة السوداء* 〕━━━╮\n│\n│ ⛔ @${resolvedP || k} محظور عام وتم طرده تلقائياً فور دخوله.\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
          mentions: [p],
        }).catch(() => {});
        continue;
      }

      // فحص الحظر
      if (g.banned && g.banned.includes(k)) {
        await sock.groupParticipantsUpdate(id, [p], 'remove').catch(() => {});
        await sock.sendMessage(id, {
          text: `╭━━━〔 🚫 *طرد محظور* 〕━━━╮\n│\n│ ⛔ العضو @${k} محظور مسبقاً من المجموعة وتم طرده تلقائياً.\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯`,
          mentions: [p],
        });
        continue;
      }

      // فحص حظر الأرقام الوهمية والأجنبية (بعد فك الـ LID إلى الرقم الحقيقي إن وُجد)
      if (g.antifake) {
        let realPhone = resolvePhone(p);
        if (!realPhone && String(p).includes('@lid') && sock.signalRepository?.lidMapping?.getPNForLID) {
          try {
            const pn = await sock.signalRepository.lidMapping.getPNForLID(p);
            if (pn) realPhone = numOf(pn);
          } catch {}
        }
        const checkNum = (realPhone && realPhone.length >= 9 && realPhone.length <= 13)
          ? realPhone
          : (!String(p).includes('@lid') && k.length >= 9 && k.length <= 13 ? k : '');

        // لا نطرد حسابات اليوزرنيم/LID التي لم يظهر رقمها الحقيقي بعد لتجنب طرد الأعضاء العرب بالخطأ
        if (checkNum) {
          const isArab = /^(20|966|971|965|974|973|968|962|961|963|964|212|213|216|218|249|967|970|972)/.test(checkNum);
          if (!isArab) {
            await sock.groupParticipantsUpdate(id, [p], 'remove').catch(() => {});
            await sock.sendMessage(id, {
              text: `╭━━━〔 🛡️ *حظر الأرقام الوهمية* 〕━━━╮\n│\n│ 🚫 تم طرد الرقم غير العربي @${checkNum} تلقائياً.\n│ 🔒 حماية الأرقام الوهمية مفعّلة في هذه المجموعة.\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯`,
              mentions: [p],
            });
            continue;
          }
        }
      }

      // فحص حظر أرقام الخليج
      if (g.antiGulf) {
        const pn = numOf(resolvePhone(p) || k);
        const isGulf = /^(966|971|965|974|973|968)/.test(pn);
        if (isGulf) {
          await sock.groupParticipantsUpdate(id, [p], 'remove').catch(() => {});
          await sock.sendMessage(id, {
            text: `╭━━━〔 🛡️ *منع أرقام الخليج* 〕━━━╮\n│\n│ 🚫 تم طرد الرقم +${pn} تلقائياً فور دخوله.\n│ 🔒 ميزة منع أرقام الخليج مفعّلة في هذه المجموعة.\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯`,
            mentions: [p],
          }).catch(() => {});
          continue;
        }
      }

      // رسالة الترحيب المطوّرة بكارت بصري احترافي + صورة العضو
      if (g.welcome) {
        const defaultWelcome =
          `╭━━━〔 ✨ *أهلاً بك في ${meta.subject}* 〕━━━╮\n` +
          `│ 👋 نوّرتنا يا {user}!\n` +
          `│ 🔢 ترتيبك بين الأعضاء: *#{count}*\n` +
          `│ 🕒 وقت الانضمام: *{time}*\n` +
          `│ 📜 نرجو الالتزام بقوانين المجموعة.\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━╯`;
        const tpl = g.welcomeMsg || defaultWelcome;
        const msgText = fill(tpl, { user: p, subject: meta.subject, count: meta.participants.length });
        let pfp = null;
        try { pfp = await sock.profilePictureUrl(p, 'image'); } catch {}
        try {
          const cardBuf = await buildWelcomeByeCard({
            type: 'welcome',
            num: numOf(resolvePhone(p) || p),
            groupName: meta.subject,
            count: meta.participants.length,
            pfpUrl: pfp
          });
          await sock.sendMessage(id, { image: cardBuf, caption: msgText, mentions: [p] });
        } catch {
          await sock.sendMessage(id, { text: msgText, mentions: [p] }).catch(() => {});
        }
      }

      // 🚪 بوابة الدخول: إدراج العضو الجديد في قائمة التحقق وإرسال رسالة التوثيق
      if (g.entryGate) {
        g.pendingGate ??= [];
        const gNum = numOf(resolvePhone(p) || k);
        if (gNum && !g.pendingGate.includes(gNum)) {
          g.pendingGate.push(gNum);
          await sock.sendMessage(id, {
            text: `🚪 أهلاً يا @${gNum}!\nعشان تقدر تكتب في الروم، ابعت كلمة: *${g.entryWord || 'موافق'}*`,
            mentions: [p]
          }).catch(() => {});
        }
      }

      // إرسال ميثاق الروم الرسمي في الخاص للعضو الجديد إن وُجد
      if (g.charter) {
        const dmJid = p.includes('@') ? p : `${k}@s.whatsapp.net`;
        await sock.sendMessage(dmJid, {
          text: `╭━━━〔 📜 *ميثاق جروب: ${meta.subject}* 〕━━━╮\n│\n${g.charter}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
        }).catch(() => {});
      }
    }

    if (action === 'remove' && g.bye) {
      const defaultBye =
        `╭━━━〔 👋 *توديع عضو* 〕━━━╮\n` +
        `│ 🚶‍♂️ غادر {user} مجموعة *{group}*.\n` +
        `│ 💐 نتمنى له كل التوفيق.\n` +
        `│ 👥 عدد الأعضاء الحالي: *{count}* | 🕒 {time}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━╯`;
      const tpl = g.byeMsg || defaultBye;
      const msgText = fill(tpl, { user: p, subject: meta.subject, count: meta.participants.length });
      let pfp = null;
      try { pfp = await sock.profilePictureUrl(p, 'image'); } catch {}
      try {
        const cardBuf = await buildWelcomeByeCard({
          type: 'bye',
          num: numOf(resolvePhone(p) || p),
          groupName: meta.subject,
          count: meta.participants.length,
          pfpUrl: pfp
        });
        await sock.sendMessage(id, { image: cardBuf, caption: msgText, mentions: [p] });
      } catch {
        await sock.sendMessage(id, { text: msgText, mentions: [p] }).catch(() => {});
      }
    }

    if (action === 'promote') {
      await sock.sendMessage(id, {
        text: `╭━━━〔 🛡️ *ترقية إدارية جديدة* 〕━━━╮\n│ ✦ • ──────────────────── • ✦\n│ 🎖️ مبروك الترقية يا @${numOf(p)}!\n│ 👑 أصبحت الآن مشرفاً (Admin) في المجموعة.\n│ ✦ • ──────────────────── • ✦\n╰━━━━━━━━━━━━━━━━━━━━━╯`,
        mentions: [p],
      }).catch(() => {});
    }

    if (action === 'demote') {
      await sock.sendMessage(id, {
        text: `╭━━━〔 🔻 *تنزيل رتبة إدارية* 〕━━━╮\n│ ✦ • ──────────────────── • ✦\n│ 📉 تم تنزيل العضو @${numOf(p)} من رتبة الإشراف.\n│ ✦ • ──────────────────── • ✦\n╰━━━━━━━━━━━━━━━━━━━━━╯`,
        mentions: [p],
      }).catch(() => {});
    }

    // 📋 سجل الطرد + 👁️ مراقبة الأدمن
    if (action === 'remove') {
      g.kickLog ??= [];
      const kickedNum = numOf(resolvePhone(p) || p);
      const actorNum = author ? numOf(resolvePhone(author) || author) : 'غير معروف';
      g.kickLog.unshift({ num: kickedNum, by: actorNum, reason: 'طرد/خروج', t: Date.now() });
      if (g.kickLog.length > 40) g.kickLog.length = 40;
    }
    if (g.adminWatch && author && ['remove', 'promote', 'demote'].includes(action)) {
      const aNum = numOf(resolvePhone(author) || author);
      const ownerNums = [...(config.owners || []), ...(config.coOwners || [])].flatMap(o => [numOf(o), resolvePhone(o)]).filter(Boolean);
      if (aNum && aNum !== botNum && !ownerNums.includes(aNum)) {
        const destOwner = (config.owners || [])[0];
        if (destOwner) {
          const actLabel = action === 'remove' ? 'طرد عضو' : action === 'promote' ? 'ترقية مشرف' : 'تنزيل مشرف';
          await sock.sendMessage(`${numOf(destOwner)}@s.whatsapp.net`, {
            text: `👁️ *رادار الأدمن — ${meta?.subject || id}*\n• الحدث: *${actLabel}*\n• الفاعل: \`+${aNum}\`\n• الهدف: \`+${numOf(resolvePhone(p) || p)}\``
          }).catch(() => {});
        }
      }
    }
  }
}

// 🔒 حماية اسم ووصف الجروب (ترجيع تلقائي عند التعديل غير المصرح)
export async function onGroupUpdate(sock, updates = []) {
  for (const u of updates) {
    try {
      const id = u?.id;
      if (!id || !id.endsWith('@g.us')) continue;
      clearMeta(id);
      const g = group(id);
      if (!g?.lockGroupMeta) continue;
      const meta = await sock.groupMetadata(id).catch(() => null);
      const botNum = numOf(sock.user?.id || '');
      if (meta) {
        const el = electGroupSpeaker(meta, activeSubBots, sock);
        if ((el.totalBotsInGroup >= 2 || db.settings?.antiConflict || g?.antiConflict) && el.speakerNum && botNum && el.speakerNum !== botNum) {
          continue;
        }
      }
      const authorNum = numOf(resolvePhone(u.author || '') || u.author || '');
      const ownerNums = [...(config.owners || []), ...(config.coOwners || [])].flatMap(o => [numOf(o), resolvePhone(o)]).filter(Boolean);
      if (authorNum && (authorNum === botNum || ownerNums.includes(authorNum))) continue;

      let reverted = false;
      if (u.subject !== undefined && g.lockedSubject && u.subject !== g.lockedSubject) {
        await sock.groupUpdateSubject(id, g.lockedSubject).catch(() => {});
        reverted = true;
      }
      if (u.desc !== undefined && g.lockedDesc !== undefined && u.desc !== g.lockedDesc) {
        await sock.groupUpdateDescription(id, g.lockedDesc).catch(() => {});
        reverted = true;
      }
      if (reverted) {
        await sock.sendMessage(id, {
          text: '🔒 *حماية هوية الروم:* تم إرجاع اسم/وصف الجروب المثبّت تلقائياً!'
        }).catch(() => {});
      }
    } catch {}
  }
}
