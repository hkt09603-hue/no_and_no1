// ══════════════════════════════════════════════════════════════
// 📱 أوامر واجهة المستخدم التفاعلية (Carousel & Native UI)
// ══════════════════════════════════════════════════════════════

import { sendCarousel, sendInteractiveButtons, sendInteractiveList } from '../../lib/interactive.js';
import config from '../../config.js';

export default [
  {
    name: 'سلايدر',
    aliases: ['كاروسيل', 'كروت', 'carousel', 'cards'],
    desc: 'عرض أقسام البوت بنظام السلايدر التفاعلي الحديث (كروت تقليب)',
    async run({ sock, jid, m, pushName }) {
      const cards = [
        {
          title: '🌌 إضافات كوانتم 2030 الذكية',
          body: 'توقعات 2030، مجلس الذكاء متعدد العقول، بطاقة الهوية الرقمية، وبصمة الوعي.',
          buttons: [
            { type: 'quick_reply', display_text: '🔮 توقعات 2030', id: '.توقعات_2030 مستقبل البرمجة' },
            { type: 'quick_reply', display_text: '🪪 بطاقتي 2030', id: '.بطاقة_2030' },
            { type: 'quick_reply', display_text: '🛠️ فتح الأدوات', id: '.اوامر 6' }
          ]
        },
        {
          title: '📌 ميزات واتساب الحديثة 2026',
          body: 'تثبيت الرسائل، الرسائل المؤقتة، الفيديو الدائري، العرض لمرة واحدة، والفعاليات.',
          buttons: [
            { type: 'quick_reply', display_text: '🆕 دليل الميزات', id: '.جديد' },
            { type: 'quick_reply', display_text: '🔊 استيكر صوتي', id: '.استيكر_صوتي' },
            { type: 'cta_url', display_text: '🌐 المنصة السحابية', url: `https://${process.env.RAILWAY_PUBLIC_DOMAIN || 'noandno1-production.up.railway.app'}` }
          ]
        },
        {
          title: '🤖 الذكاء الاصطناعي والصور 4K',
          body: 'شات NO & NO AI، حل الامتحانات، رسم احترافي بـ Flux، وتحليل الصور والملفات.',
          buttons: [
            { type: 'quick_reply', display_text: '🤖 فتح الذكاء', id: '.اوامر 2' },
            { type: 'quick_reply', display_text: '🏛️ مجلس الذكاء', id: '.مجلس_الذكاء نصيحة سريعة' },
            { type: 'cta_copy', display_text: '📋 نسخ أمر الرسم', copy_code: '.flux مدينة مستقبلية 2030' }
          ]
        },
        {
          title: '📥 التحميل والألعاب والبنك',
          body: 'تحميل فائق من تيك توك ويوتيوب وإنستا بدون علامة، وبنك وألعاب تنافسية.',
          buttons: [
            { type: 'quick_reply', display_text: '📥 قسم التحميل', id: '.اوامر 1' },
            { type: 'quick_reply', display_text: '🎮 قسم الألعاب', id: '.اوامر 7' },
            { type: 'quick_reply', display_text: '🏦 حساب البنك', id: '.بنك' }
          ]
        },
        {
          title: '🛡️ الإدارة وحماية الجروب',
          body: 'رادار الجروب الذكي، كاشف المحذوف، صائد العرض لمرة، وإدارة المشرفين بالرد.',
          buttons: [
            { type: 'quick_reply', display_text: '🛡️ قسم الأدمن', id: '.اوامر 4' },
            { type: 'quick_reply', display_text: '📡 رادار الجروب', id: '.رادار_الجروب' }
          ]
        }
      ];

      await sendCarousel(sock, jid, {
        body: `👋 أهلاً بك يا *${pushName}* في واجهة كوانتم 2030 التفاعلية!\nقلّب الكروت يمين وشمال واضغط على أي زر للتنفيذ الفوري:`,
        footer: `⚡ ${config.botName} • QUANTUM 2030`,
        cards
      }, m);
    }
  },

  {
    name: 'قائمة_تفاعلية',
    aliases: ['منيو_تفاعلي', 'اقسام_تفاعلية', 'listmenu'],
    desc: 'عرض قائمة الأقسام المنسدلة التفاعلية (Native List)',
    async run({ sock, jid, m, pushName }) {
      const sections = [
        {
          title: '🌌 الحديث والمميز (2026 - 2030)',
          highlight_label: 'جديد ⚡',
          rows: [
            { title: '🆕 أحدث مميزات البوت وواتساب', description: 'عرض كل الإضافات الجديدة وأوامر 2030', id: '.جديد' },
            { title: '🤖 الذكاء الاصطناعي المتقدم', description: 'شات AI، رسم Flux، وحل الامتحانات', id: '.اوامر 2' },
            { title: '🛠️ الأدوات الذكية و 2030', description: 'توقعات 2030، فحص أمان، وبطاقة الهوية', id: '.اوامر 6' }
          ]
        },
        {
          title: '📥 الوسائط والملصقات والترفيه',
          highlight_label: 'رائج 🔥',
          rows: [
            { title: '📥 التحميل من المنصات', description: 'يوتيوب، تيك توك، إنستا، وفيسبوك', id: '.اوامر 1' },
            { title: '🎨 الملصقات والاستيكر الصوتي', description: 'استيكر بصوت، ملصق دائري، وحزم', id: '.اوامر 3' },
            { title: '🎮 قسم الألعاب والتحديات', description: 'شطرنج، XO، تخمين، وحروب', id: '.اوامر 7' },
            { title: '🏦 البنك والاقتصاد', description: 'رصيد، استثمار، سرقة، وسوق الأسهم', id: '.اوامر 8' }
          ]
        },
        {
          title: '🛡️ الإدارة والمجموعات والخدمات',
          rows: [
            { title: '🛡️ مشرفي المجموعات', description: 'رفع، تنزيل، طرد، ومسح رسائل بالرد', id: '.اوامر 4' },
            { title: '🍃 أوامر المجموعات', description: 'تفاعل، تطقيم، تحديات، وثيم الجروب', id: '.اوامر 5' },
            { title: '🕌 قسم الإسلاميات', description: 'قرآن، أذكار، ومواقيت الصلاة', id: '.اوامر 11' }
          ]
        }
      ];

      await sendInteractiveList(sock, jid, {
        title: `📜 دليل أقسام ${config.botName}`,
        body: `مرحباً بك يا *${pushName}*! اضغط على الزر بالأسفل لاختيار القسم الذي تريده مباشرة بدون كتابة أوامر.`,
        footer: 'اضغط لاختيار القسم ⬇️',
        buttonText: 'تصفح كافة الأقسام 📜',
        sections
      }, m);
    }
  }
];
