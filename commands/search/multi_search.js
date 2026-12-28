// ══════════════════════════════════════════════════════════════
// 🔎 NO & NO — Multi-Platform Search Engine + Facebook Search
// بحث شامل متجدد في كل مرة (نتائج مختلفة مع كل بحث) + أمر .بحث_فيس مخصص
// ══════════════════════════════════════════════════════════════

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickFreshResults(cacheKey, pool, count = 10) {
  global.__searchSeenCache ??= new Map();
  const seenSet = global.__searchSeenCache.get(cacheKey) || new Set();

  let fresh = pool.filter(it => it?.url && !seenSet.has(it.url));
  if (fresh.length < Math.min(count, pool.length)) {
    // خلّصنا كل النتائج المتاحة — نعيد التدوير من جديد بترتيب مختلف
    seenSet.clear();
    fresh = [...pool];
  }

  const chosen = shuffle(fresh).slice(0, count);
  for (const it of chosen) seenSet.add(it.url);
  if (seenSet.size > 150) seenSet.clear();
  global.__searchSeenCache.set(cacheKey, seenSet);
  if (global.__searchSeenCache.size > 200) {
    const firstKey = global.__searchSeenCache.keys().next().value;
    global.__searchSeenCache.delete(firstKey);
  }
  return chosen;
}

function getSearchPage(cacheKey) {
  global.__searchPageCache ??= new Map();
  const prev = global.__searchPageCache.get(cacheKey) || 0;
  const next = (prev % 4) + 1; // يتنقل بين الصفحات 1..4 مع كل بحث
  global.__searchPageCache.set(cacheKey, next);
  return prev; // 0, 1, 2, 3
}

async function searchYouTube(q) {
  try {
    const res = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=ar`, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'ar,en;q=0.9' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (!m) return [];
    const data = JSON.parse(m[1]);
    const contents = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
    const out = [];
    for (const sec of contents) {
      for (const it of (sec?.itemSectionRenderer?.contents || [])) {
        const vr = it?.videoRenderer;
        if (!vr?.videoId) continue;
        const title = vr.title?.runs?.map(r => r.text).join('') || '';
        if (!title) continue;
        out.push({
          platform: '▶️ YouTube',
          title: title.slice(0, 70),
          url: `https://youtu.be/${vr.videoId}`,
        });
        if (out.length >= 8) return out;
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function searchDailymotion(q, page = 1) {
  try {
    const res = await fetch(`https://api.dailymotion.com/videos?search=${encodeURIComponent(q)}&page=${page}&limit=6&fields=title,url`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.list || []).map(v => ({
      platform: '🎬 Dailymotion',
      title: String(v.title || q).slice(0, 70),
      url: v.url,
    }));
  } catch {
    return [];
  }
}

async function searchWikiAr(q, offset = 0) {
  try {
    const res = await fetch(`https://ar.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&sroffset=${offset}&format=json&srlimit=5`, {
      headers: { 'User-Agent': 'NO_AND_NO_BOT/5.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.query?.search || []).map(it => ({
      platform: '📚 Wikipedia',
      title: String(it.title || '').slice(0, 70),
      url: `https://ar.wikipedia.org/wiki/${encodeURIComponent(String(it.title || '').replace(/ /g, '_'))}`,
    }));
  } catch {
    return [];
  }
}

async function searchGitHub(q, page = 1) {
  try {
    const res = await fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&page=${page}&per_page=5`, {
      headers: { 'User-Agent': 'NO_AND_NO_BOT/5.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.items || []).map(r => ({
      platform: '🐙 GitHub',
      title: `${r.full_name} (⭐ ${r.stargazers_count || 0})`.slice(0, 70),
      url: r.html_url,
    }));
  } catch {
    return [];
  }
}

async function searchReddit(q) {
  try {
    const res = await fetch(`https://www.reddit.com/search.json?q=${encodeURIComponent(q)}&limit=6&sort=relevance`, {
      headers: { 'User-Agent': 'NO_AND_NO_BOT/5.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.data?.children || []).map(c => ({
      platform: '👽 Reddit',
      title: String(c?.data?.title || '').slice(0, 70),
      url: `https://reddit.com${c?.data?.permalink || ''}`,
    })).filter(x => x.title && x.url.length > 20);
  } catch {
    return [];
  }
}

