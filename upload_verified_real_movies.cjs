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

const verifiedRealMovies = [
  // AnimeWorld Verified Catalog
  {
    title: 'Spy x Family Movie: Code: White',
    tmdbQuery: 'Spy x Family Code White',
    worldUrl: 'https://watchanimeworld.one/movies/spy-x-family-movie-code-white/',
    saltUrl: '',
    genres: ['Animation', 'Comedy', 'Action']
  },
  {
    title: 'Look Back',
    tmdbQuery: 'Look Back',
    worldUrl: 'https://watchanimeworld.one/movies/look-back/',
    saltUrl: '',
    genres: ['Animation', 'Drama']
  },
  {
    title: 'Dragon Ball Z: Battle of Gods',
    tmdbQuery: 'Dragon Ball Z Battle of Gods',
    worldUrl: 'https://watchanimeworld.one/movies/dragon-ball-z-battle-of-gods/',
    saltUrl: '',
    genres: ['Animation', 'Action', 'Fantasy']
  },
  {
    title: 'Dragon Ball Super: Super Hero',
    tmdbQuery: 'Dragon Ball Super Super Hero',
    worldUrl: 'https://watchanimeworld.one/movies/dragon-ball-super-super-hero/',
    saltUrl: '',
    genres: ['Animation', 'Action', 'Sci-Fi']
  },
  {
    title: 'Black Clover: Sword of the Wizard King',
    tmdbQuery: 'Black Clover Sword of the Wizard King',
    worldUrl: 'https://watchanimeworld.one/movies/black-clover-sword-of-the-wizard-king/',
    saltUrl: '',
    genres: ['Animation', 'Action', 'Fantasy']
  },
  {
    title: 'HAIKYU!! The Dumpster Battle',
    tmdbQuery: 'Haikyu The Dumpster Battle',
    worldUrl: 'https://watchanimeworld.one/movies/haikyu-the-dumpster-battle/',
    saltUrl: '',
    genres: ['Animation', 'Comedy', 'Drama']
  },
  {
    title: 'Baki Hanma VS Kengan Ashura',
    tmdbQuery: 'Baki Hanma VS Kengan Ashura',
    worldUrl: 'https://watchanimeworld.one/movies/baki-hanma-vs-kengan-ashura/',
    saltUrl: '',
    genres: ['Animation', 'Action']
  },
  {
    title: 'Howl\'s Moving Castle',
    tmdbQuery: 'Howls Moving Castle',
    worldUrl: 'https://watchanimeworld.one/movies/howls-moving-castle/',
    saltUrl: '',
    genres: ['Animation', 'Fantasy', 'Adventure']
  },
  {
    title: 'My Neighbor Totoro',
    tmdbQuery: 'My Neighbor Totoro',
    worldUrl: 'https://watchanimeworld.one/movies/my-neighbor-totoro/',
    saltUrl: '',
    genres: ['Animation', 'Fantasy', 'Family']
  },
  {
    title: 'Altered Carbon: Resleeved',
    tmdbQuery: 'Altered Carbon Resleeved',
    worldUrl: 'https://watchanimeworld.one/movies/altered-carbon-resleeved/',
    saltUrl: '',
    genres: ['Animation', 'Action', 'Sci-Fi']
  },
  {
    title: 'Mononoke the Movie: The Phantom in the Rain',
    tmdbQuery: 'Mononoke the Movie: The Phantom in the Rain',
    worldUrl: 'https://watchanimeworld.one/movies/mononoke-the-movie-the-phantom-in-the-rain/',
    saltUrl: '',
    genres: ['Animation', 'Mystery', 'Fantasy']
  },
  {
    title: 'Mononoke the Movie: Chapter II - The Ashes of Rage',
    tmdbQuery: 'Mononoke the Movie: Chapter II',
    worldUrl: 'https://watchanimeworld.one/movies/mononoke-the-movie-chapter-ii-the-ashes-of-rage/',
    saltUrl: '',
    genres: ['Animation', 'Mystery', 'Fantasy']
  },
  {
    title: 'Lost in Starlight',
    tmdbQuery: 'Lost in Starlight',
    worldUrl: 'https://watchanimeworld.one/movies/lost-in-starlight/',
    saltUrl: '',
    genres: ['Animation', 'Romance', 'Sci-Fi']
  },
  {
    title: 'Shinchan Movie: The Spicy Kasukabe Dancers',
    tmdbQuery: 'Crayon Shin-chan: The Legend Called: Buri Buri 3 Minutes Charge',
    worldUrl: 'https://watchanimeworld.one/movies/shinchan-movie-the-spicy-kasukabe-dancers/',
    saltUrl: '',
    genres: ['Animation', 'Comedy']
  },
  {
    title: 'Shinchan The Movie: Mr. Smelly\'s Ambition',
    tmdbQuery: 'Crayon Shin-chan: Fierceness That Invites Storm! The Hero of Kinpoko',
    worldUrl: 'https://watchanimeworld.one/movies/shinchan-the-movie-mr-smellys-ambition/',
    saltUrl: '',
    genres: ['Animation', 'Comedy']
  },
  {
    title: 'Doraemon the Movie: Nobita\'s Earth Symphony',
    tmdbQuery: 'Doraemon: Nobita\'s Earth Symphony',
    worldUrl: 'https://watchanimeworld.one/movies/doraemon-the-movie-nobitas-earth-symphony/',
    saltUrl: '',
    genres: ['Animation', 'Adventure', 'Family']
  },
  {
    title: 'Pokémon Heroes',
    tmdbQuery: 'Pokemon Heroes',
    worldUrl: 'https://watchanimeworld.one/movies/pokemon-heroes/',
    saltUrl: '',
    genres: ['Animation', 'Adventure', 'Fantasy']
  },
  {
    title: 'Pokémon 4Ever',
    tmdbQuery: 'Pokemon 4Ever',
    worldUrl: 'https://watchanimeworld.one/movies/pokemon-4ever/',
    saltUrl: '',
    genres: ['Animation', 'Adventure', 'Fantasy']
  },
  {
    title: 'Pokémon Detective Pikachu',
    tmdbQuery: 'Pokemon Detective Pikachu',
    worldUrl: 'https://watchanimeworld.one/movies/pokemon-detective-pikachu/',
    saltUrl: '',
    genres: ['Action', 'Adventure', 'Fantasy']
  },
  {
    title: 'Pokémon the Movie: Mewtwo Strikes Back - Evolution',
    tmdbQuery: 'Pokemon Mewtwo Strikes Back Evolution',
    worldUrl: 'https://watchanimeworld.one/movies/pokemon-the-movie-mewtwo-strikes-back-evolution/',
    saltUrl: '',
    genres: ['Animation', 'Adventure', 'Action']
  },
  {
    title: 'Pokémon: Zoroark - Master of Illusions',
    tmdbQuery: 'Pokemon Zoroark Master of Illusions',
    worldUrl: 'https://watchanimeworld.one/movies/pokemon-zoroark-master-of-illusions/',
    saltUrl: '',
    genres: ['Animation', 'Adventure', 'Fantasy']
  },
  {
    title: 'Pokémon 3: The Movie',
    tmdbQuery: 'Pokemon 3 The Movie',
    worldUrl: 'https://watchanimeworld.one/movies/pokemon-3-the-movie/',
    saltUrl: '',
    genres: ['Animation', 'Adventure', 'Family']
  },
  {
    title: 'Pokémon the Movie: Volcanion and the Mechanical Marvel',
    tmdbQuery: 'Pokemon the Movie: Volcanion and the Mechanical Marvel',
    worldUrl: 'https://watchanimeworld.one/movies/pokemon-the-movie-volcanion-and-the-mechanical-marvel/',
    saltUrl: '',
    genres: ['Animation', 'Adventure', 'Action']
  },

  // AnimeSalt Verified Catalog
  {
    title: 'Pushpa 2 - The Rule',
    tmdbQuery: 'Pushpa 2 The Rule',
    saltUrl: 'https://animesalt.cx/movies/pushpa-2-the-rule/',
    worldUrl: '',
    genres: ['Action', 'Thriller', 'Drama']
  },
  {
    title: 'Patema Inverted',
    tmdbQuery: 'Patema Inverted',
    saltUrl: 'https://animesalt.cx/movies/patema-inverted/',
    worldUrl: '',
    genres: ['Animation', 'Adventure', 'Sci-Fi']
  },
  {
    title: 'Detective Conan: The Bride of Halloween',
    tmdbQuery: 'Detective Conan The Bride of Halloween',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-the-bride-of-halloween/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Detective Conan: The Scarlet Bullet',
    tmdbQuery: 'Detective Conan The Scarlet Bullet',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-the-scarlet-bullet/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Case Closed: Zero the Enforcer',
    tmdbQuery: 'Detective Conan Zero the Enforcer',
    saltUrl: 'https://animesalt.cx/movies/case-closed-zero-the-enforcer/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Case Closed: The Crimson Love Letter',
    tmdbQuery: 'Detective Conan The Crimson Love Letter',
    saltUrl: 'https://animesalt.cx/movies/case-closed-the-crimson-love-letter/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Romance']
  },
  {
    title: 'Detective Conan: The Darkest Nightmare',
    tmdbQuery: 'Detective Conan The Darkest Nightmare',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-the-darkest-nightmare/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Detective Conan: Sunflowers of Inferno',
    tmdbQuery: 'Detective Conan Sunflowers of Inferno',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-sunflowers-of-inferno/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Detective Conan: Dimensional Sniper',
    tmdbQuery: 'Detective Conan Dimensional Sniper',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-dimensional-sniper/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Detective Conan: Private Eye in the Distant Sea',
    tmdbQuery: 'Detective Conan Private Eye in the Distant Sea',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-private-eye-in-the-distant-sea/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Detective Conan: The Eleventh Striker',
    tmdbQuery: 'Detective Conan The Eleventh Striker',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-the-eleventh-striker/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Detective Conan: Crossroad in the Ancient Capital',
    tmdbQuery: 'Detective Conan Crossroad in the Ancient Capital',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-crossroad-in-the-ancient-capital/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Detective Conan: The Phantom of Baker Street',
    tmdbQuery: 'Detective Conan The Phantom of Baker Street',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-the-phantom-of-baker-street/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Sci-Fi']
  },
  {
    title: 'Case Closed: Countdown to Heaven',
    tmdbQuery: 'Detective Conan Countdown to Heaven',
    saltUrl: 'https://animesalt.cx/movies/case-closed-countdown-to-heaven/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Detective Conan: Captured in Her Eyes',
    tmdbQuery: 'Detective Conan Captured in Her Eyes',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-captured-in-her-eyes/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Romance']
  },
  {
    title: 'Detective Conan: The Last Wizard of the Century',
    tmdbQuery: 'Detective Conan The Last Wizard of the Century',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-the-last-wizard-of-the-century/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Case Closed: The Fourteenth Target',
    tmdbQuery: 'Detective Conan The Fourteenth Target',
    saltUrl: 'https://animesalt.cx/movies/case-closed-the-fourteenth-target/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Detective Conan: The Time Bombed Skyscraper',
    tmdbQuery: 'Detective Conan The Time Bombed Skyscraper',
    saltUrl: 'https://animesalt.cx/movies/detective-conan-the-time-bombed-skyscraper/',
    worldUrl: '',
    genres: ['Animation', 'Mystery', 'Action']
  },
  {
    title: 'Digimon Adventure tri. Part 6: Future',
    tmdbQuery: 'Digimon Adventure tri Part 6 Future',
    saltUrl: 'https://animesalt.cx/movies/digimon-adventure-tri-part-6-future/',
    worldUrl: '',
    genres: ['Animation', 'Action', 'Sci-Fi']
  },
  {
    title: 'Digimon Adventure tri. Part 5: Coexistence',
    tmdbQuery: 'Digimon Adventure tri Part 5 Coexistence',
    saltUrl: 'https://animesalt.cx/movies/digimon-adventure-tri-part-5-coexistence/',
    worldUrl: '',
    genres: ['Animation', 'Action', 'Sci-Fi']
  },
  {
    title: 'Digimon Adventure tri. Part 4: Loss',
    tmdbQuery: 'Digimon Adventure tri Part 4 Loss',
    saltUrl: 'https://animesalt.cx/movies/digimon-adventure-tri-part-4-loss/',
    worldUrl: '',
    genres: ['Animation', 'Action', 'Sci-Fi']
  },
  {
    title: 'Crayon Shin-chan: Honeymoon Hurricane ~The Lost Hiroshi~',
    tmdbQuery: 'Crayon Shin-chan Honeymoon Hurricane',
    saltUrl: 'https://animesalt.cx/movies/crayon-shin-chan-honeymoon-hurricane-the-lost-hiroshi/',
    worldUrl: '',
    genres: ['Animation', 'Comedy', 'Adventure']
  },
  {
    title: 'Forgotten Island',
    tmdbQuery: 'Oblivion Island Haruka and the Magic Mirror',
    saltUrl: 'https://animesalt.cx/movies/forgotten-island/',
    worldUrl: '',
    genres: ['Animation', 'Fantasy', 'Adventure']
  },
  {
    title: 'The Royal Cat',
    tmdbQuery: 'The Royal Cat',
    saltUrl: 'https://animesalt.cx/movies/the-royal-cat/',
    worldUrl: '',
    genres: ['Animation', 'Family']
  },
  {
    title: 'The Snow Queen: Mirror Lands',
    tmdbQuery: 'The Snow Queen Mirror Lands',
    saltUrl: 'https://animesalt.cx/movies/the-snow-queen-mirror-lands/',
    worldUrl: '',
    genres: ['Animation', 'Adventure', 'Family']
  }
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

