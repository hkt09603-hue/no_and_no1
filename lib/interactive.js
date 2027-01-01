// ══════════════════════════════════════════════════════════════
// 📱 محرك الرسائل التفاعلية (Carousel Cards, Buttons & Native Lists)
// متوافق 100% مع كافة أجهزة واتساب (موبايل، ويب، كمبيوتر، أندرويد، آيفون)
// ══════════════════════════════════════════════════════════════

import config from '../config.js';
import { generateWAMessageFromContent, prepareWAMessageMedia, proto } from './baileys.js';
import sectionsList from './sections.js';
import { uniqueCommands } from './loader.js';
import { mainMenu, sectionMenu } from './menu.js';
import { getActiveTheme, getFixedBannerMedia } from './theme_engine.js';

async function buildMediaHeader(sock, title) {
  try {
    if (typeof prepareWAMessageMedia === 'function' && typeof sock.waUploadToServer === 'function') {
      const media = await prepareWAMessageMedia(
        { image: getFixedBannerMedia() },
        { upload: sock.waUploadToServer }
      );
      if (media?.imageMessage) {
        return {
          title,
          hasMediaAttachment: true,
          imageMessage: media.imageMessage
        };
      }
    }
  } catch {}
  return { title, hasMediaAttachment: false };
}

/**
 * إرسال رسالة كروت سلايدر (Carousel Slider) أنيقة ومتوافقة مع كل الأجهزة
 */
export async function sendCarousel(sock, jid, { body = '', footer = config.botName, cards = [] }, quoted = null) {
  let text = `╭━━━〔 📱 *${body || 'القائمة التفاعلية'}* 〕━━━╮\n│\n`;
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    text += `│ 🔹 *${c.title}*\n`;
    if (c.body || c.description) {
      text += `│    ${c.body || c.description}\n`;
    }
    if (c.buttons?.length) {
      text += `│    🔘 ${c.buttons.map(b => `[ ${b.display_text} ➔ *${b.id || b.copy_code || b.url || ''}* ]`).join('\n│    🔘 ')}\n`;
    }
    text += `│\n`;
  }
  text += `╰━━━〔 ⚡ ${footer} 〕━━━╯`;

  const quoteOpt = (quoted && !quoted.key?.fromMe) ? { quoted } : {};
  return await sock.sendMessage(jid, { text }, quoteOpt);
}

/**
 * إرسال رسالة أزرار تفاعلية واضحة تعمل على جميع المنصات
 */
export async function sendInteractiveButtons(sock, jid, { title = '', body = '', footer = config.botName, buttons = [] }, quoted = null) {
  let text = `╭━━━〔 ⚡ *${title || 'خيارات التحكم'}* 〕━━━╮\n│\n`;
  if (body) text += `│ 📝 ${body}\n│\n`;
  for (const b of buttons) {
    text += `│ 🔘 *${b.display_text}* ${b.id ? `➔ اكتب: *${b.id}*` : ''} ${b.url ? `➔ [ ${b.url} ]` : ''}\n`;
  }
  text += `│\n╰━━━〔 ${footer} 〕━━━╯`;

  const quoteOpt = (quoted && !quoted.key?.fromMe) ? { quoted } : {};
  return await sock.sendMessage(jid, { text }, quoteOpt);
}

/**
 * إرسال رد مع زر رابط حقيقي قابل للضغط "↗️ قناة البوت" (cta_url) عبر nativeFlowMessage
 */
export async function sendChannelUrlReply(sock, jid, {
  body = '',
  footer = `${config.botName} • تطوير: ${config.developer}`,
  buttonText = 'قناة البوت',
  url = config.channelLink || 'https://whatsapp.com/channel/0029VbBvRjeHrDZmSEd8sV12',
  includeHeaderMedia = false
} = {}, quoted = null) {
  try {
    const interactiveMessage = {
      ...(includeHeaderMedia ? { header: await buildMediaHeader(sock, `⚡ ${config.botName}`) } : {}),
      body: { text: String(body || '') },
      footer: { text: footer },
      nativeFlowMessage: {
        messageParamsJson: '',
        buttons: [
          {
            name: 'cta_url',
            buttonParamsJson: JSON.stringify({
              display_text: buttonText,
              url,
              merchant_url: url
            })
          }
        ]
      }
    };

    const waMsg = generateWAMessageFromContent(
      jid,
      {
        viewOnceMessage: {
          message: {
            messageContextInfo: {
              deviceListMetadata: {},
              deviceListMetadataVersion: 2
            },
            interactiveMessage: proto.Message.InteractiveMessage.create(interactiveMessage)
          }
        }
      },
      { quoted: (quoted && !quoted.key?.fromMe) ? quoted : undefined }
    );

    await sock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id });
    return waMsg;
  } catch {
    const quoteOpt = (quoted && !quoted.key?.fromMe) ? { quoted } : {};
    return await sock.sendMessage(jid, { text: `${body}\n\n🔗 *${buttonText}:* ${url}` }, quoteOpt);
  }
}

