// ══════════════════════════════════════════════════════════════
// 📱 NO & NO • MODERN WHATSAPP NATIVE FEATURES (2025/2026)
// ══════════════════════════════════════════════════════════════

export default [
  // 1. تثبيت رسالة داخل الدردشة (Native Pin Message)
  {
    name: 'ثبت_رسالة',
    aliases: ['تثبيت_في_الشات', 'pinmsg'],
    desc: 'تثبيت أي رسالة في أعلى المحادثة (ميزة واتساب الجديدة - بالرد على الرسالة)',
    usage: ['رد على رسالة واكتب: .ثبت_رسالة'],
    admin: true,
    group: true,
    async run({ sock, jid, quoted, m, text, reply, react }) {
      if (!quoted?.id) {
        return reply('📌 *لتثبيت رسالة في أعلى الشات:*\nقم بالرد على الرسالة واكتب: *.ثبت_رسالة*\n_(اختياري: اكتب 24س أو 7ايام أو 30يوم لتحديد المدة)_');
      }
      await react('📌');
      let time = 604800; // 7 أيام افتراضياً
      if (text?.includes('24')) time = 86400;
      else if (text?.includes('30')) time = 2592000;

      const key = {
        remoteJid: jid,
        fromMe: quoted.participant === sock.user?.id,
        id: quoted.id,
        participant: quoted.participant || undefined
      };
      try {
        await sock.sendMessage(jid, { pin: key, type: 1, time });
        return reply('📌 *تم تثبيت الرسالة في أعلى المحادثة بنجاح!*');
      } catch (e) {
        return reply('❌ تعذر تثبيت الرسالة (تأكد أن البوت مشرف وأن النسخة تدعم التثبيت): ' + e.message);
      }
    }
  },

  // 2. الرسائل ذاتية الاختفاء (Disappearing Messages)
  {
    name: 'رسالة_مؤقتة',
    aliases: ['رسائل_مؤقتة', 'اخفاء_تلقائي'],
    desc: 'تفعيل أو إيقاف ميزة الرسائل ذاتية الاختفاء في المجموعة (24 ساعة / 7 أيام / 90 يوم / إيقاف)',
    usage: ['.رسالة_مؤقتة 24س', '.رسالة_مؤقتة 7ايام', '.رسالة_مؤقتة ايقاف'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, text, reply, react }) {
      const q = (text || '').trim().toLowerCase();
      let duration = null;
      let label = '';

      if (q.includes('ايقاف') || q.includes('قفل') || q === 'off' || q === '0') {
        duration = false;
        label = 'معطلة (إيقاف)';
      } else if (q.includes('24') || q.includes('يوم')) {
        duration = 86400;
        label = '24 ساعة';
      } else if (q.includes('7') || q.includes('اسبوع')) {
        duration = 604800;
        label = '7 أيام';
      } else if (q.includes('90') || q.includes('شهر')) {
        duration = 7776000;
        label = '90 يوماً';
      } else {
        return reply(
          '⏳ *التحكم في الرسائل المؤقتة (ذاتية الاختفاء):*\n' +
          '▪️ *.رسالة_مؤقتة 24س* (تختفي بعد 24 ساعة)\n' +
          '▪️ *.رسالة_مؤقتة 7ايام* (تختفي بعد 7 أيام)\n' +
          '▪️ *.رسالة_مؤقتة 90يوم* (تختفي بعد 3 أشهر)\n' +
          '▪️ *.رسالة_مؤقتة ايقاف* (إلغاء الاختفاء التلقائي)'
        );
      }

      await react('⏳');
      try {
        await sock.sendMessage(jid, { disappearingMessagesInChat: duration });
        return reply(`⏳ *تم تحديث إعدادات الرسائل المؤقتة بنجاح:*\n📌 الحالة الآن: *${label}*`);
      } catch (e) {
        return reply('❌ تعذر تغيير إعدادات الرسائل المؤقتة: ' + e.message);
      }
    }
  },

  // 3. رسالة الفيديو الدائرية السريعة (Video Note / PTV)
  {
    name: 'فيديو_دائري',
    aliases: ['دائري', 'ptv', 'فيديو_ملاحظة'],
    desc: 'إرسال فيديو دائري متحرك (PTV) أو تحويل أي فيديو ترد عليه إلى رسالة دائرية',
    usage: ['.ptv', 'رد على فيديو قصير واكتب: .فيديو_دائري'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getMedia(['videoMessage']).catch(() => null);
      await react('⭕');
      try {
        if (media && media.buffer) {
          await sock.sendMessage(jid, {
            video: media.buffer,
            ptv: true,
            mimetype: media.mime || 'video/mp4'
          }, { quoted: m });
          return;
        }
        const fs = await import('fs');
        const path = await import('path');
        const ptvPath = path.join(process.cwd(), 'assets', 'bot_ptv.mp4');
        if (fs.existsSync(ptvPath)) {
          await sock.sendMessage(jid, {
            video: fs.readFileSync(ptvPath),
            ptv: true,
            mimetype: 'video/mp4'
          }, { quoted: m });
          return;
        }
        return reply('🎥 *لتحويل فيديو إلى رسالة دائرية:*\nقم بالرد على أي فيديو واكتب: *.فيديو_دائري*');
      } catch (e) {
        return reply('❌ تعذر إرسال الفيديو الدائري: ' + e.message);
      }
    }
  },

  // 4. تحويل أي وسائط إلى عرض لمرة واحدة (View Once)
  {
    name: 'عرض_مرة',
    aliases: ['مرة_واحدة', 'viewonce', 'لقطة_واحدة'],
    desc: 'تحويل أي صورة أو فيديو ترد عليه إلى رسالة تُعرض لمرة واحدة فقط ثم تختفي',
    usage: ['رد على صورة أو فيديو واكتب: .عرض_مرة'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getMedia(['imageMessage', 'videoMessage']);
      if (!media || !media.buffer) {
        return reply('👁️ *لتحويل وسائط إلى عرض لمرة واحدة:*\nرد على صورة أو فيديو واكتب: *.عرض_مرة*');
      }
      await react('👁️');
      try {
        if (media.type === 'imageMessage') {
          await sock.sendMessage(jid, { image: media.buffer, viewOnce: true }, { quoted: m });
        } else {
          await sock.sendMessage(jid, { video: media.buffer, viewOnce: true }, { quoted: m });
        }
      } catch (e) {
        return reply('❌ تعذر الإرسال كعرض لمرة واحدة: ' + e.message);
      }
    }
  },

  // 5. إنشاء فعالية / دعوة حدث تفاعلية في المجموعة
  {
    name: 'فعالية',
    aliases: ['حدث_جروب', 'موعد', 'event'],
    desc: 'إنشاء فعالية أو اجتماع رسمي في المجموعة مع تصويت فوري لتأكيد الحضور',
    usage: ['.فعالية <عنوان الحدث> | <الموعد>'],
    group: true,
    async run({ sock, jid, m, text, reply, react }) {
      if (!text) {
        return reply('📅 *لإنشاء فعالية جماعية:*\nاكتب العنوان والموعد بعد الأمر:\n*.فعالية بطولة الألعاب | اليوم الساعة 10 مساءً*');
      }
      await react('📅');
      const parts = text.split('|').map(s => s.trim());
      const title = parts[0];
      const time = parts[1] || 'سيتم التحديد في الشات';

      await reply(
        `╭━━━〔 📅 *دعوة فعالية جديدة* 〕━━━╮\n` +
        `│\n` +
        `│ 🎯 *الحدث:* ${title}\n` +
        `│ ⏰ *الموعد:* ${time}\n` +
        `│\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n` +
        `👇 *أكد حضورك عبر التصويت أدناه:*`
      );

      await sock.sendMessage(jid, {
        poll: {
          name: `📅 تأكيد حضور: ${title} (${time})`,
          values: ['✅ سأحضر بالتأكيد', '⏳ ربما أحضر', '❌ أعتذر عن الحضور'],
          selectableCount: 1
        }
      });
    }
  }
];
