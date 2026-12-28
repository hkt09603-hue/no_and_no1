// ══════════════════════════════════════════════════════════════
// 🔎 NO & NO — Multi-Platform Search Engine (Top 10 Results)
// بحث شامل عبر كل المنصات (ويب + يوتيوب + ديليموشن + ويكيبيديا + ريديت + جيتهاب)
// ══════════════════════════════════════════════════════════════

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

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
        if (out.length >= 2) return out;
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function searchDailymotion(q) {
  try {
    const res = await fetch(`https://api.dailymotion.com/videos?search=${encodeURIComponent(q)}&limit=2&fields=title,url`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.list || []).slice(0, 2).map(v => ({
      platform: '🎬 Dailymotion',
      title: String(v.title || q).slice(0, 70),
      url: v.url,
    }));
  } catch {
    return [];
  }
}

async function searchWikiAr(q) {
  try {
    const res = await fetch(`https://ar.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&srlimit=2`, {
      headers: { 'User-Agent': 'NO_AND_NO_BOT/5.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.query?.search || []).slice(0, 2).map(it => ({
      platform: '📚 Wikipedia',
      title: String(it.title || '').slice(0, 70),
      url: `https://ar.wikipedia.org/wiki/${encodeURIComponent(String(it.title || '').replace(/ /g, '_'))}`,
    }));
  } catch {
    return [];
  }
}

async function searchGitHub(q) {
  try {
    const res = await fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&per_page=2`, {
      headers: { 'User-Agent': 'NO_AND_NO_BOT/5.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.items || []).slice(0, 2).map(r => ({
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
    const res = await fetch(`https://www.reddit.com/search.json?q=${encodeURIComponent(q)}&limit=2`, {
      headers: { 'User-Agent': 'NO_AND_NO_BOT/5.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.data?.children || []).slice(0, 2).map(c => ({
      platform: '👽 Reddit',
      title: String(c?.data?.title || '').slice(0, 70),
      url: `https://reddit.com${c?.data?.permalink || ''}`,
    })).filter(x => x.title && x.url.length > 20);
  } catch {
    return [];
  }
}

async function searchWebBing(q) {
  try {
    const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(q)}&count=6`, {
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
      let platform = '🌐 Web';
      if (/tiktok\.com/i.test(url)) platform = '🎵 TikTok';
      else if (/instagram\.com/i.test(url)) platform = '📸 Instagram';
      else if (/facebook\.com|fb\.watch/i.test(url)) platform = '📘 Facebook';
      else if (/twitter\.com|x\.com/i.test(url)) platform = '𝕏 X';
      else if (/youtube\.com|youtu\.be/i.test(url)) platform = '▶️ YouTube';
      else if (/t\.me/i.test(url)) platform = '✈️ Telegram';
      out.push({ platform, title: title.slice(0, 70), url });
      if (out.length >= 6) break;
    }
    return out;
  } catch {
    return [];
  }
}

async function searchFacebook(q) {
  try {
    const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent('site:facebook.com ' + q)}&count=5`, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'ar,en;q=0.9' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const out = [];
    const matches = [...html.matchAll(/<li class="b_algo"[\s\S]*?<a[^>]+href="(https?:\/\/[^"]*facebook\.com[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)];
    for (const m of matches) {
      const url = m[1].replace(/&amp;/g, '&');
      const title = m[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
      if (!title || !url) continue;
      out.push({ platform: '📘 Facebook', title: title.slice(0, 70), url });
      if (out.length >= 2) break;
    }
    return out;
  } catch {
    return [];
  }
}

export default [
  {
    name: 'بحث_شامل',
    aliases: ['بحث_الكل', 'بحث_منصات', 'ميتا_بحث', 'multisearch'],
    category: 'search',
    desc: 'بحث ذكي في كل المنصات (ويب، يوتيوب، تيك توك، فيس، انستا، ويكيبيديا، ريديت، جيتهاب) وعرض أول 10 نتائج',
    usage: ['.بحث_شامل <كلمة البحث>'],
    async run({ text, quotedText, reply, react }) {
      const q = (text || quotedText || '').trim();
      if (!q) {
        return reply(
          '🔎 *ابعت كلمة البحث بعد الأمر يا شبح!*\n' +
          'مثال: `.بحث_شامل الذكاء الاصطناعي`\n' +
          'أو: `.بحث_شامل عمرو دياب`'
        );
      }

      await react('🔎');
      const batches = await Promise.allSettled([
        searchFacebook(q),
        searchYouTube(q),
        searchWebBing(q),
        searchWikiAr(q),
        searchDailymotion(q),
        searchGitHub(q),
        searchReddit(q),
      ]);

      const seen = new Set();
      const results = [];
      for (const b of batches) {
        if (b.status !== 'fulfilled' || !Array.isArray(b.value)) continue;
        for (const item of b.value) {
          if (!item?.url || seen.has(item.url)) continue;
          seen.add(item.url);
          results.push(item);
        }
      }

      const top10 = results.slice(0, 10);
      if (!top10.length) {
        return reply(`❌ ملقيتش نتائج لـ "*${q}*" حالياً يا دولي، جرب كلمة تانية.`);
      }

      const body = top10
        .map((r, i) => `│ ${String(i + 1).padStart(2, '0')}. *${r.platform}* — ${r.title}\n│    ${r.url}`)
        .join('\n│\n');

      await react('✅');
      return reply(
        `╭━━━〔 🔎 *بحث شامل: ${q}* 〕━━━╮\n` +
        `│ 📦 أول *${top10.length}* نتائج من كل المنصات:\n│\n` +
        `${body}\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
      );
    }
  }
];