async function uploadVerifiedMovies() {
  console.log(`Starting Upload for ${verifiedRealMovies.length} REAL VERIFIED Movies with TMDB Metadata...\n`);
  let successCount = 0;

  for (let i = 0; i < verifiedRealMovies.length; i++) {
    const item = verifiedRealMovies[i];
    const tmdb = await fetchTmdb(item.tmdbQuery || item.title);
    const officialTitle = tmdb?.title || tmdb?.name || item.title;
    const slug = slugify(officialTitle);
    const contentId = `content-verified-${slug}`;

    const poster = tmdb?.poster_path
      ? `https://image.tmdb.org/t/p/w500${tmdb.poster_path}`
      : (tmdb?.backdrop_path ? `https://image.tmdb.org/t/p/w500${tmdb.backdrop_path}` : 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=800');

    const backdrop = tmdb?.backdrop_path
      ? `https://image.tmdb.org/t/p/original${tmdb.backdrop_path}`
      : poster;

    const rating = tmdb?.vote_average ? Math.round(tmdb.vote_average * 10) / 10 : 7.8;
    const yearStr = tmdb?.release_date || tmdb?.first_air_date || '2022';
    const year = parseInt(yearStr.substring(0, 4)) || 2022;
    const overview = tmdb?.overview || `Watch ${officialTitle} in ultra high definition streaming on MaxPlay.`;

    const primaryUrl = item.saltUrl || item.worldUrl;
    const secondaryUrl = (item.saltUrl && item.worldUrl) ? item.worldUrl : '';

    const movieDoc = {
      id: contentId,
      title: officialTitle,
      type: 'movie',
      uploadMode: 'movie',
      description: overview,
      posterUrl: poster,
      backdropUrl: backdrop,
      rating: rating,
      year: year,
      country: 'Japan',
      genres: item.genres || ['Animation', 'Action', 'Adventure'],
      duration: 6300,
      trending: i < 15,
      featured: i < 6,
      views: 750000 + (i * 20000),
      isSmartHls: true,
      videoUrl: primaryUrl,
      qualityLinks: {
        '1080p': primaryUrl,
        '720p': primaryUrl,
        '480p': primaryUrl,
        '360p': primaryUrl
      },
      availableLanguages: ['Hindi', 'English', 'Japanese'],
      languages: ['Hindi', 'English', 'Japanese'],
      homeRows: ['row-trending', 'row-cinema', 'row-foryou'],
      searchHotSection: 'Trending Movies',
      searchHotPosition: i + 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    if (item.saltUrl) {
      movieDoc.isAnimeSalt = true;
    }
    if (item.worldUrl) {
      movieDoc.isAnimeWorld = true;
      if (secondaryUrl) {
        movieDoc.secondaryVideoUrl = secondaryUrl;
        movieDoc.secondaryServerUrl = secondaryUrl;
        movieDoc.secondaryQualityLinks = {
          '720p': secondaryUrl,
          '480p': secondaryUrl,
          '360p': secondaryUrl
        };
      }
    }

    try {
      await setDoc(doc(db, 'content', contentId), movieDoc, { merge: true });
      successCount++;
      const srcLabel = (item.saltUrl && item.worldUrl) ? 'Dual Server' : (item.saltUrl ? 'AnimeSalt' : 'AnimeWorld');
      console.log(`[${i+1}/${verifiedRealMovies.length}] Uploaded: ${officialTitle} (${year}) - ★ ${rating} [${srcLabel}]`);
    } catch(e) {
      console.error(`Failed ${officialTitle}:`, e.message);
    }
  }

  console.log(`\n========================================`);
  console.log(`SUCCESSFULLY UPLOADED ${successCount} / ${verifiedRealMovies.length} VERIFIED MOVIES TO FIRESTORE!`);
  console.log(`========================================\n`);

  process.exit(0);
}

uploadVerifiedMovies().catch(err => {
  console.error('Upload Error:', err);
  process.exit(1);
});
