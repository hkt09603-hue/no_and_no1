// ══════════════════════════════════════════════════════════════
// 🚀 NO & NO — ميزات واتساب الحديثة الحقيقية (Baileys 7.4.0 Magic Pack)
// 2) .حزمة_ستيكر  •  3) .البوم  •  4) .حدث  •  5) .زر_نسخ
// 6) .كروت_تفاعلية  •  7) .تثبيت_ذكي  •  8) .ستيكر_متحرك_تفاعل  •  9) .تحويل_صورة_لدائري
// ══════════════════════════════════════════════════════════════

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import sharp from 'sharp';
import ffmpegStatic from 'ffmpeg-static';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import config from '../../config.js';

const FFMPEG_BIN = (ffmpegStatic && fs.existsSync(ffmpegStatic))
  ? ffmpegStatic
  : ((ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path)) ? ffmpegInstaller.path : 'ffmpeg');
import { generateWAMessageFromContent, prepareWAMessageMedia, proto } from '../../lib/baileys.js';
import { getFixedBannerMedia } from '../../lib/theme_engine.js';
import { addStickerExif } from '../../lib/sound_sticker.js';

const execFileAsync = promisify(execFile);

// ذاكرة مؤقتة لتجميع صور وفيديوهات الألبوم لكل مستخدم في الشات
const albumDrafts = new Map();

function makeDraftKey(jid, sender) {
  return `${jid}:${sender || ''}`;
}

function parseEventStartDate(rawTime) {
  const s = String(rawTime || '').trim();
  if (!s) return new Date(Date.now() + 60 * 60 * 1000); // بعد ساعة افتراضياً

  // بعد X دقيقة/ساعة/يوم
  const rel = s.match(/(\d+)\s*(د|دقيقة|دقايق|m|min|س|ساعة|ساعات|h|hr|ي|يوم|ايام|d|day)/i);
  if (rel) {
    const n = parseInt(rel[1], 10);
    const u = rel[2].toLowerCase();
    const mult = /^(د|m)/.test(u) ? 60000 : /^(س|h)/.test(u) ? 3600000 : 86400000;
    return new Date(Date.now() + n * mult);
  }

  // وقت بصيغة YYYY-MM-DD HH:mm أو HH:mm
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed) && parsed > Date.now() - 60000) return new Date(parsed);

  const hm = s.match(/^(\d{1,2}):(\d{2})$/);
  if (hm) {
    const d = new Date();
    d.setHours(parseInt(hm[1], 10), parseInt(hm[2], 10), 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return d;
  }

  return new Date(Date.now() + 60 * 60 * 1000);
}

async function makeBadgeStickerPng(color1, color2, text) {
  const svg = `
    <svg width="512" height="512" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${color1}"/>
          <stop offset="100%" stop-color="${color2}"/>
        </linearGradient>
      </defs>
      <circle cx="256" cy="256" r="224" fill="url(#g)" stroke="#ffffff" stroke-width="14"/>
      <text x="256" y="268" text-anchor="middle" dominant-baseline="middle"
            font-family="DejaVu Sans, Noto Sans Arabic, Arial, sans-serif"
            font-size="112" font-weight="900" fill="#ffffff">${text}</text>
    </svg>
  `;
  return sharp(Buffer.from(svg)).webp({ quality: 92 }).toBuffer();
}

