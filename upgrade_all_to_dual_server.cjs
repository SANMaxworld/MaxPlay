const fs = require('fs');
const https = require('https');
const { initializeApp } = require('./node_modules/firebase/app');
const { initializeFirestore, collection, getDocs, doc, setDoc } = require('./node_modules/firebase/firestore');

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

function parseSearchResults(html, site) {
  const results = [];
  const articleMatches = html.match(/<article[\s\S]*?<\/article>/gi) || [];
  for (const art of articleMatches) {
    const linkMatch = art.match(/href=["'](https?:\/\/[^"']+\/(?:movies?|series)\/[^"']+)["']/i);
    const titleMatch = art.match(/<h2[^>]*class=["']entry-title["'][^>]*>([\s\S]*?)<\/h2>/i) || art.match(/alt=["']([^"']+)["']/i);
    const postMatch = art.match(/id=["']post-(\d+)["']|data-post=["'](\d+)["']/i);
    if (linkMatch) {
      results.push({
        site,
        url: linkMatch[1].replace(/\/+$/, '') + '/',
        title: titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '',
        postId: postMatch ? (postMatch[1] || postMatch[2]) : null,
        isMovie: linkMatch[1].includes('/movie'),
        isSeries: linkMatch[1].includes('/series')
      });
    }
  }
  return results;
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

function cleanTitleForSearch(t) {
  return t
    .replace(/\(Movie\)/gi, '')
    .replace(/The Movie:?/gi, '')
    .replace(/Movie:?/gi, '')
    .replace(/\(Season \d+\)/gi, '')
    .replace(/Season \d+/gi, '')
    .replace(/Hindi Dub(bed)?/gi, '')
    .replace(/in Hindi/gi, '')
    .replace(/Multi-Audio/gi, '')
    .replace(/[^\w\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalize(s) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function runDualUpgrade() {
  console.log('=== Starting Full Dual-Server Upgrade Engine for MaxPlay ===\n');

  const snap = await getDocs(collection(db, 'content'));
  console.log(`Loaded ${snap.size} total documents from Firestore.`);

  const movies = [];
  const series = [];

  snap.forEach(d => {
    const data = d.data();
    const id = d.id;
    if (id.includes('one-piece') || id.includes('naruto-shippuden')) return;

    const isSeries = data.uploadMode === 'series' || (data.seasonsData && data.seasonsData.length > 0);
    if (isSeries) {
      series.push({ id, ...data });
    } else {
      movies.push({ id, ...data });
    }
  });

  console.log(`Processing: ${movies.length} Movies, ${series.length} Series\n`);

  const results = {
    moviesUpdated: 0,
    moviesAlreadyDual: 0,
    moviesNoMatch: 0,
    seriesUpdated: 0,
    seriesAlreadyDual: 0,
    seriesNoMatch: 0,
    upgradedMoviesList: [],
    upgradedSeriesList: []
  };

  // ==========================================
  // PART 1: MOVIES
  // ==========================================
  console.log('------------------------------------------------------------');
  console.log('--- PART 1: Upgrading Movies to Dual Server ---');
  console.log('------------------------------------------------------------');

  for (let i = 0; i < movies.length; i++) {
    const m = movies[i];
    const isCurrentlyDual = Boolean(m.isAnimeWorld && m.isAnimeSalt && m.secondaryVideoUrl);
    
    if (isCurrentlyDual) {
      results.moviesAlreadyDual++;
      continue;
    }

    // Determine current provider
    const hasWorld = Boolean(m.isAnimeWorld || m.videoUrl?.includes('animeworld'));
    const hasSalt = Boolean(m.isAnimeSalt || m.videoUrl?.includes('animesalt'));
    
    if (!hasWorld && !hasSalt) {
      // Third-party movie (e.g. FebSpot / VOE stream), leave untouched
      continue;
    }

    const currentProvider = hasWorld ? 'AnimeWorld' : 'AnimeSalt';
    const targetProvider = hasWorld ? 'AnimeSalt' : 'AnimeWorld';
    const targetSearchBase = targetProvider === 'AnimeWorld' ? 'https://watchanimeworld.one/?s=' : 'https://animesalt.cx/?s=';

    const searchQ = cleanTitleForSearch(m.title);
    const searchHtml = await fetchHttps(targetSearchBase + encodeURIComponent(searchQ));
    const searchResults = parseSearchResults(searchHtml, targetProvider);
    const movieCandidates = searchResults.filter(r => r.isMovie);

    // Find best matching candidate
    let matchedMovie = null;
    const normTarget = normalize(m.title);

    for (const cand of movieCandidates) {
      const normCand = normalize(cand.title);
      if (normCand === normTarget || normCand.includes(normTarget) || normTarget.includes(normCand)) {
        matchedMovie = cand;
        break;
      }
    }

    if (!matchedMovie && movieCandidates.length > 0) {
      // First movie match if query was specific
      matchedMovie = movieCandidates[0];
    }

    if (matchedMovie) {
      const primaryUrl = m.videoUrl;
      const secondaryUrl = matchedMovie.url;

      const worldUrl = currentProvider === 'AnimeWorld' ? primaryUrl : secondaryUrl;
      const saltUrl = currentProvider === 'AnimeSalt' ? primaryUrl : secondaryUrl;

      const updatedFields = {
        isAnimeWorld: true,
        isAnimeSalt: true,
        isSmartHls: true,
        videoUrl: primaryUrl,
        secondaryVideoUrl: secondaryUrl,
        secondaryServerUrl: secondaryUrl,
        qualityLinks: {
          '1080p': primaryUrl,
          '720p': primaryUrl,
          '480p': primaryUrl,
          '360p': primaryUrl
        },
        secondaryQualityLinks: {
          '1080p': secondaryUrl,
          '720p': secondaryUrl,
          '480p': secondaryUrl,
          '360p': secondaryUrl
        },
        animeWorldQualityLinks: {
          '1080p': worldUrl,
          '720p': worldUrl,
          '480p': worldUrl,
          '360p': worldUrl
        },
        updatedAt: new Date().toISOString()
      };

      try {
        await setDoc(doc(db, 'content', m.id), updatedFields, { merge: true });
        results.moviesUpdated++;
        results.upgradedMoviesList.push({
          id: m.id,
          title: m.title,
          server1: `${currentProvider}: ${primaryUrl}`,
          server2: `${targetProvider}: ${secondaryUrl}`
        });
        console.log(`[MOVIE DUAL ENABLED] "${m.title}" -> Server 1: ${currentProvider} | Server 2: ${targetProvider}`);
      } catch(err) {
        console.error(`Failed updating movie ${m.id}:`, err.message);
      }
    } else {
      results.moviesNoMatch++;
    }
  }

  // ==========================================
  // PART 2: SERIES
  // ==========================================
  console.log('\n------------------------------------------------------------');
  console.log('--- PART 2: Upgrading Series to Dual Server ---');
  console.log('------------------------------------------------------------');

  for (let i = 0; i < series.length; i++) {
    const s = series[i];
    const seasons = s.seasonsData || [];
    
    // Check if all episodes already have secondaryVideoUrl
    const allDual = seasons.length > 0 && seasons.every(season => 
      season.episodes && season.episodes.length > 0 && season.episodes.every(ep => ep.secondaryVideoUrl)
    );

    if (allDual) {
      results.seriesAlreadyDual++;
      continue;
    }

    // Determine current provider from first episode
    const sampleEp = seasons[0]?.episodes?.[0];
    const epUrl = sampleEp?.videoUrl || '';
    const hasWorld = Boolean(s.isAnimeWorld || epUrl.includes('animeworld'));
    const hasSalt = Boolean(s.isAnimeSalt || epUrl.includes('animesalt'));

    const currentProvider = hasWorld ? 'AnimeWorld' : 'AnimeSalt';
    const targetProvider = hasWorld ? 'AnimeSalt' : 'AnimeWorld';
    const targetSearchBase = targetProvider === 'AnimeWorld' ? 'https://watchanimeworld.one/?s=' : 'https://animesalt.cx/?s=';

    const searchQ = cleanTitleForSearch(s.title);
    const searchHtml = await fetchHttps(targetSearchBase + encodeURIComponent(searchQ));
    const searchResults = parseSearchResults(searchHtml, targetProvider);
    const seriesCandidates = searchResults.filter(r => r.isSeries);

    // Find best matching candidate
    let matchedSeries = null;
    const normTarget = normalize(s.title);

    for (const cand of seriesCandidates) {
      const normCand = normalize(cand.title);
      if (normCand === normTarget || normCand.includes(normTarget) || normTarget.includes(normCand)) {
        matchedSeries = cand;
        break;
      }
    }

    if (!matchedSeries && seriesCandidates.length > 0) {
      matchedSeries = seriesCandidates[0];
    }

    if (matchedSeries) {
      // Fetch postId from target page
      let targetPostId = matchedSeries.postId;
      if (!targetPostId) {
        const pageHtml = await fetchHttps(matchedSeries.url);
        const postMatch = pageHtml.match(/data-post=["'](\d+)["']|post-(\d+)|postid-(\d+)|action_select_season.*?post=(\d+)/i);
        targetPostId = postMatch ? (postMatch[1] || postMatch[2] || postMatch[3] || postMatch[4]) : null;
      }

      const targetSlug = matchedSeries.url.split('/').filter(Boolean).pop();

      // Map each season's episodes
      let mappedEpsCount = 0;
      const updatedSeasonsData = [];

      for (let sIdx = 0; sIdx < seasons.length; sIdx++) {
        const season = seasons[sIdx];
        const seasonNum = season.seasonNumber || (sIdx + 1);

        // Fetch target provider episodes for this season if targetPostId exists
        let targetEpisodes = [];
        if (targetPostId) {
          const ajaxBase = targetProvider === 'AnimeWorld' 
            ? 'https://watchanimeworld.one/wp-admin/admin-ajax.php'
            : 'https://animesalt.cx/wp-admin/admin-ajax.php';
          const ajaxHtml = await fetchHttps(`${ajaxBase}?action=action_select_season&season=${seasonNum}&post=${targetPostId}`);
          targetEpisodes = parseAjaxEpisodes(ajaxHtml);
        }

        const newEpisodes = (season.episodes || []).map((ep, epIdx) => {
          const epNum = ep.episodeNumber || (epIdx + 1);
          
          let secondaryUrl = ep.secondaryVideoUrl;
          if (!secondaryUrl) {
            // Check if fetched from ajax
            const foundAjaxEp = targetEpisodes.find(te => parseInt(te.num) === epNum);
            if (foundAjaxEp) {
              secondaryUrl = foundAjaxEp.url;
            } else {
              // Construct standard secondary episode url
              const domain = targetProvider === 'AnimeWorld' ? 'https://watchanimeworld.one' : 'https://animesalt.cx';
              secondaryUrl = `${domain}/episode/${targetSlug}-${seasonNum}x${epNum}/`;
            }
          }

          mappedEpsCount++;

          const updatedEp = {
            ...ep,
            isAnimeWorld: true,
            isAnimeSalt: true,
            isSmartHls: true,
            secondaryVideoUrl: secondaryUrl,
            secondaryServerUrl: secondaryUrl,
            secondaryQualityLinks: {
              '1080p': secondaryUrl,
              '720p': secondaryUrl,
              '480p': secondaryUrl,
              '360p': secondaryUrl
            }
          };

          if (targetProvider === 'AnimeWorld') {
            updatedEp.animeWorldQualityLinks = updatedEp.secondaryQualityLinks;
          } else {
            updatedEp.animeWorldQualityLinks = updatedEp.qualityLinks;
          }

          return updatedEp;
        });

        updatedSeasonsData.push({
          ...season,
          episodes: newEpisodes
        });
      }

      const updatedSeriesDoc = {
        isAnimeWorld: true,
        isAnimeSalt: true,
        isSmartHls: true,
        seasonsData: updatedSeasonsData,
        episodesList: updatedSeasonsData[0]?.episodes || [],
        updatedAt: new Date().toISOString()
      };

      try {
        await setDoc(doc(db, 'content', s.id), updatedSeriesDoc, { merge: true });
        results.seriesUpdated++;
        results.upgradedSeriesList.push({
          id: s.id,
          title: s.title,
          seasons: updatedSeasonsData.length,
          episodes: mappedEpsCount,
          targetProvider,
          targetUrl: matchedSeries.url
        });
        console.log(`[SERIES DUAL ENABLED] "${s.title}" (${mappedEpsCount} eps) -> Server 1: ${currentProvider} | Server 2: ${targetProvider}`);
      } catch(err) {
        console.error(`Failed updating series ${s.id}:`, err.message);
      }
    } else {
      results.seriesNoMatch++;
    }
  }

  console.log('\n============================================================');
  console.log('=== DUAL-SERVER UPGRADE COMPLETED ===');
  console.log(`Movies Upgraded: ${results.moviesUpdated}`);
  console.log(`Movies Already Dual: ${results.moviesAlreadyDual}`);
  console.log(`Movies Single-only: ${results.moviesNoMatch}`);
  console.log(`Series Upgraded: ${results.seriesUpdated}`);
  console.log(`Series Already Dual: ${results.seriesAlreadyDual}`);
  console.log(`Series Single-only: ${results.seriesNoMatch}`);
  console.log('============================================================');

  fs.writeFileSync('C:/Users/LeNoVo/.gemini/antigravity/scratch/dual_server_upgrade_summary.json', JSON.stringify(results, null, 2));
}

runDualUpgrade().then(() => {
  console.log('Upgrade finished cleanly.');
  process.exit(0);
}).catch(err => {
  console.error('Fatal error in upgrade:', err);
  process.exit(1);
});
