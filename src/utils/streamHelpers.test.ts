import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyStreamProvider,
  isDirectProgressiveStreamUrl,
  isHlsManifestUrl,
  buildDirectStreamProxyUrl,
  orderDownloadCandidateUrls,
  sanitizeByseMasterM3u8,
  inferProgressiveVideoMimeType,
} from './streamHelpers';

describe('streamHelpers', () => {
  it('classifies stream providers accurately across Server 1, Server 2, Server 3, and direct URLs', () => {
    assert.equal(classifyStreamProvider('https://voe.sx/8sckw1bwi4pm'), 'VOE');
    assert.equal(classifyStreamProvider('https://reputationsickler.com/e/abc123'), 'VOE');
    assert.equal(classifyStreamProvider('https://byseraguci.com/d/jn4tzr4mpt0u'), 'BYSE');
    assert.equal(
      classifyStreamProvider('https://edge1-vienna-sprintcdn.owphbf24.com/hls2/03/12263/jn4tzr4mpt0u_x/master.m3u8'),
      'BYSE'
    );
    assert.equal(classifyStreamProvider('https://streamtape.com/v/6kjz8WP38qT9AKg/'), 'STREAMTAPE');
    assert.equal(classifyStreamProvider('https://streamtape.com/get_video?id=123&stream=1'), 'STREAMTAPE');
    assert.equal(classifyStreamProvider('https://964698249.tapecontent.net/get_video?id=123'), 'STREAMTAPE');
    assert.equal(classifyStreamProvider('https://cdn.example.com/movie.mp4'), 'DIRECT');
    assert.equal(classifyStreamProvider(''), 'DIRECT');
  });

  it('detects progressive direct media URLs while excluding HLS manifests', () => {
    assert.equal(isDirectProgressiveStreamUrl('https://streamtape.com/get_video?id=abc&stream=1'), true);
    assert.equal(isDirectProgressiveStreamUrl('https://964698249.tapecontent.net/video.mp4?token=1'), true);
    assert.equal(isDirectProgressiveStreamUrl('https://cdn.example.com/file.mkv?auth=9'), true);
    assert.equal(isDirectProgressiveStreamUrl('/api/stream-proxy?url=https%3A%2F%2Fexample.com%2Fa.mp4'), true);
    assert.equal(isDirectProgressiveStreamUrl('https://edge1.sprintcdn.example/master.m3u8?t=1'), false);
    assert.equal(isDirectProgressiveStreamUrl('https://streamtape.com/get_video?id=1&note=master.m3u8'), false);
    assert.equal(isDirectProgressiveStreamUrl(null), false);
  });

  it('wraps progressive streams through /api/stream-proxy on web and unwraps in native APK', () => {
    const raw = 'https://streamtape.com/get_video?id=6kjz8WP38qT9AKg&stream=1';
    const proxied = buildDirectStreamProxyUrl(raw, 'https://streamtape.com/', false);
    assert.equal(
      proxied,
      '/api/stream-proxy?url=https%3A%2F%2Fstreamtape.com%2Fget_video%3Fid%3D6kjz8WP38qT9AKg%26stream%3D1&referer=https%3A%2F%2Fstreamtape.com%2F'
    );
    assert.equal(buildDirectStreamProxyUrl(proxied, undefined, false), proxied);
    assert.equal(buildDirectStreamProxyUrl(proxied, 'https://streamtape.com/', true), raw);
    assert.equal(buildDirectStreamProxyUrl(raw, 'https://streamtape.com/', true), raw);
    assert.equal(buildDirectStreamProxyUrl('blob:https://app/123', 'https://streamtape.com/', false), 'blob:https://app/123');
  });

  it('orders download candidate URLs by selectedServer, deduplicates, and rotates cleanly on retry', () => {
    const voe = 'https://voe.sx/8sckw1bwi4pm';
    const byse = 'https://byseraguci.com/d/jn4tzr4mpt0u';
    const stape = 'https://streamtape.com/v/6kjz8WP38qT9AKg/';

    assert.deepEqual(
      orderDownloadCandidateUrls({
        videoUrl: stape,
        secondaryVideoUrl: voe,
        tertiaryVideoUrl: byse,
        selectedServer: 'server1',
      }),
      [stape, voe, byse]
    );

    assert.deepEqual(
      orderDownloadCandidateUrls({
        videoUrl: voe,
        secondaryVideoUrl: byse,
        tertiaryVideoUrl: stape,
        selectedServer: 'server3',
      }),
      [stape, voe, byse]
    );

    assert.deepEqual(
      orderDownloadCandidateUrls({
        videoUrl: voe,
        secondaryVideoUrl: byse,
        tertiaryVideoUrl: stape,
        selectedServer: 'server2',
      }),
      [byse, voe, stape]
    );

    assert.deepEqual(
      orderDownloadCandidateUrls({
        videoUrl: voe,
        secondaryVideoUrl: byse,
        tertiaryVideoUrl: stape,
        selectedServer: 'server1',
        preferFallbackRotationIndex: 1,
      }),
      [byse, stape, voe]
    );

    assert.deepEqual(
      orderDownloadCandidateUrls({
        videoUrl: byse,
        secondaryVideoUrl: byse,
        tertiaryVideoUrl: '',
        selectedServer: 'server2',
      }),
      [byse]
    );
  });

  it('sanitizes Byse master playlists with empty index-a1.m3u8 tracks when variant uses index-v1-a2.m3u8', () => {
    const vefaMaster = [
      '#EXTM3U',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="hi",NAME="हिन्दी",DEFAULT=YES,AUTOSELECT=YES,URI="https://cdn.example.com/index-a1.m3u8?token=1"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="en",NAME="English",DEFAULT=NO,AUTOSELECT=YES,URI="https://cdn.example.com/index-a2.m3u8?token=1"',
      '#EXT-X-STREAM-INF:BANDWIDTH=6168663,RESOLUTION=1920x1080,AUDIO="audio"',
      'https://cdn.example.com/index-v1-a2.m3u8?token=1',
    ].join('\n');

    const sanitized = sanitizeByseMasterM3u8(vefaMaster);
    assert.equal(sanitized.includes('index-a1.m3u8'), false);
    assert.equal(sanitized.includes('index-a2.m3u8'), true);
    assert.equal(sanitized.includes('DEFAULT=YES,AUTOSELECT=YES,URI="https://cdn.example.com/index-a2.m3u8'), true);
  });

  it('infers video/mp4 for Streamtape .mkv.mp4 files while keeping video/x-matroska for true .mkv files', () => {
    assert.equal(
      inferProgressiveVideoMimeType(
        'https://tapecontent.net/get_video?id=1',
        'attachment; filename="Titanic.(1997).1080p.BluRay.x264.mkv.mp4"'
      ),
      'video/mp4'
    );
    assert.equal(
      inferProgressiveVideoMimeType('https://cdn.example.com/Titanic.mkv.mp4?token=1'),
      'video/mp4'
    );
    assert.equal(
      inferProgressiveVideoMimeType('https://cdn.example.com/Movie.1080p.mkv?token=1'),
      'video/x-matroska'
    );
  });

  it('classifies GhostFlix Server 5 URLs before RedFlix and protects HLS vs MP4 manifests', () => {
    assert.equal(classifyStreamProvider('https://ghostflix.st/play?id=84773&type=tv&s=1&e=1'), 'GHOSTFLIX');
    assert.equal(classifyStreamProvider('https://macdn.hakunaymatata.com/animekai/movie.mp4?Expires=999'), 'GHOSTFLIX');
    assert.equal(classifyStreamProvider('https://stream.vidbolt.xyz/v/abc123'), 'GHOSTFLIX');
    assert.equal(classifyStreamProvider('https://toonix.bond/watch/solo-leveling-1x1'), 'TOONIX');
    assert.notEqual(classifyStreamProvider('https://redflix.st/play?id=1311031&type=movie'), 'GHOSTFLIX');

    assert.equal(isHlsManifestUrl('https://proxy.vidbolt.xyz/m/abc123'), true);
    assert.equal(isHlsManifestUrl('https://stream.vidbolt.xyz/v/abc123'), true);
    assert.equal(isHlsManifestUrl('https://proxy.vidbolt.xyz/s/seg1.mp4'), false);
    assert.equal(isDirectProgressiveStreamUrl('https://proxy.vidbolt.xyz/s/seg1.mp4'), false);

    assert.deepEqual(
      orderDownloadCandidateUrls({
        videoUrl: 'https://voe.sx/a',
        quinaryVideoUrl: 'https://ghostflix.st/play?id=127532&type=tv&s=1&e=1',
        selectedServer: 'server5',
      }),
      ['https://ghostflix.st/play?id=127532&type=tv&s=1&e=1', 'https://voe.sx/a']
    );
  });

  it('recognizes RedFlix Server 3 Callisto proxied MP4 matrix URLs and prioritizes server3 cleanly', () => {
    const redflixWatch = 'https://redflix.st/play?id=801688&type=movie';
    const callistoProxied = '/api/stream-proxy?url=https%3A%2F%2Fmacdn.hakunaymatata.com%2Fvideo.mp4&referer=https%3A%2F%2Fvidbolt.st%2F';
    assert.equal(isHlsManifestUrl(redflixWatch), false);
    assert.equal(isDirectProgressiveStreamUrl(callistoProxied), true);
    assert.equal(classifyStreamProvider(redflixWatch), 'DIRECT');
    assert.deepEqual(
      orderDownloadCandidateUrls({
        videoUrl: 'https://voe.sx/a',
        tertiaryVideoUrl: redflixWatch,
        quinaryVideoUrl: 'https://ghostflix.st/play?id=84773&type=tv',
        selectedServer: 'server3',
      }),
      [redflixWatch, 'https://voe.sx/a', 'https://ghostflix.st/play?id=84773&type=tv']
    );
  });

  it('isolates 7Reels (Server 6) and ToonPlay (Server 7) and blocks disguised /s/ or .mpd segments', () => {
    assert.equal(classifyStreamProvider('https://7reels.cc/tv/278481/watch?s=1&e=1'), 'SEVENREELS');
    assert.equal(classifyStreamProvider('https://vidrock.net/movie/299536'), 'SEVENREELS');
    assert.equal(classifyStreamProvider('https://toonplay.in/watch/chhota-bheem-UEsAPSfhQM7?season=4&ep=1'), 'TOONPLAY');
    assert.equal(classifyStreamProvider('https://toonplay.in/watch/series-demon-slayer-kimetsu-no-yaiba?season=1&ep=1'), 'TOONPLAY');

    assert.equal(isDirectProgressiveStreamUrl('https://img.rousav.tech/s/abc.mp4'), false);
    assert.equal(isDirectProgressiveStreamUrl('https://vercetti.org/seg/1.mp4'), false);
    assert.equal(isDirectProgressiveStreamUrl('https://cdn.example.com/movie.mpd'), false);
    assert.equal(isHlsManifestUrl('https://cdn.example.com/movie.mpd'), false);

    assert.deepEqual(
      orderDownloadCandidateUrls({
        videoUrl: 'https://voe.sx/a',
        senaryVideoUrl: 'https://7reels.cc/movie/299536/watch',
        septenaryVideoUrl: 'https://toonplay.in/watch/chhota-bheem-UEsAPSfhQM7?season=4&ep=1',
        selectedServer: 'server7',
      }),
      [
        'https://toonplay.in/watch/chhota-bheem-UEsAPSfhQM7?season=4&ep=1',
        'https://voe.sx/a',
        'https://7reels.cc/movie/299536/watch',
      ]
    );
  });
});