export default [
  // 2) .حزمة_ستيكر — إرسال Sticker Pack رسمية قابلة للتثبيت بضغطة واحدة
  {
    name: 'حزمة_ستيكر',
    aliases: ['باك_ستيكر', 'sticker_pack', 'حزمة_ملصقات'],
    desc: 'إرسال حزمة ملصقات (Sticker Pack) رسمية كاملة قابلة للتثبيت في واتساب بضغطة واحدة',
    usage: ['.حزمة_ستيكر', '.حزمة_ستيكر <اسم الحزمة>'],
    async run({ sock, jid, m, text, getMedia, pushName, reply, react }) {
      await react('🎁');
      const packName = String(text || `حزمة ${config.botName}`).trim().slice(0, 40);
      const publisher = pushName || config.botName;

      try {
        const media = await getMedia(['imageMessage', 'stickerMessage']).catch(() => null);
        const badgePath = path.join(process.cwd(), 'assets', 'verified_badge.webp');
        const badgeBuf = fs.existsSync(badgePath)
          ? fs.readFileSync(badgePath)
          : await makeBadgeStickerPng('#38bdf8', '#0284c7', '✓');

        const pub = `${config.botName} • ${config.developer}`;
        const stickers = [];
        if (media?.buffer) {
          const userStk = await sharp(media.buffer)
            .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .webp({ quality: 90 })
            .toBuffer();
          stickers.push({ data: addStickerExif(userStk, packName, pub), emojis: ['🔥', '✨'] });
        }

        stickers.push(
          { data: addStickerExif(badgeBuf, packName, pub), emojis: ['☑️', '💎'] },
          { data: addStickerExif(await makeBadgeStickerPng('#8b5cf6', '#ec4899', 'VIP'), packName, pub), emojis: ['👑', '⭐'] },
          { data: addStickerExif(await makeBadgeStickerPng('#10b981', '#06b6d4', 'OK'), packName, pub), emojis: ['✅', '👍'] }
        );

        const coverPng = await sharp(stickers[0].data)
          .resize(96, 96, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
          .png()
          .toBuffer();

        await sock.sendMessage(jid, {
          stickerPack: {
            name: packName,
            publisher: pub,
            description: `حزمة ملصقات رسمية — حقوق: ${config.botName}`,
            cover: coverPng,
            stickers
          }
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر إرسال حزمة الستيكر: ${e.message}`);
      }
    }
  },

  // 3) .البوم — تجميع صور/فيديوهات وإرسالها كألبوم واتساب واحد حقيقي
  {
    name: 'البوم',
    aliases: ['ألبوم', 'album'],
    desc: 'تجميع عدة صور/فيديوهات وإرسالها كألبوم واتساب واحد حقيقي متماسك',
    usage: [
      'رد على صورة/فيديو واكتب: .البوم اضف',
      'بعد التجميع اكتب: .البوم ارسال',
      'لإلغاء المسودة: .البوم مسح'
    ],
    async run({ sock, jid, m, sender, args, getMedia, reply, react }) {
      const key = makeDraftKey(jid, sender);
      const sub = String(args?.[0] || '').trim().toLowerCase();

      if (['مسح', 'clear', 'الغاء', 'إلغاء'].includes(sub)) {
        albumDrafts.delete(key);
        return reply('🗑️ تم مسح مسودة الألبوم.');
      }

      if (['ارسال', 'إرسال', 'send', 'نشر'].includes(sub)) {
        const items = albumDrafts.get(key) || [];
        if (items.length < 2) {
          return reply('ℹ️ أضف على الأقل *صورتين أو فيديوهين* أولاً باستخدام `.البوم اضف` بالرد عليها.');
        }

        await react('📸');
        try {
          const expectedImageCount = items.filter(i => i.kind === 'image').length;
          const expectedVideoCount = items.filter(i => i.kind === 'video').length;

          const parentMsg = await sock.sendMessage(jid, {
            album: { expectedImageCount, expectedVideoCount }
          }, { quoted: m });

          const albumParentKey = parentMsg?.key;
          if (!albumParentKey) throw new Error('لم يتم إنشاء حاوية الألبوم.');

          for (const it of items) {
            if (it.kind === 'video') {
              await sock.sendMessage(jid, {
                video: it.buffer,
                mimetype: it.mime || 'video/mp4',
                caption: it.caption || '',
                albumParentKey
              });
            } else {
              await sock.sendMessage(jid, {
                image: it.buffer,
                mimetype: it.mime || 'image/jpeg',
                caption: it.caption || '',
                albumParentKey
              });
            }
          }

          albumDrafts.delete(key);
          await react('✅');
          return;
        } catch (e) {
          await react('❌');
          return reply(`❌ تعذر إرسال الألبوم: ${e.message}`);
        }
      }

      // إضافة صورة أو فيديو إلى مسودة الألبوم
      const media = await getMedia(['imageMessage', 'videoMessage']).catch(() => null);
      if (media?.buffer) {
        const kind = media.type === 'videoMessage' ? 'video' : 'image';
        const list = albumDrafts.get(key) || [];
        if (list.length >= 10) {
          return reply('⚠️ الحد الأقصى للألبوم الواحد هو 10 عناصر. اكتب `.البوم ارسال`.');
        }
        list.push({
          kind,
          buffer: media.buffer,
          mime: media.mime || (kind === 'video' ? 'video/mp4' : 'image/jpeg'),
          caption: args.slice(sub === 'اضف' || sub === 'أضف' || sub === 'add' ? 1 : 0).join(' ').trim()
        });
        albumDrafts.set(key, list);
        await react('➕');
        return reply(
          `✅ تمت إضافة ${kind === 'video' ? 'فيديو' : 'صورة'} للألبوم (*${list.length}/10*).\n` +
          `• أضف المزيد: رد على صورة/فيديو واكتب \`.البوم اضف\`\n` +
          `• لإرسال الألبوم الآن: \`.البوم ارسال\``
        );
      }

      const curCount = (albumDrafts.get(key) || []).length;
      return reply(
        `╭━━━〔 📸 *صانع ألبومات واتساب الحقيقية* 〕━━━╮\n` +
        `│ 📦 العناصر المحفوظة حالياً: *${curCount}*\n│\n` +
        `│ 1️⃣ رد على أي صورة/فيديو واكتب: \`.البوم اضف\`\n` +
        `│ 2️⃣ بعد تجميع صورتين أو أكثر: \`.البوم ارسال\`\n` +
        `│ 3️⃣ لإلغاء المسودة: \`.البوم مسح\`\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 4) .حدث — كرت فعالية / إيفنت رسمي في واتساب مع أزرار حضور
  {
    name: 'حدث',
    aliases: ['ايفنت', 'فعالية', 'event'],
    desc: 'إنشاء كرت فعالية/إيفنت رسمي داخل واتساب مع زر (سأحضر / لن أحضر)',
    usage: ['.حدث بطولة ببجي | 2س | التسجيل مفتوح للجميع'],
    async run({ sock, jid, m, text, reply, react }) {
      const raw = String(text || '').trim();
      if (!raw) {
        return reply(
          '📅 *طريقة إنشاء حدث رسمي في واتساب:*\n' +
          '`.حدث <العنوان> | <الوقت> | <الوصف>`\n\n' +
          'مثال:\n`.حدث سهرة ألعاب وتحديات | 2س | الجائزة رصيد في بنك البوت`'
        );
      }

      const [nameRaw, timeRaw = '', descRaw = ''] = raw.split('|').map(s => s.trim());
      const name = (nameRaw || 'فعالية جديدة').slice(0, 100);
      const startDate = parseEventStartDate(timeRaw);
      const endDate = new Date(startDate.getTime() + 2 * 60 * 60 * 1000);

      await react('📅');
      try {
        await sock.sendMessage(jid, {
          event: {
            name,
            description: descRaw || `فعالية منظّمة عبر بوت ${config.botName}`,
            startDate,
            endDate
          }
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر إنشاء الحدث: ${e.message}`);
      }
    }
  },

  // 5) .زر_نسخ — رسالة بزر نسخ حقيقي داخل واتساب (cta_copy)
  {
    name: 'زر_نسخ',
    aliases: ['نسخ_زر', 'copy_btn'],
    desc: 'إرسال رسالة تحتوي على زر حقيقي (نسخ النص) ينسخ الكود أو الرابط بضغطة واحدة',
    usage: ['.زر_نسخ https://example.com', '.زر_نسخ النص المطلوب نسخه'],
    async run({ sock, jid, m, text, quotedText, reply, react }) {
      const copyVal = String(text || quotedText || '').trim();
      if (!copyVal) {
        return reply('💡 اكتب النص أو الرابط المطلوب عمل زر نسخ له (أو رد على رسالة):\nمثال: `.زر_نسخ https://whatsapp.com`');
      }

      await react('📋');
      try {
        const waMsg = generateWAMessageFromContent(
          jid,
          {
            viewOnceMessage: {
              message: {
                messageContextInfo: {
                  deviceListMetadata: {},
                  deviceListMetadataVersion: 2
                },
                interactiveMessage: proto.Message.InteractiveMessage.create({
                  body: { text: `📋 *اضغط الزر بالأسفل لنسخ النص مباشرة:*\n\n${copyVal.slice(0, 800)}` },
                  footer: { text: `${config.botName} • Copy Button` },
                  nativeFlowMessage: {
                    messageParamsJson: '',
                    buttons: [
                      {
                        name: 'cta_copy',
                        buttonParamsJson: JSON.stringify({
                          display_text: '📋 نسخ النص',
                          id: 'copy_1',
                          copy_code: copyVal
                        })
                      }
                    ]
                  }
                })
              }
            }
          },
          { quoted: (m && !m.key?.fromMe) ? m : undefined }
        );
        await sock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر إرسال زر النسخ: ${e.message}`);
      }
    }
  },

  // 6) .كروت_تفاعلية — سلايدر كروت أفقية (Carousel) حقيقي داخل واتساب
  {
    name: 'كروت_تفاعلية',
    aliases: ['كاروسيل', 'سلايدر', 'carousel'],
    desc: 'عرض أشهر أقسام ومميزات البوت في كروت أفقية متحركة (Carousel Slider) داخل واتساب',
    usage: ['.كروت_تفاعلية'],
    async run({ sock, jid, m, reply, react }) {
      await react('🎠');
      try {
        const bannerBuf = getFixedBannerMedia();
        let headerMedia = null;
        if (bannerBuf && typeof prepareWAMessageMedia === 'function') {
          try {
            const uploaded = await prepareWAMessageMedia({ image: bannerBuf }, { upload: sock.waUploadToServer });
            headerMedia = uploaded?.imageMessage || null;
          } catch {}
        }

        const cardsData = [
          {
            title: '🤖 الذكاء الاصطناعي والوسائط',
            body: 'تحليل الصور والفيديوهات والفويسات والملفات عبر Gemini 2.5 Flash.',
            btnText: 'فتح الذكاء',
            btnId: '.ai'
          },
          {
            title: '📸 استوديو الصور والفلاتر',
            body: 'تعديل صور حقيقي بـ FLUX.1-Kontext + 20 فلتر وتغبيش وبورتريه.',
            btnText: 'استوديو الصور',
            btnId: '.استوديو_الصور'
          },
          {
            title: '🎙️ الدوبلاج ونبرات الصوت',
            body: 'تحويل أي نص لصوت بشري واقعي ودوبلاج درامي وإخباري ورعب.',
            btnText: 'جرب الدوبلاج',
            btnId: '.دوبلاج'
          },
          {
            title: '🛰️ أدوات OSINT والفحص',
            body: 'PhoneInfoga الكاملة، فحص الحسابات، الدومينات، وروابط البحث العامة.',
            btnText: 'فحص رقم',
            btnId: '.phoneinfoga'
          }
        ];

        const cards = cardsData.map(c => proto.Message.InteractiveMessage.create({
          header: proto.Message.InteractiveMessage.Header.create({
            title: c.title,
            hasMediaAttachment: Boolean(headerMedia),
            ...(headerMedia ? { imageMessage: headerMedia } : {})
          }),
          body: { text: c.body },
          footer: { text: config.botName },
          nativeFlowMessage: {
            messageParamsJson: '',
            buttons: [
              {
                name: 'quick_reply',
                buttonParamsJson: JSON.stringify({
                  display_text: c.btnText,
                  id: c.btnId
                })
              },
              {
                name: 'cta_url',
                buttonParamsJson: JSON.stringify({
                  display_text: 'قناة البوت',
                  url: config.channelLink,
                  merchant_url: config.channelLink
                })
              }
            ]
          }
        }));

        const waMsg = generateWAMessageFromContent(
          jid,
          {
            viewOnceMessage: {
              message: {
                messageContextInfo: {
                  deviceListMetadata: {},
                  deviceListMetadataVersion: 2
                },
                interactiveMessage: proto.Message.InteractiveMessage.create({
                  body: { text: `✨ *اسحب الكروت يمين وشمال لاستكشاف ${config.botName}:*` },
                  footer: { text: `👑 تطوير: ${config.developer}` },
                  carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.create({
                    cards,
                    messageVersion: 1
                  })
                })
              }
            }
          },
          { quoted: (m && !m.key?.fromMe) ? m : undefined }
        );

        await sock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر إرسال الكروت التفاعلية: ${e.message}`);
      }
    }
  },

  // 7) .تثبيت_ذكي — تثبيت أو إلغاء تثبيت أي رسالة رسمياً في أعلى الجروب
  {
    name: 'تثبيت_ذكي',
    aliases: ['تثبيت_رسالة', 'pin_msg'],
    desc: 'تثبيت الرسالة التي ترد عليها رسمياً في أعلى الجروب (24 ساعة / 7 أيام / 30 يوم) أو إلغاء التثبيت',
    usage: ['رد على رسالة واكتب: .تثبيت_ذكي 24س', '.تثبيت_ذكي 7ي', '.تثبيت_ذكي 30ي', '.تثبيت_ذكي الغاء'],
    admin: true,
    group: true,
    botAdmin: true,
    async run({ sock, jid, quoted, args, reply, react }) {
      if (!quoted?.id) {
        return reply('📌 *قم بالرد على الرسالة المراد تثبيتها* واكتب:\n• `.تثبيت_ذكي 24س`\n• `.تثبيت_ذكي 7ي`\n• `.تثبيت_ذكي 30ي`\n• `.تثبيت_ذكي الغاء`');
      }

      const dur = String(args?.[0] || '24س').trim().toLowerCase();
      const targetKey = {
        remoteJid: jid,
        fromMe: Boolean(quoted.participant === sock.user?.id),
        id: quoted.id,
        participant: quoted.participant || undefined
      };

      const isUnpin = ['الغاء', 'إلغاء', 'فك', 'unpin', 'remove'].includes(dur);
      let timeSec = 86400; // 24 ساعة
      let label = '24 ساعة';
      if (/30|شهر|month/.test(dur)) { timeSec = 2592000; label = '30 يوماً'; }
      else if (/7|اسبوع|أسبوع|week/.test(dur)) { timeSec = 604800; label = '7 أيام'; }

      await react('📌');
      try {
        await sock.sendMessage(jid, {
          pin: targetKey,
          type: isUnpin ? proto.PinInChat.Type.UNPIN_FOR_ALL : proto.PinInChat.Type.PIN_FOR_ALL,
          ...(isUnpin ? {} : { time: timeSec })
        });
        return reply(isUnpin ? '📌 تم إلغاء تثبيت الرسالة.' : `📌 *تم تثبيت الرسالة رسمياً لمدة ${label}!*`);
      } catch (e) {
        return reply(`❌ تعذر تنفيذ التثبيت: ${e.message}`);
      }
    }
  },

  // 8) .ستيكر_متحرك_تفاعل — تفاعل بستيكر (متحرك أو ثابت) على أي رسالة
  {
    name: 'ستيكر_متحرك_تفاعل',
    aliases: ['رياكت_متحرك', 'تفاعل_ستيكر', 'sticker_react'],
    desc: 'وضع ستيكر (متحرك أو ثابت) كـ Reaction فوق أي رسالة ترد عليها',
    usage: ['رد على رسالة واكتب: .ستيكر_متحرك_تفاعل', 'أو رد على ستيكر واكتب: .تفاعل_ستيكر'],
    async run({ sock, jid, m, quoted, getMedia, reply, react }) {
      const targetKey = quoted?.id
        ? {
            remoteJid: jid,
            fromMe: Boolean(quoted.participant === sock.user?.id),
            id: quoted.id,
            participant: quoted.participant || undefined
          }
        : m.key;

      try {
        const media = await getMedia(['stickerMessage']).catch(() => null);
        const badgePath = path.join(process.cwd(), 'assets', 'verified_badge.webp');
        let stickerBuf = media?.buffer || (fs.existsSync(badgePath) ? fs.readFileSync(badgePath) : null);
        let isAnimated = Boolean(m.message?.extendedTextMessage?.contextInfo?.quotedMessage?.stickerMessage?.isAnimated);

        if (!stickerBuf) {
          stickerBuf = await makeBadgeStickerPng('#38bdf8', '#0284c7', '✓');
          isAnimated = false;
        }

        await sock.sendMessage(jid, {
          stickerReaction: {
            key: targetKey,
            sticker: stickerBuf,
            isAnimated,
            width: 512,
            height: 512
          }
        });
      } catch (e) {
        await react('☑️');
        return reply(`⚠️ تعذر التفاعل بالستيكر: ${e.message}`);
      }
    }
  },

  // 9) .تحويل_صورة_لدائري — تحويل أي صورة ثابتة إلى فيديو دائري متحرك (PTV)
  {
    name: 'تحويل_صورة_لدائري',
    aliases: ['صورة_لدائري', 'img2ptv'],
    desc: 'تحويل أي صورة ثابتة إلى فيديو دائري متحرك (PTV) بتأثير نبض وزووم سينمائي',
    usage: ['رد على أي صورة واكتب: .تحويل_صورة_لدائري'],
    async run({ sock, jid, m, getMedia, reply, react }) {
      const media = await getMedia(['imageMessage', 'stickerMessage']).catch(() => null);
      if (!media?.buffer) {
        return reply('🖼️ *ابعت صورة أو اعمل رد عليها* واكتب: *.تحويل_صورة_لدائري* لتحويلها لفيديو دائري متحرك!');
      }

      await react('⭕');
      const tmpIn = path.join(os.tmpdir(), `img2ptv_${Date.now()}.jpg`);
      const tmpOut = path.join(os.tmpdir(), `img2ptv_${Date.now()}.mp4`);
      try {
        const sqBuf = await sharp(media.buffer)
          .resize(480, 480, { fit: 'cover' })
          .jpeg({ quality: 92 })
          .toBuffer();
        fs.writeFileSync(tmpIn, sqBuf);

        await execFileAsync(FFMPEG_BIN, [
          '-y',
          '-loop', '1',
          '-i', tmpIn,
          '-t', '5',
          '-vf', "scale=640:640,zoompan=z='min(zoom+0.0025,1.18)':d=125:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=480x480:fps=25,format=yuv420p",
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', '26',
          '-an',
          '-movflags', '+faststart',
          tmpOut
        ], { timeout: 35000 });

        const vidBuf = fs.readFileSync(tmpOut);
        await sock.sendMessage(jid, {
          video: vidBuf,
          ptv: true,
          mimetype: 'video/mp4'
        }, { quoted: m });
        await react('✅');
      } catch (e) {
        await react('❌');
        return reply(`❌ تعذر تحويل الصورة لفيديو دائري: ${e.message}`);
      } finally {
        try { fs.rmSync(tmpIn, { force: true }); } catch {}
        try { fs.rmSync(tmpOut, { force: true }); } catch {}
      }
    }
  }
];
