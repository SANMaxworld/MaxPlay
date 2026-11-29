const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase/app');
const { initializeFirestore, doc, setDoc, getDoc, collection, query, where, getDocs, deleteDoc } = require('firebase/firestore');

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

async function uploadOnePiece() {
  console.log('--- Starting One Piece Upload to Firestore ---');

  // Clean up ping doc
  try { await deleteDoc(doc(db, 'settings', 'test_ping')); } catch(_) {}

  // 1. Load seasonsData
  const jsonPath = path.join(__dirname, 'one_piece_seasons.json');
  const rawSeasons = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
  console.log(`Loaded ${rawSeasons.length} seasons from JSON`);

  // Format episodes with complete MaxPlay multi-server player mapping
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

  console.log(`Total episodes processed: ${totalEps}, Dual-server episodes: ${dualServerEps}`);

  // 2. Determine contentId
  const contentId = 'content-one-piece-official';

  // 3. Save full partitioned seasons in content_seasons
  console.log(`Saving partitioned full seasons data to content_seasons/${contentId}...`);
  await setDoc(doc(db, 'content_seasons', contentId), {
    contentId: contentId,
    seasonsData: fullSeasonsData,
    updatedAt: new Date().toISOString()
  }, { merge: true });
  console.log('Successfully saved to content_seasons!');

  // 4. Construct lightweight preview for main content doc
  const previewSeasons = fullSeasonsData.map(s => ({
    seasonNumber: s.seasonNumber,
    seasonTitle: s.seasonTitle,
    episodes: (s.episodes || []).slice(0, 3).map(ep => ({
      id: ep.id,
      episodeNumber: ep.episodeNumber,
      title: ep.title,
      duration: ep.duration,
      thumbnailUrl: ep.thumbnailUrl,
      isAnimeSalt: ep.isAnimeSalt,
      isAnimeWorld: ep.isAnimeWorld || false,
      videoUrl: ep.videoUrl,
      secondaryVideoUrl: ep.secondaryVideoUrl || ''
    }))
  }));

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
    views: 1500000,
    languages: ['Hindi', 'English', 'Japanese'],
    availableLanguages: ['Hindi', 'English', 'Japanese'],
    isAnimeSalt: true,
    isAnimeWorld: true,
    isSmartHls: true,
    hasExternalSeasons: true,
    uploadMode: 'series',
    homeRows: ['trending', 'popular', 'anime-hub', 'trending-now', 'featured'],
    searchHotSection: 'Trending Now',
    searchHotPosition: 1,
    seasonsData: previewSeasons,
    episodesList: previewSeasons[0].episodes,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  console.log(`Saving main content doc to content/${contentId}...`);
  await setDoc(doc(db, 'content', contentId), mainDoc, { merge: true });
  console.log('Successfully saved to content collection!');

  // 5. Verification Read
  console.log('Verifying uploaded data from Firestore...');
  const mainSnap = await getDoc(doc(db, 'content', contentId));
  const extSnap = await getDoc(doc(db, 'content_seasons', contentId));

  if (mainSnap.exists() && extSnap.exists()) {
    const mData = mainSnap.data();
    const eData = extSnap.data();
    console.log('\n--- VERIFICATION SUCCESSFUL ---');
    console.log('Main Doc ID:', mainSnap.id);
    console.log('Title:', mData.title);
    console.log('Type:', mData.type);
    console.log('Total Seasons:', mData.seasons);
    console.log('Total Episodes:', mData.episodes);
    console.log('hasExternalSeasons:', mData.hasExternalSeasons);
    console.log('Partitioned Seasons Count in content_seasons:', eData.seasonsData?.length);
    console.log('Season 1 episodes:', eData.seasonsData?.[0]?.episodes?.length);
    console.log('Season 1 Ep 1 Video URL (Salt):', eData.seasonsData?.[0]?.episodes?.[0]?.videoUrl);
    console.log('Season 1 Ep 1 Secondary Video URL (World):', eData.seasonsData?.[0]?.episodes?.[0]?.secondaryVideoUrl);
    console.log('Season 20 Ep 1 Secondary Video URL (World):', eData.seasonsData?.[19]?.episodes?.[0]?.secondaryVideoUrl);
    console.log('Season 21 Ep 1 Video URL (Salt):', eData.seasonsData?.[20]?.episodes?.[0]?.videoUrl);
    console.log('-------------------------------\n');
  } else {
    console.error('Verification failed! Documents missing in Firestore.');
  }

  process.exit(0);
}

uploadOnePiece().catch(err => {
  console.error('Upload Error:', err);
  process.exit(1);
});
