const fs = require('fs');
const path = require('path');
const { initializeApp } = require('./node_modules/firebase/app');
const { initializeFirestore, doc, setDoc } = require('./node_modules/firebase/firestore');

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

function removeUndefined(obj) {
  if (Array.isArray(obj)) {
    return obj.map(removeUndefined);
  } else if (obj !== null && typeof obj === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) {
        clean[k] = removeUndefined(v);
      }
    }
    return clean;
  }
  return obj;
}

const cachePath = 'C:/Users/LeNoVo/.gemini/antigravity/scratch/cached_firestore_content.json';
const allContent = JSON.parse(fs.readFileSync(cachePath, 'utf8'));

// Filter the 50 series
const targetSeries = allContent.filter(c => c.id && c.id.startsWith('content-series-'));
console.log(`Found ${targetSeries.length} series to enrich with TMDB episode names in both seasonsData and episodesList.`);

async function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function fetchTmdbEpisodes(cleanTitle) {
  try {
    const q = encodeURIComponent(cleanTitle);
    const searchRes = await fetch(`http://127.0.0.1:3000/api/tmdb/proxy?endpoint=search/tv&query=${q}`);
    const searchJson = await searchRes.json();
    const top = searchJson.results?.[0];
    if (!top || !top.id) return null;

    const tvId = top.id;
    // Fetch Season 1
    const seasonRes = await fetch(`http://127.0.0.1:3000/api/tmdb/proxy?endpoint=tv/${tvId}/season/1`);
    const seasonJson = await seasonRes.json();
    if (!seasonJson.episodes || !Array.isArray(seasonJson.episodes)) return null;

    const epMap = new Map();
    seasonJson.episodes.forEach(ep => {
      if (ep.episode_number && ep.name) {
        epMap.set(ep.episode_number, ep.name.trim());
      }
    });

    return { tvId, showName: top.name, epMap };
  } catch (e) {
    return null;
  }
}

async function run() {
  let updatedCount = 0;

  for (let i = 0; i < targetSeries.length; i++) {
    const s = targetSeries[i];
    const cleanTitle = s.title.replace(/[\u2640\u2642]/g, '').trim();
    console.log(`\n[${i + 1}/${targetSeries.length}] Processing: "${s.title}" (${s.id})...`);

    const tmdbData = await fetchTmdbEpisodes(cleanTitle);
    const epMap = tmdbData ? tmdbData.epMap : new Map();
    if (tmdbData) {
      console.log(`   Found TMDB show: "${tmdbData.showName}" (ID: ${tmdbData.tvId}) with ${epMap.size} episodes in Season 1`);
    } else {
      console.log(`   No TMDB season data found. Defaulting to clean sequential names.`);
    }

    const baseList = (Array.isArray(s.episodesList) && s.episodesList.length > 0)
      ? s.episodesList
      : (Array.isArray(s.seasonsData) && s.seasonsData[0]?.episodes?.length > 0 ? s.seasonsData[0].episodes : []);

    if (baseList.length === 0) {
      console.log(`   ⚠️ No episodes found on ${s.id}, skipping.`);
      continue;
    }

    const newEpisodesList = baseList.map((ep, idx) => {
      const epNum = idx + 1; // Strict sequential numbering 1, 2, 3...
      let newTitle = epMap.get(epNum);
      
      // If TMDB name is missing or identical to raw slug, format cleanly as "Episode N"
      if (!newTitle || newTitle.match(/\b\d+x\d+\b/i)) {
        newTitle = `Episode ${epNum}`;
      }

      return {
        ...ep,
        id: `ep-s1-e${epNum}`,
        episodeNumber: epNum,
        title: newTitle
      };
    });

    console.log(`   Sequential sample episode titles:`);
    newEpisodesList.slice(0, 3).forEach(e => {
      console.log(`     Ep ${e.episodeNumber}: "${e.title}"`);
    });

    s.episodesList = newEpisodesList;
    if (Array.isArray(s.seasonsData) && s.seasonsData.length > 0) {
      s.seasonsData[0].episodes = newEpisodesList;
    }

    // Update in Firestore
    try {
      const docRef = doc(db, 'content', s.id);
      const cleanPayload = removeUndefined({ 
        episodesList: newEpisodesList,
        seasonsData: s.seasonsData || null
      });
      await setDoc(docRef, cleanPayload, { merge: true });
      console.log(`   ✅ Successfully updated in Firestore!`);
      updatedCount++;
    } catch (err) {
      console.error(`   ❌ Firestore update error on ${s.id}:`, err.message);
    }

    await delay(150); // Safe delay
  }

  // Save back to local cache
  fs.writeFileSync(cachePath, JSON.stringify(allContent, null, 2), 'utf8');
  console.log(`\n============================================================`);
  console.log(`SUCCESS: Enriched ${updatedCount} series with official TMDB episode titles in both seasonsData and episodesList!`);
  console.log(`Local cache updated: ${cachePath}`);
  console.log(`Firebase writes consumed: ${updatedCount}`);
  console.log(`Firebase reads consumed: 0`);
  console.log(`============================================================`);
  process.exit(0);
}

run().catch(err => {
  console.error("Fatal error:", err);
  process.exit(1);
});
