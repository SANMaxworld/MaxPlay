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

async function run() {
  console.log('--- One Piece Live Upload to Firestore ---');

  const jsonPath = path.join(__dirname, 'one_piece_seasons.json');
  const rawSeasons = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  console.log(`Loaded ${rawSeasons.length} seasons from JSON`);

  let totalEps = 0;
  let dualServerEps = 0;

  const fullSeasonsData = rawSeasons.map(s => {
    const formattedEpisodes = s.episodes.map(ep => {
      totalEps++;
      const hasWorld = Boolean(ep.isAnimeWorld && ep.secondaryVideoUrl);
      if (hasWorld) dualServerEps++;

      const item = {
        id: ep.id || `ep-s${s.seasonNumber}-e${ep.episodeNumber}`,
        episodeNumber: ep.episodeNumber,
        title: ep.title || `Episode ${ep.episodeNumber}`,
        duration: 1440,
        thumbnailUrl: ep.thumbnailUrl || `https://img.animesalt.cx/image/294/${s.seasonNumber}/${ep.episodeNumber}.webp`,
        isAnimeSalt: true,
        isSmartHls: true,
        videoUrl: ep.videoUrl,
        qualityLinks: {
          '1080p': ep.videoUrl
        }
      };

      if (hasWorld) {
        item.isAnimeWorld = true;
        item.secondaryVideoUrl = ep.secondaryVideoUrl;
        item.secondaryServerUrl = ep.secondaryVideoUrl;
        item.secondaryQualityLinks = {
          '720p': ep.secondaryVideoUrl,
          '480p': ep.secondaryVideoUrl,
          '360p': ep.secondaryVideoUrl,
          '240p': ep.secondaryVideoUrl
        };
        item.animeWorldQualityLinks = {
          '720p': ep.secondaryVideoUrl,
          '480p': ep.secondaryVideoUrl,
          '360p': ep.secondaryVideoUrl,
          '240p': ep.secondaryVideoUrl
        };
      }

      return item;
    });

    return {
      seasonNumber: s.seasonNumber,
      seasonTitle: `Season ${s.seasonNumber}`,
      episodes: formattedEpisodes
    };
  });

  console.log(`Processed: Total Seasons: ${fullSeasonsData.length}, Total Episodes: ${totalEps}, Dual-Server (AnimeSalt + AnimeWorld) Episodes: ${dualServerEps}`);

  const contentId = 'content-one-piece-official';
  const mainDoc = {
    id: contentId,
    title: 'One Piece',
    type: 'anime',
    genres: ['Action', 'Adventure', 'Animation', 'Comedy', 'Fantasy'],
    rating: 9.7,
    year: 1999,
    country: 'Japan',
    description: 'Monkey D. Luffy and the Straw Hat Pirates set sail on an epic voyage across the Grand Line in search of the legendary greatest treasure, the One Piece, to become the King of the Pirates.',
    posterUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=1200&auto=format&fit=crop&q=80',
    seasons: 21,
    episodes: totalEps,
    trending: true,
    featured: true,
    views: 2500000,
    languages: ['Hindi', 'English', 'Japanese'],
    availableLanguages: ['Hindi', 'English', 'Japanese'],
    isAnimeSalt: true,
    isAnimeWorld: true,
    isSmartHls: true,
    uploadMode: 'series',
    homeRows: ['row-trending', 'row-foryou', 'row-1785870236179', 'trending'],
    searchHotSection: 'Trending Now',
    searchHotPosition: 1,
    seasonsData: fullSeasonsData,
    episodesList: fullSeasonsData[0].episodes,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const docBytes = Buffer.byteLength(JSON.stringify(mainDoc), 'utf8');
  console.log(`Document payload size: ${(docBytes / 1024).toFixed(1)} KB (Firestore max limit: 1024 KB)`);

  console.log(`Writing document to Firestore content/${contentId}...`);
  await setDoc(doc(db, 'content', contentId), mainDoc, { merge: true });
  console.log('Successfully written to Firestore!');

  // Verify
  console.log('Verifying content from Firestore...');
  const snap = await getDoc(doc(db, 'content', contentId));
  if (snap.exists()) {
    const data = snap.data();
    console.log('\n========================================');
    console.log('UPLOAD & VERIFICATION SUCCESSFUL:');
    console.log('Document ID:', snap.id);
    console.log('Title:', data.title);
    console.log('Type:', data.type);
    console.log('Seasons Count:', data.seasons, '==', data.seasonsData?.length);
    console.log('Episodes Count:', data.episodes);
    console.log('Season 1 (East Blue) Episodes:', data.seasonsData?.[0]?.episodes?.length);
    console.log('Season 1 Ep 1 Server 1 (AnimeSalt):', data.seasonsData?.[0]?.episodes?.[0]?.videoUrl);
    console.log('Season 1 Ep 1 Server 2 (AnimeWorld):', data.seasonsData?.[0]?.episodes?.[0]?.secondaryVideoUrl);
    console.log('Season 20 (Wano) Episodes:', data.seasonsData?.[19]?.episodes?.length);
    console.log('Season 20 Ep 1 Server 1 (AnimeSalt):', data.seasonsData?.[19]?.episodes?.[0]?.videoUrl);
    console.log('Season 20 Ep 1 Server 2 (AnimeWorld):', data.seasonsData?.[19]?.episodes?.[0]?.secondaryVideoUrl);
    console.log('Season 21 (Egghead) Episodes:', data.seasonsData?.[20]?.episodes?.length);
    console.log('Season 21 Ep 1 Server 1 (AnimeSalt):', data.seasonsData?.[20]?.episodes?.[0]?.videoUrl);
    console.log('========================================\n');
  } else {
    console.error('Verification failed: Document does not exist in Firestore!');
  }

  process.exit(0);
}

run().catch(err => {
  console.error('Error during upload:', err);
  process.exit(1);
});