/**
 * إرسال رسالة تفاعلية تحتوي على زر قائمة منسدلة حقيقي (Native Interactive List)
 * مع نص كامل وتنسيق متطور يعمل على جميع الأجهزة
 */
export async function sendNativeFlowList(sock, jid, {
  headerTitle = '',
  body = '',
  footer = config.botName,
  buttonTitle = '📋 اضغط هنا للاختيار',
  sections = []
}, quoted = null) {
  try {
    const header = await buildMediaHeader(sock, headerTitle || config.botName);
    const interactiveMessage = {
      header,
      body: { text: body },
      footer: { text: footer },
      nativeFlowMessage: {
        messageParamsJson: '',
        buttons: [
          {
            name: 'single_select',
            buttonParamsJson: JSON.stringify({
              title: buttonTitle,
              sections: sections.map(s => ({
                title: s.title,
                rows: (s.rows || []).map(r => ({
                  header: r.header || '',
                  title: r.title,
                  description: r.description || '',
                  id: r.id
                }))
              }))
            })
          }
        ]
      }
    };

    const waMsg = generateWAMessageFromContent(
      jid,
      {
        viewOnceMessage: {
          message: {
            messageContextInfo: {
              deviceListMetadata: {},
              deviceListMetadataVersion: 2
            },
            interactiveMessage: proto.Message.InteractiveMessage.create(interactiveMessage)
          }
        }
      },
      {
        userJid: sock.user?.id,
        quoted: (quoted && !quoted.key?.fromMe) ? quoted : undefined
      }
    );

    return await sock.relayMessage(jid, waMsg.message, {
      messageId: waMsg.key.id,
      additionalNodes: [
        {
          tag: 'biz',
          attrs: {},
          content: [
            {
              tag: 'interactive',
              attrs: { type: 'native_flow', v: '1' },
              content: [{ tag: 'native_flow', attrs: { name: 'mixed' } }]
            }
          ]
        }
      ]
    });
  } catch (err) {
    console.error('⚠️ تعذر إرسال القائمة التفاعلية بالأزرار، جاري الإرسال كرسالة عادية:', err.message);
    const quoteOpt = (quoted && !quoted.key?.fromMe) ? { quoted } : {};
    return await sock.sendMessage(jid, { text: `${body}\n\n⚡ ${footer}` }, quoteOpt);
  }
}

export const sendInteractiveList = sendNativeFlowList;

