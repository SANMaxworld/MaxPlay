const fs = require('fs');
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

async function fixEpisodeNumbers() {
  console.log('=== Checking and Fixing Episode Numbers Across Firestore Series ===\n');

  const cachePath = 'C:/Users/LeNoVo/.gemini/antigravity/scratch/cached_firestore_content.json';
  const allCached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));

  const affectedSeries = [];

  for (const item of allCached) {
    if (!item.seasonsData || item.seasonsData.length === 0) continue;
    if (item.id === 'content-one-piece-official' || item.id === 'content-naruto-shippuden-official') continue;

    let hasDuplicateOnes = false;
    for (const season of item.seasonsData) {
      const eps = season.episodes || [];
      if (eps.length > 1 && eps.filter(e => Number(e.episodeNumber) === 1).length > 1) {
        hasDuplicateOnes = true;
        break;
      }
    }

    if (hasDuplicateOnes) {
      affectedSeries.push(item);
    }
  }

  console.log(`Found ${affectedSeries.length} series needing episode number normalization.\n`);

  for (let i = 0; i < affectedSeries.length; i++) {
    const s = affectedSeries[i];
    console.log(`[${i + 1}/${affectedSeries.length}] Correcting: "${s.title}" (${s.id})...`);

    const updatedSeasonsData = s.seasonsData.map(season => {
      const sNum = season.seasonNumber || 1;
      const fixedEpisodes = (season.episodes || []).map((ep, idx) => {
        const epNum = idx + 1;
        const cleanTitle = (ep.title && !ep.title.match(/^(?:season\s*\d+\s*)?episode\s*1$/i)) 
          ? ep.title.replace(/1x1$/, `${sNum}x${epNum}`)
          : `Episode ${epNum}`;

        return {
          ...ep,
          id: `ep-s${sNum}-e${epNum}`,
          episodeNumber: epNum,
          title: cleanTitle
        };
      });

      return {
        ...season,
        episodes: fixedEpisodes
      };
    });

    const updatePayload = removeUndefined({
      seasonsData: updatedSeasonsData,
      episodesList: updatedSeasonsData[0]?.episodes || [],
      updatedAt: new Date().toISOString()
    });

    await setDoc(doc(db, 'content', s.id), updatePayload, { merge: true });
    console.log(`   ✅ FIXED: "${s.title}" - Episodes now sequentially numbered 1 to ${updatedSeasonsData[0]?.episodes?.length}`);
  }

  console.log('\n============================================================');
  console.log(`SUCCESS: All ${affectedSeries.length} series episode numbers fixed!`);
  console.log('Firebase writes consumed: Exactly', affectedSeries.length);
  console.log('Firebase reads consumed: 0 (used local cache)');
  console.log('============================================================');
}

fixEpisodeNumbers().then(() => {
  console.log('Completed cleanly.');
  process.exit(0);
}).catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
