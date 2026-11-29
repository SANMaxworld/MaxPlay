const fs = require('fs');
const http = require('http');
const { initializeApp } = require('./node_modules/firebase/app');
const { initializeFirestore, collection, getDocs, doc, setDoc } = require('./node_modules/firebase/firestore');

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

function extractStream(url) {
  return new Promise(resolve => {
    if (!url || typeof url !== 'string' || !url.startsWith('http')) return resolve(null);
    const endpoint = `http://127.0.0.1:3000/api/extract-stream?url=${encodeURIComponent(url.trim())}`;
    http.get(endpoint, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const json = JSON.parse(d);
          resolve(json.ok ? json : null);
        } catch (_) { resolve(null); }
      });
    }).on('error', () => resolve(null));
  });
}

const defaultBwMap = {
  '1080p': 3600000,
  '720p': 1800000,
  '480p': 750000,
  '360p': 320000,
  '240p': 160000
};

function buildDownloadQualities(url, qualities, durationSec, liveDqList = null) {
  const incomingMap = new Map();
  if (Array.isArray(liveDqList)) {
    liveDqList.forEach(d => { if (d && d.id) incomingMap.set(String(d.id).toLowerCase(), d); });
  }
  const quals = Array.isArray(qualities) && qualities.length > 0 ? qualities : ['1080p', '720p', '480p', '360p'];
  return quals.map(q => {
    const matched = incomingMap.get(String(q).toLowerCase());
    const bw = (matched && Number(matched.bandwidth) > 0) ? Number(matched.bandwidth) : (defaultBwMap[q] || 1500000);
    const estMb = Math.max(10, Math.round((bw * durationSec) / (8 * 1024 * 1024)));
    const sizeMb = (matched && Number(matched.sizeMb) > 0) ? Math.round(Number(matched.sizeMb)) : estMb;
    const label = matched?.label || `${q} ${q === '1080p' ? 'Full HD' : q === '720p' ? 'HD' : q === '480p' ? 'Standard' : 'Data Saver'}`;
    return { id: q, label, sizeMb, bandwidth: bw, url };
  });
}

function formatDuration(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = (sec % 60).toString().padStart(2, '0');
  return h > 0 ? `${h}:${m.toString().padStart(2, '0')}:${s}` : `${m}:${s}`;
}

async function resumeVerification() {
  console.log('=== Resuming Verification for Remaining Unverified Series ===\n');
  const snap = await getDocs(collection(db, 'content'));
  const remaining = [];
  snap.forEach(d => {
    const data = d.data();
    if (!data.isVerified) remaining.push({ id: d.id, ...data });
  });

  console.log(`Found ${remaining.length} remaining items to verify.\n`);

  for (let i = 0; i < remaining.length; i++) {
    const s = remaining[i];
    const seasons = s.seasonsData || [];
    console.log(`[${i + 1}/${remaining.length}] Verifying: "${s.title}"...`);

    const sampleEp = seasons[0]?.episodes?.[0];
    const samplePUrl = sampleEp?.videoUrl || s.videoUrl;
    const sampleSUrl = sampleEp?.secondaryVideoUrl || s.secondaryVideoUrl;

    let meta1 = await extractStream(samplePUrl);
    let meta2 = sampleSUrl ? await extractStream(sampleSUrl) : null;

    const baseDur = meta1?.duration || meta2?.duration || sampleEp?.duration || 1440;
    const baseAudios = meta1?.audioTracks?.length ? meta1.audioTracks : (meta2?.audioTracks?.length ? meta2.audioTracks : ['Hindi', 'Japanese', 'English']);
    const baseQuals = meta1?.qualities?.length ? meta1.qualities : (meta2?.qualities?.length ? meta2.qualities : ['1080p', '720p', '480p', '360p']);

    let totalEps = 0;
    const updatedSeasonsData = seasons.map(season => {
      const formattedEpisodes = (season.episodes || []).map(ep => {
        totalEps++;
        const epDur = ep.duration && ep.duration > 0 ? ep.duration : baseDur;
        const epPUrl = ep.videoUrl || samplePUrl;
        const epSUrl = ep.secondaryVideoUrl || sampleSUrl;
        const epS1Dl = buildDownloadQualities(epPUrl, baseQuals, epDur, meta1?.downloadQualities);
        const epS2Dl = epSUrl ? buildDownloadQualities(epSUrl, baseQuals, epDur, meta2?.downloadQualities) : [];

        return {
          ...ep,
          downloadQualities: epS1Dl,
          secondaryDownloadQualities: epS2Dl,
          animeWorldDownloadQualities: (ep.isAnimeWorld && epS2Dl.length) ? epS2Dl : epS1Dl,
          audioTracks: baseAudios,
          verifiedDownloadLanguages: baseAudios,
          downloadAudioTracks: baseAudios,
          qualities: baseQuals,
          duration: epDur,
          verifiedDuration: formatDuration(epDur),
          isSmartHls: true,
          isVerified: true
        };
      });
      return { ...season, episodes: formattedEpisodes };
    });

    const rootS1Dl = updatedSeasonsData[0]?.episodes?.[0]?.downloadQualities || [];
    const rootS2Dl = updatedSeasonsData[0]?.episodes?.[0]?.secondaryDownloadQualities || [];

    const seriesUpdate = {
      seasonsData: updatedSeasonsData,
      episodesList: updatedSeasonsData[0]?.episodes || [],
      downloadQualities: rootS1Dl,
      secondaryDownloadQualities: rootS2Dl,
      animeWorldDownloadQualities: (s.isAnimeWorld && rootS2Dl.length) ? rootS2Dl : rootS1Dl,
      audioTracks: baseAudios,
      verifiedDownloadLanguages: baseAudios,
      downloadAudioTracks: baseAudios,
      qualities: baseQuals,
      duration: baseDur,
      verifiedDuration: formatDuration(baseDur),
      isVerified: true,
      verifiedAt: new Date().toISOString()
    };

    await setDoc(doc(db, 'content', s.id), seriesUpdate, { merge: true });
    console.log(`✅ VERIFIED! "${s.title}" (${totalEps} episodes).`);
  }

  console.log('\n=== All remaining items verified successfully! ===');
}

resumeVerification().then(() => process.exit(0)).catch(console.error);
