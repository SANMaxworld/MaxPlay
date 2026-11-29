const fs = require('fs');
const path = require('path');

const onePiecePath = path.join(__dirname, '..', 'public', 'one_piece_seasons.json');
let onePieceSeasons = [];
try {
  onePieceSeasons = JSON.parse(fs.readFileSync(onePiecePath, 'utf8'));
} catch (e) {
  console.warn('Could not read one_piece_seasons.json:', e.message);
}

const contentItems = [
  {
    id: 'fffffff',
    title: 'fffffff',
    type: 'movie',
    description: 'RedFlix High Definition Stream Card with 16 Audio Tracks (Hindi, English, Tamil, Telugu, etc.)',
    posterUrl: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=800',
    backdropUrl: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=1200',
    rating: 9.8,
    year: 2025,
    country: 'USA',
    genres: ['Action', 'Sci-Fi', 'RedFlix Engine'],
    mature: false,
    duration: 3161,
    seasons: 0,
    episodes: 0,
    uploader: { name: 'RedFlix Engine', verified: true },
    trending: true,
    featured: true,
    views: 125000,
    languages: ['Hindi', 'English', 'Tamil', 'Telugu'],
    isRedFlix: true,
    redflixUrl: 'https://redflix.st/play?id=65942&type=tv',
    redflixBaseDomain: 'https://redflix.st',
    tertiaryVideoUrl: 'https://redflix.st/play?id=65942&type=tv',
    tertiaryServerUrl: 'https://redflix.st/play?id=65942&type=tv',
    qualityLinks: {
      '1080p': 'https://redflix.st/play?id=65942&type=tv',
      '720p': 'https://redflix.st/play?id=65942&type=tv',
      '480p': 'https://redflix.st/play?id=65942&type=tv'
    },
    tertiaryQualityLinks: {
      '1080p': 'https://redflix.st/play?id=65942&type=tv',
      '720p': 'https://redflix.st/play?id=65942&type=tv',
      '480p': 'https://redflix.st/play?id=65942&type=tv'
    },
    homeRows: ['row-trending', 'row-cinema'],
    createdAt: '2026-11-29T13:40:00.000Z'
  },
  {
    id: 'one-piece-egghead',
    title: 'One Piece: Egghead Arc',
    type: 'anime',
    description: 'The Straw Hats arrive at Egghead, the island of the future, where they meet Dr. Vegapunk and face off against CP0 and the Navy.',
    posterUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=800',
    backdropUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=1200',
    rating: 9.7,
    year: 2024,
    country: 'Japan',
    genres: ['Adventure', 'Action', 'Comedy'],
    mature: false,
    duration: 1440,
    seasons: 21,
    episodes: 1100,
    uploader: { name: 'Toei Animation / AnimeSalt Engine', verified: true },
    trending: true,
    featured: true,
    views: 500000,
    languages: ['Hindi', 'English', 'Japanese'],
    isAnimeSalt: true,
    isAnimeWorld: true,
    videoUrl: 'https://animesalt.cx/episode/one-piece-1x1/',
    secondaryVideoUrl: 'https://watchanimeworld.one/episode/one-piece-1x1/',
    secondaryServerUrl: 'https://watchanimeworld.one/episode/one-piece-1x1/',
    hasExternalSeasons: true,
    seasonsData: onePieceSeasons,
    homeRows: ['row-trending', 'row-anime'],
    createdAt: '2026-11-28T10:00:00.000Z'
  },
  {
    id: 'demon-slayer-infinity-castle',
    title: 'Demon Slayer: Hashira Training & Infinity Castle',
    type: 'anime',
    description: 'Tanjiro undergoes intense training with the Hashira as Muzan Kibutsuji prepares to launch an all-out assault on the Demon Slayer Corps.',
    posterUrl: 'https://images.unsplash.com/photo-1607604276583-eef5d076aa5f?w=800',
    backdropUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=1200',
    rating: 9.9,
    year: 2024,
    country: 'Japan',
    genres: ['Action', 'Demons', 'Dark Fantasy', 'Anime'],
    mature: false,
    duration: 1440,
    seasons: 4,
    episodes: 8,
    uploader: { name: 'ufotable / AnimeSalt Engine', verified: true },
    trending: true,
    featured: true,
    views: 350000,
    languages: ['Japanese [ORIGINAL]', 'English [DUBBED]', 'Hindi [DUBBED]', 'Telugu [DUBBED]', 'Tamil [DUBBED]'],
    videoUrl: 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/',
    secondaryServerUrl: 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/',
    isAnimeSalt: true,
    isSmartHls: true,
    qualityLinks: {
      '1080p': 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/',
      '720p': 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/',
      '480p': 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/'
    },
    seasonsData: [
      {
        seasonNumber: 1,
        seasonTitle: 'Season 4: Hashira Training',
        episodes: [
          {
            id: 'ep-1',
            episodeNumber: 1,
            title: 'To Defeat Muzan Kibutsuji',
            duration: 2700,
            thumbnailUrl: 'https://images.unsplash.com/photo-1607604276583-eef5d076aa5f?w=400',
            videoUrl: 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/',
            secondaryServerUrl: 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/',
            isAnimeSalt: true,
            isSmartHls: true,
            qualityLinks: {
              '1080p': 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/',
              '720p': 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/',
              '480p': 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/'
            }
          },
          {
            id: 'ep-2',
            episodeNumber: 2,
            title: "The Water Hashira Giyu Tomioka's Pain",
            duration: 1440,
            thumbnailUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=400',
            videoUrl: 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/',
            secondaryServerUrl: 'https://animesalt.cx/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/',
            isAnimeSalt: true,
            isSmartHls: true
          }
        ]
      }
    ],
    homeRows: ['row-trending', 'row-anime'],
    createdAt: '2026-11-28T10:00:00.000Z'
  },
  {
    id: 'avatar-way-of-water',
    title: 'Avatar: The Way of Water',
    type: 'movie',
    description: 'Jake Sully lives with his newfound family formed on the extrasolar moon Pandora. Once a familiar threat returns to finish what was previously started, Jake must work with Neytiri and the army of the Navi race to protect their home.',
    posterUrl: 'https://images.unsplash.com/photo-1618331835717-801e976710b2?w=800',
    backdropUrl: 'https://images.unsplash.com/photo-1618331835717-801e976710b2?w=1200',
    rating: 9.2,
    year: 2022,
    country: 'USA',
    genres: ['Sci-Fi', 'Action', 'Adventure'],
    mature: false,
    duration: 11520,
    seasons: 1,
    episodes: 1,
    uploader: { name: '20th Century Studios', verified: true },
    trending: true,
    featured: true,
    views: 1500000,
    languages: ['English', 'Hindi'],
    videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
    homeRows: ['row-trending', 'row-cinema'],
    createdAt: '2026-11-20T10:00:00.000Z'
  },
  {
    id: 'dune-part-two',
    title: 'Dune: Part Two',
    type: 'movie',
    description: 'Paul Atreides unites with Chani and the Fremen while on a warpath of revenge against the conspirators who destroyed his family.',
    posterUrl: 'https://images.unsplash.com/photo-1546143977-96a9ce8b4d8d?w=800',
    backdropUrl: 'https://images.unsplash.com/photo-1546143977-96a9ce8b4d8d?w=1200',
    rating: 9.6,
    year: 2024,
    country: 'USA',
    genres: ['Sci-Fi', 'Drama', 'Action'],
    mature: false,
    duration: 9960,
    seasons: 1,
    episodes: 1,
    uploader: { name: 'Warner Bros.', verified: true },
    trending: true,
    featured: true,
    views: 800000,
    languages: ['English', 'Hindi'],
    videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4',
    homeRows: ['row-trending', 'row-cinema'],
    createdAt: '2026-11-20T10:00:00.000Z'
  },
  {
    id: 'stranger-things-s5',
    title: 'Stranger Things 5',
    type: 'tv',
    description: 'The epic conclusion to the Stranger Things saga. Eleven and the gang face their biggest threat yet as the Upside Down bleeds into Hawkins.',
    posterUrl: 'https://images.unsplash.com/photo-1610403328249-14a51e60086c?w=800',
    backdropUrl: 'https://images.unsplash.com/photo-1610403328249-14a51e60086c?w=1200',
    rating: 9.5,
    year: 2025,
    country: 'USA',
    genres: ['Sci-Fi', 'Horror', 'Thriller'],
    mature: true,
    duration: 3600,
    seasons: 5,
    episodes: 8,
    uploader: { name: 'Netflix', verified: true },
    trending: true,
    featured: false,
    views: 400000,
    languages: ['English', 'Hindi'],
    homeRows: ['row-trending', 'row-foryou'],
    createdAt: '2026-11-20T10:00:00.000Z'
  },
  {
    id: 'breaking-bad-remastered',
    title: 'Breaking Bad: Remastered',
    type: 'tv',
    description: 'A chemistry teacher diagnosed with inoperable lung cancer turns to manufacturing and selling methamphetamine with a former student in order to secure his family future.',
    posterUrl: 'https://images.unsplash.com/photo-1587588354456-ae376af71a25?w=800',
    backdropUrl: 'https://images.unsplash.com/photo-1587588354456-ae376af71a25?w=1200',
    rating: 9.9,
    year: 2008,
    country: 'USA',
    genres: ['Crime', 'Drama', 'Thriller'],
    mature: true,
    duration: 3000,
    seasons: 5,
    episodes: 62,
    uploader: { name: 'AMC', verified: true },
    trending: false,
    featured: false,
    views: 2000000,
    languages: ['English'],
    homeRows: ['row-foryou'],
    createdAt: '2026-11-20T10:00:00.000Z'
  },
  {
    id: 'solo-leveling-arise',
    title: 'Solo Leveling: ReArise',
    type: 'anime',
    description: 'Ten years ago, The Gate appeared and connected the real world with the realm of magic and monsters. Ordinary people were given superhuman powers and called Hunters.',
    posterUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=800',
    backdropUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=1200',
    rating: 9.8,
    year: 2024,
    country: 'Korea',
    genres: ['Action', 'Fantasy', 'Supernatural'],
    mature: false,
    duration: 1440,
    seasons: 2,
    episodes: 24,
    uploader: { name: 'A-1 Pictures', verified: true },
    trending: true,
    featured: true,
    views: 950000,
    languages: ['Hindi', 'English', 'Japanese'],
    homeRows: ['row-trending', 'row-anime'],
    createdAt: '2026-11-20T10:00:00.000Z'
  },
  {
    id: 'naruto-shippuden-classic',
    title: 'Naruto Shippuden',
    type: 'anime',
    description: 'Naruto returns to the Hidden Leaf Village after two and a half years of training to take on the Akatsuki and save his friend Sasuke.',
    posterUrl: 'https://images.unsplash.com/photo-1580477651163-f222687c4767?w=800',
    backdropUrl: 'https://images.unsplash.com/photo-1580477651163-f222687c4767?w=1200',
    rating: 9.5,
    year: 2007,
    country: 'Japan',
    genres: ['Action', 'Ninja', 'Adventure'],
    mature: false,
    duration: 1440,
    seasons: 21,
    episodes: 500,
    uploader: { name: 'Pierrot', verified: true },
    trending: false,
    featured: false,
    views: 890000,
    languages: ['Hindi', 'English', 'Japanese'],
    homeRows: ['row-anime'],
    createdAt: '2026-11-20T10:00:00.000Z'
  },
  {
    id: 'chainsaw-man-reze',
    title: 'Chainsaw Man: Reze Arc Movie',
    type: 'movie',
    description: 'Denji meets Reze, a girl who works at a local coffee shop. As they grow closer, a dangerous secret threatens to turn Denjis newfound happiness into carnage.',
    posterUrl: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=800',
    backdropUrl: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=1200',
    rating: 9.4,
    year: 2025,
    country: 'Japan',
    genres: ['Action', 'Horror', 'Supernatural'],
    mature: true,
    duration: 6300,
    seasons: 1,
    episodes: 1,
    uploader: { name: 'MAPPA', verified: true },
    trending: false,
    featured: true,
    views: 95000,
    languages: ['Hindi', 'English'],
    homeRows: ['row-trending', 'row-cinema'],
    createdAt: '2026-11-20T10:00:00.000Z'
  },
  {
    id: 'jujutsu-kaisen-s3',
    title: 'Jujutsu Kaisen: Culling Game',
    type: 'tv',
    description: 'Following the devastating Shibuya Incident, jujutsu sorcerers find themselves forced into Noritoshi Kamos deadly battle royale known as the Culling Game.',
    posterUrl: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=800',
    backdropUrl: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=1200',
    rating: 9.9,
    year: 2025,
    country: 'Japan',
    genres: ['Supernatural', 'Action'],
    mature: false,
    duration: 1400,
    seasons: 3,
    episodes: 12,
    uploader: { name: 'MAPPA Network', verified: true },
    trending: true,
    featured: true,
    views: 310000,
    languages: ['Hindi', 'English', 'Tamil'],
    homeRows: ['row-trending', 'row-anime'],
    createdAt: '2026-11-20T10:00:00.000Z'
  }
];