async function searchBingSite(query, platformOverride = null, first = 1, max = 10) {
  try {
    const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}&first=${first}&count=10`, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'ar,en;q=0.9' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const out = [];
    const matches = [...html.matchAll(/<li class="b_algo"[\s\S]*?<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
    for (const m of matches) {
      const url = m[1].replace(/&amp;/g, '&');
      const title = m[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
      if (!title || !url) continue;
      let platform = platformOverride || '🌐 Web';
      if (!platformOverride) {
        if (/tiktok\.com/i.test(url)) platform = '🎵 TikTok';
        else if (/instagram\.com/i.test(url)) platform = '📸 Instagram';
        else if (/facebook\.com|fb\.watch/i.test(url)) platform = '📘 Facebook';
        else if (/twitter\.com|x\.com/i.test(url)) platform = '𝕏 X';
        else if (/youtube\.com|youtu\.be/i.test(url)) platform = '▶️ YouTube';
        else if (/t\.me/i.test(url)) platform = '✈️ Telegram';
      }
      out.push({ platform, title: title.slice(0, 70), url });
      if (out.length >= max) break;
    }
    return out;
  } catch {
    return [];
  }
}

async function searchFacebook(q, pageIdx = 0, max = 10) {
  const first = pageIdx * 10 + 1;
  const r = await searchBingSite(`site:facebook.com ${q}`, '📘 Facebook', first, max);
  const filtered = r.filter(x => /facebook\.com|fb\.watch/i.test(x.url));
  return filtered.length ? filtered : r;
}

export default [
  // 1. البحث الشامل (يتجدد بنتائج مختلفة مع كل مرة)
  {
    name: 'بحث_شامل',
    aliases: ['بحث_الكل', 'بحث_منصات', 'ميتا_بحث', 'multisearch'],
    category: 'search',
    desc: 'بحث ذكي متجدد في كل المنصات (ويب، يوتيوب، فيس بوك، تيك توك، انستا، ويكيبيديا، ريديت، جيتهاب) وعرض 10 نتائج مختلفة كل مرة',
    usage: ['.بحث_شامل <كلمة البحث>'],
    async run({ text, quotedText, reply, react }) {
      const q = (text || quotedText || '').trim();
      if (!q) {
        return reply(
          '🔎 *ابعت كلمة البحث بعد الأمر يا شبح!*\n' +
          'مثال: `.بحث_شامل الذكاء الاصطناعي`\n' +
          '💡 كل ما تبحث تاني عن نفس الكلمة هيجيبلك *نتائج مختلفة*.'
        );
      }

      await react('🔎');
      const cacheKey = `all:${q.toLowerCase()}`;
      const pageIdx = getSearchPage(cacheKey);
      const batches = await Promise.allSettled([
        searchFacebook(q, pageIdx, 6),
        searchYouTube(q),
        searchBingSite(q, null, pageIdx * 10 + 1, 8),
        searchWikiAr(q, pageIdx * 3),
        searchDailymotion(q, pageIdx + 1),
        searchGitHub(q, pageIdx + 1),
        searchReddit(q),
      ]);

      const seen = new Set();
      const pool = [];
      for (const b of batches) {
        if (b.status !== 'fulfilled' || !Array.isArray(b.value)) continue;
        for (const item of b.value) {
          if (!item?.url || seen.has(item.url)) continue;
          seen.add(item.url);
          pool.push(item);
        }
      }

      const top10 = pickFreshResults(cacheKey, pool, 10);
      if (!top10.length) {
        return reply(`❌ ملقيتش نتائج لـ "*${q}*" حالياً يا دولي، جرب كلمة تانية.`);
      }

      const body = top10
        .map((r, i) => `│ ${String(i + 1).padStart(2, '0')}. *${r.platform}* — ${r.title}\n│    ${r.url}`)
        .join('\n│\n');

      await react('✅');
      return reply(
        `╭━━━〔 🔎 *بحث شامل: ${q}* 〕━━━╮\n` +
        `│ 📦 *${top10.length}* نتائج جديدة (جولة #${pageIdx + 1}):\n│\n` +
        `${body}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  },

  // 2. بحث مخصص في فيس بوك فقط (نتائج متجددة كل مرة)
  {
    name: 'بحث_فيس',
    aliases: ['بحث_فيسبوك', 'fbsearch', 'فيس_بحث'],
    category: 'search',
    desc: 'البحث مباشرة داخل فيس بوك (صفحات، جروبات، منشورات، فيديوهات) وعرض 10 نتائج متجددة',
    usage: ['.بحث_فيس <كلمة البحث>'],
    async run({ text, quotedText, reply, react }) {
      const q = (text || quotedText || '').trim();
      if (!q) {
        return reply(
          '📘 *ابعت كلمة البحث للفيس بوك يا شبح!*\n' +
          'مثال: `.بحث_فيس جروبات برمجة`\n' +
          'أو: `.بحث_فيس أخبار مصر`'
        );
      }

      await react('📘');
      const cacheKey = `fb:${q.toLowerCase()}`;
      const pageIdx = getSearchPage(cacheKey);

      const [r1, r2] = await Promise.allSettled([
        searchFacebook(q, pageIdx, 10),
        searchFacebook(q, (pageIdx + 1) % 4, 8),
      ]);

      const seen = new Set();
      const pool = [];
      for (const b of [r1, r2]) {
        if (b.status !== 'fulfilled' || !Array.isArray(b.value)) continue;
        for (const item of b.value) {
          if (!item?.url || seen.has(item.url)) continue;
          seen.add(item.url);
          pool.push(item);
        }
      }

      const top10 = pickFreshResults(cacheKey, pool, 10);
      if (!top10.length) {
        return reply(`❌ ملقيتش نتائج على فيس بوك لـ "*${q}*" حالياً، جرب صياغة تانية.`);
      }

      const body = top10
        .map((r, i) => `│ ${String(i + 1).padStart(2, '0')}. ${r.title}\n│    ${r.url}`)
        .join('\n│\n');

      await react('✅');
      return reply(
        `╭━━━〔 📘 *بحث فيس بوك: ${q}* 〕━━━╮\n` +
        `│ 📦 *${top10.length}* نتائج (جولة #${pageIdx + 1}):\n│\n` +
        `${body}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  }
];
