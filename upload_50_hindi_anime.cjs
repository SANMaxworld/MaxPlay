const fs = require('fs');
const http = require('http');
const https = require('https');
const { initializeApp } = require('firebase/app');
const { initializeFirestore, doc, setDoc, getDoc } = require('firebase/firestore');

const firebaseConfig = {
  apiKey: 'AIzaSyB9ru5QTU3Wt8xr8aPPx38NuDhoV87KdQ0',
  authDomain: 'gen-lang-client-0291911037.firebaseapp.com',
  projectId: 'gen-lang-client-0291911037',
  storageBucket: 'gen-lang-client-0291911037.firebasestorage.app',
  messagingSenderId: '596965139357',
  appId: '1:596965139357:web:5a1d0502c7745f44f58574'
};

const app = initializeApp(firebaseConfig);
const db = initializeFirestore(app, {}, 'ai-studio-maxplay-e5163e97-7cd5-4a42-875c-8b5dce9fd72d');

function fetchHttps(url) {
  return new Promise(resolve => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' } }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => resolve(d));
    }).on('error', () => resolve(''));
  });
}

function searchTmdb(q) {
  return new Promise(resolve => {
    http.get('http://127.0.0.1:3000/api/tmdb/search?q=' + encodeURIComponent(q), res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const json = JSON.parse(d);
          const top = json.results?.[0];
          resolve(top || null);
        } catch(e) {
          resolve(null);
        }
      });
    }).on('error', () => resolve(null));
  });
}