function formatUptime(sec) {
  const s = Math.floor(sec || 0);
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${h}:${m}:${ss}`;
}

/**
 * إرسال القائمة الرئيسية بنفس الواجهة التفاعلية (4 أزرار أصلية + قائمة الأقسام)
 */
export async function sendMainMenuWithSections(sock, jid, pushName, u, latency, quoted = null) {
  const now = new Date();
  const dateStr = now.toLocaleDateString('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long' });
  const timeStr = now.toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const uptimeStr = formatUptime(process.uptime());
  const totalCmds = uniqueCommands().filter(c => !c.owner && c.section !== 'owner').length;

  const headerTitle = `⚡ ━━〔 ${config.botName} • QUANTUM 〕━━ ⚡`;
  const bodyText =
    `╭━━━━━━━━━━━━━━━╮\n` +
    `│ 👑 *أهلاً بك يا ${pushName || 'صديقي'}*\n` +
    `│ ⏱️ التشغيل: \`${uptimeStr}\`\n` +
    `│ 📅 ${dateStr} • \`${timeStr}\`\n` +
    `│ 🚀 الاستجابة: \`${latency} ms\`\n` +
    `│ 📦 الأوامر: *${totalCmds}* أمر متاح\n` +
    `╰━━━━━━━━━━━━━━━╯\n` +
    `اختر القسم المناسب من الأزرار بالأسفل.`;

  const sections = [
    {
      title: `📂 أقسام ${config.botName} (${sectionsList.length} قسم)`,
      rows: sectionsList.map((s, idx) => ({
        header: `القسم [ ${String(idx + 1).padStart(2, '0')} ]`,
        title: `${s.emoji} قسم ${s.name}`,
        description: (s.desc || '').slice(0, 60),
        id: `.اوامر ${idx + 1}`
      }))
    }
  ];

  try {
    const header = await buildMediaHeader(sock, headerTitle);
    const interactiveMessage = {
      header,
      body: { text: bodyText },
      footer: { text: `👑 ${config.botName} • تطوير: ${config.developer}` },
      nativeFlowMessage: {
        messageParamsJson: '',
        buttons: [
          {
            name: 'single_select',
            buttonParamsJson: JSON.stringify({
              title: '⚡ تصفّح الأقسام',
              sections
            })
          },
          {
            name: 'quick_reply',
            buttonParamsJson: JSON.stringify({
              display_text: '🤖 تنصيب فرعي',
              id: '.تنصيب'
            })
          },
          {
            name: 'cta_url',
            buttonParamsJson: JSON.stringify({
              display_text: '📢 القناة الرسمية',
              url: config.channelLink || 'https://whatsapp.com/channel/0029VbBvRjeHrDZmSEd8sV12',
              merchant_url: config.channelLink || 'https://whatsapp.com/channel/0029VbBvRjeHrDZmSEd8sV12'
            })
          },
          {
            name: 'quick_reply',
            buttonParamsJson: JSON.stringify({
              display_text: '📜 كل الأوامر',
              id: '.كل_الاوامر'
            })
          }
        ]
      }
    };

    const waMsg = generateWAMessageFromContent(
      jid,
      {
        viewOnceMessage: {
          message: {
            messageContextInfo: {
              deviceListMetadata: {},
              deviceListMetadataVersion: 2
            },
            interactiveMessage: proto.Message.InteractiveMessage.create(interactiveMessage)
          }
        }
      },
      {
        userJid: sock.user?.id,
        quoted: (quoted && !quoted.key?.fromMe) ? quoted : undefined
      }
    );

    return await sock.relayMessage(jid, waMsg.message, {
      messageId: waMsg.key.id,
      additionalNodes: [
        {
          tag: 'biz',
          attrs: {},
          content: [
            {
              tag: 'interactive',
              attrs: { type: 'native_flow', v: '1' },
              content: [{ tag: 'native_flow', attrs: { name: 'mixed' } }]
            }
          ]
        }
      ]
    });
  } catch (err) {
    console.error('⚠️ تعذر إرسال الواجهة التفاعلية، إرسال النسخة النصية:', err.message);
    const quoteOpt = (quoted && !quoted.key?.fromMe) ? { quoted } : {};
    const cap = `${headerTitle}\n${bodyText}\n\n${mainMenu(pushName, u, latency)}`;
    try {
      return await sock.sendMessage(jid, { image: getFixedBannerMedia(), caption: cap.slice(0, 1020) }, quoteOpt);
    } catch {
      return await sock.sendMessage(jid, { text: cap }, quoteOpt);
    }
  }
}

/**
 * إرسال أوامر قسم معين مع زر تفاعلي وقائمة بأوامر ذلك القسم
 */
export async function sendSectionMenuWithCommands(sock, jid, num, quoted = null) {
  const s = sectionsList[num - 1];
  if (!s) {
    const quoteOpt = (quoted && !quoted.key?.fromMe) ? { quoted } : {};
    return sock.sendMessage(jid, { text: `❌ رقم القسم غير صحيح! اختر من 1 إلى ${sectionsList.length}.` }, quoteOpt);
  }

  const list = uniqueCommands().filter(c => c.section === s.key);
  const bodyText = sectionMenu(num);

  const rows = list.slice(0, 10).map(c => ({
    header: c.owner ? '👑 مطور' : c.admin ? '🛡️ أدمن' : '🔹 عام',
    title: `${config.prefix}${c.name}`,
    description: (c.desc || 'تشغيل الأمر مباشرة').slice(0, 60),
    id: `${config.prefix}${c.name}`
  }));

  rows.push({
    header: '🔙 تنقل',
    title: 'القائمة الرئيسية',
    description: 'العودة لجميع أقسام البوت',
    id: '.اوامر'
  });

  const sections = [
    {
      title: `أوامر قسم ${s.name}`,
      rows
    }
  ];

  return await sendNativeFlowList(sock, jid, {
    headerTitle: `${s.emoji} قسم ${s.name}`,
    body: bodyText,
    footer: `⚡ ${config.botName} • إجمالي الأوامر: ${list.length}`,
    buttonTitle: `⚡ اضغط لاختيار أمر من قسم ${s.name}`,
    sections
  }, quoted);
}
