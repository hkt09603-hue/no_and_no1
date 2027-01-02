// ══════════════════════════════════════════════════════════════
// 🛡️ TOKIBOT - REAL GROUP ADMIN & PROTECTION
// ══════════════════════════════════════════════════════════════

import config from '../../config.js';
import { db, save, saveNow } from '../../lib/db.js';
import { numOf, execGroupParticipantAction, getEgyptNow, resolvePhone } from '../../lib/utils.js';
import { clearMeta } from '../../handler.js';
import { downloadMediaMessage } from '@whiskeysockets/baileys';

async function runBotScanOrClean({ sock, jid, g, args, target, isBotAdmin, reply, react }, forceKick = false) {
  await react('🤖');
  const arg0 = (args?.[0] || '').toLowerCase();
  const isKickMode = forceKick || ['طرد', 'kick', 'حذف'].includes(arg0);
  const includeLinkedInKick = ['ربط', 'مربوط', 'الكل', 'all', 'linked'].includes(arg0) || ['ربط', 'مربوط', 'الكل', 'all', 'linked'].includes((args?.[1] || '').toLowerCase());
  try {
    const meta = await sock.groupMetadata(jid);
    const { activeSubBots } = await import('../../lib/subbot_server.js');
    const selfBotNums = new Set([
      numOf(sock.user?.id || ''),
      numOf(sock.user?.lid || ''),
      numOf(sock.authState?.creds?.me?.id || ''),
      numOf(sock.authState?.creds?.me?.lid || ''),
      numOf(config.botNumber || '')
    ].filter(Boolean));

    const protectedNums = new Set([
      ...selfBotNums,
      ...(config.owners || []).map(numOf),
      ...(config.coOwners || []).map(numOf),
      ...(db.settings?.owners || []).map(numOf),
      ...[...activeSubBots.keys()].map(numOf)
    ].filter(Boolean));

    // 🔍 حل LIDs للأرقام الحقيقية ثم فحص الأجهزة المرتبطة مباشرة من السيرفر (useCache = false)
    const resolvedPartMap = new Map();
    const lookupSet = new Set();
    for (const p of (meta.participants || [])) {
      let pn = numOf(p.phoneNumber || '');
      const pidNum = numOf(p.id);
      if (!pn && String(p.id).includes('@lid')) {
        const cached = resolvePhone(p.id);
        if (cached && cached !== pidNum) {
          pn = numOf(cached);
        } else {
          try {
            const mapped = await sock.signalRepository?.lidMapping?.getPNForLID?.(p.id);
            if (mapped && !String(mapped).includes('@lid')) pn = numOf(mapped);
          } catch {}
        }
      } else if (!pn) {
        pn = numOf(resolvePhone(p.id) || pidNum);
      }
      resolvedPartMap.set(p.id, pn || pidNum);
      if (pn && !String(pn).includes('lid')) lookupSet.add(`${pn}@s.whatsapp.net`);
      if (p.id) lookupSet.add(p.id);
    }

    const linkedDevicesMap = new Map();
    if (typeof sock.getUSyncDevices === 'function') {
      global.__usyncScanLastAt ??= new Map();
      const lastScan = global.__usyncScanLastAt.get(jid) || 0;
      const forceLive = Date.now() - lastScan > 20000;
      if (forceLive) global.__usyncScanLastAt.set(jid, Date.now());
      const lookupJids = [...lookupSet];
      for (let i = 0; i < lookupJids.length; i += 40) {
        const batch = lookupJids.slice(i, i + 40);
        try {
          const devs = await sock.getUSyncDevices(batch, !forceLive, false);
          for (const d of (devs || [])) {
            const devId = Number(d?.device || 0);
            if (devId > 0 && d?.user) {
              const keys = [numOf(d.user), numOf(resolvePhone(d.jid) || '')].filter(Boolean);
              for (const u of keys) {
                const arr = linkedDevicesMap.get(u) || [];
                if (!arr.includes(devId)) arr.push(devId);
                linkedDevicesMap.set(u, arr);
              }
            }
          }
          if (i + 40 < lookupJids.length) await new Promise(r => setTimeout(r, 300));
        } catch {}
      }
    }

    const detected = g?.detectedBots || {};
    const matches = [];
    for (const p of (meta.participants || [])) {
      const pn = resolvedPartMap.get(p.id) || numOf(p.id);
      const pidNum = numOf(p.id);
      const isSelf = selfBotNums.has(pn) || selfBotNums.has(pidNum);
      const isProtected = isSelf || protectedNums.has(pn) || protectedNums.has(pidNum);
      const info = detected[pn] || detected[pidNum];
      const linkedDevs = [...new Set([
        ...(linkedDevicesMap.get(pn) || []),
        ...(linkedDevicesMap.get(pidNum) || [])
      ])];
      const hasLinked = linkedDevs.length > 0;
      const isTargeted = target && (numOf(resolvePhone(target) || target) === pn || numOf(target) === pidNum);
      if (info || hasLinked || isTargeted || isSelf) {
        if (isKickMode && (p.admin || isProtected)) continue;
        if (isKickMode && !info && !isTargeted && !includeLinkedInKick) continue;
        const reasons = isTargeted
          ? ['تحديد يدوي من المشرف']
          : [...(info?.reasons || [])];
        if (isSelf && !info && !hasLinked) {
          reasons.push('البوت الفاحص الحالي');
        }
        if (hasLinked) {
          reasons.push(`مربوط بـ ${linkedDevs.length} جهاز (${linkedDevs.map(d => ':' + d).join(', ')})`);
        }
        matches.push({
          id: p.id,
          num: pn || pidNum,
          admin: Boolean(p.admin),
          isSelf,
          isProtected,
          hasLinked,
          linkedCount: linkedDevs.length,
          confirmedBot: Boolean(info || isSelf),
          kind: info?.kind === 'destructive' ? 'destructive' : ((info || isSelf) ? 'normal' : 'linked'),
          count: info?.count || 0,
          reasons
        });
      }
    }

    if (!matches.length) {
      return reply('🤖 *فحص المجموعة:* لم يتم رصد أي بوتات أو أرقام عاملة ربط أجهزة حالياً.\n💡 *تلميح:* يمكنك تحديد بوت يدوياً بالأمر `.تصفية_بوتات @منشن`.');
    }

    if (!isKickMode) {
      const lines = matches.map((b, i) => {
        const badge = b.kind === 'destructive'
          ? '🚨 [بوت تخريب/سبام]'
          : (b.kind === 'normal' ? '🤖 [بوت مؤكد]' : '🔗 [رقم عامل ربط]');
        const role = b.admin ? ' 👑(مشرف)' : '';
        const prot = b.isSelf ? ' ⚡(البوت الحالي)' : (b.isProtected ? ' 🛡️(تابع لنا)' : '');
        const statTxt = b.count > 0 ? `${b.count} رصد — ` : '';
        return `│ ${i + 1}. ${badge}${role}${prot} @${b.num}\n│    📊 ${statTxt}${b.reasons.join('، ')}`;
      }).join('\n');
      return reply(
        `╭━━━〔 🤖 *كشف البوتات والربط (${matches.length})* 〕━━━╮\n│\n${lines}\n│\n│ 💡 لطرد البوتات المؤكدة: \`.تصفية_بوتات\`\n│ ⚠️ لطرد كل الأرقام العاملة ربط: \`.تصفية_بوتات ربط\`\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
        matches.map(b => b.id)
      );
    }

    if (!isBotAdmin) {
      return reply('⚠️ يرجى ترقية البوت إلى مشرف أولاً ليتمكن من طرد البوتات المرصودة.');
    }

    let kicked = 0;
    const kickedList = [];
    for (const b of matches) {
      const res = await execGroupParticipantAction(sock, jid, b.id, 'remove', null, meta);
      if (res.ok) {
        kicked++;
        kickedList.push(`@${b.num}`);
        if (g?.detectedBots) {
          delete g.detectedBots[b.num];
          delete g.detectedBots[numOf(b.id)];
        }
      }
      await new Promise(r => setTimeout(r, 250));
    }
    saveNow();
    clearMeta(jid);
    return reply(`🧹 *تمت تصفية البوتات بنجاح!*\n🤖 مرصود: *${matches.length}* | 👢 تم طرد: *${kicked}*\n${kickedList.length ? kickedList.join(' • ') : ''}`, matches.map(b => b.id));
  } catch (e) {
    return reply(`❌ خطأ أثناء فحص/تصفية البوتات: ${e.message}`);
  }
}

export default [
  {
    name: 'طرد',
    aliases: ['kick'],
    desc: 'طرد عضو من المجموعة (بالمنشن أو الرد على رسالته)',
    usage: ['.طرد @العضو أو بالرد على رسالته'],
    admin: true,
    group: true,
    async run({ sock, jid, target, partOf, meta, reply }) {
      if (!target) return reply('⚠️ منشن العضو أو قم بالرد على رسالته لتنفيذ الطرد.');
      const res = await execGroupParticipantAction(sock, jid, target, 'remove', partOf, meta);
      if (res.ok) {
        clearMeta(jid);
        return reply(`🚪 *تم طرد العضو من المجموعة:* @${numOf(target)}`, [res.jid || target]);
      }
      return reply(`❌ ${res.error}`);
    }
  },

  {
    name: 'كتم',
    aliases: ['قفل', 'mute', 'close', 'اسكت', 'كتم_عضو'],
    desc: 'كتم عضو (مؤقت أو دائم بحذف رسائله تلقائياً) أو قفل المجموعة بالكامل',
    usage: ['.كتم @العضو', '.كتم @العضو 15 (كتم 15 دقيقة)', '.كتم (لقفل الجروب)'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, target, args, meta, reply, react }) {
      if (target) {
        await react('🔇');
        db.groups[jid] ??= {};
        const gData = db.groups[jid];
        gData.muted ??= [];
        gData.mutedUntil ??= {};

        const pObj = (meta?.participants || []).find(p =>
          [p.id, p.jid, p.lid, p.phoneNumber].filter(Boolean).some(id => numOf(id) === numOf(target) || id === target)
        );
        if (['admin', 'superadmin'].includes(pObj?.admin)) {
          return reply('⚠️ هذا العضو مشرف! قم بسحب الإشراف منه أولاً ثم كتمه.');
        }

        const keys = [...new Set([
          numOf(target),
          numOf(resolvePhone(target)),
          ...(pObj ? [pObj.id, pObj.jid, pObj.lid, pObj.phoneNumber].filter(Boolean).map(numOf) : [])
        ].filter(Boolean))];

        // استخراج المدة بالدقائق (يدعم: 10 أو 10د أو 2س أو أرقام عربية)
        let mins = 0;
        for (const a of args) {
          const norm = String(a).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).trim().toLowerCase();
          if (/^@/.test(norm) || norm.length > 6 && /^\d+$/.test(norm)) continue;
          const mHour = norm.match(/^(\d+)(?:س|h|hr|ساعة|ساعات)$/);
          const mMin = norm.match(/^(\d+)(?:د|m|min|دقيقة|دقائق)?$/);
          if (mHour) { mins = parseInt(mHour[1], 10) * 60; break; }
          if (mMin) { mins = parseInt(mMin[1], 10); break; }
        }

        for (const k of keys) {
          if (!gData.muted.includes(k)) gData.muted.push(k);
        }

        const dispNum = numOf(resolvePhone(target)) || numOf(target);
        if (mins > 0) {
          if (mins > 10080) mins = 10080; // حد أقصى أسبوع
          const until = Date.now() + mins * 60 * 1000;
          for (const k of keys) gData.mutedUntil[k] = until;
          saveNow();
          const egyptUnlock = getEgyptNow(new Date(until));
          return reply(
            `🔇 *تم كتم @${dispNum} مؤقتاً لمدة ${mins} دقيقة!*\n` +
            `🗑️ أي رسالة يرسلها سيتم حذفها فوراً.\n` +
            `⏰ يُفك الكتم تلقائياً الساعة *${egyptUnlock.time24}* بتوقيت مصر.`,
            [target]
          );
        } else {
          for (const k of keys) delete gData.mutedUntil[k];
          saveNow();
          return reply(
            `🔇 *تم كتم @${dispNum} نهائياً (بدون وقت)!*\n` +
            `🗑️ أي رسالة يرسلها سيتم حذفها تلقائياً حتى يتم فك الكتم بـ \`.فك_الكتم @${dispNum}\`.`,
            [target]
          );
        }
      }

      try {
        await sock.groupSettingUpdate(jid, 'announcement');
        return reply('🔒 *تم قفل المجموعة بنجاح. المشرفون فقط هم من يستطيعون إرسال الرسائل الآن.*');
      } catch (e) {
        return reply('❌ تأكد أن البوت مشرف في المجموعة.');
      }
    }
  },

  {
    name: 'فك_الكتم',
    aliases: ['الغاء_كتم', 'فك_كتم', 'اتكلم'],
    desc: 'فك الكتم عن عضو مكتوم أو عن جميع المكتومين',
    usage: ['.فك_الكتم @العضو', '.فك_الكتم الكل'],
    admin: true,
    group: true,
    async run({ jid, target, args, meta, reply, react }) {
      db.groups[jid] ??= {};
      const gData = db.groups[jid];
      gData.muted ??= [];
      gData.mutedUntil ??= {};

      if ((args[0] || '').trim() === 'الكل') {
        gData.muted = [];
        gData.mutedUntil = {};
        saveNow();
        await react('🔊');
        return reply('🔊 *تم فك الكتم عن جميع الأعضاء المكتومين في المجموعة.*');
      }

      if (!target) {
        if (!gData.muted.length) return reply('ℹ️ لا يوجد أعضاء مكتومين حالياً.\n💡 لكتم عضو: `.كتم @العضو` أو `.كتم @العضو 15`');
        return reply(`🔇 *عدد الأرقام المكتومة حالياً:* ${gData.muted.length}\n💡 لفك الكتم: \`.فك_الكتم @العضو\` أو \`.فك_الكتم الكل\``);
      }

      const pObj = (meta?.participants || []).find(p =>
        [p.id, p.jid, p.lid, p.phoneNumber].filter(Boolean).some(id => numOf(id) === numOf(target) || id === target)
      );
      const keys = [...new Set([
        numOf(target),
        numOf(resolvePhone(target)),
        ...(pObj ? [pObj.id, pObj.jid, pObj.lid, pObj.phoneNumber].filter(Boolean).map(numOf) : [])
      ].filter(Boolean))];

      gData.muted = gData.muted.filter(x => !keys.includes(x));
      keys.forEach(k => delete gData.mutedUntil[k]);
      saveNow();
      await react('🔊');
      const dispNum = numOf(resolvePhone(target)) || numOf(target);
      return reply(`🔊 *اتفتح المايك لـ @${dispNum}!* تقدر تتكلم في الروم تاني يا نجم.`, [target]);
    }
  },

  {
    name: 'فتح',
    aliases: ['unmute', 'open', 'اوضاع'],
    desc: 'فتح المجموعة لكافة الأعضاء للكتابة',
    usage: ['.فتح'],
    admin: true,
    group: true,
    async run({ sock, jid, reply }) {
      try {
        await sock.groupSettingUpdate(jid, 'not_announcement');
        return reply('🔓 *الروم اتفتح للكل!* عيشوا حياتكم بس من غير صداع.');
      } catch (e) {
        return reply('❌ تأكد أن البوت مشرف في المجموعة.');
      }
    }
  },

  {
    name: 'انذار',
    aliases: ['تحذير', 'warn'],
    desc: 'توجيه إنذار لعضو (عند 3 إنذارات يطرد تلقائياً)',
    usage: ['.انذار @العضو'],
    admin: true,
    group: true,
    async run({ sock, jid, target, partOf, meta, reply }) {
      if (!target) return reply('⚠️ منشن الشخص أو اعمل ريبلاي عليه عشان ياخد إنذار!');

      db.groups[jid] ??= {};
      db.groups[jid].warns ??= {};
      const num = numOf(target);
      db.groups[jid].warns[num] = (db.groups[jid].warns[num] || 0) + 1;
      const count = db.groups[jid].warns[num];
      save();

      if (count >= 3) {
        const res = await execGroupParticipantAction(sock, jid, target, 'remove', partOf, meta);
        if (res.ok) {
          clearMeta(jid);
          delete db.groups[jid].warns[num];
          save();
          return reply(`⛔ *تم طرد @${num} لتجاوز الحد الأقصى للتحذيرات (3/3).* 🚪`, [res.jid || target]);
        }
      }

      return reply(`⚠️ *تم إعطاء تحذير للعضو @${num}!*\n📊 الرصيد: [${count}/3]\n📌 التحذير الثالث يؤدي إلى الطرد من المجموعة.`, [target]);
    }
  },

  {
    name: 'رفع',
    aliases: ['ترقية', 'promote'],
    desc: 'ترقية عضو ليصبح مشرفاً في المجموعة (بالمنشن أو الرد)',
    usage: ['.رفع @العضو أو بالرد على رسالته'],
    admin: true,
    group: true,
    async run({ sock, jid, target, partOf, meta, reply }) {
      if (!target) return reply('⚠️ منشن العضو أو اعمل ريبلاي عشان نرفعه رول!');
      const res = await execGroupParticipantAction(sock, jid, target, 'promote', partOf, meta);
      if (res.ok) {
        clearMeta(jid);
        return reply(`👑 *تمت ترقية العضو إلى مشرف:* @${numOf(target)} 🎉`, [res.jid || target]);
      }
      return reply(`❌ ${res.error}`);
    }
  },

  {
    name: 'تنزيل',
    aliases: ['demote'],
    desc: 'تنزيل مشرف ليصبح عضواً عادياً (بالمنشن أو الرد)',
    usage: ['.تنزيل @المشرف أو بالرد على رسالته'],
    admin: true,
    group: true,
    async run({ sock, jid, target, partOf, meta, reply }) {
      if (!target) return reply('⚠️ منشن الأدمن أو اعمل ريبلاي عشان نسحب منه الرول!');
      const res = await execGroupParticipantAction(sock, jid, target, 'demote', partOf, meta);
      if (res.ok) {
        clearMeta(jid);
        return reply(`📉 *اتسحب الرول من @${numOf(target)} ونزل عضو عادي!* 👤`, [res.jid || target]);
      }
      return reply(`❌ ${res.error}`);
    }
  },

  {
    name: 'حذف',
    aliases: ['delete', 'del'],
    desc: 'حذف رسالة مسيئة من الجروب (بالرد عليها)',
    usage: ['رد على الرسالة واكتب: .حذف'],
    admin: true,
    group: true,
    async run({ sock, jid, m, reply }) {
      if (!m.quoted) return reply('⚠️ رد على الرسالة التي تريد حذفها واكتب: *.حذف*');
      try {
        await sock.sendMessage(jid, { delete: m.quoted.key });
      } catch (e) {
        return reply('❌ تأكد أن البوت مشرف لحذف رسائل الأعضاء.');
      }
    }
  },

  {
    name: 'منشن',
    aliases: ['مخفي', 'الجميع', 'tagall', 'everyone'],
    desc: 'منشن لكافة أعضاء المجموعة في رسالة واحدة',
    usage: ['.منشن <رسالتك>'],
    admin: true,
    group: true,
    async run({ sock, jid, text, reply }) {
      try {
        const meta = await sock.groupMetadata(jid);
        const participants = meta.participants.map(p => p.id);
        const notice = text || '📢 تنبيه لجميع الأعضاء!';
        const tags = participants.map(p => '@' + p.split('@')[0].split(':')[0]).join(' ');
        await sock.sendMessage(jid, {
          text: `╭━━━〔 📢 *منشن للجميع* 〕━━━╮\n│\n│ 💬 ${notice}\n│\n╰━━━━━━━━━━━━━━━━━━━━━╯\n${tags}`,
          mentions: participants
        });
      } catch (e) {
        reply(`❌ خطأ: ${e.message}`);
      }
    }
  },

  {
    name: 'ترحيب',
    aliases: ['welcome'],
    desc: 'تفعيل أو تعطيل رسالة الترحيب بالأعضاء الجدد',
    usage: ['.ترحيب تفعيل', '.ترحيب ايقاف'],
    admin: true,
    group: true,
    async run({ jid, g, text, reply }) {
      db.groups[jid] ??= {};
      const arg = String(text || '').trim().toLowerCase();
      const offWords = ['تعطيل', 'ايقاف', 'إيقاف', 'قفل', 'اطفاء', 'إطفاء', 'off', '0', 'لا', 'disable', 'stop'];
      const onWords = ['تفعيل', 'تشغيل', 'فتح', 'on', '1', 'نعم', 'enable', 'start'];
      let status;
      if (offWords.some(w => arg.includes(w))) status = false;
      else if (onWords.some(w => arg.includes(w))) status = true;
      else status = !(g?.welcome ?? db.groups[jid].welcome);

      db.groups[jid].welcome = status;
      if (g) g.welcome = status;
      saveNow();
      return reply(`✅ *تم ${status ? 'تفعيل 🟢' : 'إيقاف 🔴'} رسائل الترحيب بالأعضاء الجدد في المجموعة.*`);
    }
  },



  {
    name: 'وصف',
    aliases: ['desc'],
    desc: 'تغيير وصف المجموعة مباشرة',
    usage: ['.وصف <الوصف الجديد>'],
    admin: true,
    group: true,
    async run({ sock, jid, text, reply }) {
      if (!text) return reply('💡 اكتب الوصف الجديد بعد الأمر!');
      try {
        await sock.groupUpdateDescription(jid, text);
        return reply('✅ تم تغيير وصف المجموعة بنجاح!');
      } catch (e) {
        return reply('❌ تأكد أن البوت مشرف.');
      }
    }
  },

  {
    name: 'اخرج',
    aliases: ['leave'],
    desc: 'خروج البوت من المجموعة',
    usage: ['.اخرج'],
    owner: true,
    group: true,
    async run({ sock, jid, reply }) {
      await reply('👋 مع السلامة جميعاً! نراكم على خير.');
      await sock.groupLeave(jid);
    }
  },

  {
    name: 'كشف_بوتات',
    aliases: ['detectbots', 'كشف_الربط', 'كشف_مربوط'],
    desc: 'كشف البوتات العادية وبوتات التخريب وأي رقم عامل ربط أجهزة (واتساب ويب/بوت) في المجموعة',
    usage: ['.كشف_بوتات', '.كشف_الربط', '.تصفية_بوتات', '.تصفية_بوتات ربط'],
    admin: true,
    group: true,
    async run(ctx) {
      return runBotScanOrClean(ctx, false);
    }
  },

  {
    name: 'تصفية_بوتات',
    aliases: ['تصفية_البوتات', 'تصفيه_بوتات', 'تصفيه_البوتات', 'طرد_بوتات', 'cleanbots'],
    desc: 'طرد وتصفية البوتات الأخرى المرصودة في المجموعة تلقائياً أو بالمنشن — للمشرفين',
    usage: ['.تصفية_بوتات', '.تصفية_بوتات @منشن'],
    admin: true,
    group: true,
    async run(ctx) {
      return runBotScanOrClean(ctx, true);
    }
  },

  {
    name: 'قبول',
    aliases: ['قبول_الكل', 'موافقة', 'approve', 'accept'],
    desc: 'الموافقة على طلبات الانضمام المعلقة مع إرسال سجل رسائل المجموعة (للمشرفين)',
    usage: ['.قبول (لقبول الجميع)', '.قبول @العضو'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, m, args, reply, react }) {
      await react('🤝');
      try {
        const requests = await sock.groupRequestParticipantsList(jid);
        if (!requests || !requests.length) {
          return reply('ℹ️ لا توجد أي طلبات انضمام معلقة لهذه المجموعة حالياً.');
        }

        const mentionedJid = m?.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0] || null;
        const argDigits = (args[0] || '').replace(/\D/g, '');
        const targetUser = mentionedJid || (argDigits.length >= 7 ? `${argDigits}@s.whatsapp.net` : null);

        if (targetUser) {
          await sock.groupRequestParticipantsUpdate(jid, [targetUser], 'approve');
          await reply(`✅ تم قبول طلب انضمام العضو: @${numOf(targetUser)} بنجاح!`, [targetUser]);
        } else {
          const userJids = [...new Set(requests.map(r => r.jid).filter(Boolean))];
          const updateRes = await sock.groupRequestParticipantsUpdate(jid, userJids, 'approve');
          const okJids = Array.isArray(updateRes) && updateRes.length
            ? updateRes.filter(r => !r.status || String(r.status) === '200' || r.status === 'success').map(r => r.jid || r)
            : userJids;
          const approvedCount = okJids.length || userJids.length;
          const tags = userJids.slice(0, 25).map(u => `@${numOf(u)}`).join(' • ');
          const extra = userJids.length > 25 ? `\n➕ و *${userJids.length - 25}* عضو آخرين` : '';
          await reply(
            `🎉 *تمت الموافقة وقبول كافة طلبات الانضمام بنجاح!*\n👥 عدد الأعضاء المقبولين: *${approvedCount}* من أصل *${userJids.length}*\n${tags}${extra}`,
            userJids
          );
        }

        // 📜 إرسال سجل آخر الرسائل في المجموعة بعد القبول
        const hist = (global.__groupMsgHistory?.[jid] || []).slice(0, 12).reverse();
        if (hist.length) {
          const logLines = hist.map((h, idx) =>
            `│ ${idx + 1}. [${h.time || '--:--'}] *${h.name}:* ${h.text}`
          ).join('\n');
          await sock.sendMessage(jid, {
            text: `╭━━━〔 📜 *سجل آخر ${hist.length} رسائل في المجموعة* 〕━━━╮\n│\n${logLines}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
          }).catch(() => {});
        }
      } catch (e) {
        return reply('❌ تعذر قبول الطلبات: تأكد من تفعيل خاصية "الموافقة على الأعضاء الجدد" وأن البوت مشرف.');
      }
    }
  },

  {
    name: 'رفض',
    aliases: ['رفض_الكل', 'رفض_الطلبات', 'reject'],
    desc: 'رفض طلبات الانضمام المعلقة للمجموعة',
    usage: ['.رفض (لرفض الجميع) أو .رفض @العضو'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, args, reply, react }) {
      await react('🚫');
      try {
        const requests = await sock.groupRequestParticipantsList(jid);
        if (!requests || !requests.length) {
          return reply('ℹ️ لا توجد أي طلبات انضمام معلقة لهذه المجموعة.');
        }

        const targetUser = args[0] ? args[0].replace(/\D/g, '') + '@s.whatsapp.net' : null;
        if (targetUser) {
          await sock.groupRequestParticipantsUpdate(jid, [targetUser], 'reject');
          return reply(`🚫 تم رفض طلب انضمام العضو: @${targetUser.split('@')[0]}.`, [targetUser]);
        }

        const userJids = requests.map(r => r.jid);
        await sock.groupRequestParticipantsUpdate(jid, userJids, 'reject');
        return reply(`🚫 *تم رفض وتفريغ كافة طلبات الانضمام بنجاح!*\n👥 عدد الطلبات المرفوضة: *${userJids.length}* طلب.`);
      } catch (e) {
        return reply('❌ تعذر رفض الطلبات: تأكد أن البوت يملك صلاحية الأدمن.');
      }
    }
  },

  {
    name: 'تثبيت',
    aliases: ['ثبت', 'pin', 'بين'],
    desc: 'تثبيت رسالة في أعلى المحادثة أو المجموعة (رد على الرسالة المراد تثبيتها)',
    usage: ['رد على أي رسالة واكتب: .تثبيت أو .تثبيت 24 (عدد الساعات: 24 ساعة، 7 أيام، 30 يوم)'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, m, quoted, args, reply, react }) {
      if (!quoted) {
        return reply('💡 *طريقة الاستخدام:*\nقم بالرد على الرسالة التي ترغب في تثبيتها واكتب: *.تثبيت*\nيمكنك تحديد المدة: *.تثبيت 24* (24 ساعة) أو *.تثبيت 7* (7 أيام) أو *.تثبيت 30* (30 يوم)');
      }

      await react('📌');
      try {
        let duration = 604800; // الافتراضي 7 أيام بالثواني
        const arg = (args[0] || '').trim();
        if (arg === '24' || arg.includes('يوم')) duration = 86400;
        else if (arg === '30' || arg.includes('شهر')) duration = 2592000;

        await sock.sendMessage(jid, {
          pin: {
            type: 1, // 1 = Pin
            time: duration,
            key: {
              remoteJid: jid,
              id: quoted.id,
              fromMe: quoted.participant ? false : true,
              participant: quoted.participant || undefined
            }
          }
        });

        return reply('📌 *تم تثبيت الرسالة بنجاح في أعلى المجموعة!*');
      } catch (e) {
        // دعم الصيغ المتقدمة في بايلز
        try {
          await sock.relayMessage(jid, {
            pinInChatMessage: {
              key: { remoteJid: jid, id: quoted.id, participant: quoted.participant },
              type: 1,
              senderTimestampMs: Date.now()
            }
          }, {});
          return reply('📌 *تم تثبيت الرسالة بنجاح!*');
        } catch (err) {
          return reply('❌ تعذر تثبيت الرسالة: تأكد أن ميزة التثبيت مفعلة في نسختك وأن البوت مشرف.');
        }
      }
    }
  },

  {
    name: 'الغاء_تثبيت',
    aliases: ['فك_التثبيت', 'unpin'],
    desc: 'إلغاء تثبيت الرسالة المثبتة في المجموعة',
    usage: ['رد على الرسالة المثبتة واكتب: .الغاء_تثبيت أو اكتب .الغاء_تثبيت مباشرة'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, quoted, reply, react }) {
      await react('📍');
      try {
        const targetKey = quoted ? {
          remoteJid: jid,
          id: quoted.id,
          participant: quoted.participant
        } : { remoteJid: jid };

        await sock.sendMessage(jid, {
          pin: {
            type: 2, // 2 = Unpin
            key: targetKey
          }
        });
        return reply('📍 *تم إلغاء تثبيت الرسالة بنجاح.*');
      } catch (e) {
        return reply('❌ تعذر إلغاء التثبيت: تأكد أن البوت مشرف.');
      }
    }
  },

  {
    name: 'حماية_الادمن',
    aliases: ['حماية_الاشراف', 'antidemote', 'antiraid'],
    desc: 'تفعيل أو تعطيل درع حماية المشرفين (إذا نزل أدمن أو طرد أدمن، ينزل الفاعل وتغلق المجموعة تلقائياً)',
    usage: ['.حماية_الادمن تفعيل أو .حماية_الادمن تعطيل'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ jid, args, reply, react }) {
      const { group } = await import('../../lib/db.js');
      const g = group(jid);
      const action = (args[0] || '').toLowerCase();

      if (action === 'تفعيل' || action === 'on' || action === '1') {
        g.antidemote = true;
        await react('🛡️');
        return reply('🛡️ *تم تفعيل درع حماية المشرفين (Anti-Demote & Anti-Raid) بنجاح!*\n⚠️ أي شخص يحاول تنزيل أو طرد أي مشرف، سيقوم البوت فوراً بتنزيله من الإشراف وقفل المجموعة بالكامل، مع حصانة تامة للمطور ومساعديه.');
      } else if (action === 'تعطيل' || action === 'off' || action === '0') {
        g.antidemote = false;
        await react('🔓');
        return reply('🔓 *تم تعطيل درع حماية المشرفين في هذه المجموعة.*');
      } else {
        const status = g.antidemote !== false ? '🟢 مفعلة ونشطة' : '🔴 معطلة';
        return reply('🛡️ *حالة درع حماية الإشراف حالياً:* *' + status + '*\n\n💡 *طريقة التحكم:*\n• للتشغيل: *.حماية_الادمن تفعيل*\n• للإيقاف: *.حماية_الادمن تعطيل*');
      }
    }
  },

  {
    name: 'استوري',
    aliases: ['story', 'status'],
    desc: 'نشر حالة واتساب ستوري بواسطة البوت',
    usage: ['.استوري <النص> أو بالرد على صورة/فيديو'],
    owner: true,
    async run({ sock, m, text, quotedText, getMedia, reply, react }) {
      const cap = (text || quotedText || '').trim();
      const media = await getMedia(['imageMessage', 'videoMessage']).catch(() => null);
      if (!cap && !media) return reply('📸 اكتب نص الاستوري أو اعمل ريبلاي على صورة/فيديو: `.استوري صلي على النبي`');
      await react('📸');
      try {
        const jidSet = new Set([
          sock.user?.id?.split(':')[0] + '@s.whatsapp.net',
          ...(config.owners || []).map(o => `${numOf(o)}@s.whatsapp.net`)
        ].filter(j => /^\d{7,15}@s\.whatsapp\.net$/.test(j)));
        if (jid.endsWith('@g.us')) {
          try {
            const gMeta = await sock.groupMetadata(jid);
            for (const p of (gMeta?.participants || []).slice(0, 30)) {
              const pn = numOf(p.phoneNumber || resolvePhone(p.id) || p.id);
              if (pn && pn.length <= 13) jidSet.add(`${pn}@s.whatsapp.net`);
            }
          } catch {}
        } else {
          for (const u of Object.keys(db.users || {}).slice(0, 20)) {
            const pn = numOf(u);
            if (pn && pn.length <= 13) jidSet.add(`${pn}@s.whatsapp.net`);
          }
        }
        const statusJidList = [...jidSet].slice(0, 35);
        if (media?.buffer) {
          const payload = media.type === 'videoMessage'
            ? { video: media.buffer, caption: cap }
            : { image: media.buffer, caption: cap };
          await sock.sendMessage('status@broadcast', payload, { statusJidList });
        } else {
          await sock.sendMessage('status@broadcast', {
            text: cap,
            backgroundColor: '#1a1a2e',
            font: 2
          }, { statusJidList });
        }
        return reply(`📸 تم نشر الاستوري على رقم البوت لـ *${statusJidList.length}* جهة اتصال بنجاح!`);
      } catch (e) {
        return reply(`❌ تعذر نشر الاستوري: ${e.message}`);
      }
    }
  },
  {
    name: 'تصفية',
    aliases: ['طرد_وهمي', 'طرد_باكستان', 'cleanfake'],
    desc: 'فحص وطرد الأرقام الوهمية والدولية المشبوهة لحماية الجروب من الهجمات السبام',
    usage: ['.تصفية'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, reply, react }) {
      await react('🧹');
      try {
        const meta = await sock.groupMetadata(jid);
        const botNum = numOf(sock.user?.id || '');
        const admins = meta.participants.filter(p => p.admin).map(p => numOf(p.id));

        const targetParticipants = meta.participants.filter(p => {
          const num = numOf(p.id);
          if (admins.includes(num)) return false;
          if (config.owners.includes(num)) return false;
          if (num === botNum) return false;

          return num.startsWith('92') || (num.startsWith('1') && num.length > 11) || num.length > 15;
        });

        if (targetParticipants.length === 0) {
          return reply('✅ *المجموعة نظيفة تماماً!* لا توجد أي أرقام وهمية أو مشبوهة بين الأعضاء.');
        }

        await reply(`⚠️ تم رصد *${targetParticipants.length}* رقم وهمي/مشبوه في المجموعة. جاري التصفية الفورية... 🧹`);
        const toRemove = targetParticipants.map(p => p.id);
        for (let i = 0; i < toRemove.length; i += 5) {
          const chunk = toRemove.slice(i, i + 5);
          await sock.groupParticipantsUpdate(jid, chunk, 'remove').catch(() => {});
          await new Promise(r => setTimeout(r, 1000));
        }

        return reply(`🛡️ *تمت التصفية بنجاح!* تم طرد *${targetParticipants.length}* حساب وهمي وتأمين المجموعة.`);
      } catch (e) {
        return reply('❌ حدث خطأ أثناء التصفية: تأكد أن البوت يملك صلاحية الإشراف.');
      }
    }
  },

  {
    name: 'منشن_مشرفين',
    aliases: ['نداء_الادارة', 'tagadmins', 'مشرفين'],
    desc: 'منشن جماعي لكافة مشرفي المجموعة للحالات الطارئة',
    usage: ['.منشن_مشرفين <السبب>'],
    group: true,
    async run({ sock, jid, text, reply, react }) {
      await react('📢');
      try {
        const meta = await sock.groupMetadata(jid);
        const admins = meta.participants.filter(p => p.admin);
        if (!admins.length) return reply('⚠️ لا يوجد مشرفون في هذه المجموعة.');

        const adminJids = admins.map(a => a.id);
        let msg = `╭━━━〔 👑 *نداء عاجل لإدارة المجموعة* 〕━━━╮\n│\n`;
        if (text) msg += `│ 💬 *الموضوع:* ${text.trim()}\n│\n`;
        msg += `│ 👥 *قائمة المشرفين المطلوبين:*\n`;
        admins.forEach((a, i) => {
          msg += `│ ${i + 1}. @${numOf(a.id)}\n`;
        });
        msg += `│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;

        return sock.sendMessage(jid, { text: msg, mentions: adminJids });
      } catch (e) {
        return reply('❌ تعذر جلب قائمة المشرفين.');
      }
    }
  },

  {
    name: 'رابط_الجروب',
    aliases: ['لينك_الجروب', 'grouplink', 'linkgc'],
    desc: 'جلب رابط الدعوة الرسمي للمجموعة',
    usage: ['.رابط_الجروب'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, reply, react }) {
      await react('🔗');
      try {
        const code = await sock.groupInviteCode(jid);
        const link = `https://chat.whatsapp.com/${code}`;
        return reply(`╭━━━〔 🔗 *رابط دعوة المجموعة* 〕━━━╮\n│\n│ 📌 الرابط الرسمي:\n│ ${link}\n│\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
      } catch (e) {
        return reply('❌ تعذر جلب الرابط: تأكد أن البوت مشرف ولديه إذن جلب روابط الدعوة.');
      }
    }
  },

  {
    name: 'تجديد_الرابط',
    aliases: ['تغيير_الرابط', 'resetlink', 'revoke'],
    desc: 'إلغاء رابط المجموعة القديم وتوليد رابط جديد لمنع الدخول غير المصرح',
    usage: ['.تجديد_الرابط'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, reply, react }) {
      await react('🔄');
      try {
        const newCode = await sock.groupRevokeInvite(jid);
        const newLink = `https://chat.whatsapp.com/${newCode}`;
        return reply(`✅ *تم تجديد وإلغاء الرابط القديم بنجاح!*\n🔗 *الرابط الجديد:* ${newLink}`);
      } catch (e) {
        return reply('❌ تعذر تجديد الرابط: تأكد من صلاحيات المشرف للبوت.');
      }
    }
  },

  {
    name: 'قفل_مؤقت',
    aliases: ['مؤقت_القفل', 'قفل_بوقت', 'timemute'],
    desc: 'قفل المجموعة لمدة محددة بالدقائق ثم إعادة فتحها تلقائياً',
    usage: ['.قفل_مؤقت 10 (لقفل الجروب 10 دقائق)'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, args, reply, react }) {
      const mins = parseInt(args[0], 10);
      if (!mins || mins <= 0 || mins > 1440) {
        return reply('⏱️ يرجى كتابة عدد الدقائق بشكل صحيح (مثال: *.قفل_مؤقت 15* لقفل الجروب ربع ساعة).');
      }

      await react('⏳');
      try {
        await sock.groupSettingUpdate(jid, 'announcement');
        const unlockAt = Date.now() + mins * 60 * 1000;
        const unlockEgypt = getEgyptNow(new Date(unlockAt));
        db.groups[jid] ??= {};
        db.groups[jid].tempUnlockAt = unlockAt;
        db.groups[jid].tempUnlockMins = mins;
        saveNow();

        await reply(`🔒 *تم قفل المجموعة مؤقتاً لمدة ${mins} دقيقة.*\n⏰ سيتم فتح المجموعة تلقائياً الساعة *${unlockEgypt.time24}* بتوقيت مصر (24 ساعة).`);

        setTimeout(async () => {
          try {
            if (!db.groups[jid]?.tempUnlockAt) return;
            const activeSock = global.__activeMainSock || sock;
            await activeSock.groupSettingUpdate(jid, 'not_announcement');
            delete db.groups[jid].tempUnlockAt;
            delete db.groups[jid].tempUnlockMins;
            saveNow();
            await activeSock.sendMessage(jid, { text: `🔓 *انتهى الوقت المحدد (${mins} دقيقة)!* تم إعادة فتح المجموعة لكافة الأعضاء للكتابة. 🎉` });
          } catch {}
        }, mins * 60 * 1000);
      } catch (e) {
        return reply('❌ تعذر قفل المجموعة: تأكد من صلاحية الإشراف للبوت.');
      }
    }
  },

  {
    name: 'احصائيات_الجروب',
    aliases: ['درع_الجروب', 'امان_الجروب', 'groupstatus', 'تقرير_الجروب'],
    desc: 'فحص أمان الجروب وحالة الحمايات والأعضاء (مخصص للمشرفين)',
    usage: ['.احصائيات_الجروب'],
    admin: true,
    group: true,
    async run({ sock, jid, reply, react }) {
      await react('🛡️');
      try {
        const meta = await sock.groupMetadata(jid);
        const { group } = await import('../../lib/db.js');
        const g = group(jid);
        const admins = meta.participants.filter(p => p.admin);

        const text = `╭━━━〔 🛡️ *تقرير أمان وحالة المجموعة* 〕━━━╮\n│\n` +
          `│ 🏷️ *اسم الجروب:* ${meta.subject}\n` +
          `│ 👥 *إجمالي الأعضاء:* ${meta.participants.length}\n` +
          `│ 👑 *عدد المشرفين:* ${admins.length}\n` +
          `│ 📅 *تاريخ الإنشاء:* ${new Date(meta.creation * 1000).toLocaleDateString('ar-EG')}\n│\n` +
          `│ 🛡️ *حالة أنظمة الحماية التلقائية:*\n` +
          `│ • درع حماية المشرفين: ${g.antidemote !== false ? '🟢 مفعل' : '🔴 معطل'}\n` +
          `│ • مانع الروابط (Anti-Link): ${g.antilink ? '🟢 مفعل' : '🔴 معطل'}\n` +
          `│ • كاشف الحذف (Anti-Delete): ${g.antidelete !== false ? '🟢 مفعل' : '🔴 معطل'}\n` +
          `│ • كاشف المرة الواحدة: ${g.antiviewonce !== false ? '🟢 مفعل' : '🔴 معطل'}\n` +
          `│ • الترحيب بالأعضاء: ${g.welcome ? '🟢 مفعل' : '🔴 معطل'}\n│\n` +
          `│ ⚡ *منظومة NO & NO الأمنية تعمل بكفاءة 100%*\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;

        return reply(text);
      } catch (e) {
        return reply('❌ تعذر جلب إحصائيات المجموعة.');
      }
    }
  },

  {
    name: 'ثيم',
    aliases: ['ثيم_الجروب', 'سمة', 'خلفية_الجروب', 'theme', 'chat_theme'],
    desc: 'إرسال ثيم وخلفية المجموعة لجميع الأعضاء بصورة مخصصة',
    usage: ['.ثيم بالرد على صورة أو إرسال صورة مع الأمر'],
    admin: true,
    group: true,
    async run({ sock, jid, m, quoted, getMedia, reply, react }) {
      await react('🎨');
      let imageBuffer = null;
      try {
        const media = await getMedia?.(['imageMessage']).catch(() => null);
        if (media?.buffer) {
          imageBuffer = media.buffer;
        } else if (m.message?.imageMessage) {
          imageBuffer = await downloadMediaMessage(m, 'buffer', {});
        } else if (quoted?.message?.imageMessage) {
          const safeQuoted = {
            key: quoted.key || { remoteJid: jid, id: m?.key?.id || '0' },
            message: quoted.message
          };
          imageBuffer = await downloadMediaMessage(safeQuoted, 'buffer', {});
        }
      } catch (err) {
        console.error('Error downloading theme image:', err);
      }

      if (!imageBuffer) {
        return reply('💡 *طريقة استخدام أمر الثيم:*\nأرسل صورة أو قم بالرد على أي صورة واكتب: *.ثيم*\nليتم إرسالها واعتمادها كثيم وخلفية للمجموعة لجميع الأعضاء! 🎨');
      }

      try {
        // إرسال الثيم والخلفية بدقة كاملة لجميع الأعضاء
        const themeText = `╭━━━〔 🎨 *ثيم وخلفية المجموعة* 〕━━━╮\n│\n` +
          `│ ✦ *تم التطبيق* ✦\n` +
          `│ ✅ : تم إرسال ثيم المجموعة (خلفية).\n│\n` +
          `│ 💡 *لتطبيق الخلفية في شاتك لدى الجميع:*\n` +
          `│ اضغط على الصورة أعلاه > خيارات > تعيين كخلفية للدردشة.\n` +
          `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;

        await sock.sendMessage(jid, {
          image: imageBuffer,
          caption: themeText
        }, { quoted: m });

        await react('✅');
      } catch (err) {
        reply(`❌ حدث خطأ أثناء إرسال الثيم: ${err.message}`);
      }
    }
  },

  {
    name: 'امسح',
    aliases: ['مسح', 'حذف_رسائل', 'تطهير', 'purge', 'clear_messages', 'نظف'],
    desc: 'مسح وحذف عدد محدد من أحدث رسائل الجروب تلقائياً (مثال: .امسح 100)',
    usage: ['.امسح <العدد> (مثال: .امسح 50 أو .امسح 100)'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, m, text, args, quoted, reply, react }) {
      const { getRecentGroupMessages, markMessageDeleted } = await import('../../lib/message_store.js');
      const botIdNum = numOf(sock.user?.id || '');
      const botLidNum = numOf(sock.user?.lid || '');

      // 1. إذا كان المشرف يرد على رسالة معينة لحذفها (سواء للبوت أو لأي عضو)
      if (quoted?.id) {
        await react('🗑️');
        const qPartNum = numOf(quoted.participant || '');
        const isBotMsg = Boolean(qPartNum && (qPartNum === botIdNum || qPartNum === botLidNum));
        try {
          await sock.sendMessage(jid, {
            delete: {
              remoteJid: jid,
              fromMe: isBotMsg,
              id: quoted.id,
              participant: isBotMsg ? undefined : (quoted.participant || undefined)
            }
          });
        } catch {
          // محاولة ثانية بصيغة معاكسة بدون إظهار خطأ لو كانت الرسالة محذوفة أصلاً
          try {
            await sock.sendMessage(jid, {
              delete: {
                remoteJid: jid,
                fromMe: !isBotMsg,
                id: quoted.id,
                participant: quoted.participant || undefined
              }
            });
          } catch {}
        }
        markMessageDeleted(quoted.id);
        try { await sock.sendMessage(jid, { delete: m.key }); } catch {}
        markMessageDeleted(m.key?.id);
        return;
      }

      const count = parseInt(args[0] || text || '10', 10);
      if (isNaN(count) || count <= 0) {
        return reply('💡 *طريقة الاستخدام:*\n▪️ لمسح عدد رسائل: *.امسح 50* أو *.امسح 100*\n▪️ لحذف رسالة معينة: قم بالرد عليها واكتب *.امسح*');
      }

      const limit = Math.min(count, 200);
      await react('🧹');

      // حذف رسالة الأمر نفسها فوراً
      try { await sock.sendMessage(jid, { delete: m.key }); } catch {}
      markMessageDeleted(m.key?.id);

      const messagesToDelete = getRecentGroupMessages(jid, limit);
      if (!messagesToDelete.length) {
        return reply(`ℹ️ لا توجد رسائل محفوظة للمسح حالياً في هذا الجروب — يتم حفظ الرسائل الواردة تلقائياً لمسحها عند الطلب.`);
      }

      let deletedCount = 0;
      let skippedCount = 0;
      for (const item of messagesToDelete) {
        if (!item?.key || !item?.id) {
          skippedCount++;
          continue;
        }
        try {
          const itemPartNum = numOf(item.key.participant || item.participant || '');
          const isOwn = Boolean(item.fromMe || item.key.fromMe || (itemPartNum && (itemPartNum === botIdNum || itemPartNum === botLidNum)));
          await sock.sendMessage(jid, {
            delete: {
              remoteJid: jid,
              fromMe: isOwn,
              id: item.id,
              participant: isOwn ? undefined : (item.key.participant || item.participant || undefined)
            }
          });
          deletedCount++;
        } catch {
          skippedCount++;
        }
        markMessageDeleted(item.id);
        if ((deletedCount + skippedCount) % 5 === 0) {
          await new Promise(r => setTimeout(r, 120));
        }
      }

      const alertMsg = await sock.sendMessage(jid, {
        text: `🧹 *تم مسح [ ${deletedCount} ] رسالة*${skippedCount ? ` (تم تخطي ${skippedCount} محذوفة/قديمة)` : ''} ✅`
      });

      setTimeout(() => {
        if (alertMsg?.key) {
          sock.sendMessage(jid, { delete: alertMsg.key }).catch(() => {});
        }
      }, 4000);
    }
  },

  {
    name: 'اضافة',
    aliases: ['add', 'ضم'],
    desc: 'إضافة رقم هاتف أو عضو للجروب مباشرة',
    group: true,
    admin: true,
    botAdmin: true,
    async run({ sock, jid, target, reply, react }) {
      if (!target) return reply('💡 اكتب الرقم بالصيغة الدولية بعد الأمر:\n*.اضافة 201012345678*');
      await react('➕');
      try {
        const cleanNum = target.replace(/\D/g, '');
        const res = await sock.groupParticipantsUpdate(jid, [cleanNum + '@s.whatsapp.net'], 'add');
        const st = res?.[0]?.status;
        if (st === '200') reply(`✅ تمت إضافة العضو +${cleanNum} بنجاح إلى المجموعة.`);
        else if (st === '403') reply('⚠️ خصوصية هذا الرقم تمنع إضافته مباشرة، يرجى إرسال رابط المجموعة له.');
        else if (st === '409') reply('ℹ️ هذا العضو موجود في المجموعة بالفعل.');
        else reply(`❌ تعذر إضافة الرقم (رمز الاستجابة: ${st || 'غير معروف'}).`);
      } catch (e) {
        reply(`❌ حدث خطأ أثناء الإضافة: ${e.message}`);
      }
    }
  },
];