const heroBanners = [
  {
    id: 'banner-one-piece',
    title: 'One Piece: Egghead Arc',
    subtitle: 'The Straw Hats arrive at the Island of the Future!',
    imageUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=1200',
    backdropUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=1200',
    contentId: 'one-piece-egghead',
    order: 1,
    category: 'Trending'
  },
  {
    id: 'banner-redflix',
    title: 'fffffff (RedFlix HD Engine)',
    subtitle: '16 Discrete Audio Tracks • Dual Stream HLS',
    imageUrl: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=1200',
    backdropUrl: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=1200',
    contentId: 'fffffff',
    order: 2,
    category: 'Trending'
  },
  {
    id: 'banner-avatar',
    title: 'Avatar: The Way of Water',
    subtitle: 'Return to Pandora in breathtaking Ultra HD',
    imageUrl: 'https://images.unsplash.com/photo-1618331835717-801e976710b2?w=1200',
    backdropUrl: 'https://images.unsplash.com/photo-1618331835717-801e976710b2?w=1200',
    contentId: 'avatar-way-of-water',
    order: 3,
    category: 'Trending'
  },
  {
    id: 'banner-dune',
    title: 'Dune: Part Two',
    subtitle: 'Long live the fighters. The saga continues.',
    imageUrl: 'https://images.unsplash.com/photo-1546143977-96a9ce8b4d8d?w=1200',
    backdropUrl: 'https://images.unsplash.com/photo-1546143977-96a9ce8b4d8d?w=1200',
    contentId: 'dune-part-two',
    order: 4,
    category: 'Trending'
  },
  {
    id: 'banner-demon-slayer',
    title: 'Demon Slayer: Hashira Training',
    subtitle: 'To Defeat Muzan Kibutsuji • AnimeSalt Engine Live',
    imageUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=1200',
    backdropUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=1200',
    contentId: 'demon-slayer-infinity-castle',
    order: 5,
    category: 'Anime'
  }
];

