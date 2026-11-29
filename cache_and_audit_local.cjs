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

async function cacheAll() {
  console.log('Fetching Firestore content collection ONCE for local caching...');
  const snap = await getDocs(collection(db, 'content'));
  console.log(`Fetched ${snap.size} documents in single query.`);

  const allItems = [];
  let verifiedCount = 0;
  const unverifiedItems = [];

  snap.forEach(d => {
    const data = d.data();
    const item = { id: d.id, ...data };
    allItems.push(item);
    if (data.isVerified) {
      verifiedCount++;
    } else {
      unverifiedItems.push({
        id: d.id,
        title: data.title,
        uploadMode: data.uploadMode,
        seasonsCount: data.seasonsData?.length || 0,
        episodesCount: data.episodes || data.seasonsData?.[0]?.episodes?.length || 0
      });
    }
  });

  console.log(`Total Cached: ${allItems.length}`);
  console.log(`Already Verified: ${verifiedCount}`);
  console.log(`Pending Verification: ${unverifiedItems.length}`);

  const cachePath = 'C:/Users/LeNoVo/.gemini/antigravity/scratch/cached_firestore_content.json';
  fs.writeFileSync(cachePath, JSON.stringify(allItems, null, 2));
  console.log(`Saved local cache to: ${cachePath}`);

  console.log('\nPending items list:');
  unverifiedItems.forEach((u, i) => console.log(`${i + 1}. [${u.uploadMode || 'series'}] ${u.title} (${u.id}) - Seasons: ${u.seasonsCount}, Eps: ${u.episodesCount}`));
}

cacheAll().then(() => process.exit(0)).catch(e => {
  console.error('Error caching Firestore:', e);
  process.exit(1);
});