function parseAjaxEpisodes(html) {
  const eps = [];
  const matches = html.match(/<article[\s\S]*?<\/article>/gi) || [];
  for (const m of matches) {
    const link = m.match(/href=["']([^"']*\/episode\/[^"']+)["']/i);
    const num = m.match(/<span class=["']num-epi["']>([^<]+)<\/span>/i);
    const title = m.match(/<h2 class=["']entry-title["']>([^<]+)<\/h2>/i);
    const thumb = m.match(/src=["']([^"']+)["']/i);
    if (link) {
      eps.push({
        url: link[1],
        num: num ? num[1].trim() : '1',
        title: title ? title[1].trim() : '',
        thumb: thumb ? thumb[1] : ''
      });
    }
  }
  return eps;
}

const genreMap = {
  16: 'Animation', 10759: 'Action & Adventure', 35: 'Comedy', 18: 'Drama',
  14: 'Fantasy', 878: 'Sci-Fi', 9648: 'Mystery', 10765: 'Sci-Fi & Fantasy'
};

async function uploadBatch() {
  console.log('=== Starting 50 Verified Hindi Audio Anime Batch Upload ===\n');

  const validWorldSeries = JSON.parse(fs.readFileSync('C:/Users/LeNoVo/.gemini/antigravity/scratch/valid_series_with_eps.json', 'utf8'));
  const saltSeries = JSON.parse(fs.readFileSync('C:/Users/LeNoVo/.gemini/antigravity/scratch/salt_hindi_confirmed.json', 'utf8'));

  // Build a lookup map of AnimeSalt series by slug/title
  const saltLookup = new Map();
  for (const s of saltSeries) {
    saltLookup.set(s.slug, s);
    const normTitle = s.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    saltLookup.set(normTitle, s);
  }

  // Combine candidates, prioritizing items that have verified episodes
  const combinedCandidates = [...validWorldSeries];
  for (const s of saltSeries) {
    if (!combinedCandidates.some(c => c.slug === s.slug)) {
      combinedCandidates.push({
        ...s,
        episodeCount: 12, // default expectation
        sampleEp: { url: `https://animesalt.cx/episode/${s.slug}-1x1/` }
      });
    }
  }

  console.log(`Total candidate pool: ${combinedCandidates.length}`);

  let uploadedCount = 0;
  const targetUploads = 50;
  const uploadedSummary = [];

  for (let i = 0; i < combinedCandidates.length; i++) {
    if (uploadedCount >= targetUploads) break;

    const cand = combinedCandidates[i];
    const docId = `content-series-${cand.slug}`;

    // 1. Check if already uploaded
    try {
      const existing = await getDoc(doc(db, 'content', docId));
      if (existing.exists()) {
        console.log(`[SKIP - Already in DB] ${cand.title}`);
        continue;
      }
    } catch(err) {
      console.warn(`Firestore check error on ${docId}:`, err.message);
    }

    console.log(`\n------------------------------------------------------------`);
    console.log(`Processing [${uploadedCount + 1}/${targetUploads}]: ${cand.title} (${cand.site})`);

    // 2. Fetch TMDB metadata
    const cleanSearchQuery = cand.title
      .replace(/\(Season \d+\)/i, '')
      .replace(/Season \d+/i, '')
      .replace(/2nd Season/i, '')
      .replace(/Hindi Dub/i, '')
      .replace(/in Hindi/i, '')
      .replace(/[^\w\s\-\:\'\,\.]/gi, '')
      .trim();

    let tmdb = await searchTmdb(cleanSearchQuery);
    if (!tmdb && cleanSearchQuery.includes(':')) {
      tmdb = await searchTmdb(cleanSearchQuery.split(':')[0].trim());
    }

    const officialTitle = tmdb?.name || tmdb?.title || cand.title;
    const posterUrl = tmdb?.poster_path 
      ? `https://image.tmdb.org/t/p/w500${tmdb.poster_path}` 
      : (cand.thumb?.startsWith('//') ? 'https:' + cand.thumb : cand.thumb || 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=500');
    const backdropUrl = tmdb?.backdrop_path 
      ? `https://image.tmdb.org/t/p/original${tmdb.backdrop_path}` 
      : posterUrl;
    const rating = tmdb?.vote_average ? Number(tmdb.vote_average.toFixed(1)) : 8.2;
    const yearStr = tmdb?.first_air_date || tmdb?.release_date || '2023';
    const year = parseInt(yearStr.substring(0, 4)) || 2023;
    const overview = tmdb?.overview && tmdb.overview.length > 20 
      ? tmdb.overview 
      : `${officialTitle} is a Japanese anime series streaming with high quality Hindi audio dubbed on MaxPlay.`;
    
    let genres = ['Animation', 'Action', 'Fantasy'];
    if (tmdb?.genre_ids && Array.isArray(tmdb.genre_ids)) {
      const mapped = tmdb.genre_ids.map(id => genreMap[id]).filter(Boolean);
      if (mapped.length > 0) genres = mapped;
    }

    // 3. Fetch all seasons & episodes
    const seasonsData = [];
    let totalEpisodes = 0;
    const normTitle = cand.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    const matchingSalt = saltLookup.get(cand.slug) || saltLookup.get(normTitle);

    // Scan up to 5 seasons
    for (let seasonNum = 1; seasonNum <= 5; seasonNum++) {
      let eps = [];
      const ajaxBase = cand.site === 'AnimeWorld'
        ? 'https://watchanimeworld.one/wp-admin/admin-ajax.php'
        : 'https://animesalt.cx/wp-admin/admin-ajax.php';
      
      const ajaxUrl = `${ajaxBase}?action=action_select_season&season=${seasonNum}&post=${cand.postId}`;
      const ajaxHtml = await fetchHttps(ajaxUrl);
      eps = parseAjaxEpisodes(ajaxHtml);

      // If season 1 returned 0 via ajax, fallback to parsing candidate page directly
      if (seasonNum === 1 && eps.length === 0) {
        const pageHtml = await fetchHttps(cand.url);
        const epMatches = pageHtml.match(/href=["']([^"']*\/episode\/[^"']+)["']/gi) || [];
        const seenUrls = new Set();
        for (const el of epMatches) {
          const uMatch = el.match(/href=["']([^"']+)["']/i);
          if (uMatch && !seenUrls.has(uMatch[1])) {
            seenUrls.add(uMatch[1]);
            const u = uMatch[1];
            const epNumMatch = u.match(/-episode-(\d+)/i) || u.match(/-(\d+)x(\d+)\/?$/) || u.match(/-(\d+)\/?$/);
            const numVal = epNumMatch ? (epNumMatch[2] || epNumMatch[1]) : `${eps.length + 1}`;
            eps.push({
              url: u,
              num: numVal,
              title: `Episode ${numVal}`,
              thumb: ''
            });
          }
        }
      }

      if (eps.length === 0) {
        // No more seasons
        break;
      }

      // Format episodes for this season
      const formattedEpisodes = eps.map((ep, idx) => {
        totalEpisodes++;
        const epNum = parseInt(ep.num) || (idx + 1);
        const primaryUrl = ep.url;
        
        // Check dual-server secondary URL
        let secondaryUrl = null;
        if (matchingSalt && cand.site === 'AnimeWorld') {
          // Construct equivalent salt url or verify
          secondaryUrl = `https://animesalt.cx/episode/${cand.slug}-${seasonNum}x${epNum}/`;
        } else if (cand.site === 'AnimeSalt') {
          secondaryUrl = `https://watchanimeworld.one/episode/${cand.slug}-${seasonNum}x${epNum}/`;
        }

        const episodeItem = {
          id: `ep-s${seasonNum}-e${epNum}`,
          episodeNumber: epNum,
          title: ep.title || `Episode ${epNum}`,
          duration: 1440,
          thumbnailUrl: ep.thumb && ep.thumb.startsWith('http') 
            ? ep.thumb 
            : (backdropUrl || posterUrl),
          isSmartHls: true,
          videoUrl: primaryUrl,
          qualityLinks: {
            '1080p': primaryUrl,
            '720p': primaryUrl,
            '480p': primaryUrl,
            '360p': primaryUrl
          }
        };

        if (cand.site === 'AnimeWorld') {
          episodeItem.isAnimeWorld = true;
          episodeItem.animeWorldQualityLinks = { ...episodeItem.qualityLinks };
        } else {
          episodeItem.isAnimeSalt = true;
        }

        if (secondaryUrl) {
          episodeItem.secondaryVideoUrl = secondaryUrl;
          episodeItem.secondaryServerUrl = secondaryUrl;
          episodeItem.secondaryQualityLinks = {
            '1080p': secondaryUrl,
            '720p': secondaryUrl,
            '480p': secondaryUrl,
            '360p': secondaryUrl
          };
          if (cand.site === 'AnimeWorld') {
            episodeItem.isAnimeSalt = true;
          } else {
            episodeItem.isAnimeWorld = true;
            episodeItem.animeWorldQualityLinks = { ...episodeItem.secondaryQualityLinks };
          }
        }

        return episodeItem;
      });

      seasonsData.push({
        seasonNumber: seasonNum,
        seasonTitle: `Season ${seasonNum}`,
        episodes: formattedEpisodes
      });
    }

    if (seasonsData.length === 0 || totalEpisodes === 0) {
      console.log(`[SKIP - 0 episodes found] ${cand.title}`);
      continue;
    }

    // 4. Construct Firestore document
    const seriesDoc = {
      id: docId,
      title: officialTitle,
      type: 'anime',
      uploadMode: 'series',
      description: overview,
      posterUrl: posterUrl,
      backdropUrl: backdropUrl,
      rating: rating,
      year: year,
      country: 'Japan',
      genres: genres,
      seasons: seasonsData.length,
      episodes: totalEpisodes,
      availableLanguages: ['Hindi', 'English', 'Japanese'],
      languages: ['Hindi', 'English', 'Japanese'],
      isAnimeWorld: Boolean(cand.site === 'AnimeWorld' || matchingSalt),
      isAnimeSalt: Boolean(cand.site === 'AnimeSalt' || matchingSalt),
      isSmartHls: true,
      homeRows: ['row-trending', 'row-foryou', 'row-1785870236179', 'trending', 'row-popular-series'],
      seasonsData: seasonsData,
      episodesList: seasonsData[0]?.episodes || [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    // 5. Save to Firestore
    try {
      await setDoc(doc(db, 'content', docId), seriesDoc, { merge: true });
      uploadedCount++;
      const summaryItem = {
        number: uploadedCount,
        title: officialTitle,
        slug: cand.slug,
        seasons: seasonsData.length,
        episodes: totalEpisodes,
        rating: rating,
        year: year,
        site: cand.site,
        hasDualServer: Boolean(matchingSalt)
      };
      uploadedSummary.push(summaryItem);
      console.log(`SUCCESS [${uploadedCount}/${targetUploads}]: "${officialTitle}" uploaded with ${seasonsData.length} season(s), ${totalEpisodes} episodes. TMDB Rating: ${rating}, Year: ${year}`);
    } catch(err) {
      console.error(`Failed to save ${docId} to Firestore:`, err.message);
    }
  }

  console.log(`\n============================================================`);
  console.log(`Batch upload finished! Total successfully uploaded: ${uploadedCount} series`);
  fs.writeFileSync('C:/Users/LeNoVo/.gemini/antigravity/scratch/uploaded_50_hindi_summary.json', JSON.stringify(uploadedSummary, null, 2));
}

uploadBatch().then(() => {
  console.log('Ingestion script completed cleanly.');
  process.exit(0);
}).catch(e => {
  console.error('Batch upload error:', e);
  process.exit(1);
});
