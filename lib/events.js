import { group, db } from './db.js';
import { numOf, resolvePhone, rememberLid } from './utils.js';
import { clearMeta } from '../handler.js';
import config from '../config.js';

// سجل الإجراءات الدفاعية التي قام بها البوت مؤخراً لمنع تكرار الحدث أو معاقبة نفسه (Anti-Loop Defense)
const recentDefenseActions = new Set();

const fill = (tpl, { user, subject, count }) =>
  tpl
    .replaceAll('{user}', '@' + numOf(user))
    .replaceAll('{group}', subject)
    .replaceAll('{count}', count);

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
      await sock.sendMessage(id, { text: '🚨 *إنذار مكافحة الغارات (Anti-Raid):* تم رصد دخول جماعي مريب! أُغلق الجروب وتوقف الترحيب تلقائياً.' }).catch(() => {});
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
        await sock.sendMessage(id, { text: '📌 *تثبيت الإدارة:* تم إلغاء ترقية غير معتمدة تلقائياً.' }).catch(() => {});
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
        await sock.sendMessage(id, { text: `🛡️ *درع الزرف:* تم تنزيل @${aNum} وإغلاق الجروب لمحاولته طرد/تنزيل جماعي!`, mentions: [author] }).catch(() => {});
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
          `🚨 *[نظام حماية الإدارة الفائق • NO & NO SECURITY]* 🚨\n\n` +
          `⚠️ *تحذير أمني عاجل:*\n` +
          `قام العضو المشرف @${actorNum} بمحاولة ${action === 'demote' ? 'تنزيل رتبة إشراف' : 'طرد مشرف'} من المجموعة دون إذن رسمي!\n\n` +
          `🛡️ *الإجراءات التأديبية الفورية المتخذة تلقائياً:*\n` +
          `1️⃣ تم سحب وتنزيل رتبة الإشراف من @${actorNum} فوراً! ❌\n` +
          `2️⃣ تم إغلاق المجموعة بالكامل (وضع الإعلانات) لحمايتها من التخريب 🔒\n` +
          `3️⃣ تم تأمين وإعادة صلاحيات المشرفين المتضررين 🛡️\n\n` +
          `👑 *الحصانة الكاملة مفعلة للمطور والمساعدين المعتمدين فقط.*`;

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
          text: `╭━━━〔 🚫 *طرد من القائمة السوداء العامة* 〕━━━╮\n│\n│ ⛔ الرقم @${resolvedP || k} مدرج في القائمة السوداء للمطور وتم طرده فور دخوله.\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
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

      // فحص حظر الأرقام الوهمية والأجنبية
      if (g.antifake) {
        const isArab = /^(20|966|971|965|974|973|968|962|961|963|964|212|213|216|218|249|967|970|972)/.test(k);
        if (!isArab) {
          await sock.groupParticipantsUpdate(id, [p], 'remove').catch(() => {});
          await sock.sendMessage(id, {
            text: `╭━━━〔 🛡️ *حماية الأرقام الوهمية* 〕━━━╮\n│\n│ 🚫 تم طرد الرقم الأجنبي @${k} تلقائياً!\n│ 🔒 خاصية حظر الأرقام الوهمية مفعلة في المجموعة.\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯`,
            mentions: [p],
          });
          continue;
        }
      }

      // رسالة الترحيب بصورة العضو إن وُجدت
      if (g.welcome) {
        const defaultWelcome = `╭━━━〔 🌹 *أهلاً بك في المجموعة* 〕━━━╮\n│ ✦ • ──────────────────── • ✦\n│ 👋 مرحباً بك يا {user} في مجموعة:\n│ 👥 *{group}*\n│ 🔢 أنت العضو رقم: *{count}*\n│ 📜 يرجى الالتزام بالقوانين واحترام الجميع.\n│ ✦ • ──────────────────── • ✦\n╰━━━━━━━━━━━━━━━━━━━━━╯`;
        const tpl = g.welcomeMsg || defaultWelcome;
        const msgText = fill(tpl, { user: p, subject: meta.subject, count: meta.participants.length });
        let pfp = null;
        try {
          pfp = await sock.profilePictureUrl(p, 'image');
        } catch {}

        if (pfp) {
          await sock.sendMessage(id, { image: { url: pfp }, caption: msgText, mentions: [p] }).catch(async () => {
            await sock.sendMessage(id, { text: msgText, mentions: [p] });
          });
        } else {
          await sock.sendMessage(id, { text: msgText, mentions: [p] });
        }
      }
    }

    if (action === 'remove' && g.bye) {
      const defaultBye = `╭━━━〔 👋 *توديع عضو* 〕━━━╮\n│ ✦ • ──────────────────── • ✦\n│ 🚶‍♂️ غادر {user} مجموعة *{group}*.\n│ 💐 نتمنى له كل التوفيق.\n│ 👥 عدد الأعضاء الحالي: *{count}*\n│ ✦ • ──────────────────── • ✦\n╰━━━━━━━━━━━━━━━━━━━━━╯`;
      const tpl = g.byeMsg || defaultBye;
      const msgText = fill(tpl, { user: p, subject: meta.subject, count: meta.participants.length });
      let pfp = null;
      try {
        pfp = await sock.profilePictureUrl(p, 'image');
      } catch {}

      if (pfp) {
        await sock.sendMessage(id, { image: { url: pfp }, caption: msgText, mentions: [p] }).catch(async () => {
          await sock.sendMessage(id, { text: msgText, mentions: [p] });
        });
      } else {
        await sock.sendMessage(id, { text: msgText, mentions: [p] });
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
  }
}
