export type ServerSelectionId =
  | 'server1'
  | 'server2'
  | 'server3'
  | 'server4'
  | 'server5'
  | 'server6'
  | 'server7';

export type StreamProviderKind =
  | 'VOE'
  | 'BYSE'
  | 'STREAMTAPE'
  | 'TOONIX'
  | 'GHOSTFLIX'
  | 'SEVENREELS'
  | 'TOONPLAY'
  | 'DIRECT';

/**
 * Classifies a media source URL into one of MaxPlay's core provider pipelines.
 */
export function classifyStreamProvider(rawUrl?: string | null): StreamProviderKind {
  if (!rawUrl || typeof rawUrl !== 'string') return 'DIRECT';
  const lower = rawUrl.toLowerCase().trim();
  if (!lower) return 'DIRECT';

  if (lower.includes('toonplay.') || lower.includes('streamindia.co.in') || lower.includes('ravok.buzz')) {
    return 'TOONPLAY';
  }

  if (
    lower.includes('7reels.') ||
    lower.includes('vidrock.net') ||
    lower.includes('vidy.st') ||
    lower.includes('vidfast.vc') ||
    lower.includes('vidlink.pro')
  ) {
    return 'SEVENREELS';
  }

  if (
    lower.includes('ghostflix.') ||
    lower.includes('hakunaymatata.com') ||
    lower.includes('stream.vidbolt.xyz')
  ) {
    return 'GHOSTFLIX';
  }

  if (
    lower.includes('toonix') ||
    lower.includes('workers.dev') ||
    lower.includes('media.toonix.bond')
  ) {
    return 'TOONIX';
  }

  if (
    lower.includes('streamtape.') ||
    lower.includes('strtape.') ||
    lower.includes('shavetape.') ||
    lower.includes('streamta.pe') ||
    lower.includes('tapecontent.net') ||
    lower.includes('/get_video')
  ) {
    return 'STREAMTAPE';
  }

  if (
    lower.includes('filemoon') ||
    lower.includes('moonmov') ||
    lower.includes('kerapoxy') ||
    lower.includes('byseraguci') ||
    lower.includes('bysedikamoum') ||
    lower.includes('byse') ||
    lower.includes('n1mwq') ||
    lower.includes('f16px') ||
    lower.includes('1azayf9w') ||
    lower.includes('8mhlloqo') ||
    lower.includes('96ar.com') ||
    lower.includes('xcoic.com') ||
    lower.includes('l1afav.net') ||
    lower.includes('sprintcdn') ||
    lower.includes('owphbf') ||
    lower.includes('r66nv9ed')
  ) {
    return 'BYSE';
  }

  if (
    lower.includes('voe.sx') ||
    lower.includes('voe.') ||
    lower.includes('voe-network') ||
    lower.includes('reputationsickler') ||
    lower.includes('turtledoveconsequent') ||
    lower.includes('launchreliantcleaverriver') ||
    lower.includes('fraudclatterflyingcar')
  ) {
    return 'VOE';
  }

  return 'DIRECT';
}

export function isHlsManifestUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const lower = rawUrl.toLowerCase().trim();
  if (!lower) return false;
  if (
    lower.includes('/hx?d=') ||
    lower.includes('workers.dev/hx') ||
    lower.includes('vidbolt.xyz/s/') ||
    lower.includes('rousav.tech/s/') ||
    lower.includes('vercetti.org/seg/') ||
    lower.includes('planetaryodyssey.xyz/seg/') ||
    lower.includes('.mpd')
  ) {
    return false;
  }
  return (
    lower.includes('.m3u8') ||
    lower.includes('m3u8') ||
    lower.includes('master.txt') ||
    lower.includes('urlset') ||
    lower.includes('/api/stream/s/') ||
    lower.includes('workers.dev/ep/') ||
    lower.includes('proxy.vidbolt.xyz/m/') ||
    lower.includes('stream.vidbolt.xyz/v/') ||
    lower.includes('planetaryodyssey.xyz/movie/') ||
    lower.includes('planetaryodyssey.xyz/tv/') ||
    lower.includes('vercetti.org/p/')
  );
}

/**
 * Returns true if the resolved stream URL points to a progressive container (MP4/MKV/WebM or Streamtape get_video/tapecontent)
 * rather than an HLS manifest.
 */
export function isDirectProgressiveStreamUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const lower = rawUrl.toLowerCase().trim();
  if (
    !lower ||
    isHlsManifestUrl(lower) ||
    lower.includes('vidbolt.xyz/s/') ||
    lower.includes('rousav.tech/s/') ||
    lower.includes('vercetti.org/seg/') ||
    lower.includes('planetaryodyssey.xyz/seg/') ||
    lower.includes('.mpd')
  ) {
    return false;
  }
  const pathPart = lower.split('?')[0];
  let decoded = lower;
  try { decoded = decodeURIComponent(lower); } catch {}
  return (
    pathPart.endsWith('.mp4') ||
    pathPart.endsWith('.mkv') ||
    pathPart.endsWith('.webm') ||
    lower.includes('/get_video') ||
    lower.includes('tapecontent.net') ||
    lower.includes('/api/stream-proxy') ||
    lower.includes('/proxy/segment') ||
    lower.includes('/hx?d=') ||
    decoded.includes('/hx?d=')
  );
}

/**
 * Wraps a direct MP4/MKV/Streamtape URL through `/api/stream-proxy` (supporting Range & unbounded streaming)
 * on web browsers, while returning the raw direct URL inside the native Kotlin APK where OkHttp injects headers.
 */
