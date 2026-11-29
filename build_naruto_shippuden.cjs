const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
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

function fetchHttp(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => resolve(d));
    }).on('error', reject);
  });
}

function fetchHttps(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' } }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => resolve(d));
    }).on('error', reject);
  });
}

function parseEpisodes(html) {
  const episodes = [];
  const liMatches = html.match(/<article[\s\S]*?<\/article>/gi) || [];
  for (const item of liMatches) {
    const thumbMatch = item.match(/src=["']([^"']+)["']/i);
    const numMatch = item.match(/<span class=["']num-epi["']>([^<]+)<\/span>/i);
    const titleMatch = item.match(/<h2 class=["']entry-title["']>([^<]+)<\/h2>/i);
    const linkMatch = item.match(/href=["']([^"']*\/episode\/[^"']+)["']/i);

    if (linkMatch) {
      const url = linkMatch[1];
      const epMatch = url.match(/naruto-shippuden-(\d+)x(\d+)/i);
      const seasonNum = epMatch ? parseInt(epMatch[1]) : 1;
      const epNum = epMatch ? parseInt(epMatch[2]) : (numMatch ? parseInt(numMatch[1].replace(/^\d+x/, '')) : 1);
      const title = titleMatch ? titleMatch[1].trim() : `Episode ${epNum}`;
      const thumb = thumbMatch ? thumbMatch[1] : '';

      episodes.push({ seasonNum, epNum, title, thumb, url });
    }
  }
  return episodes;
}

async function start() {
  console.log('--- Phase 1: Fetching TMDB Official Metadata for Naruto Shippuden ---');
  let tmdbMeta = {
    title: 'Naruto Shippūden',
    poster: 'https://image.tmdb.org/t/p/w500/kV27j3Nz4d5z8u6mN3EJw9RiLg2.jpg',
    backdrop: 'https://image.tmdb.org/t/p/original/z0YhJvomqedHF85bplUJEotkN5l.jpg',
    overview: 'After 2 and a half years Naruto finally returns to his village of Konoha, and sets about putting his ambitions to work.',
    rating: 8.5,
    year: 2007
  };

  try {
    const tmdbRaw = await fetchHttp('http://127.0.0.1:3000/api/tmdb/search?q=' + encodeURIComponent('Naruto Shippuden'));
    const tmdbJson = JSON.parse(tmdbRaw);
    if (tmdbJson.results && tmdbJson.results.length > 0) {
      const top = tmdbJson.results[0];
      tmdbMeta = {
        title: top.name || top.title || 'Naruto Shippūden',
        poster: top.poster_path ? `https://image.tmdb.org/t/p/w500${top.poster_path}` : tmdbMeta.poster,
        backdrop: top.backdrop_path ? `https://image.tmdb.org/t/p/original${top.backdrop_path}` : tmdbMeta.backdrop,
        overview: top.overview || tmdbMeta.overview,
        rating: Math.round((top.vote_average || 8.5) * 10) / 10,
        year: parseInt((top.first_air_date || top.release_date || '2007').substring(0, 4))
      };
      console.log('TMDB Meta Retrieved Successfully:', tmdbMeta.title, '| Rating:', tmdbMeta.rating, '| Year:', tmdbMeta.year);
    }
  } catch (e) {
    console.warn('TMDB Fetch fallback:', e.message);
  }

  // 2. Fetch AnimeWorld Episodes (Hindi Dub: Seasons 1 to 16)
  console.log('\n--- Phase 2: Fetching AnimeWorld Seasons (1 to 16) ---');
  const worldMap = new Map();
  for (let s = 1; s <= 16; s++) {
    try {
      const worldHtml = await fetchHttps(`https://watchanimeworld.one/wp-admin/admin-ajax.php?action=action_select_season&season=${s}&post=352`);
      const worldEps = parseEpisodes(worldHtml);
      for (const ep of worldEps) {
        worldMap.set(`${ep.seasonNum}x${ep.epNum}`, ep.url);
      }
      process.stdout.write(`Season ${s} (${worldEps.length} eps) `);
    } catch (e) {
      console.error(`AnimeWorld S${s} err:`, e.message);
    }
  }
  console.log(`\nTotal AnimeWorld episodes mapped: ${worldMap.size}`);

  // 3. Fetch AnimeSalt Episodes (Seasons 1 to 22)
  console.log('\n--- Phase 3: Fetching AnimeSalt Seasons (1 to 22) ---');
  const fullSeasonsData = [];
  let totalEps = 0;
  let dualServerEps = 0;

  for (let s = 1; s <= 22; s++) {
    try {
      const saltHtml = await fetchHttps(`https://animesalt.cx/wp-admin/admin-ajax.php?action=action_select_season&season=${s}&post=352`);
      const saltEps = parseEpisodes(saltHtml);
      totalEps += saltEps.length;

      const formattedEps = saltEps.map(ep => {
        const key = `${ep.seasonNum}x${ep.epNum}`;
        const worldUrl = worldMap.get(key) || '';
        const hasWorld = Boolean(worldUrl);
        if (hasWorld) dualServerEps++;

        const item = {
          id: `ep-s${s}-e${ep.epNum}`,
          episodeNumber: ep.epNum,
          title: ep.title || `Episode ${ep.epNum}`,
          duration: 1440,
          thumbnailUrl: ep.thumb || `https://img.animesalt.cx/image/352/${s}/${ep.epNum}.webp`,
          isAnimeSalt: true,
          isSmartHls: true,
          videoUrl: ep.url,
          qualityLinks: { '1080p': ep.url }
        };

        if (hasWorld) {
          item.isAnimeWorld = true;
          item.secondaryVideoUrl = worldUrl;
          item.secondaryServerUrl = worldUrl;
          item.secondaryQualityLinks = {
            '720p': worldUrl,
            '480p': worldUrl,
            '360p': worldUrl,
            '240p': worldUrl
          };
          item.animeWorldQualityLinks = {
            '720p': worldUrl,
            '480p': worldUrl,
            '360p': worldUrl,
            '240p': worldUrl
          };
        }

        return item;
      });

      fullSeasonsData.push({
        seasonNumber: s,
        seasonTitle: `Season ${s}`,
        episodes: formattedEps
      });
      process.stdout.write(`Season ${s} (${saltEps.length} eps) `);
    } catch (e) {
      console.error(`AnimeSalt S${s} err:`, e.message);
    }
  }

  console.log(`\n\nTotal Seasons: ${fullSeasonsData.length}, Total Episodes: ${totalEps}, Dual-Server Episodes: ${dualServerEps}`);

  // 4. Construct Content Document
  console.log('\n--- Phase 4: Constructing Document & Uploading to Firestore ---');
  const contentId = 'content-naruto-shippuden-official';
  const contentDoc = {
    id: contentId,
    title: 'Naruto Shippūden',
    type: 'anime',
    genres: ['Action', 'Adventure', 'Animation', 'Fantasy'],
    rating: tmdbMeta.rating,
    year: tmdbMeta.year,
    country: 'Japan',
    description: tmdbMeta.overview,
    posterUrl: tmdbMeta.poster,
    backdropUrl: tmdbMeta.backdrop,
    seasons: fullSeasonsData.length,
    episodes: totalEps,
    trending: true,
    featured: true,
    views: 3100000,
    languages: ['Hindi', 'English', 'Japanese'],
    availableLanguages: ['Hindi', 'English', 'Japanese'],
    isAnimeSalt: true,
    isAnimeWorld: true,
    isSmartHls: true,
    uploadMode: 'series',
    homeRows: ['row-trending', 'row-foryou', 'row-1785870236179', 'trending'],
    searchHotSection: 'Trending Now',
    searchHotPosition: 2,
    seasonsData: fullSeasonsData,
    episodesList: fullSeasonsData[0]?.episodes || [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const docBytes = Buffer.byteLength(JSON.stringify(contentDoc), 'utf8');
  console.log(`Payload size: ${(docBytes / 1024).toFixed(1)} KB (Firestore limit: 1024 KB)`);

  console.log(`Saving document to Firestore content/${contentId}...`);
  await setDoc(doc(db, 'content', contentId), contentDoc, { merge: true });
  console.log('Successfully written to Firestore!');

  // Verify
  console.log('Verifying uploaded document from Firestore...');
  const snap = await getDoc(doc(db, 'content', contentId));
  if (snap.exists()) {
    const data = snap.data();
    console.log('\n========================================');
    console.log('NARUTO SHIPPUDEN LIVE IN FIRESTORE:');
    console.log('Document ID:', snap.id);
    console.log('Title:', data.title);
    console.log('Rating:', data.rating, '| Year:', data.year);
    console.log('Poster (TMDB):', data.posterUrl);
    console.log('Backdrop (TMDB):', data.backdropUrl);
    console.log('Total Seasons:', data.seasons, '==', data.seasonsData?.length);
    console.log('Total Episodes:', data.episodes);
    console.log('Season 1 Episodes:', data.seasonsData?.[0]?.episodes?.length);
    console.log('Season 1 Ep 1 Server 1 (Salt):', data.seasonsData?.[0]?.episodes?.[0]?.videoUrl);
    console.log('Season 1 Ep 1 Server 2 (World):', data.seasonsData?.[0]?.episodes?.[0]?.secondaryVideoUrl);
    console.log('Season 16 Ep 1 Server 2 (World):', data.seasonsData?.[15]?.episodes?.[0]?.secondaryVideoUrl);
    console.log('Season 22 Ep 1 Server 1 (Salt):', data.seasonsData?.[21]?.episodes?.[0]?.videoUrl);
    console.log('========================================\n');
  }

  process.exit(0);
}

start().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