const categories = [
  { id: 'cat-all', name: 'All', image: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=300', order: 1 },
  { id: 'cat-anime', name: 'Anime', image: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=300', order: 2 },
  { id: 'cat-movies', name: 'Movies', image: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=300', order: 3 },
  { id: 'cat-series', name: 'Web Series', image: 'https://images.unsplash.com/photo-1574375927938-d5a98e8ffe85?w=300', order: 4 },
  { id: 'cat-action', name: 'Action', image: 'https://images.unsplash.com/photo-1546143977-96a9ce8b4d8d?w=300', order: 5 },
  { id: 'cat-hindi', name: 'Hindi Dubbed', image: 'https://images.unsplash.com/photo-1580477651163-f222687c4767?w=300', order: 6 }
];

const screensRows = {
  __tabsList: ['Trending', 'Anime', 'TV', 'Cinema', 'Short TV'],
  Trending: [
    { id: 'trending-cw', title: 'Continue Watching', order: 1, style: 'continue_watching', icon: 'PlayCircle', mode: 'tag', tagFilter: 'Trending', contentIds: [] },
    { id: 'row-trending', title: '🔥 Trending Now', order: 2, style: 'default', mode: 'manual', contentIds: ['one-piece-egghead', 'fffffff', 'avatar-way-of-water', 'dune-part-two', 'demon-slayer-infinity-castle'] },
    { id: 'row-cinema', title: '🎬 MaxPlay Blockbusters', order: 3, style: 'default', mode: 'manual', contentIds: ['fffffff', 'avatar-way-of-water', 'dune-part-two', 'chainsaw-man-reze'] },
    { id: 'row-foryou', title: '✨ Recommended For You', order: 4, style: 'default', mode: 'manual', contentIds: ['stranger-things-s5', 'breaking-bad-remastered', 'solo-leveling-arise'] }
  ],
  Anime: [
    { id: 'anime-cw', title: 'Continue Watching', order: 1, style: 'continue_watching', icon: 'PlayCircle', mode: 'tag', tagFilter: 'Anime', contentIds: [] },
    { id: 'row-anime', title: '⛩️ Anime Simulcasts & Hub', order: 2, style: 'default', mode: 'manual', contentIds: ['one-piece-egghead', 'demon-slayer-infinity-castle', 'solo-leveling-arise', 'naruto-shippuden-classic', 'jujutsu-kaisen-s3'] }
  ],
  TV: [
    { id: 'tv-cw', title: 'Continue Watching', order: 1, style: 'continue_watching', icon: 'PlayCircle', mode: 'tag', tagFilter: 'TV', contentIds: [] },
    { id: 'tv-popular', title: 'Popular Series', order: 2, style: 'default', mode: 'manual', contentIds: ['stranger-things-s5', 'breaking-bad-remastered'] }
  ],
  Cinema: [
    { id: 'cinema-blockbusters', title: 'Hollywood & World Cinema', order: 1, style: 'default', mode: 'manual', contentIds: ['fffffff', 'avatar-way-of-water', 'dune-part-two', 'chainsaw-man-reze'] }
  ]
};

const screensCategories = {
  Trending: ['All', 'Action', 'Sci-Fi', 'Anime', 'Hindi Dubbed'],
  Anime: ['All', 'Action', 'Shounen', 'Demons', 'Ninja', 'Supernatural'],
  TV: ['All', 'Drama', 'Sci-Fi', 'Crime', 'Thriller'],
  Cinema: ['All', 'Action', 'Sci-Fi', 'Drama']
};

const searchSettings = {
  everyoneSearching: ['One Piece Egghead', 'fffffff RedFlix', 'Avatar 2', 'Dune 2', 'Solo Leveling', 'Demon Slayer'],
  popularSearches: ['AnimeSalt', 'RedFlix Engine', 'AnimeWorld', 'Hindi Dubbed', '4K Movies']
};

const fullCache = {
  version: 2,
  updatedAt: new Date().toISOString(),
  content: contentItems,
  heroBanners: heroBanners,
  categories: categories,
  screens_rows: screensRows,
  screens_categories: screensCategories,
  search: searchSettings
};

const outputPath = path.join(__dirname, '..', 'public', 'server_db_cache.json');
fs.writeFileSync(outputPath, JSON.stringify(fullCache, null, 2), 'utf8');
console.log('Successfully generated', outputPath, 'Content count:', contentItems.length);
