const fs = require('fs');
const { initializeApp } = require('./node_modules/firebase/app');
const { initializeFirestore, collection, getDocs } = require('./node_modules/firebase/firestore');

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

async function audit() {
  const snap = await getDocs(collection(db, 'content'));
  console.log('Total content documents in collection:', snap.size);
  let movies = 0, series = 0, dualMovies = 0, dualSeries = 0;
  const items = [];

  snap.forEach(docSnap => {
    const d = docSnap.data();
    const id = docSnap.id;
    if (id.includes('one-piece') || id.includes('naruto-shippuden')) return;
    
    const isDual = Boolean(d.isAnimeWorld && d.isAnimeSalt);
    const isSeries = d.uploadMode === 'series' || (d.seasonsData && d.seasonsData.length > 0);
    
    if (isSeries) {
      series++;
      if (isDual) dualSeries++;
    } else {
      movies++;
      if (isDual) dualMovies++;
    }

    items.push({
      id,
      title: d.title,
      type: d.type,
      uploadMode: isSeries ? 'series' : 'movie',
      isAnimeWorld: Boolean(d.isAnimeWorld),
      isAnimeSalt: Boolean(d.isAnimeSalt),
      isDual,
      videoUrl: d.videoUrl || d.seasonsData?.[0]?.episodes?.[0]?.videoUrl || '',
      secondaryVideoUrl: d.secondaryVideoUrl || d.seasonsData?.[0]?.episodes?.[0]?.secondaryVideoUrl || '',
      seasonsCount: d.seasonsData?.length || 0,
      totalEpisodes: d.episodes || 0
    });
  });

  console.log(`Movies: ${movies} (Already Dual: ${dualMovies}, Single: ${movies - dualMovies})`);
  console.log(`Series: ${series} (Already Dual: ${dualSeries}, Single: ${series - dualSeries})`);
  
  fs.writeFileSync('C:/Users/LeNoVo/.gemini/antigravity/scratch/db_content_audit.json', JSON.stringify(items, null, 2));
}

audit().then(() => process.exit(0)).catch(e => {
  console.error(e);
  process.exit(1);
});