export function buildDirectStreamProxyUrl(
  rawUrl: string,
  refererUrl?: string,
  isNativeApp: boolean = false
): string {
  const clean = (rawUrl || '').trim();
  if (!clean) return '';
  if (clean.startsWith('blob:')) return clean;
  if (isNativeApp) {
    if (clean.includes('/api/stream-proxy?url=') || clean.includes('/api/proxy?url=')) {
      const m = clean.match(/[?&]url=([^&#]+)/i);
      if (m && m[1]) {
        try {
          return decodeURIComponent(m[1]).trim();
        } catch {}
      }
    }
    return clean;
  }
  if (clean.startsWith('/api/stream-proxy?')) return clean;
  const refPart = refererUrl ? `&referer=${encodeURIComponent(refererUrl.trim())}` : '';
  return `/api/stream-proxy?url=${encodeURIComponent(clean)}${refPart}`;
}

export interface DownloadCandidateInput {
  videoUrl?: string;
  secondaryVideoUrl?: string;
  tertiaryVideoUrl?: string;
  quaternaryVideoUrl?: string;
  quinaryVideoUrl?: string;
  senaryVideoUrl?: string;
  septenaryVideoUrl?: string;
  selectedServer?: ServerSelectionId;
  preferFallbackRotationIndex?: number;
}

/**
 * Orders candidate server URLs for download extraction:
 * - Strictly places the user's `selectedServer` URL first when available,
 *   unless a retry rotation index (`preferFallbackRotationIndex > 0`) rotates to another server.
 * - Deduplicates empty or identical URLs while preserving deterministic fallback order.
 */
export function orderDownloadCandidateUrls(input: DownloadCandidateInput): string[] {
  const s1 = (input.videoUrl || '').trim();
  const s2 = (input.secondaryVideoUrl || '').trim();
  const s3 = (input.tertiaryVideoUrl || '').trim();
  const s4 = (input.quaternaryVideoUrl || '').trim();
  const s5 = (input.quinaryVideoUrl || '').trim();
  const s6 = (input.senaryVideoUrl || '').trim();
  const s7 = (input.septenaryVideoUrl || '').trim();
  const selected = input.selectedServer || 'server1';

  let ordered: string[] = [];
  if (selected === 'server7') {
    ordered = [s7, s1, s2, s3, s4, s5, s6];
  } else if (selected === 'server6') {
    ordered = [s6, s1, s2, s3, s4, s5, s7];
  } else if (selected === 'server5') {
    ordered = [s5, s1, s2, s3, s4, s6, s7];
  } else if (selected === 'server4') {
    ordered = [s4, s1, s2, s3, s5, s6, s7];
  } else if (selected === 'server3') {
    ordered = [s3, s1, s2, s4, s5, s6, s7];
  } else if (selected === 'server2') {
    ordered = [s2, s1, s3, s4, s5, s6, s7];
  } else {
    ordered = [s1, s2, s3, s4, s5, s6, s7];
  }

  // Handle fallback rotation on retries
  const rot = input.preferFallbackRotationIndex || 0;
  if (rot > 0 && ordered.length > 1) {
    const shift = rot % ordered.length;
    ordered = [...ordered.slice(shift), ...ordered.slice(0, shift)];
  }

  const seen = new Set<string>();
  const res: string[] = [];
  for (const u of ordered) {
    if (u && !seen.has(u)) {
      seen.add(u);
      res.push(u);
    }
  }
  return res;
}

/**
 * Sanitizes Byse/SprintCDN master HLS manifests where `index-a1.m3u8` is an empty 376-byte
 * audio stream (0 audio frames) and the video variant explicitly uses `index-v1-a2.m3u8`.
 */
export function sanitizeByseMasterM3u8(manifestText: string): string {
  if (!manifestText || typeof manifestText !== 'string') return '';
  let rawLines = manifestText.split('\n');
  const hasMultipleAudioMedia =
    rawLines.filter((l) => l.trim().startsWith('#EXT-X-MEDIA:TYPE=AUDIO')).length > 1;
  const usesA2VideoVariant = rawLines.some((l) => /index-v\d+-a2\.m3u8/i.test(l));

  if (hasMultipleAudioMedia && usesA2VideoVariant) {
    rawLines = rawLines
      .filter((l) => {
        const trimmedL = l.trim();
        if (trimmedL.startsWith('#EXT-X-MEDIA:TYPE=AUDIO') && /index-a1\.m3u8/i.test(trimmedL)) {
          return false;
        }
        return true;
      })
      .map((l) => {
        const trimmedL = l.trim();
        if (trimmedL.startsWith('#EXT-X-MEDIA:TYPE=AUDIO') && /index-a2\.m3u8/i.test(trimmedL)) {
          return trimmedL.replace(/DEFAULT=NO/i, 'DEFAULT=YES');
        }
        return l;
      });
  }
  return rawLines.join('\n');
}

/**
 * Infers the correct progressive container MIME type while preventing `.mkv.mp4` files
 * (such as Streamtape transcodes) from being misclassified as `video/x-matroska`.
 */
export function inferProgressiveVideoMimeType(urlOrFilename: string, contentDisposition?: string): string {
  const lowerUrl = (urlOrFilename || '').toLowerCase();
  const disp = (contentDisposition || '').toLowerCase();
  const pathPart = lowerUrl.split('?')[0];

  const isTrueMkv =
    (disp.includes('.mkv') && !disp.includes('.mkv.mp4')) ||
    (lowerUrl.includes('.mkv') && !lowerUrl.includes('.mkv.mp4') && !pathPart.endsWith('.mp4'));

  if (isTrueMkv) return 'video/x-matroska';
  if (disp.includes('.webm') || pathPart.endsWith('.webm')) return 'video/webm';
  return 'video/mp4';
}

