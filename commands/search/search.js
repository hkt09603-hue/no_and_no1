// ══════════════════════════════════════════════════════════════
// 🔍 TOKIBOT - REAL SEARCH ENGINES & WIKIPEDIA
// ══════════════════════════════════════════════════════════════

export default [
  {
    name: 'ويكي',
    aliases: ['ويكيبيديا', 'wikipedia', 'wiki'],
    desc: 'البحث في موسوعة ويكيبيديا العالمية باللغة العربية',
    usage: ['.ويكي <موضوع البحث>'],
    async run({ text, reply }) {
      if (!text) return reply('💡 اكتب موضوع البحث: *.ويكي الثقب الأسود* أو *.ويكي البرمجة*');
      try {
        const res = await fetch(`https://ar.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(text.trim())}`);
        if (!res.ok) return reply('❌ لم يتم العثور على مقال في ويكيبيديا بهذا العنوان.');
        const data = await res.json();
        return reply(`╭───『 📖 ويكيبيديا: ${data.title} 』───╮\n│\n${data.extract}\n│\n🔗 *رابط المقال:* ${data.content_urls?.desktop?.page || ''}\n╰────────────────────────╯`);
      } catch (e) {
        reply(`❌ خطأ: ${e.message}`);
      }
    }
  },

  {
    name: 'ايبي',
    aliases: ['ip', 'موقع_ايبي'],
    desc: 'فحص عنوان IP وكشف الدولة والمدينة ومزود الإنترنت والـ VPN',
    usage: ['.ايبي <عنوان IP>'],
    async run({ text, reply }) {
      const ip = (text || '').trim();
      if (!ip) return reply('💡 اكتب عنوان الـ IP بعد الأمر: *.ايبي 8.8.8.8*');
      try {
        const res = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,regionName,city,isp,org,as,timezone,lat,lon,proxy,hosting`);
        const d = await res.json();
        if (d.status === 'success') {
          return reply(`╭━━━〔 🌐 *تحليل عنوان IP المتقدم* 〕━━━╮
│ 🎯 *العنوان:* ${ip}
│ 📍 *الدولة:* ${d.country} (${d.countryCode})
│ 🏙️ *المدينة/المنطقة:* ${d.city} — ${d.regionName}
│ 🏢 *مزود الخدمة:* ${d.isp}
│ 🛰️ *الشبكة (AS):* ${d.as || '—'}
│ 🛡️ *VPN / استضافة:* ${d.proxy || d.hosting ? 'نعم ⚠️' : 'اتصال طبيعي ✅'}
│ ⏱️ *التوقيت:* ${d.timezone}
│ 🗺️ *الخريطة:* https://maps.google.com/?q=${d.lat},${d.lon}
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`);
        }
        return reply('❌ عنوان IP غير صالح.');
      } catch (e) {
        reply(`❌ خطأ: ${e.message}`);
      }
    }
  },

  {
    name: 'شازام',
    aliases: ['shazam', 'كشف_الصوت'],
    desc: 'التعرف على الأغنية عبر الصوت (بالريبلاي على فويس) أو الاسم وإرسالها كاملة',
    usage: ['.شازام <اسم الأغنية>', '.شازام (بالريبلاي على فويس)'],
    async run({ sock, jid, m, text, quotedText, getMedia, reply, react }) {
      let q = (text || quotedText || '').trim();
      await react('⏳');
      if (!q) {
        const audio = await getMedia(['audioMessage']).catch(() => null);
        if (audio?.buffer) {
          const gKey = process.env.GEMINI_API_KEY;
          if (gKey) {
            try {
              const gRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(gKey)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{
                    parts: [
                      { text: 'استمع لهذا المقطع الصوتي واكتب اسم الأغنية أو النشيد واسم الفنان فقط بدون أي شرح إضافي:' },
                      { inline_data: { mime_type: audio.mime || 'audio/ogg', data: audio.buffer.toString('base64') } }
                    ]
                  }]
                }),
                signal: AbortSignal.timeout(20000)
              });
              const gData = await gRes.json();
              q = gData?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
            } catch {}
          }
        }
      }
      if (!q) return reply('🎵 اكتب اسم الأغنية أو رد على فويس فيها أغنية:\nمثال: `.شازام تملي معاك`');
      try {
        const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&limit=3`);
        const data = await res.json();
        const top = data?.results?.[0];
        const searchTitle = top ? `${top.trackName} ${top.artistName}` : q;

        const caption = top
          ? `╭━━━〔 🎵 *نتيجة التعرف الموسيقي* 〕━━━╮
│ 🎶 *الأغنية:* ${top.trackName}
│ 🎤 *الفنان:* ${top.artistName}
│ 💿 *الألبوم:* ${top.collectionName || '—'}
│ 📅 *الإصدار:* ${(top.releaseDate || '').slice(0, 10)}
│ ⏳ *جاري تحميل وإرسال الأغنية كاملة...*
╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`
          : `🎵 *جاري البحث وتحميل الأغنية كاملة:* "${q}" ⏳`;

        if (top?.artworkUrl100) {
          const hdArt = top.artworkUrl100.replace('100x100bb', '600x600bb');
          await sock.sendMessage(jid, { image: { url: hdArt }, caption }, { quoted: m });
        } else {
          await reply(caption);
        }

        // تحميل الأغنية كاملة عبر عدة مصادر (الاستعلام الأصلي، SoundCloud API، ثم Audius)
        const fs = await import('fs');
        const path = await import('path');
        const { fetchFile } = await import('../downloads/download.js');

        const trySendDownloaded = async (queryOrUrl) => {
          const file = await fetchFile('audio', queryOrUrl);
          try {
            const buf = fs.default.readFileSync(file);
            const ext = path.default.extname(file).slice(1).toLowerCase();
            if (ext === 'm4a' || ext === 'mp4') {
              await sock.sendMessage(jid, { audio: buf, mimetype: 'audio/mp4' }, { quoted: m });
            } else if (ext === 'mp3') {
              await sock.sendMessage(jid, { audio: buf, mimetype: 'audio/mpeg' }, { quoted: m });
            } else {
              await sock.sendMessage(jid, { document: buf, mimetype: 'audio/' + ext, fileName: `${q}.${ext}` }, { quoted: m });
            }
            return true;
          } finally {
            try { fs.default.rmSync(file, { force: true }); } catch {}
          }
        };

        let fullSent = false;
        const cleanTrack = top ? `${top.trackName} ${top.artistName}`.replace(/[&'"`]/g, ' ').trim() : '';
        const candidates = [q];
        if (cleanTrack && cleanTrack.toLowerCase() !== q.toLowerCase()) candidates.push(cleanTrack);

        for (const cand of candidates) {
          if (fullSent) break;
          try {
            fullSent = await trySendDownloaded(cand);
          } catch (err) {
            console.log(`[شازام] فشل ${cand}:`, err?.message || err);
          }
        }

        // محرك بديل: البحث في SoundCloud عبر API ثم تمرير الرابط المباشر لـ yt-dlp
        if (!fullSent) {
          try {
            const scRes = await fetch(`https://api.siputzx.my.id/api/s/soundcloud?query=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(8000) });
            const scData = await scRes.json();
            const scUrl = scData?.data?.[0]?.permalink_url || scData?.data?.[0]?.url;
            if (scUrl) {
              fullSent = await trySendDownloaded(scUrl);
            }
          } catch (err) {
            console.log('[شازام] فشل SoundCloud API:', err?.message || err);
          }
        }

        if (fullSent) {
          await react('✅');
          return;
        }

        // محرك بديل 3: Audius Global Full MP3 Stream
        if (!fullSent) {
          for (const aq of candidates) {
            try {
              const aRes = await fetch(`https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(aq)}`, { signal: AbortSignal.timeout(10000) });
              const aData = await aRes.json();
              const track = aData?.data?.find(t => (t.duration || 0) >= 60) || aData?.data?.[0];
              if (track?.id) {
                const streamRes = await fetch(`https://discoveryprovider.audius.co/v1/tracks/${track.id}/stream`, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
                if (streamRes.ok) {
                  const audioBuf = Buffer.from(await streamRes.arrayBuffer());
                  if (audioBuf.length > 50000 && audioBuf.length < 90 * 1024 * 1024) {
                    await sock.sendMessage(jid, { audio: audioBuf, mimetype: 'audio/mpeg' }, { quoted: m });
                    await react('✅');
                    return;
                  }
                }
              }
            } catch {}
          }
        }

        if (top?.previewUrl) {
          await sock.sendMessage(jid, { audio: { url: top.previewUrl }, mimetype: 'audio/mp4' }, { quoted: m }).catch(() => {});
          return reply('⚠️ تعذر جلب النسخة الكاملة من السيرفر، تم إرسال مقطع المعاينة.');
        }
        return reply('❌ تعذر تحميل الأغنية كاملة حالياً.');
      } catch (e) {
        return reply(`❌ تعذر الفحص الموسيقي: ${e.message}`);
      }
    }
  }
];
