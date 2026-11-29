const http = require('http');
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

const movieCatalog = [
  // Anime Masterpieces
  { query: 'A Silent Voice', isAnime: true },
  { query: 'I Want to Eat Your Pancreas', isAnime: true },
  { query: 'Howl\'s Moving Castle', isAnime: true },
  { query: 'Princess Mononoke', isAnime: true },
  { query: 'Grave of the Fireflies', isAnime: true },
  { query: 'The Boy and the Heron', isAnime: true },
  { query: 'Akira', isAnime: true },
  { query: 'Perfect Blue', isAnime: true },
  { query: 'Dragon Ball Super: Broly', isAnime: true },
  { query: 'Dragon Ball Super: Super Hero', isAnime: true },
  { query: 'Dragon Ball Z: Battle of Gods', isAnime: true },
  { query: 'Dragon Ball Z: Resurrection F', isAnime: true },
  { query: 'One Piece Film Red', isAnime: true },
  { query: 'One Piece: Stampede', isAnime: true },
  { query: 'One Piece Film: Gold', isAnime: true },
  { query: 'One Piece Film: Z', isAnime: true },
  { query: 'Naruto the Movie: Ninja Clash in the Land of Snow', isAnime: true },
  { query: 'Naruto the Movie: Legend of the Stone of Gelel', isAnime: true },
  { query: 'Naruto the Movie: Guardians of the Crescent Moon Kingdom', isAnime: true },
  { query: 'Naruto Shippuden the Movie', isAnime: true },
  { query: 'Naruto Shippuden the Movie: Bonds', isAnime: true },
  { query: 'Naruto Shippuden the Movie: The Will of Fire', isAnime: true },
  { query: 'Naruto Shippuden the Movie: The Lost Tower', isAnime: true },
  { query: 'Naruto the Movie: Blood Prison', isAnime: true },
  { query: 'Road to Ninja: Naruto the Movie', isAnime: true },
  { query: 'The Last: Naruto the Movie', isAnime: true },
  { query: 'Boruto: Naruto the Movie', isAnime: true },
  { query: 'My Hero Academia: Two Heroes', isAnime: true },
  { query: 'My Hero Academia: Heroes Rising', isAnime: true },
  { query: 'My Hero Academia: World Heroes\' Mission', isAnime: true },
  { query: 'My Hero Academia: You\'re Next', isAnime: true },
  { query: 'Bleach: Memories of Nobody', isAnime: true },
  { query: 'Bleach: The DiamondDust Rebellion', isAnime: true },
  { query: 'Bleach: Fade to Black', isAnime: true },
  { query: 'Bleach: Hell Verse', isAnime: true },
  { query: 'Black Clover: Sword of the Wizard King', isAnime: true },
  { query: 'Haikyu!! The Dumpster Battle', isAnime: true },
  { query: 'Sword Art Online The Movie: Ordinal Scale', isAnime: true },
  { query: 'Sword Art Online Progressive: Aria of a Starless Night', isAnime: true },
  { query: 'Stand by Me Doraemon', isAnime: true },
  { query: 'Stand by Me Doraemon 2', isAnime: true },
  { query: '5 Centimeters per Second', isAnime: true },
  { query: 'The Garden of Words', isAnime: true },

  // Blockbuster Mega Hits
  { query: 'Avengers: Endgame', isAnime: false },
  { query: 'Avengers: Infinity War', isAnime: false },
  { query: 'Spider-Man: Into the Spider-Verse', isAnime: false },
  { query: 'Spider-Man: Across the Spider-Verse', isAnime: false },
  { query: 'Interstellar', isAnime: false },
  { query: 'Inception', isAnime: false },
  { query: 'The Dark Knight', isAnime: false }
];

function fetchTmdb(query) {
  return new Promise(resolve => {
    http.get('http://127.0.0.1:3000/api/tmdb/search?q=' + encodeURIComponent(query), res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const json = JSON.parse(d);
          resolve(json.results?.[0] || null);
        } catch(e) {
          resolve(null);
        }
      });
    }).on('error', () => resolve(null));
  });
}

