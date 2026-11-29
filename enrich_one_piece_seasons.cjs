const fs = require('fs');

const opPath = 'C:/Users/LeNoVo/.gemini/antigravity/scratch/MaxPlay/public/one_piece_seasons.json';
const seasons = JSON.parse(fs.readFileSync(opPath, 'utf8'));

console.log(`Enriching One Piece seasons (${seasons.length} seasons)...`);

async function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function fetchSeason(sNum) {
  try {
    const res = await fetch(`http://127.0.0.1:3000/api/tmdb/proxy?endpoint=tv/37854/season/${sNum}`);
    const json = await res.json();
    if (!json.episodes || !Array.isArray(json.episodes)) return null;
    const map = new Map();
    json.episodes.forEach(ep => {
      if (ep.episode_number && ep.name) {
        map.set(ep.episode_number, ep.name.trim());
      }
    });
    return map;
  } catch (e) {
    return null;
  }
}

async function run() {
  for (let i = 0; i < seasons.length; i++) {
    const season = seasons[i];
    const sNum = season.seasonNumber || (i + 1);
    const tmdbMap = await fetchSeason(sNum);
    console.log(`Season ${sNum}: ${season.episodes?.length || 0} eps (TMDB found: ${tmdbMap ? tmdbMap.size : 0})`);

    if (season.episodes && Array.isArray(season.episodes)) {
      season.episodes = season.episodes.map((ep, idx) => {
        const epNum = ep.episodeNumber || (idx + 1);
        let title = tmdbMap ? tmdbMap.get(epNum) : null;
        if (!title || title.match(/\b\d+x\d+\b/i)) {
          title = `Episode ${epNum}`;
        }
        return {
          ...ep,
          episodeNumber: epNum,
          title: title
        };
      });
    }
    await delay(120);
  }

  fs.writeFileSync(opPath, JSON.stringify(seasons, null, 2), 'utf8');
  console.log(`✅ One Piece seasons updated in ${opPath}!`);
}

run();