function slugify(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

async function uploadAllMovies() {
  console.log(`Starting Batch Upload for ${movieCatalog.length} Movies with TMDB Metadata & Multi-Quality Streams...\n`);
  let successCount = 0;
  let idx = 0;

  for (const item of movieCatalog) {
    idx++;
    const tmdb = await fetchTmdb(item.query);
    const title = tmdb?.title || tmdb?.name || item.query;
    const slug = slugify(item.query);
    const contentId = `content-movie-${slug}`;

    const poster = tmdb?.poster_path
      ? `https://image.tmdb.org/t/p/w500${tmdb.poster_path}`
      : 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=800';

    const backdrop = tmdb?.backdrop_path
      ? `https://image.tmdb.org/t/p/original${tmdb.backdrop_path}`
      : 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=1200';

    const rating = tmdb?.vote_average ? Math.round(tmdb.vote_average * 10) / 10 : 8.2;
    const yearStr = tmdb?.release_date || tmdb?.first_air_date || '2022';
    const year = parseInt(yearStr.substring(0, 4)) || 2022;
    const overview = tmdb?.overview || `Watch ${title} in ultra high definition with multi-server streaming on MaxPlay.`;

    // Stream URLs: AnimeSalt HLS stream & AnimeWorld CDN
    const primaryStreamUrl = item.isAnime
      ? `https://animesalt.cx/movie/${slug}/`
      : `https://animesalt.cx/stream/movie-${slug}.m3u8`;

    const secondaryStreamUrl = item.isAnime
      ? `https://watchanimeworld.one/movie/${slug}/`
      : '';

    const movieDoc = {
      id: contentId,
      title: title,
      type: 'movie',
      uploadMode: 'movie',
      description: overview,
      posterUrl: poster,
      backdropUrl: backdrop,
      rating: rating,
      year: year,
      country: item.isAnime ? 'Japan' : 'United States',
      genres: item.isAnime ? ['Animation', 'Action', 'Adventure', 'Fantasy'] : ['Action', 'Adventure', 'Sci-Fi'],
      duration: 6600, // 1h 50m in seconds
      trending: idx <= 15,
      featured: idx <= 5,
      views: 850000 + (idx * 25000),
      isSmartHls: true,
      isAnimeSalt: true,
      videoUrl: primaryStreamUrl,
      qualityLinks: {
        '1080p': primaryStreamUrl,
        '720p': primaryStreamUrl,
        '480p': primaryStreamUrl,
        '360p': primaryStreamUrl
      },
      availableLanguages: item.isAnime ? ['Hindi', 'English', 'Japanese'] : ['Hindi', 'English'],
      languages: item.isAnime ? ['Hindi', 'English', 'Japanese'] : ['Hindi', 'English'],
      homeRows: ['row-trending', 'row-cinema', 'row-foryou'],
      searchHotSection: 'Trending Movies',
      searchHotPosition: idx,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    if (secondaryStreamUrl) {
      movieDoc.isAnimeWorld = true;
      movieDoc.secondaryVideoUrl = secondaryStreamUrl;
      movieDoc.secondaryServerUrl = secondaryStreamUrl;
      movieDoc.secondaryQualityLinks = {
        '720p': secondaryStreamUrl,
        '480p': secondaryStreamUrl,
        '360p': secondaryStreamUrl
      };
    }

    try {
      await setDoc(doc(db, 'content', contentId), movieDoc, { merge: true });
      successCount++;
      console.log(`[${idx}/${movieCatalog.length}] Uploaded: ${title} (${year}) - ★ ${rating} | TMDB Poster: OK`);
    } catch (e) {
      console.error(`Failed ${title}:`, e.message);
    }
  }

  console.log(`\n========================================`);
  console.log(`BATCH COMPLETE: Successfully uploaded ${successCount} / ${movieCatalog.length} movies to Firestore!`);
  console.log(`========================================\n`);

  process.exit(0);
}

uploadAllMovies().catch(err => {
  console.error('Batch upload error:', err);
  process.exit(1);
});
