/**
 * MaxPlay Smart Stream Service
 * 
 * Handles client-side resolution and caching for dynamically extracted HLS streams.
 * Prevents token expiration (3-hour expiry limit) by managing automated extraction
 * and local caching without exposing secret master credentials in the browser.
 */

import { NativeBridgeService } from "./nativeBridgeService";

export interface CachedStreamMetadata {
  qualities?: string[];
  qualityLinks?: Record<string, string>;
  videoSources?: Record<string, Record<string, string>>;
  isDirectVideo?: boolean;
  kind?: 'hls' | 'dash' | 'mp4';
  provider?: string;
  subServer?: string;
  rawM3u8Url?: string;
  proxiedM3u8Url?: string;
  downloadQualities?: {
    id: string;
    label: string;
    sizeMb: number;
    url?: string;
    language?: string;
    format?: string;
    hevc?: boolean;
    bandwidth?: number;
  }[];
  audioTracks?: string[];
  subtitles?: { url: string; language?: string; label?: string; lang?: string }[];
  duration?: number;
  headers?: Record<string, string>;
  referer?: string;
}

interface ClientCachedStream {
  m3u8Url: string;
  expiresAt: number;
  cachedAt: number;
  meta?: CachedStreamMetadata;
}

const CACHE_PREFIX = "maxplay_hls_stream_v2_";

export function getAnimeSaltBaseDomain(): string {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem("maxplay_animesalt_base_domain");
      if (saved && saved.trim()) return saved.trim().replace(/\/+$/, "");
    }
  } catch {}
  return "https://animesalt.cx";
}

export function getAnimeWorldBaseDomain(): string {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem("maxplay_animeworld_base_domain");
      if (saved && saved.trim()) return saved.trim().replace(/\/+$/, "");
    }
  } catch {}
  return "https://watchanimeworld.one";
}

export function getRedFlixBaseDomain(): string {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem("maxplay_redflix_base_domain");
      if (saved && saved.trim()) return saved.trim().replace(/\/+$/, "");
    }
  } catch {}
  return "https://redflix.st";
}

export function isRedFlixStream(url?: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (lower.includes("ghostflix.") || lower.includes("hakunaymatata.com") || lower.includes("stream.vidbolt.xyz")) {
    return false;
  }
  return lower.includes("redflix.") || lower.includes("rousav.tech") || lower.includes("vidbolt.") || /(\/play\?id=\d+)/.test(lower);
}

export function getGhostFlixBaseDomain(): string {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem("maxplay_ghostflix_base_domain");
      if (saved && saved.trim()) return saved.trim().replace(/\/+$/, "");
    }
  } catch {}
  return "https://ghostflix.st";
}

export function getSevenReelsBaseDomain(): string {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem("maxplay_sevenreels_base_domain");
      if (saved && saved.trim()) return saved.trim().replace(/\/+$/, "");
    }
  } catch {}
  return "https://7reels.cc";
}

export function isSevenReelsStream(url?: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (lower.includes("toonplay.") || lower.includes("streamindia.co.in") || lower.includes("flixcloud.cc")) {
    return false;
  }
  return (
    lower.includes("7reels.") ||
    lower.includes("vidrock.net") ||
    lower.includes("hscow.com") ||
    lower.includes("vercetti.org") ||
    lower.includes("fcxmb.com") ||
    lower.includes("vidy.st") ||
    lower.includes("vidfast.vc") ||
    lower.includes("vidlink.pro") ||
    lower.includes("vidzee.wtf") ||
    lower.includes("vidreal.cc") ||
    lower.includes("vidnest.fun") ||
    lower.includes("vidcore.net") ||
    lower.includes("vidup.to") ||
    lower.includes("strigil.cc")
  );
}

export function getToonPlayBaseDomain(): string {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem("maxplay_toonplay_base_domain");
      if (saved && saved.trim()) return saved.trim().replace(/\/+$/, "");
    }
  } catch {}
  return "https://toonplay.in";
}

export function isToonPlayStream(url?: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes("toonplay.") ||
    lower.includes("streamindia.co.in") ||
    lower.includes("flixcloud.cc")
  );
}

export function isGhostFlixStream(url?: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (isSevenReelsStream(lower) || isToonPlayStream(lower)) return false;
  return (
    lower.includes("ghostflix.") ||
    lower.includes("hakunaymatata.com") ||
    lower.includes("stream.vidbolt.xyz")
  );
}

export function getToonixBaseDomain(): string {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem("maxplay_toonix_base_domain");
      if (saved && saved.trim()) return saved.trim().replace(/\/+$/, "");
    }
  } catch {}
  return "https://toonix.bond";
}

export function isToonixStream(url?: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes("toonix.") ||
    lower.includes("workers.dev/ep/") ||
    lower.includes("workers.dev/hx") ||
    lower.includes("hlsfastcore") ||
    lower.includes("hlsfastnet") ||
    lower.includes("hlsfasthub") ||
    lower.includes("hlsfastedge") ||
    lower.includes("media.toonix.bond") ||
    /(\/watch\/|\/show\/)/.test(lower)
  );
}

export class SmartStreamService {
  /**
   * Detects if a URL is an extractable source (e.g. VOE or external streaming host)
   * vs a direct mp4/m3u8 link.
   */
  public static isExtractableSource(url?: string, isSmartHls?: boolean): boolean {
    if (!url || typeof url !== "string") return false;
    const lower = url.toLowerCase().trim();

    // Streamtape (Server 3): Watch/embed URLs (/v/ or /e/) often contain .mkv or .mp4 in the filename slug,
    // so check Streamtape domains BEFORE the generic .mp4 extension check.
    if (
      lower.includes("streamtape.") ||
      lower.includes("strtape.") ||
      lower.includes("shavetape.") ||
      lower.includes("streamta.pe") ||
      lower.includes("tapecontent.net") ||
      lower.includes("strcloud.") ||
      lower.includes("streamadblockplus.")
    ) {
      if (
        lower.includes("/get_video") ||
        lower.includes("tapecontent.net") ||
        lower.includes("/api/stream-proxy")
      ) {
        return false;
      }
      return true;
    }

    // Already a direct HLS master/media stream, MP4, blob, or MaxPlay backend proxy
    if (
      lower.includes("/proxy/m3u8") ||
      lower.includes("/api/stream-proxy") ||
      lower.includes(".mp4") ||
      lower.startsWith("blob:")
    ) {
      return false;
    }

    // Direct m3u8 streams that do NOT need extraction (unless from Referer-protected engines like RedFlix / VidBolt / AnimeSalt / AnimeWorld / Toonix)
    if (lower.includes(".m3u8")) {
      if (
        lower.includes("rousav.tech") ||
        lower.includes("vidbolt.") ||
        lower.includes("redflix.") ||
        lower.includes("7reels.") ||
        lower.includes("vidrock.net") ||
        lower.includes("hscow.com") ||
        lower.includes("fcxmb.com") ||
        lower.includes("toonplay.") ||
        lower.includes("streamindia.co.in") ||
        lower.includes("zephyrix") ||
        lower.includes("ravok") ||
        lower.includes("as-cdn") ||
        lower.includes("zn-grid") ||
        lower.includes("toonix.") ||
        lower.includes("ghostflix.") ||
        lower.includes("workers.dev/ep/") ||
        lower.includes("media.toonix.bond")
      ) {
        return true;
      }
      return false;
    }

    // Recognised video hosters that require extraction (Voe, Filemoon, Byse, Streamtape, StreamWish, VidHide, etc.)
    if (
      lower.includes("voe.sx") ||
      lower.includes("voe.") ||
      lower.includes("voe-network") ||
      lower.includes("cloudwindow-route") ||
      lower.includes("reputationsickler") ||
      lower.includes("turtledoveconsequent") ||
      lower.includes("launchreliantcleaverriver") ||
      lower.includes("fraudclatterflyingcar") ||
      lower.includes("321naturelikefur") ||
      lower.includes("ralphysuccessfull") ||
      lower.includes("node=h0ke") ||
      lower.includes("filemoon.") ||
      lower.includes("moonmov.") ||
      lower.includes("kerapoxy.") ||
      lower.includes("bysedikamoum.") ||
      lower.includes("byseraguci.") ||
      lower.includes("byse") ||
      lower.includes("n1mwq.") ||
      lower.includes("f16px.") ||
      lower.includes("1azayf9w.") ||
      lower.includes("8mhlloqo.") ||
      lower.includes("96ar.com") ||
      lower.includes("xcoic.com") ||
      lower.includes("l1afav.net") ||
      lower.includes("streamwish.") ||
      lower.includes("hlswish.") ||
      lower.includes("playerwish.") ||
      lower.includes("vidhide.") ||
      lower.includes("dood.") ||
      lower.includes("streamtape.") ||
      lower.includes("strtape.") ||
      lower.includes("shavetape.") ||
      lower.includes("streamta.pe") ||
      lower.includes("animesalt") ||
      lower.includes("ravok.buzz") ||
      lower.includes("as-cdn") ||
      lower.includes("watchanimeworld.") ||
      lower.includes("play.zephyrix.org") ||
      lower.includes("zephyrix.org") ||
      lower.includes("zn-grid") ||
      lower.includes("redflix.") ||
      lower.includes("7reels.") ||
      lower.includes("vidrock.net") ||
      lower.includes("hscow.com") ||
      lower.includes("vercetti.org") ||
      lower.includes("fcxmb.com") ||
      lower.includes("vidy.st") ||
      lower.includes("vidfast.vc") ||
      lower.includes("vidlink.pro") ||
      lower.includes("toonplay.") ||
      lower.includes("streamindia.co.in") ||
      lower.includes("flixcloud.cc") ||
      lower.includes("ghostflix.") ||
      lower.includes("rousav.tech") ||
      lower.includes("vidbolt.st") ||
      lower.includes("vidbolt.xyz") ||
      lower.includes("stream.vidbolt.xyz") ||
      /(\/play\?id=\d+|\/tv\/\d+|\/movie\/\d+)/.test(lower) ||
      lower.includes("toonix.") ||
      lower.includes("workers.dev/ep/") ||
      lower.includes("workers.dev/hx") ||
      lower.includes("media.toonix.bond") ||
      /(\/watch\/|\/show\/)/.test(lower) ||
      /https?:\/\/[^\/]+\/(?:e|d|v|bkg)\/[a-z0-9_-]{6,}/i.test(lower)
    ) {
      return true;
    }

    if (isSmartHls && !lower.includes(".m3u8") && !lower.includes(".mp4")) {
      return true;
    }

    return false;
  }

  /**
   * Helper to retrieve iframe embed URL for external hosters like VOE / Filemoon / Byse / Streamtape.
   */
  public static getEmbedUrl(sourceUrl?: string): string | null {
    if (!sourceUrl || typeof sourceUrl !== "string") return null;
    const trimmed = sourceUrl.trim();
    const lower = trimmed.toLowerCase();

    if (
      lower.includes("streamtape.") ||
      lower.includes("strtape.") ||
      lower.includes("shavetape.") ||
      lower.includes("streamta.pe")
    ) {
      return trimmed.replace(/\/v\//i, "/e/");
    }

    if (
      lower.includes("filemoon.") ||
      lower.includes("moonmov.") ||
      lower.includes("kerapoxy.") ||
      lower.includes("bysedikamoum.") ||
      lower.includes("byseraguci.") ||
      lower.includes("byse") ||
      lower.includes("n1mwq.") ||
      lower.includes("f16px.") ||
      lower.includes("1azayf9w.") ||
      lower.includes("8mhlloqo.") ||
      lower.includes("96ar.com") ||
      lower.includes("xcoic.com") ||
      lower.includes("l1afav.net")
    ) {
      return trimmed.replace(/\/d\//i, "/e/");
    }

    if (
      lower.includes("voe.sx") ||
      lower.includes("voe.") ||
      lower.includes("voe-network") ||
      lower.includes("cloudwindow-route") ||
      lower.includes("reputationsickler") ||
      lower.includes("turtledoveconsequent") ||
      lower.includes("launchreliantcleaverriver") ||
      lower.includes("fraudclatterflyingcar") ||
      lower.includes("321naturelikefur") ||
      lower.includes("ralphysuccessfull")
    ) {
      if (trimmed.includes("/e/")) return trimmed;
      const match = trimmed.match(/https?:\/\/[^\/]+\/([a-zA-Z0-9_-]+)/);
      if (match && match[1]) {
        const host = trimmed.split("/")[2];
        return `https://${host}/e/${match[1]}`;
      }
      return trimmed;
    }

    if (lower.includes("youtube.com/watch?v=")) {
      const v = new URL(trimmed).searchParams.get("v");
      return `https://www.youtube.com/embed/${v}?autoplay=1&rel=0`;
    }
    if (lower.includes("youtu.be/")) {
      const v = trimmed.split("youtu.be/")[1].split("?")[0];
      return `https://www.youtube.com/embed/${v}?autoplay=1&rel=0`;
    }
    if (lower.includes("drive.google.com/file/d/")) {
      return trimmed.replace("/view", "/preview");
    }
    if (lower.includes("vimeo.com/")) {
      const v = trimmed.split("vimeo.com/")[1].split("?")[0];
      if (!isNaN(Number(v))) {
        return `https://player.vimeo.com/video/${v}?autoplay=1`;
      }
    }
    if (lower.includes("dailymotion.com/video/")) {
      const v = trimmed.split("video/")[1].split("?")[0];
      return `https://www.dailymotion.com/embed/video/${v}?autoplay=1`;
    }
    if (lower.includes("/embed/") || lower.includes("/iframe/")) {
      return trimmed;
    }

    return null;
  }

  /**
   * Sanitizes a raw stream URL, stripping accidental labels like " 1080p" or "1080p: "
   * while preserving valid URLs, blob:, filesystem:, and relative API paths.
   */
  public static sanitizeStreamUrl(rawUrl?: string | null): string {
    if (!rawUrl || typeof rawUrl !== "string") return "";
    let trimmed = rawUrl.trim();
    if (!trimmed) return "";

    // Resolve relative AnimeSalt paths (e.g. /episode/dan-da-dan-1x1/ or /movies/demon-slayer-...)
    if (
      !trimmed.startsWith("http://") &&
      !trimmed.startsWith("https://") &&
      !trimmed.startsWith("blob:") &&
      !trimmed.startsWith("filesystem:") &&
      !trimmed.startsWith("/api/") &&
      !trimmed.startsWith("/proxy/")
    ) {
      if (
        trimmed.startsWith("/episode/") ||
        trimmed.startsWith("episode/") ||
        trimmed.startsWith("/movies/") ||
        trimmed.startsWith("movies/") ||
        trimmed.startsWith("/anime/") ||
        trimmed.startsWith("anime/")
      ) {
        let baseDomain = "https://animesalt.cx";
        try {
          const saved = localStorage.getItem("maxplay_animesalt_base_domain");
          if (saved && saved.trim()) baseDomain = saved.trim().replace(/\/+$/, "");
        } catch {}
        trimmed = `${baseDomain}${trimmed.startsWith("/") ? "" : "/"}${trimmed}`;
      } else if (
        trimmed.startsWith("/tv/") ||
        trimmed.startsWith("tv/") ||
        trimmed.startsWith("/movie/") ||
        trimmed.startsWith("movie/")
      ) {
        const baseDomain = getGhostFlixBaseDomain();
        trimmed = `${baseDomain}${trimmed.startsWith("/") ? "" : "/"}${trimmed}`;
      } else if (
        trimmed.startsWith("/play?") ||
        trimmed.startsWith("play?")
      ) {
        let baseDomain = getRedFlixBaseDomain();
        trimmed = `${baseDomain}${trimmed.startsWith("/") ? "" : "/"}${trimmed}`;
      } else if (
        trimmed.startsWith("/watch/") ||
        trimmed.startsWith("watch/") ||
        trimmed.startsWith("/show/") ||
        trimmed.startsWith("show/") ||
        trimmed.startsWith("/api/stream/s/")
      ) {
        let baseDomain = getToonixBaseDomain();
        trimmed = `${baseDomain}${trimmed.startsWith("/") ? "" : "/"}${trimmed}`;
      }
    }

    // Unwrap legacy external proxy URLs (e.g. nawazkhan001-mw-hub-master.hf.space or /proxy/ts?url=...)
    // Only unwrap /proxy/m3u8?url= inside the native Kotlin app where WebView intercepts HLS headers directly.
    // NEVER unwrap /api/stream-proxy?url= (even in Kotlin APK) because Streamtape IP-bound MP4 tokens are extracted
    // by the server IP and require server-side Range + Referer forwarding via /api/stream-proxy!
    const isKotlinApp = NativeBridgeService.isRunningInKotlinApp();
    for (let depth = 0; depth < 3; depth++) {
      if (
        trimmed.includes("nawazkhan001-mw-hub-master.hf.space") ||
        trimmed.includes("/proxy/ts?url=") ||
        (isKotlinApp && trimmed.includes("/proxy/m3u8?url="))
      ) {
        const m = trimmed.match(/[?&]url=([^&#]+)/i);
        if (m && m[1]) {
          try {
            const dec = decodeURIComponent(m[1]).trim();
            if (dec && dec !== trimmed) {
              trimmed = dec;
              continue;
            }
          } catch {}
        }
      }
      break;
    }

    // In web browsers, normalize any http(s)://.../proxy/m3u8?url=... (except legacy hf.space) to relative /proxy/m3u8?url=...
    // so it never triggers Mixed Content (http:// on https://) or localhost:3000 connection errors!
    if (
      !isKotlinApp &&
      trimmed.includes("/proxy/m3u8?url=") &&
      !trimmed.includes("nawazkhan001-mw-hub-master.hf.space") &&
      !trimmed.startsWith("/")
    ) {
      const idx = trimmed.indexOf("/proxy/m3u8?url=");
      if (idx !== -1) {
        return trimmed.slice(idx).split(/\s+/)[0];
      }
    }

    if (
      isKotlinApp &&
      trimmed.includes("/api/stream-proxy?url=")
    ) {
      const idx = trimmed.indexOf("/api/stream-proxy?url=");
      const queryPart = trimmed.substring(idx + "/api/stream-proxy?url=".length);
      const rawTarget = queryPart.split("&")[0];
      try {
        const decoded = decodeURIComponent(rawTarget);
        if (decoded.startsWith("http://") || decoded.startsWith("https://")) {
          return decoded;
        }
      } catch {}
    }

    if (
      trimmed.includes("/api/stream-proxy?url=") &&
      !trimmed.startsWith("/")
    ) {
      const idx = trimmed.indexOf("/api/stream-proxy?url=");
      if (idx !== -1) {
        return trimmed.slice(idx).split(/\s+/)[0];
      }
    }

    if (
      trimmed.startsWith("blob:") ||
      trimmed.startsWith("filesystem:") ||
      trimmed.startsWith("data:") ||
      trimmed.startsWith("/")
    ) {
      return trimmed;
    }
    const httpMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
    if (httpMatch && httpMatch[0]) {
      return httpMatch[0].trim();
    }
    return trimmed.split(/\s+/)[0];
  }

  /**
   * Generates a collision-free cache key for a source URL (including hash + tail of URL).
   */
  private static getCacheKey(sourceUrl: string): string {
    const clean = this.sanitizeStreamUrl(sourceUrl) || sourceUrl.trim();
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < clean.length; i++) {
      const c = clean.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= c;
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    const tail = clean.replace(/[^a-zA-Z0-9]/g, "").slice(-24);
    return `${CACHE_PREFIX}v2_${h1.toString(36)}_${h2.toString(36)}_${tail}`;
  }

  private static memoryStreamCache = new Map<string, ClientCachedStream>();

  /**
   * Retrieves client-side cached stream URL if still valid (0ms in-memory Map first, then sessionStorage/localStorage).
   */
  private static getClientCache(sourceUrl: string): ClientCachedStream | null {
    try {
      const cleanUrl = this.sanitizeStreamUrl(sourceUrl);
      if (!cleanUrl) return null;
      const key = this.getCacheKey(cleanUrl);
      const now = Date.now();

      const memHit = this.memoryStreamCache.get(key);
      if (memHit && memHit.m3u8Url && memHit.expiresAt > now + 5 * 60 * 1000) {
        return memHit;
      }

      const raw = sessionStorage.getItem(key) || localStorage.getItem(key);
      if (!raw) return null;

      const data: ClientCachedStream = JSON.parse(raw);

      // Invalidate stale or invalid stream cache (e.g. non-HLS MP4 routed through /proxy/m3u8 or stale hakunaymatata)
      if (
        data?.m3u8Url &&
        (
          (data.m3u8Url.includes("/proxy/m3u8") && data.m3u8Url.includes(".mp4")) ||
          data.m3u8Url.includes("macdn.hakunaymatata.com")
        )
      ) {
        this.clearClientCache(cleanUrl);
        return null;
      }

      const isKotlinApp = NativeBridgeService.isRunningInKotlinApp();

      // In Kotlin native app, use direct rawM3u8Url for HLS (/proxy/m3u8), but keep /api/stream-proxy wrapped for Streamtape MP4
      if (
        isKotlinApp &&
        data?.m3u8Url &&
        data.m3u8Url.includes("/proxy/m3u8")
      ) {
        if (
          data.meta?.rawM3u8Url &&
          !data.meta.rawM3u8Url.includes("/proxy/m3u8")
        ) {
          data.m3u8Url = data.meta.rawM3u8Url;
        } else {
          const unwrapped = this.sanitizeStreamUrl(data.m3u8Url);
          if (
            unwrapped &&
            !unwrapped.includes("/proxy/m3u8")
          ) {
            data.m3u8Url = unwrapped;
          } else {
            this.clearClientCache(cleanUrl);
            return null;
          }
        }
      }

      // In Web Browser, ensure Streamtape / Tapecontent direct MP4 streams are wrapped in /api/stream-proxy.
      // In Kotlin APK, unwrap to direct URL so Chromium handles progressive streaming natively!
      if (!isKotlinApp && data?.m3u8Url && !data.m3u8Url.includes("/api/stream-proxy")) {
        const lowerM3u8 = data.m3u8Url.toLowerCase();
        if (
          lowerM3u8.includes("streamtape.com/get_video") ||
          lowerM3u8.includes("tapecontent.net")
        ) {
          const ref = data.meta?.referer || "https://streamtape.com/";
          data.m3u8Url = `/api/stream-proxy?url=${encodeURIComponent(data.m3u8Url)}&referer=${encodeURIComponent(ref)}`;
        }
      } else if (isKotlinApp && data?.m3u8Url && data.m3u8Url.includes("/api/stream-proxy?url=")) {
        const unwrapped = this.sanitizeStreamUrl(data.m3u8Url);
        if (unwrapped) {
          data.m3u8Url = unwrapped;
        }
      }

      // In Web Browser, ensure SprintCDN / Byse / Filemoon HLS streams are wrapped in /proxy/m3u8
      if (!isKotlinApp && data?.m3u8Url && !data.m3u8Url.includes("/proxy/m3u8") && !data.m3u8Url.includes("/api/stream-proxy")) {
        const lowerM3u8 = data.m3u8Url.toLowerCase();
        if (
          lowerM3u8.includes("sprintcdn") ||
          lowerM3u8.includes("owphbf") ||
          lowerM3u8.includes("r66nv9ed") ||
          lowerM3u8.includes("byse") ||
          lowerM3u8.includes("filemoon") ||
          lowerM3u8.includes("ravok.buzz") ||
          lowerM3u8.includes("as-cdn")
        ) {
          const ref = data.meta?.referer || this.resolveEmbedReferer(cleanUrl) || "https://animesalt.cx/";
          data.m3u8Url = `/proxy/m3u8?url=${encodeURIComponent(data.m3u8Url)}&referer=${encodeURIComponent(ref)}`;
        }
      }

      // Ensure at least 5 minutes buffer before expiry
      if (data && data.m3u8Url && data.expiresAt > now + 5 * 60 * 1000) {
        this.memoryStreamCache.set(key, data);
        return data;
      }
      // Stale or expired
      this.clearClientCache(cleanUrl);
      return null;
    } catch {
      return null;
    }
  }

  private static streamHostRefererMap = new Map<string, string>();

  /**
   * Registers an explicit Referer for a resolved stream URL and its CDN host/root domain.
   */
  public static registerStreamHostReferer(streamUrl: string, refererUrl: string): void {
    if (!streamUrl || !refererUrl) return;
    try {
      const u = new URL(streamUrl);
      const host = u.hostname.toLowerCase();
      if (!host) return;
      this.streamHostRefererMap.set(host, refererUrl);
      const parts = host.split(".");
      if (parts.length >= 2) {
        const root = parts.slice(-2).join(".");
        this.streamHostRefererMap.set(root, refererUrl);
      }
    } catch {}
  }

  /**
   * Stores stream URL and optional extracted metadata in client session & local storage.
   */
  private static setClientCache(
    sourceUrl: string,
    m3u8Url: string,
    expiresAt: number,
    meta?: CachedStreamMetadata
  ): void {
    try {
      const cleanUrl = this.sanitizeStreamUrl(sourceUrl);
      if (!cleanUrl) return;
      const key = this.getCacheKey(cleanUrl);
      const existing = this.getClientCache(cleanUrl);
      const mergedMeta = meta || existing?.meta;
      const ref =
        mergedMeta?.referer ||
        mergedMeta?.headers?.Referer ||
        mergedMeta?.headers?.referer ||
        "";
      if (ref && m3u8Url) {
        this.registerStreamHostReferer(m3u8Url, ref);
      }
      const data: ClientCachedStream = {
        m3u8Url,
        expiresAt,
        cachedAt: Date.now(),
        meta: mergedMeta,
      };
      this.memoryStreamCache.set(key, data);
      sessionStorage.setItem(key, JSON.stringify(data));
      localStorage.setItem(key, JSON.stringify(data));
    } catch (e) {
      console.warn("[SmartStreamService] Failed to write cache:", e);
    }
  }

  /**
   * Public synchronous lookup for already-resolved cached stream URL (0ms for Download Modal).
   */
  public static getCachedStreamUrl(sourceUrl: string): string | null {
    const cleanUrl = this.sanitizeStreamUrl(sourceUrl);
    if (!cleanUrl) return null;
    const cached = this.getClientCache(cleanUrl);
    return cached?.m3u8Url || null;
  }

  /**
   * Public synchronous lookup for already-parsed stream metadata (qualities, audioTracks, downloadQualities).
   */
  public static getCachedStreamMeta(sourceUrl: string): CachedStreamMetadata | null {
    const cleanUrl = this.sanitizeStreamUrl(sourceUrl);
    if (!cleanUrl) return null;
    const cached = this.getClientCache(cleanUrl);
    return cached?.meta || null;
  }

  /**
   * Resolves the required embed Referer header for Server 1 / Server 2 (Filemoon / Byse / Voe) segment & playlist fetches.
   */
  public static resolveEmbedReferer(sourceOrStreamUrl?: string): string {
    if (!sourceOrStreamUrl || typeof sourceOrStreamUrl !== "string") return "";
    const trimmed = sourceOrStreamUrl.trim();
    try {
      if (trimmed.includes("referer=")) {
        const u = new URL(trimmed, typeof window !== "undefined" ? window.location.origin : "https://maxplay.app");
        const refParam = u.searchParams.get("referer");
        if (refParam) return decodeURIComponent(refParam);
      }
    } catch {}

    const cachedMeta = this.getCachedStreamMeta(trimmed);
    if (cachedMeta?.referer) return cachedMeta.referer;
    if (cachedMeta?.headers?.Referer || cachedMeta?.headers?.referer) {
      return cachedMeta.headers.Referer || cachedMeta.headers.referer || "";
    }

    try {
      const parsedHost = new URL(trimmed).hostname.toLowerCase();
      if (parsedHost) {
        const directHostRef = this.streamHostRefererMap.get(parsedHost);
        if (directHostRef) return directHostRef;
        const parts = parsedHost.split(".");
        if (parts.length >= 2) {
          const root = parts.slice(-2).join(".");
          const rootRef = this.streamHostRefererMap.get(root);
          if (rootRef) return rootRef;
        }
      }
    } catch {}

    const lower = trimmed.toLowerCase();
    if (
      lower.includes("ravok.buzz") ||
      lower.includes("as-cdn")
    ) {
      return "https://ravok.buzz/";
    }
    if (
      lower.includes("play.zephyrix.org") ||
      lower.includes("zephyrix.org") ||
      lower.includes("zn-grid") ||
      lower.includes("watchanimeworld")
    ) {
      return "https://play.zephyrix.org/";
    }
    if (lower.includes("7reels.")) {
      return "https://7reels.cc/";
    }
    if (
      lower.includes("vidrock") ||
      lower.includes("planetaryodyssey") ||
      lower.includes("ngcloud") ||
      lower.includes("hscow.com") ||
      lower.includes("vercetti.org") ||
      lower.includes("fcxmb.com")
    ) {
      return "https://vidrock.net/";
    }
    if (lower.includes("vidy.st") || lower.includes("goldenkite.top") || lower.includes("darkisland.top") || lower.includes("videasy")) {
      return "https://player.videasy.net/";
    }
    if (lower.includes("vidfast.vc")) {
      return "https://vidfast.vc/";
    }
    if (lower.includes("vidlink.pro")) {
      return "https://vidlink.pro/";
    }
    if (lower.includes("toonplay.") || lower.includes("streamindia.co.in")) {
      return "https://toonplay.in/";
    }
    if (lower.includes("flixcloud.cc")) {
      return "https://flixcloud.cc/";
    }
    if (
      lower.includes("rousav.tech") ||
      lower.includes("vidbolt.xyz") ||
      lower.includes("vidbolt.st") ||
      lower.includes("redflix") ||
      lower.includes("ghostflix") ||
      lower.includes("hakunaymatata")
    ) {
      return "https://vidbolt.st/";
    }
    if (
      lower.includes("toonix.") ||
      lower.includes("workers.dev") ||
      lower.includes("media.toonix.bond") ||
      lower.includes("hlsfast")
    ) {
      return "https://toonix.bond/";
    }
    if (lower.includes("animesalt")) {
      const base = getAnimeSaltBaseDomain();
      return `${base}/`;
    }
    if (
      lower.includes("sprintcdn") ||
      lower.includes("owphbf") ||
      lower.includes("r66nv9ed") ||
      lower.includes("n1mwq") ||
      lower.includes("bysedikamoum") ||
      lower.includes("byseraguci") ||
      lower.includes("byse") ||
      lower.includes("filemoon")
    ) {
      return "https://byseraguci.com/";
    }
    if (
      lower.includes("f16px.") ||
      lower.includes("moonmov") ||
      lower.includes("kerapoxy") ||
      lower.includes("1azayf9w") ||
      lower.includes("8mhlloqo") ||
      lower.includes("96ar.com") ||
      lower.includes("xcoic.com") ||
      lower.includes("l1afav.net")
    ) {
      return "https://f16px.com/";
    }
    if (
      lower.includes("voe.") ||
      lower.includes("voe-network") ||
      lower.includes("reputationsickler") ||
      lower.includes("turtledoveconsequent") ||
      lower.includes("launchreliantcleaverriver") ||
      lower.includes("fraudclatterflyingcar") ||
      lower.includes("321naturelikefur") ||
      lower.includes("ralphysuccessfull")
    ) {
      return "https://voe.sx/";
    }
    if (
      lower.includes("streamtape") ||
      lower.includes("tapecontent") ||
      lower.includes("strtape") ||
      lower.includes("shavetape") ||
      lower.includes("streamta.pe")
    ) {
      return "https://streamtape.com/";
    }
    try {
      if (/^https?:\/\//i.test(trimmed) && !lower.includes(".m3u8") && !lower.includes(".ts")) {
        const parsed = new URL(trimmed);
        return `${parsed.protocol}//${parsed.host}/`;
      }
    } catch {}
    return "";
  }

  /**
   * Updates cached stream metadata for a source URL (or direct m3u8 URL).
   */
  public static setCachedStreamMeta(sourceUrl: string, meta: CachedStreamMetadata): void {
    const cleanUrl = this.sanitizeStreamUrl(sourceUrl);
    if (!cleanUrl) return;
    const existing = this.getClientCache(cleanUrl);
    const m3u8Url = existing?.m3u8Url || cleanUrl;
    const expiresAt = existing?.expiresAt || Date.now() + 170 * 60 * 1000;
    this.setClientCache(cleanUrl, m3u8Url, expiresAt, {
      ...(existing?.meta || {}),
      ...meta,
    });
  }

  /**
   * Invalidate cached token for a source URL (e.g. when playback error happens).
   */
  public static clearClientCache(sourceUrl: string): void {
    try {
      const cleanUrl = this.sanitizeStreamUrl(sourceUrl);
      if (!cleanUrl) return;
      const key = this.getCacheKey(cleanUrl);
      this.memoryStreamCache.delete(key);
      sessionStorage.removeItem(key);
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }

  private static inFlightMap = new Map<string, Promise<{
    streamUrl: string;
    isExtracted: boolean;
    cached: boolean;
    isEmbed?: boolean;
    expiresAt?: number;
  }>>();

  /**
   * Non-blocking background stream pre-warmer for instant playback and server switching.
   */
  public static prefetchStream(sourceUrl?: string): void {
    if (!sourceUrl || typeof sourceUrl !== "string") return;
    const trimmed = this.sanitizeStreamUrl(sourceUrl);
    if (!trimmed || !this.isExtractableSource(trimmed)) return;
    if (this.getClientCache(trimmed) || this.inFlightMap.has(trimmed)) return;
    this.resolveStream(trimmed, { forceRefresh: false }).catch(() => {});
  }

  /**
   * Zero-Delay Card Tap Pre-Extractor: fires the primary server's stream extraction the VERY millisecond
   * a user taps a movie/series/anime card (before Details Screen even finishes mounting/animating!).
   * Because resolveStream deduplicates via inFlightMap, InlinePlayer joins this exact running Promise!
   */
  public static prefetchContentItem(item: any): void {
    try {
      if (!item || typeof item !== "object" || item.isCollection) return;
      const isMovie = item.type === "movie";
      let targetObj: any = item;
      if (!isMovie) {
        const firstSeasonEp = item.seasonsData?.[0]?.episodes?.[0];
        const firstEpList = item.episodesList?.[0];
        if (firstSeasonEp) targetObj = firstSeasonEp;
        else if (firstEpList) targetObj = firstEpList;
      } else if (Array.isArray(item.parts) && item.parts.length > 0) {
        targetObj = item.parts[0];
      }

      let preferredQ = "720p";
      try {
        const savedPref = localStorage.getItem("maxplay_preferred_quality") || localStorage.getItem("maxplay_video_quality");
        if (savedPref && savedPref.trim()) preferredQ = savedPref.trim();
      } catch {}

      // Robustly extract qualityLinks and fallbackUrl across both modern videoSources and legacy qualityLinks
      let activeQualityLinks: Record<string, string> = {};
      let fallbackUrl = targetObj?.videoUrl || targetObj?.streamUrl || item?.videoUrl || "";

      const vSources = targetObj?.videoSources || item?.videoSources;
      if (vSources && typeof vSources === "object" && Object.keys(vSources).length > 0) {
        let savedLang = "";
        try {
          savedLang = localStorage.getItem("maxplay_preferred_language") || "";
        } catch {}
        const langKey =
          (savedLang && Object.keys(vSources).find((k) => k.toLowerCase() === savedLang.toLowerCase())) ||
          (vSources["Default"] ? "Default" : Object.keys(vSources)[0]);
        const langVal = vSources[langKey];
        if (langVal && typeof langVal === "object") {
          activeQualityLinks = { ...(targetObj?.qualityLinks || item?.qualityLinks || {}), ...langVal };
        } else if (typeof langVal === "string" && langVal.trim().length > 0) {
          fallbackUrl = langVal.trim();
        }
      }

      if (Object.keys(activeQualityLinks).length === 0) {
        activeQualityLinks = targetObj?.qualityLinks || item?.qualityLinks || {};
      }

      const pickUrl = (rawUrl?: string, qLinks?: Record<string, string>) => {
        const res = this.selectSourceUrlForQuality(rawUrl || "", qLinks || undefined, preferredQ);
        const chosen = res.chosenUrl || res.url || "";
        return chosen && this.isExtractableSource(chosen) ? chosen : "";
      };

      const s6Candidate = pickUrl(
        targetObj?.senaryVideoUrl || targetObj?.senaryServerUrl || targetObj?.sevenReelsUrl || item?.senaryVideoUrl || item?.sevenReelsUrl,
        targetObj?.senaryQualityLinks || targetObj?.senaryServerQualityLinks || item?.senaryQualityLinks
      );
      const s7Candidate = pickUrl(
        targetObj?.septenaryVideoUrl || targetObj?.septenaryServerUrl || targetObj?.toonPlayUrl || item?.septenaryVideoUrl || item?.toonPlayUrl,
        targetObj?.septenaryQualityLinks || targetObj?.septenaryServerQualityLinks || item?.septenaryQualityLinks
      );

      const candidate =
        pickUrl(fallbackUrl, activeQualityLinks) ||
        pickUrl(targetObj?.secondaryVideoUrl || item?.secondaryVideoUrl, targetObj?.secondaryQualityLinks || item?.secondaryQualityLinks) ||
        pickUrl(targetObj?.tertiaryVideoUrl || item?.tertiaryVideoUrl, targetObj?.tertiaryQualityLinks || item?.tertiaryQualityLinks) ||
        pickUrl(targetObj?.quaternaryVideoUrl || item?.quaternaryVideoUrl, targetObj?.quaternaryQualityLinks || item?.quaternaryQualityLinks) ||
        pickUrl(targetObj?.quinaryVideoUrl || item?.quinaryVideoUrl, targetObj?.quinaryQualityLinks || item?.quinaryQualityLinks) ||
        s6Candidate ||
        s7Candidate ||
        (this.isExtractableSource(fallbackUrl) ? fallbackUrl : "");

      if (candidate) {
        this.prefetchStream(candidate);
      }
      if (s6Candidate && s6Candidate !== candidate) {
        this.prefetchStream(s6Candidate);
      }
      if (s7Candidate && s7Candidate !== candidate && s7Candidate !== s6Candidate) {
        this.prefetchStream(s7Candidate);
      }

      // Pre-warm at most 2 alternate qualities in the background without triggering upstream 429 bursts
      if (activeQualityLinks && typeof activeQualityLinks === "object") {
        Object.values(activeQualityLinks)
          .filter((altUrl): altUrl is string => typeof altUrl === "string" && altUrl !== candidate && this.isExtractableSource(altUrl))
          .slice(0, 2)
          .forEach((altUrl, idx) => {
            setTimeout(() => {
              this.prefetchStream(altUrl);
            }, 600 + idx * 450);
          });
      }
    } catch {}
  }

  /**
   * Resolves a video source URL into a playable Master m3u8 URL.
   * If the URL is already an m3u8 or mp4, it returns it directly.
   * If it is an extractable source (e.g. VOE / Filemoon), it uses the on-device scraper or backend proxy.
   */
  public static async resolveStream(
    sourceUrl: string,
    options: { forceRefresh?: boolean } = {}
  ): Promise<{
    streamUrl: string;
    isExtracted: boolean;
    cached: boolean;
    isEmbed?: boolean;
    expiresAt?: number;
  }> {
    const trimmed = this.sanitizeStreamUrl(sourceUrl);
    if (!trimmed) {
      throw new Error("Missing video source URL");
    }

    // Check if it's already a direct HLS master or MP4
    if (!this.isExtractableSource(trimmed)) {
      return {
        streamUrl: trimmed,
        isExtracted: false,
        cached: false,
        isEmbed: false
      };
    }

    // 1. Check client-side cache first
    if (!options.forceRefresh) {
      const cached = this.getClientCache(trimmed);
      if (cached) {
        return {
          streamUrl: cached.m3u8Url,
          isExtracted: true,
          cached: true,
          isEmbed: false,
          expiresAt: cached.expiresAt
        };
      }

      const existingInFlight = this.inFlightMap.get(trimmed);
      if (existingInFlight) {
        return existingInFlight;
      }
    }

    const taskPromise = this.resolveStreamInternal(trimmed, options);
    this.inFlightMap.set(trimmed, taskPromise);
    try {
      return await taskPromise;
    } finally {
      this.inFlightMap.delete(trimmed);
    }
  }

  private static byseClientAttestCache = new Map<string, { fingerprint: any; expiresAt: number }>();

  /**
   * Client-side WebCrypto Byse / Filemoon Direct API Extractor.
   * Calls `byseraguci.com` / `f16px.com` directly from the browser/WebView (CORS supported)
   * so that the decrypted SprintCDN `.m3u8` token is bound to the user's own IP & ASN.
   */
  public static async extractByseClientSide(
    sourceUrl: string,
    forcedQuality: string = "",
    requestedDurationSec: number = 0
  ): Promise<{
    ok: boolean;
    m3u8Url?: string;
    meta?: CachedStreamMetadata;
  }> {
    try {
      if (typeof window === "undefined" || !window.crypto || !window.crypto.subtle) {
        return { ok: false };
      }
      const lower = sourceUrl.toLowerCase();
      if (
        !lower.includes("byse") &&
        !lower.includes("filemoon") &&
        !lower.includes("f16px") &&
        !lower.includes("n1mwq") &&
        !lower.includes("moonmov") &&
        !lower.includes("kerapoxy")
      ) {
        return { ok: false };
      }

      const parsed = new URL(sourceUrl.trim());
      const origin = `${parsed.protocol}//${parsed.host}`;
      const pathParts = parsed.pathname.split("/").filter(Boolean);
      const code =
        pathParts.length >= 2 && ["d", "e", "g", "bkg", "wz28", "30s"].includes(pathParts[0].toLowerCase())
          ? pathParts[1]
          : pathParts[pathParts.length - 1];
      if (!code || code.length < 6) return { ok: false };

      const toB64Url = (bytes: Uint8Array): string => {
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
      };
      const fromB64Url = (s: string): Uint8Array => {
        let b64 = s.replace(/-/g, "+").replace(/_/g, "/");
        while (b64.length % 4 !== 0) b64 += "=";
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
      };
      const sha256B64Url = async (str: string): Promise<string> => {
        const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
        return toB64Url(new Uint8Array(buf));
      };
      const solveBysePow = (nonce: string, difficulty: number): string => {
        if (difficulty <= 0) return "0";
        const prefix = nonce + ":";
        let p0 = 1779033703, p1 = 3144134277, p2 = 1013904242, p3 = 2773480762;
        for (let i = 0; i < prefix.length; i++) {
          p0 = (p0 + (prefix.charCodeAt(i) & 255)) >>> 0;
          p0 = ((p0 << 7) | (p0 >>> 25)) >>> 0;
          p0 = (p0 + p1) >>> 0; p3 = (((p3 ^ p0) << 16) | ((p3 ^ p0) >>> 16)) >>> 0;
          p2 = (p2 + p3) >>> 0; p1 = (((p1 ^ p2) << 12) | ((p1 ^ p2) >>> 20)) >>> 0;
          p0 = (p0 + p1) >>> 0; p3 = (((p3 ^ p0) << 8) | ((p3 ^ p0) >>> 24)) >>> 0;
          p2 = (p2 + p3) >>> 0; p1 = (((p1 ^ p2) << 7) | ((p1 ^ p2) >>> 25)) >>> 0;
        }
        const r = new Uint32Array(512);
        const digits = new Uint8Array(12);
        for (let s = 0; s < 5000000; s++) {
          let e0 = p0, e1 = p1, e2 = p2, e3 = p3;
          let temp = s;
          let len = 0;
          if (temp === 0) {
            digits[0] = 48;
            len = 1;
          } else {
            while (temp > 0) {
              digits[len++] = 48 + (temp % 10);
              temp = (temp / 10) | 0;
            }
          }
          for (let i = len - 1; i >= 0; i--) {
            e0 = (e0 + digits[i]) >>> 0;
            e0 = ((e0 << 7) | (e0 >>> 25)) >>> 0;
            e0 = (e0 + e1) >>> 0; e3 = (((e3 ^ e0) << 16) | ((e3 ^ e0) >>> 16)) >>> 0;
            e2 = (e2 + e3) >>> 0; e1 = (((e1 ^ e2) << 12) | ((e1 ^ e2) >>> 20)) >>> 0;
            e0 = (e0 + e1) >>> 0; e3 = (((e3 ^ e0) << 8) | ((e3 ^ e0) >>> 24)) >>> 0;
            e2 = (e2 + e3) >>> 0; e1 = (((e1 ^ e2) << 7) | ((e1 ^ e2) >>> 25)) >>> 0;
          }
          for (let i = 0; i < 8; i++) {
            e0 = (e0 + e1) >>> 0; e3 = (((e3 ^ e0) << 16) | ((e3 ^ e0) >>> 16)) >>> 0;
            e2 = (e2 + e3) >>> 0; e1 = (((e1 ^ e2) << 12) | ((e1 ^ e2) >>> 20)) >>> 0;
            e0 = (e0 + e1) >>> 0; e3 = (((e3 ^ e0) << 8) | ((e3 ^ e0) >>> 24)) >>> 0;
            e2 = (e2 + e3) >>> 0; e1 = (((e1 ^ e2) << 7) | ((e1 ^ e2) >>> 25)) >>> 0;
          }
          for (let i = 0; i < 512; i++) {
            e0 = (e0 + e1) >>> 0; e3 = (((e3 ^ e0) << 16) | ((e3 ^ e0) >>> 16)) >>> 0;
            e2 = (e2 + e3) >>> 0; e1 = (((e1 ^ e2) << 12) | ((e1 ^ e2) >>> 20)) >>> 0;
            e0 = (e0 + e1) >>> 0; e3 = (((e3 ^ e0) << 8) | ((e3 ^ e0) >>> 24)) >>> 0;
            e2 = (e2 + e3) >>> 0; e1 = (((e1 ^ e2) << 7) | ((e1 ^ e2) >>> 25)) >>> 0;
            r[i] = (e0 ^ e2) >>> 0;
          }
          for (let i = 0; i < 2; i++) {
            for (let k = 0; k < 512; k++) {
              const a = r[k] & 511;
              let c = (r[k] + r[a]) >>> 0;
              c = ((c << 13) | (c >>> 19)) >>> 0;
              c = (c ^ (Math.imul(r[(k + 1) & 511], 2654435761) >>> 0)) >>> 0;
              r[k] = c;
              e0 = (e0 ^ c) >>> 0;
              e0 = (e0 + e1) >>> 0; e3 = (((e3 ^ e0) << 16) | ((e3 ^ e0) >>> 16)) >>> 0;
              e2 = (e2 + e3) >>> 0; e1 = (((e1 ^ e2) << 12) | ((e1 ^ e2) >>> 20)) >>> 0;
              e0 = (e0 + e1) >>> 0; e3 = (((e3 ^ e0) << 8) | ((e3 ^ e0) >>> 24)) >>> 0;
              e2 = (e2 + e3) >>> 0; e1 = (((e1 ^ e2) << 7) | ((e1 ^ e2) >>> 25)) >>> 0;
            }
          }
          e0 = (e0 + e1) >>> 0; e3 = (((e3 ^ e0) << 16) | ((e3 ^ e0) >>> 16)) >>> 0;
          e2 = (e2 + e3) >>> 0; e1 = (((e1 ^ e2) << 12) | ((e1 ^ e2) >>> 20)) >>> 0;
          e0 = (e0 + e1) >>> 0; e3 = (((e3 ^ e0) << 8) | ((e3 ^ e0) >>> 24)) >>> 0;
          e2 = (e2 + e3) >>> 0; e1 = (((e1 ^ e2) << 7) | ((e1 ^ e2) >>> 25)) >>> 0;
          let sWord = e0;
          for (let c = 0; c < 64; c++) {
            const d = r[c];
            sWord = (sWord + d) >>> 0;
            sWord = ((sWord << 5) | (sWord >>> 27)) >>> 0;
            sWord = (sWord ^ (Math.imul(d, 2246822519) >>> 0)) >>> 0;
          }
          if (Math.clz32((sWord ^ e2) >>> 0) >= difficulty) {
            return String(s);
          }
        }
        return "0";
      };

      const preferByseOrigin =
        lower.includes("filemoon") || lower.includes("bysedikamoum")
          ? "https://byseraguci.com"
          : origin;

      let videoTitle = "";
      let defaultLangCode = "";
      // Run metadata enrichment in parallel (non-blocking) so attestation & playback decryption start at 0ms!
      const metaFetchPromise = (async () => {
        try {
          const [detRes, setRes] = await Promise.all([
            fetch(`${preferByseOrigin}/api/videos/${code}/embed/details`).catch(() => null),
            fetch(`${preferByseOrigin}/api/videos/${code}/settings`).catch(() => null),
          ]);
          if (detRes && detRes.ok) {
            const det = await detRes.json().catch(() => ({}));
            videoTitle = det?.title || "";
          }
          if (setRes && setRes.ok) {
            const st = await setRes.json().catch(() => ({}));
            defaultLangCode = st?.default_language || "";
          }
        } catch {}
      })();

      const candidateOrigins = Array.from(
        new Set([preferByseOrigin, "https://byseraguci.com", "https://f16px.com", origin])
      );
      for (const apiOrigin of candidateOrigins) {
        try {
          let fingerprint = this.byseClientAttestCache.get(apiOrigin)?.fingerprint;
          if (!fingerprint || (this.byseClientAttestCache.get(apiOrigin)?.expiresAt || 0) <= Date.now()) {
            const keyPair = await window.crypto.subtle.generateKey(
              { name: "ECDSA", namedCurve: "P-256" },
              true,
              ["sign", "verify"]
            );
            const jwk = await window.crypto.subtle.exportKey("jwk", keyPair.publicKey);
            const publicJwk = { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };

            const chRes = await fetch(`${apiOrigin}/api/videos/access/challenge`, { method: "POST" });
            if (!chRes.ok) continue;
            const chData = await chRes.json();
            const nonceStr = chData.nonce || chData.challenge || "";
            const sigBuf = await window.crypto.subtle.sign(
              { name: "ECDSA", hash: { name: "SHA-256" } },
              keyPair.privateKey,
              new TextEncoder().encode(nonceStr)
            );
            const signatureB64Url = toB64Url(new Uint8Array(sigBuf));
            const ua = navigator.userAgent;

            const client = {
              user_agent: ua,
              architecture: "x86",
              bitness: "64",
              platform: "Windows",
              platform_version: "15.0.0",
              model: "",
              ua_full_version: "124.0.6367.118",
              brand_full_versions: [
                { brand: "Chromium", version: "124.0.6367.118" },
                { brand: "Google Chrome", version: "124.0.6367.118" },
                { brand: "Not-A.Brand", version: "99.0.0.0" },
              ],
              pixel_ratio: window.devicePixelRatio || 1,
              screen_width: window.screen?.width || 1920,
              screen_height: window.screen?.height || 1080,
              color_depth: 24,
              languages: ["en-US", "en"],
              timezone: "Asia/Kolkata",
              hardware_concurrency: navigator.hardwareConcurrency || 8,
              device_memory: (navigator as any).deviceMemory || 8,
              touch_points: navigator.maxTouchPoints || 0,
              webgl_vendor: "Google Inc. (NVIDIA)",
              webgl_renderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
              canvas_hash: await sha256B64Url("canvas-byse-access"),
              audio_hash: await sha256B64Url("audio-byse-access"),
              webgl_params_hash: await sha256B64Url("webgl-params"),
              fonts_hash: await sha256B64Url("Arial,Calibri,Consolas,Segoe UI,Tahoma,Times New Roman,Verdana"),
              codecs_hash: await sha256B64Url("codecs-v1"),
              media_devices: "ai1ao2vi1",
              pointer_type: "fine,hover",
              extra: { vendor: "Google Inc.", appVersion: ua.replace("Mozilla/", "") },
            };

            const attRes = await fetch(`${apiOrigin}/api/videos/access/attest`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                viewer_id: "",
                device_id: "",
                challenge_id: chData.challenge_id,
                nonce: nonceStr,
                signature: signatureB64Url,
                public_key: publicJwk,
                client,
                storage: {},
                attributes: { entropy: "high" },
              }),
            });
            if (!attRes.ok) continue;
            const attData = await attRes.json();
            fingerprint = {
              token: attData.token || "",
              viewer_id: attData.viewer_id || "",
              device_id: attData.device_id || "",
              confidence: attData.confidence ?? 0.9,
            };
            this.byseClientAttestCache.set(apiOrigin, {
              fingerprint,
              expiresAt: Date.now() + 9 * 60 * 1000,
            });
          }

          let pbData: any = null;
          const capChRes = await fetch(`${apiOrigin}/api/videos/${code}/embed/captcha`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fingerprint }),
          }).catch(() => null);

          if (capChRes && capChRes.ok) {
            const capCh = await capChRes.json();
            const powNonce = capCh.pow_nonce || capCh.nonce;
            const powDiff = capCh.pow_difficulty || capCh.difficulty || 16;
            const powToken = capCh.pow_token || capCh.challenge_id;
            const solutionStr = solveBysePow(powNonce, powDiff);

            const capVerRes = await fetch(`${apiOrigin}/api/videos/${code}/embed/captcha/verify`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                pow_token: powToken,
                solution: solutionStr,
                fingerprint,
              }),
            }).catch(() => null);

            if (capVerRes && capVerRes.ok) {
              const capVer = await capVerRes.json();
              const captchaToken = capVer.token || capVer.captcha_token || "";
              const pbRes = await fetch(`${apiOrigin}/api/videos/${code}/embed/playback`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-Captcha-Token": captchaToken,
                },
                body: JSON.stringify({ fingerprint }),
              }).catch(() => null);
              if (pbRes && pbRes.ok) {
                pbData = await pbRes.json().catch(() => ({}));
              }
            }
          }

          if (pbData?.playback) {
            const pb = pbData.playback;
            const decryptAesGcm = async (
              payloadB64: string,
              ivB64: string,
              kParts: string[],
              version?: string | number
            ) => {
              try {
                const verNum = parseInt(String(version ?? "").trim(), 10);
                let selectedParts = kParts.slice(0, 2);
                if (
                  verNum >= 1 &&
                  verNum <= 20 &&
                  verNum <= kParts.length &&
                  31 - verNum >= 1 &&
                  31 - verNum <= kParts.length
                ) {
                  selectedParts = [kParts[verNum - 1], kParts[31 - verNum - 1]];
                }
                const k0 = fromB64Url(selectedParts[0]);
                const k1 = fromB64Url(selectedParts[1]);
                const keyBytes = new Uint8Array(k0.length + k1.length);
                keyBytes.set(k0, 0);
                keyBytes.set(k1, k0.length);
                const ivBytes = fromB64Url(ivB64);
                const cipherBytes = fromB64Url(payloadB64);
                const cryptoKey = await window.crypto.subtle.importKey(
                  "raw",
                  keyBytes,
                  { name: "AES-GCM" },
                  false,
                  ["decrypt"]
                );
                const decBuf = await window.crypto.subtle.decrypt(
                  { name: "AES-GCM", iv: ivBytes },
                  cryptoKey,
                  cipherBytes
                );
                return JSON.parse(new TextDecoder().decode(decBuf));
              } catch {
                return null;
              }
            };

            const sourcesList: string[] = [];
            let bestHeight = 0;
            let bestBitrateKbps = 0;
            let bestSizeBytes = 0;
            const collectSources = (decObj: any) => {
              if (Array.isArray(decObj?.sources)) {
                for (const s of decObj.sources) {
                  if (s?.url && typeof s.url === "string") {
                    sourcesList.push(s.url);
                    const h = Number(s.height || 0);
                    const br = Number(s.bitrate_kbps || 0);
                    const sz = Number(s.size_bytes || 0);
                    if (h > bestHeight) bestHeight = h;
                    if (br > bestBitrateKbps) bestBitrateKbps = br;
                    if (sz > bestSizeBytes && sz < 4294967295) bestSizeBytes = sz;
                  }
                }
              }
            };

            if (pb.payload && pb.iv && Array.isArray(pb.key_parts) && pb.key_parts.length >= 2) {
              collectSources(await decryptAesGcm(pb.payload, pb.iv, pb.key_parts, pb.version));
            }
            if (pb.payload2 && pb.iv2 && Array.isArray(pb.key_parts2) && pb.key_parts2.length >= 2) {
              collectSources(await decryptAesGcm(pb.payload2, pb.iv2, pb.key_parts2, pb.version2 || pb.version));
            }

            const bestM3u8 =
              sourcesList.find((u) => !u.includes("byse") && u.includes(".m3u8")) ||
              sourcesList.find((u) => u.includes(".m3u8")) ||
              sourcesList[0];

            if (bestM3u8) {
              await Promise.race([
                metaFetchPromise,
                new Promise((r) => setTimeout(r, 220)),
              ]);
              const detectedAudios: string[] = [];
              const combinedMeta = `${defaultLangCode} ${videoTitle}`.toLowerCase();
              const addLang = (l: string) => {
                if (l && !detectedAudios.includes(l)) detectedAudios.push(l);
              };
              if (combinedMeta.includes("hin") || /\bhi\b/.test(combinedMeta)) addLang("Hindi");
              if (combinedMeta.includes("eng") || /\ben\b/.test(combinedMeta)) addLang("English");
              if (combinedMeta.includes("tam") || /\bta\b/.test(combinedMeta)) addLang("Tamil");
              if (combinedMeta.includes("tel") || /\bte\b/.test(combinedMeta)) addLang("Telugu");
              if (combinedMeta.includes("mal") || /\bml\b/.test(combinedMeta)) addLang("Malayalam");
              if (combinedMeta.includes("kan") || /\bkn\b/.test(combinedMeta)) addLang("Kannada");
              if (combinedMeta.includes("jpn") || combinedMeta.includes("jap")) addLang("Japanese");
              if (combinedMeta.includes("kor")) addLang("Korean");

              const qLabel =
                forcedQuality ||
                (bestHeight >= 1000 ? "1080p" : bestHeight >= 700 ? "720p" : bestHeight >= 450 ? "480p" : "1080p");
              const bw = bestBitrateKbps > 0 ? bestBitrateKbps * 1000 : 2200000;
              let dur = requestedDurationSec > 0 ? requestedDurationSec : 0;
              if (dur <= 0 && bestSizeBytes > 0 && bestBitrateKbps > 0) {
                dur = Math.round((bestSizeBytes * 8) / (bestBitrateKbps * 1000));
              }
              if (dur <= 0) dur = 1440;
              const estMb =
                bestSizeBytes > 0
                  ? Math.max(1, Math.round(bestSizeBytes / (1024 * 1024)))
                  : Math.max(15, Math.round((bw * dur) / (8 * 1024 * 1024)));

              const refUrl = `${apiOrigin}/`;
              this.registerStreamHostReferer(bestM3u8, refUrl);

              return {
                ok: true,
                m3u8Url: bestM3u8,
                meta: {
                  qualities: [qLabel],
                  qualityLinks: { [qLabel]: bestM3u8 },
                  rawM3u8Url: bestM3u8,
                  downloadQualities: [
                    {
                      id: qLabel,
                      label: `${qLabel} ${qLabel.includes("1080") ? "Full HD" : qLabel.includes("720") ? "HD" : "Standard"}`,
                      sizeMb: estMb,
                      url: sourceUrl,
                      bandwidth: bw,
                    },
                  ],
                  audioTracks: detectedAudios,
                  duration: dur,
                  headers: { Referer: refUrl, Origin: apiOrigin },
                  referer: refUrl,
                },
              };
            }
          }
        } catch {}
      }
    } catch {}
    return { ok: false };
  }

  /**
   * Client-side Streamtape (Server 3) Direct Token Extractor.
   * Evaluates Streamtape's obfuscated JS `getElementById('robotlink').innerHTML = ...` substring
   * expression (ignoring the fake static `<span>` trap) to compute the real IP-bound `get_video` stream URL.
   */
  public static evaluateStreamtapeJsExpr(expr: string): string {
    if (!expr || typeof expr !== "string") return "";

    const splitTopLevelPlus = (input: string): string[] => {
      const parts: string[] = [];
      let cur = "";
      let inQuote: string | null = null;
      let parenDepth = 0;
      for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (inQuote) {
          if (ch === "\\" && i + 1 < input.length) {
            cur += ch + input[i + 1];
            i++;
            continue;
          }
          if (ch === inQuote) inQuote = null;
          cur += ch;
        } else {
          if (ch === "'" || ch === '"') {
            inQuote = ch;
            cur += ch;
          } else if (ch === "(") {
            parenDepth++;
            cur += ch;
          } else if (ch === ")") {
            parenDepth = Math.max(0, parenDepth - 1);
            cur += ch;
          } else if (ch === "+" && parenDepth === 0) {
            parts.push(cur.trim());
            cur = "";
          } else {
            cur += ch;
          }
        }
      }
      if (cur.trim()) parts.push(cur.trim());
      return parts;
    };

    const evalTerm = (term: string): string => {
      let s = term.trim();
      if (!s) return "";

      const ops: Array<{ name: string; start: number; end?: number }> = [];
      while (true) {
        const m = s.match(/^(.*)\.(substring|substr|slice)\s*\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)\s*$/s);
        if (!m) break;
        s = m[1].trim();
        ops.unshift({
          name: m[2],
          start: parseInt(m[3], 10),
          end: m[4] !== undefined ? parseInt(m[4], 10) : undefined,
        });
      }

      let baseVal = "";
      if (s.startsWith("(") && s.endsWith(")")) {
        baseVal = this.evaluateStreamtapeJsExpr(s.slice(1, -1));
      } else if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
        baseVal = s.slice(1, -1)
          .replace(/\\\//g, "/")
          .replace(/\\'/g, "'")
          .replace(/\\"/g, '"')
          .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
          .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
      } else {
        baseVal = this.evaluateStreamtapeJsExpr(s);
      }

      for (const op of ops) {
        if (op.name === "substr") {
          baseVal = op.end !== undefined ? baseVal.substr(op.start, op.end) : baseVal.substr(op.start);
        } else if (op.name === "slice") {
          baseVal = op.end !== undefined ? baseVal.slice(op.start, op.end) : baseVal.slice(op.start);
        } else {
          baseVal = op.end !== undefined ? baseVal.substring(op.start, op.end) : baseVal.substring(op.start);
        }
      }
      return baseVal;
    };

    const topParts = splitTopLevelPlus(expr.trim());
    if (topParts.length > 1) {
      return topParts.map(evalTerm).join("").trim();
    }
    return evalTerm(topParts[0] || expr).trim();
  }

  public static async extractStreamtapeClientSide(
    sourceUrl: string
  ): Promise<{
    ok: boolean;
    m3u8Url?: string;
    meta?: CachedStreamMetadata;
  }> {
    try {
      const trimmed = sourceUrl.trim();
      const lower = trimmed.toLowerCase();
      if (
        !lower.includes("streamtape.") &&
        !lower.includes("strtape.") &&
        !lower.includes("shavetape.") &&
        !lower.includes("streamta.pe") &&
        !lower.includes("strcloud.") &&
        !lower.includes("streamadblockplus.")
      ) {
        return { ok: false };
      }

      const isKotlinApp = NativeBridgeService.isRunningInKotlinApp();
      const refererUrl = "https://streamta.pe/";
      let html = "";

      const fileIdMatch = trimmed.match(/\/(?:v|e)\/([a-zA-Z0-9_-]+)/i);
      const fileId = fileIdMatch ? fileIdMatch[1] : null;

      const candidatesToTry: string[] = [];
      if (fileId) {
        candidatesToTry.push(`https://streamta.pe/v/${fileId}`);
        candidatesToTry.push(`https://strcloud.link/v/${fileId}`);
        candidatesToTry.push(`https://strtape.tech/v/${fileId}`);
        candidatesToTry.push(`https://streamadblockplus.com/v/${fileId}`);
      } else {
        candidatesToTry.push(trimmed.replace(/streamtape\.com/i, "streamta.pe"));
      }

      for (const targetUrl of candidatesToTry) {
        const mirrorReferer = targetUrl.includes("streamta.pe") ? "https://streamta.pe/" : refererUrl;
        if (isKotlinApp) {
          html = await NativeBridgeService.fetchTextCorsFree(targetUrl, { Referer: mirrorReferer }).catch(() => "");
        }
        if (!html) {
          const proxyUrl = `/api/proxy?url=${encodeURIComponent(targetUrl)}&referer=${encodeURIComponent(mirrorReferer)}`;
          const resp = await fetch(proxyUrl).catch(() => null);
          if (resp && resp.ok) {
            html = await resp.text().catch(() => "");
          }
        }
        if (html && (html.includes("get_video") || html.includes("token="))) {
          break;
        }
      }
      if (!html) return { ok: false };

      // Find all getElementById('ideoooolink'|'captchalink'|'norobotlink'|'robotlink'|'ideoolink'|'botlink').innerHTML = ... assignments
      // Streamtape places fake token traps first and the real token calculation last!
      const assignRegex = /getElementById\s*\(\s*['"](?:ideoooolink|captchalink|norobotlink|robotlink|ideoolink|botlink)['"]\s*\)\.innerHTML\s*=\s*([^;]+);/gi;
      const expressions: string[] = [];
      let match: RegExpExecArray | null;
      while ((match = assignRegex.exec(html)) !== null) {
        if (match[1]) expressions.push(match[1].trim());
      }

      let resolvedGetVideo = "";
      for (let i = expressions.length - 1; i >= 0; i--) {
        const candidate = this.evaluateStreamtapeJsExpr(expressions[i]);
        if (candidate && candidate.includes("get_video?") && candidate.includes("token=")) {
          resolvedGetVideo = candidate;
          break;
        }
      }

      if (!resolvedGetVideo) return { ok: false };

      if (resolvedGetVideo.startsWith("//")) {
        resolvedGetVideo = `https:${resolvedGetVideo}`;
      } else if (resolvedGetVideo.startsWith("/")) {
        resolvedGetVideo = `https://streamta.pe${resolvedGetVideo}`;
      } else if (!/^https?:\/\//i.test(resolvedGetVideo)) {
        resolvedGetVideo = `https://${resolvedGetVideo.replace(/^\/+/, "")}`;
      }

      if (resolvedGetVideo.includes("streamtape.com/get_video")) {
        resolvedGetVideo = resolvedGetVideo.replace(/streamtape\.com\/get_video/i, "streamta.pe/get_video");
      }

      if (!resolvedGetVideo.includes("stream=1")) {
        resolvedGetVideo += (resolvedGetVideo.includes("?") ? "&" : "?") + "stream=1";
      }

      const titleMatch = html.match(/<meta[^>]+name=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
        html.match(/<title>([^<]+)<\/title>/i);
      const rawTitle = `${titleMatch?.[1] || ""} ${decodeURIComponent(trimmed)}`.toLowerCase();

      const detectedQualities: string[] = [];
      if (rawTitle.includes("1080p") || rawTitle.includes("fhd") || rawTitle.includes("bluray")) {
        detectedQualities.push("1080p");
      } else if (rawTitle.includes("720p") || rawTitle.includes("hd")) {
        detectedQualities.push("720p");
      } else if (rawTitle.includes("480p")) {
        detectedQualities.push("480p");
      } else if (rawTitle.includes("360p")) {
        detectedQualities.push("360p");
      } else {
        detectedQualities.push("1080p");
      }

      const qLabel = detectedQualities[0];
      const detectedAudios: string[] = [];
      const addLang = (l: string) => {
        if (l && !detectedAudios.includes(l)) detectedAudios.push(l);
      };
      if (rawTitle.includes("hindi") || /\bhin\b/.test(rawTitle)) addLang("Hindi");
      if (rawTitle.includes("japanese") || /\bjpn\b|\bjap\b/.test(rawTitle)) addLang("Japanese");
      if (rawTitle.includes("english") || /\beng\b/.test(rawTitle)) addLang("English");
      if (rawTitle.includes("tamil") || /\btam\b/.test(rawTitle)) addLang("Tamil");
      if (rawTitle.includes("telugu") || /\btel\b/.test(rawTitle)) addLang("Telugu");
      if (rawTitle.includes("dual_audio") || rawTitle.includes("dual audio") || rawTitle.includes("multi")) {
        if (detectedAudios.length === 0) {
          addLang("Hindi");
          addLang("English");
        }
      }

      this.registerStreamHostReferer(resolvedGetVideo, refererUrl);

      return {
        ok: true,
        m3u8Url: resolvedGetVideo,
        meta: {
          qualities: [qLabel],
          qualityLinks: { [qLabel]: resolvedGetVideo },
          rawM3u8Url: resolvedGetVideo,
          downloadQualities: [
            {
              id: qLabel,
              label: `${qLabel} ${qLabel === "1080p" ? "Full HD" : qLabel === "720p" ? "HD" : "Standard"}`,
              sizeMb: qLabel === "1080p" ? 950 : qLabel === "720p" ? 550 : 320,
              url: resolvedGetVideo,
              bandwidth: qLabel === "1080p" ? 2800000 : 1500000,
            },
          ],
          audioTracks: detectedAudios,
          headers: { Referer: refererUrl },
          referer: refererUrl,
        },
      };
    } catch {
      return { ok: false };
    }
  }

  private static async resolveStreamInternal(
    trimmed: string,
    options: { forceRefresh?: boolean } = {}
  ): Promise<{
    streamUrl: string;
    isExtracted: boolean;
    cached: boolean;
    isEmbed?: boolean;
    expiresAt?: number;
  }> {
    const isKotlinApp = NativeBridgeService.isRunningInKotlinApp();
    const lowerUrl = trimmed.toLowerCase();
    const isByseOrFilemoon =
      lowerUrl.includes("byse") ||
      lowerUrl.includes("filemoon") ||
      lowerUrl.includes("f16px") ||
      lowerUrl.includes("n1mwq") ||
      lowerUrl.includes("moonmov") ||
      lowerUrl.includes("kerapoxy");
    const isStreamtape =
      lowerUrl.includes("streamtape.") ||
      lowerUrl.includes("strtape.") ||
      lowerUrl.includes("shavetape.") ||
      lowerUrl.includes("streamta.pe") ||
      lowerUrl.includes("strcloud.") ||
      lowerUrl.includes("streamadblockplus.");
    const isAnimeSalt =
      lowerUrl.includes("animesalt.") ||
      lowerUrl.includes("ravok.buzz") ||
      lowerUrl.includes("as-cdn");
    const isAnimeWorld =
      lowerUrl.includes("watchanimeworld.") ||
      lowerUrl.includes("play.zephyrix.org") ||
      lowerUrl.includes("zephyrix.org") ||
      lowerUrl.includes("zn-grid");
    const isSevenReels = isSevenReelsStream(lowerUrl);
    const isToonPlay = isToonPlayStream(lowerUrl);
    const isGhostFlix = !isSevenReels && !isToonPlay && isGhostFlixStream(lowerUrl);
    const isRedFlix =
      !isSevenReels &&
      !isToonPlay &&
      !isGhostFlix &&
      (lowerUrl.includes("redflix.") ||
        lowerUrl.includes("rousav.tech") ||
        lowerUrl.includes("vidbolt.st") ||
        lowerUrl.includes("vidbolt.xyz") ||
        /(\/play\?id=\d+)/.test(lowerUrl));
    const isToonix =
      lowerUrl.includes("toonix.") ||
      lowerUrl.includes("workers.dev") ||
      lowerUrl.includes("media.toonix.bond");

    // 1.1 Priority Tier (Android APK): Run high-speed Native Kotlin Scraper directly on device (Zero CORS)
    // for ALL servers (Server 1..Server 7).
    if (isKotlinApp) {
      try {
        if (options.forceRefresh === true) {
          NativeBridgeService.clearStreamCachesOnNetworkSwitch();
        }
        const nativeTimeoutMs = isToonix || isRedFlix || isGhostFlix || isSevenReels || isToonPlay || isByseOrFilemoon ? 22000 : 18000;
        const nativeRes = await Promise.race([
          NativeBridgeService.extractStreamNative(trimmed),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), nativeTimeoutMs)),
        ]);
        if (nativeRes && nativeRes.ok && nativeRes.m3u8Url) {
          const ttlMs = isStreamtape ? 30 * 60 * 1000 : (isAnimeSalt || isAnimeWorld || isRedFlix || isToonix || isGhostFlix || isSevenReels || isToonPlay ? 25 * 60 * 1000 : 170 * 60 * 1000);
          const expiresAt = Date.now() + ttlMs;
          const refHeader = nativeRes.headers?.Referer || nativeRes.headers?.referer || this.resolveEmbedReferer(trimmed);
          this.registerStreamHostReferer(nativeRes.m3u8Url, refHeader);
          const metaPayload: CachedStreamMetadata = {
            qualities: nativeRes.qualities,
            qualityLinks: nativeRes.qualityLinks,
            videoSources: (nativeRes.videoSources && typeof nativeRes.videoSources === 'object' && Object.keys(nativeRes.videoSources).length > 0) ? nativeRes.videoSources : undefined,
            isDirectVideo: nativeRes.isDirectVideo,
            kind: nativeRes.kind || (nativeRes.isDirectVideo ? 'mp4' : 'hls'),
            provider: nativeRes.provider,
            subServer: nativeRes.subServer,
            rawM3u8Url: nativeRes.m3u8Url,
            downloadQualities: nativeRes.downloadQualities,
            audioTracks: nativeRes.audioTracks,
            subtitles: Array.isArray((nativeRes as any).subtitles) ? (nativeRes as any).subtitles : undefined,
            duration: nativeRes.duration,
            headers: nativeRes.headers,
            referer: refHeader,
          };
          this.setClientCache(trimmed, nativeRes.m3u8Url, expiresAt, metaPayload);
          this.setClientCache(nativeRes.m3u8Url, nativeRes.m3u8Url, expiresAt, metaPayload);
          return {
            streamUrl: nativeRes.m3u8Url,
            isExtracted: true,
            cached: false,
            isEmbed: false,
            expiresAt
          };
        }
      } catch (nativeErr) {
        console.warn("[SmartStreamService] Native Kotlin scraper fallback to client/server:", nativeErr);
      }
    }

    // 2. Call backend proxy endpoint (skip inside local Android APK where /api/extract-stream is an offline stub returning ok:false)
    if (!isKotlinApp) try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), isByseOrFilemoon || isStreamtape || isGhostFlix || isRedFlix || isSevenReels || isToonPlay ? 15000 : 8000);

      const response = await fetch("/api/extract-stream", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          url: trimmed,
          forceRefresh: options.forceRefresh === true,
          fast: true,
          ...(isToonPlay
            ? { provider: "TOONPLAY", allowHevc: false }
            : isSevenReels
            ? { provider: "SEVENREELS", allowHevc: false }
            : isGhostFlix
            ? { provider: "GHOSTFLIX", allowHevc: false }
            : isRedFlix
            ? { provider: "REDFLIX", allowHevc: false }
            : {})
        })
      });
      clearTimeout(timeoutId);

      if (response.ok) {
        const result = await response.json();
        const isDirectMp4Stream = Boolean(
          isStreamtape ||
          result.isDirectVideo ||
          result.provider === "STREAMTAPE" ||
          (result.provider === "TOONIX" && result.tier === "DIRECT_MP4") ||
          (result.provider === "GHOSTFLIX" && result.kind === "mp4") ||
          (result.provider === "REDFLIX" && result.kind === "mp4") ||
          (result.provider === "SEVENREELS" && result.kind === "mp4") ||
          (result.provider === "TOONPLAY" && result.kind === "mp4") ||
          (result.m3u8Url && String(result.m3u8Url).includes("/api/stream-proxy")) ||
          (result.m3u8Url && String(result.m3u8Url).includes("/hx?d="))
        );
        // CRITICAL: For Streamtape / direct MP4 streams, ALWAYS use result.m3u8Url (/api/stream-proxy?url=...)
        // even inside the Kotlin Android APK so the playback IP matches the server extraction IP and Referer is attached!
        const chosenM3u8 = isDirectMp4Stream
          ? (isKotlinApp && result.rawM3u8Url ? result.rawM3u8Url : result.m3u8Url)
          : isKotlinApp
          ? (result.rawM3u8Url || result.m3u8Url)
          : result.m3u8Url;

        if (result.ok && chosenM3u8) {
          if (isKotlinApp && result.headers?.Referer && !isDirectMp4Stream) {
            NativeBridgeService.fetchTextCorsFree(chosenM3u8, result.headers).catch(() => {});
          }
          if (result.expiresAt) {
            const refHeader = result.headers?.Referer || result.headers?.referer || this.resolveEmbedReferer(trimmed);
            const meta: CachedStreamMetadata = {
              qualities: result.qualities,
              qualityLinks: isKotlinApp && !isDirectMp4Stream ? (result.rawQualityLinks || result.qualityLinks) : result.qualityLinks,
              videoSources: (result.videoSources && typeof result.videoSources === 'object' && Object.keys(result.videoSources).length > 0) ? result.videoSources : undefined,
              isDirectVideo: isDirectMp4Stream,
              provider: result.provider,
              subServer: result.subServer,
              rawM3u8Url: result.rawM3u8Url || chosenM3u8,
              proxiedM3u8Url: result.m3u8Url,
              downloadQualities: result.downloadQualities,
              audioTracks: result.audioTracks,
              subtitles: Array.isArray(result.subtitles) ? result.subtitles : undefined,
              duration: result.duration,
              headers: result.headers,
              referer: refHeader,
            };
            this.setClientCache(trimmed, chosenM3u8, result.expiresAt, meta);
            this.setClientCache(chosenM3u8, chosenM3u8, result.expiresAt, meta);
            if (result.rawM3u8Url && !isDirectMp4Stream) {
              this.setClientCache(result.rawM3u8Url, chosenM3u8, result.expiresAt, meta);
            }
          }
          return {
            streamUrl: chosenM3u8,
            isExtracted: true,
            cached: Boolean(result.cached),
            isEmbed: false,
            expiresAt: result.expiresAt
          };
        }

        // If backend failed on Streamtape, try client-side Streamtape extractor wrapped in /api/stream-proxy
        if (isStreamtape) {
          const clientSt = await this.extractStreamtapeClientSide(trimmed);
          if (clientSt.ok && clientSt.m3u8Url) {
            const ttlMs = 25 * 60 * 1000;
            const expiresAt = Date.now() + ttlMs;
            const refUrl = clientSt.meta?.referer || "https://streamtape.com/";
            const chosenUrl = isKotlinApp
              ? clientSt.m3u8Url
              : (clientSt.m3u8Url.includes("/api/stream-proxy")
                  ? clientSt.m3u8Url
                  : `/api/stream-proxy?url=${encodeURIComponent(clientSt.m3u8Url)}&referer=${encodeURIComponent(refUrl)}`);
            const meta: CachedStreamMetadata = {
              ...(clientSt.meta || {}),
              rawM3u8Url: clientSt.m3u8Url,
              proxiedM3u8Url: chosenUrl,
            };
            this.setClientCache(trimmed, chosenUrl, expiresAt, meta);
            this.setClientCache(chosenUrl, chosenUrl, expiresAt, meta);
            return {
              streamUrl: chosenUrl,
              isExtracted: true,
              cached: false,
              isEmbed: false,
              expiresAt,
            };
          }
        }

        // If backend failed on Byse/Filemoon, try client-side Byse extractor before returning embed fallback
        if (isByseOrFilemoon) {
          const clientByse = await this.extractByseClientSide(trimmed);
          if (clientByse.ok && clientByse.m3u8Url) {
            const ttlMs = 170 * 60 * 1000;
            const expiresAt = Date.now() + ttlMs;
            const refUrl = clientByse.meta?.referer || "https://byseraguci.com/";
            const chosenUrl = isKotlinApp
              ? clientByse.m3u8Url
              : `/proxy/m3u8?url=${encodeURIComponent(clientByse.m3u8Url)}&referer=${encodeURIComponent(refUrl)}`;
            const meta: CachedStreamMetadata = {
              ...(clientByse.meta || {}),
              rawM3u8Url: clientByse.m3u8Url,
              proxiedM3u8Url: chosenUrl,
            };
            this.setClientCache(trimmed, chosenUrl, expiresAt, meta);
            this.setClientCache(chosenUrl, chosenUrl, expiresAt, meta);
            return {
              streamUrl: chosenUrl,
              isExtracted: true,
              cached: false,
              isEmbed: false,
              expiresAt,
            };
          }
        }

        // If backend returned embed fallback
        if (result.isEmbed && result.fallbackUrl) {
          console.log("[SmartStreamService] Backend provided embed fallback:", result.fallbackUrl);
          return {
            streamUrl: result.fallbackUrl,
            isExtracted: false,
            cached: false,
            isEmbed: true
          };
        }
      }
    } catch (proxyErr) {
      console.warn("[SmartStreamService] Backend proxy call failed or timed out:", proxyErr);
    }

    // 3.4 If backend proxy timed out on Streamtape, try client-side Streamtape extractor wrapped in /api/stream-proxy
    if (isStreamtape) {
      const clientSt = await this.extractStreamtapeClientSide(trimmed);
      if (clientSt.ok && clientSt.m3u8Url) {
        const ttlMs = 25 * 60 * 1000;
        const expiresAt = Date.now() + ttlMs;
        const refUrl = clientSt.meta?.referer || "https://streamtape.com/";
        const chosenUrl = isKotlinApp
          ? clientSt.m3u8Url
          : (clientSt.m3u8Url.includes("/api/stream-proxy")
              ? clientSt.m3u8Url
              : `/api/stream-proxy?url=${encodeURIComponent(clientSt.m3u8Url)}&referer=${encodeURIComponent(refUrl)}`);
        const meta: CachedStreamMetadata = {
          ...(clientSt.meta || {}),
          rawM3u8Url: clientSt.m3u8Url,
          proxiedM3u8Url: chosenUrl,
        };
        this.setClientCache(trimmed, chosenUrl, expiresAt, meta);
        this.setClientCache(chosenUrl, chosenUrl, expiresAt, meta);
        return {
          streamUrl: chosenUrl,
          isExtracted: true,
          cached: false,
          isEmbed: false,
          expiresAt,
        };
      }
    }

    // 3.5 If backend proxy timed out on Byse/Filemoon, try client-side Byse extractor
    if (isByseOrFilemoon) {
      const clientByse = await this.extractByseClientSide(trimmed);
      if (clientByse.ok && clientByse.m3u8Url) {
        const ttlMs = 170 * 60 * 1000;
        const expiresAt = Date.now() + ttlMs;
        const refUrl = clientByse.meta?.referer || "https://byseraguci.com/";
        const chosenUrl = isKotlinApp
          ? clientByse.m3u8Url
          : `/proxy/m3u8?url=${encodeURIComponent(clientByse.m3u8Url)}&referer=${encodeURIComponent(refUrl)}`;
        const meta: CachedStreamMetadata = {
          ...(clientByse.meta || {}),
          rawM3u8Url: clientByse.m3u8Url,
          proxiedM3u8Url: chosenUrl,
        };
        this.setClientCache(trimmed, chosenUrl, expiresAt, meta);
        this.setClientCache(chosenUrl, chosenUrl, expiresAt, meta);
        return {
          streamUrl: chosenUrl,
          isExtracted: true,
          cached: false,
          isEmbed: false,
          expiresAt,
        };
      }
    }

    // 3.6 If backend proxy failed or timed out on VOE / Server 1, try client-side VOE extractor
    if (!isByseOrFilemoon && !isStreamtape && !isAnimeSalt && !isAnimeWorld && !isRedFlix && !isToonix && !isGhostFlix && !isSevenReels && !isToonPlay) {
      const clientVoe = await this.extractVoeClientSide(trimmed);
      if (clientVoe.ok && clientVoe.m3u8Url) {
        const ttlMs = 170 * 60 * 1000;
        const expiresAt = Date.now() + ttlMs;
        const refUrl = clientVoe.meta?.referer || "https://voe.sx/";
        const chosenUrl = isKotlinApp
          ? clientVoe.m3u8Url
          : `/proxy/m3u8?url=${encodeURIComponent(clientVoe.m3u8Url)}&referer=${encodeURIComponent(refUrl)}`;
        const meta: CachedStreamMetadata = {
          ...(clientVoe.meta || {}),
          rawM3u8Url: clientVoe.m3u8Url,
          proxiedM3u8Url: chosenUrl,
        };
        this.setClientCache(trimmed, chosenUrl, expiresAt, meta);
        this.setClientCache(chosenUrl, chosenUrl, expiresAt, meta);
        return {
          streamUrl: chosenUrl,
          isExtracted: true,
          cached: false,
          isEmbed: false,
          expiresAt,
        };
      }
    }

    // 4. Fallback Tier 2: Check for direct embed iframe URL (e.g. voe.sx/e/ID)
    const embedFallback = SmartStreamService.getEmbedUrl(trimmed);
    if (embedFallback) {
      console.log("[SmartStreamService] Using embed player fallback for source:", embedFallback);
      return {
        streamUrl: embedFallback,
        isExtracted: false,
        cached: false,
        isEmbed: true
      };
    }

    // 5. Fallback Tier 3: Return raw source URL to attempt native playback
    return {
      streamUrl: trimmed,
      isExtracted: false,
      cached: false,
      isEmbed: false
    };
  }

  /**
   * Client-side VOE.sx Direct Extractor via /api/proxy (works in both Kotlin APK and Web Browsers).
   * Follows JS redirects and decodes VOE's ROT13 + symbol-strip + Base64 + shift(-3) + reverse + Base64 payload.
   */
  public static async extractVoeClientSide(
    sourceUrl: string
  ): Promise<{
    ok: boolean;
    m3u8Url?: string;
    meta?: CachedStreamMetadata;
  }> {
    try {
      let currentUrl = SmartStreamService.getEmbedUrl(sourceUrl) || sourceUrl.trim();
      let refererUrl = "https://voe.sx/";
      try {
        refererUrl = `${new URL(currentUrl).origin}/`;
      } catch {}

      const decodeVoePayload = (raw: string): string | null => {
        try {
          let rot13 = "";
          for (let i = 0; i < raw.length; i++) {
            const c = raw.charCodeAt(i);
            if (c >= 97 && c <= 122) rot13 += String.fromCharCode(97 + ((c - 97 + 13) % 26));
            else if (c >= 65 && c <= 90) rot13 += String.fromCharCode(65 + ((c - 65 + 13) % 26));
            else rot13 += raw[i];
          }
          let cleaned = rot13;
          for (const mk of ["@$", "^^", "~@", "%?", "*~", "!!", "#&", "_"]) {
            cleaned = cleaned.split(mk).join("");
          }
          const step3Str = atob(cleaned);
          let shifted = "";
          for (let i = 0; i < step3Str.length; i++) {
            shifted += String.fromCharCode(step3Str.charCodeAt(i) - 3);
          }
          const reversed = shifted.split("").reverse().join("");
          const jsonStr = atob(reversed);
          const parsed = JSON.parse(jsonStr);
          if (parsed && typeof parsed.source === "string" && parsed.source.includes(".m3u8")) {
            return parsed.source.trim();
          }
          const m = jsonStr.match(/https?:\/\/[^\s"'<>\\`]+?\.m3u8[^\s"'<>\\`]*/i);
          return m ? m[0].replace(/\\\//g, "/") : null;
        } catch {
          return null;
        }
      };

      const isKotlinApp = NativeBridgeService.isRunningInKotlinApp();
      for (let hop = 0; hop < 4; hop++) {
        let html = "";
        if (isKotlinApp) {
          html = await NativeBridgeService.fetchTextCorsFree(currentUrl, { Referer: refererUrl }).catch(() => "");
        }
        if (!html) {
          const proxyUrl = `/api/proxy?url=${encodeURIComponent(currentUrl)}&referer=${encodeURIComponent(refererUrl)}`;
          const resp = await fetch(proxyUrl).catch(() => null);
          if (resp && resp.ok) {
            html = await resp.text().catch(() => "");
          }
        }
        if (!html) break;

        // 1. Obfuscated <script type="application/json">["..."]</script>
        const scriptRegex = /<script[^>]+type=["']application\/json["'][^>]*>\s*\[?\s*["']([^"'\[\]]+)["']\s*\]?\s*<\/script>/gi;
        let sMatch: RegExpExecArray | null;
        while ((sMatch = scriptRegex.exec(html)) !== null) {
          const dec = decodeVoePayload(sMatch[1]);
          if (dec) {
            let finalM3u8 = dec;
            try {
              finalM3u8 = new URL(dec, currentUrl).toString();
            } catch {}
            this.registerStreamHostReferer(finalM3u8, currentUrl);
            return {
              ok: true,
              m3u8Url: finalM3u8,
              meta: {
                qualities: ["1080p", "720p"],
                qualityLinks: { "1080p": finalM3u8, "720p": finalM3u8 },
                rawM3u8Url: finalM3u8,
                referer: currentUrl,
                headers: { Referer: currentUrl },
              },
            };
          }
        }

        // 2. Direct / escaped .m3u8 links
        const unescaped = html.replace(/\\\//g, "/");
        const directMatches = unescaped.match(/https?:\/\/[^\s"'<>\\`]+?\.m3u8[^\s"'<>\\`]*/gi);
        if (directMatches && directMatches.length > 0) {
          const valid = directMatches.filter((u) => !u.includes("jwpltx") && !u.includes("ping.gif"));
          const best = valid.find((u) => u.includes("master")) || valid[0];
          if (best) {
            this.registerStreamHostReferer(best, currentUrl);
            return {
              ok: true,
              m3u8Url: best,
              meta: {
                qualities: ["1080p", "720p"],
                qualityLinks: { "1080p": best, "720p": best },
                rawM3u8Url: best,
                referer: currentUrl,
                headers: { Referer: currentUrl },
              },
            };
          }
        }

        // 3. Follow JS redirect (window.location.href = 'https://...')
        const jsRedirect =
          html.match(/window\.location\.(?:href|replace)\s*(?:=|\()\s*['"](https?:\/\/[^'"]+)['"]/i) ||
          html.match(/location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i);
        if (jsRedirect && jsRedirect[1] && jsRedirect[1] !== currentUrl) {
          refererUrl = currentUrl;
          currentUrl = SmartStreamService.getEmbedUrl(jsRedirect[1].trim()) || jsRedirect[1].trim();
          continue;
        }
        break;
      }
    } catch {}
    return { ok: false };
  }

  /**
   * Smart Network & Device RAM Auto-Quality Selector:
   * - Respects explicit user preference if set (`1080p`, `720p`, `480p`, `360p`).
   * - When set to `auto` / `Auto`, checks `navigator.connection` and `navigator.deviceMemory`:
   *   - Weak network (`2g`, `3g`, `< 2.5 Mbps`) or `<= 4GB RAM` -> prefers `480p` / `720p` for instant 0-buffer start.
   *   - Normal 4G (`2.5 - 6 Mbps`) -> prefers `720p`.
   *   - Fast Wi-Fi / 5G (`> 6 Mbps`) -> prefers `1080p` / `720p`.
   */
  public static getOptimalInitialQuality(availableQualities: string[]): string {
    if (!availableQualities || availableQualities.length === 0) return "auto";
    const normalizedMap = new Map<string, string>();
    for (const q of availableQualities) {
      normalizedMap.set(q.toLowerCase().trim(), q);
    }

    // 1. Check saved user preference
    try {
      const savedPref = (
        localStorage.getItem("maxplay_preferred_quality") ||
        localStorage.getItem("maxplay_default_quality") ||
        ""
      )
        .toLowerCase()
        .trim();
      if (savedPref && savedPref !== "auto") {
        const directMatch = normalizedMap.get(savedPref) || normalizedMap.get(`${savedPref}p`);
        if (directMatch) return directMatch;
      }
    } catch {}

    // 2. Smart Network & RAM Detection (Fast-Start Auto Strategy)
    // NOTE: Android WebView routinely reports navigator.connection.downlink === 10 even on average mobile/Wi-Fi.
    // On multi-quality separate-URL cards, starting Auto on 720p HD avoids heavy 1080p cold-start stalls while
    // keeping crisp HD quality immediately (users can still explicitly pick 1080p in Quality Selector or Settings).
    let priorityOrder = ["720p", "480p", "1080p", "360p"];
    try {
      const nav = typeof navigator !== "undefined" ? (navigator as any) : null;
      const conn = nav?.connection || nav?.mozConnection || nav?.webkitConnection;
      const effType: string = (conn?.effectiveType || "").toLowerCase();
      const downlink: number = typeof conn?.downlink === "number" ? conn.downlink : 0;
      const saveData: boolean = Boolean(conn?.saveData);
      const deviceRamGb: number = typeof nav?.deviceMemory === "number" ? nav.deviceMemory : 8;

      if (
        saveData ||
        effType === "slow-2g" ||
        effType === "2g" ||
        effType === "3g" ||
        (downlink > 0 && downlink < 2.5)
      ) {
        // Weak network: start with 480p or 360p for instant playback
        priorityOrder = ["480p", "360p", "720p", "1080p"];
      } else if (deviceRamGb <= 4) {
        // 4GB RAM phone: prioritize lightweight HD 720p -> 480p for lag-free playback
        priorityOrder = ["720p", "480p", "360p", "1080p"];
      } else {
        // Normal/Fast Wi-Fi / 4G / 5G: start crisp 720p HD first for ultra-fast startup & instant seeking
        priorityOrder = ["720p", "480p", "1080p", "360p"];
      }
    } catch {}

    for (const target of priorityOrder) {
      const match = normalizedMap.get(target);
      if (match) return match;
    }

    return availableQualities[0];
  }

  /**
   * Detects whether a URL is a temporary extracted HLS / CDN / proxy token URL
   * that should never override a permanent hoster/provider URL (e.g. voe.sx, byseraguci.com, filemoon, streamtape.com/v/).
   */
  public static isTemporaryHlsUrl(rawUrl?: string | null): boolean {
    if (!rawUrl || typeof rawUrl !== "string") return false;
    const lower = rawUrl.toLowerCase().trim();
    if (!lower) return false;
    return (
      lower.includes(".m3u8") ||
      lower.includes("/proxy/m3u8") ||
      lower.includes("/api/stream-proxy") ||
      lower.includes("/proxy/ts") ||
      lower.includes("sprintcdn") ||
      lower.includes("owphbf") ||
      lower.includes("r66nv9ed") ||
      lower.includes("cdn-centaurus") ||
      lower.includes("voe-network") ||
      lower.includes("edgeon-bandwidth") ||
      lower.includes("tapecontent.net") ||
      lower.includes("get_video?id=") ||
      lower.includes("/engine/hls") ||
      lower.includes("/hls2/") ||
      lower.includes("master.txt") ||
      lower.includes(".urlset") ||
      lower.includes("/api/stream/s/") ||
      lower.includes("workers.dev/ep/") ||
      lower.includes("workers.dev/hx") ||
      lower.includes("media.toonix.bond/d?") ||
      lower.includes("proxy.vidbolt.xyz/m/") ||
      lower.includes("stream.vidbolt.xyz/v/") ||
      lower.includes("hakunaymatata.com") ||
      /[?&](t|token|exp|expires|asn|sig|signature)=/i.test(lower)
    );
  }

  /**
   * Resolves the best source URL for a server that may have separate per-quality links
   * (`1080p`, `720p`, `480p`, `360p`) or a single default URL.
   */
  public static selectSourceUrlForQuality(
    defaultUrlOrLinks?: string | Record<string, string>,
    qualityLinksOrFallback?: Record<string, string> | string,
    requestedQuality?: string
  ): {
    url: string;
    quality: string;
    chosenUrl: string;
    chosenQuality: string;
    availableQualities: string[];
    cleanQualityLinks: Record<string, string>;
  } {
    const defaultUrl =
      typeof defaultUrlOrLinks === "string"
        ? this.sanitizeStreamUrl(defaultUrlOrLinks)
        : typeof qualityLinksOrFallback === "string"
        ? this.sanitizeStreamUrl(qualityLinksOrFallback)
        : "";
    const qualityLinks =
      defaultUrlOrLinks && typeof defaultUrlOrLinks === "object"
        ? defaultUrlOrLinks
        : qualityLinksOrFallback && typeof qualityLinksOrFallback === "object"
        ? qualityLinksOrFallback
        : undefined;

    const hasPermanentDefault = Boolean(defaultUrl && !this.isTemporaryHlsUrl(defaultUrl));

    const cleanLinks: Record<string, string> = {};
    if (qualityLinks && typeof qualityLinks === "object") {
      const order = ["1080p", "720p", "480p", "360p"];
      for (const k of Object.keys(qualityLinks)) {
        const val = qualityLinks[k];
        if (typeof val === "string" && val.trim().length > 0 && k.toLowerCase() !== "default") {
          const sanitized = this.sanitizeStreamUrl(val);
          if (sanitized) {
            // If qualityLinks entry is an expired/temporary CDN .m3u8 token and we have a permanent provider URL,
            // heal the entry to use the permanent provider URL while preserving the quality key!
            cleanLinks[k] = hasPermanentDefault && this.isTemporaryHlsUrl(sanitized) ? defaultUrl : sanitized;
          }
        }
      }
      // Sort keys in standard resolution order
      const sortedKeys = Object.keys(cleanLinks).sort((a, b) => {
        const ia = order.indexOf(a.toLowerCase());
        const ib = order.indexOf(b.toLowerCase());
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
      const orderedLinks: Record<string, string> = {};
      for (const k of sortedKeys) {
        orderedLinks[k] = cleanLinks[k];
      }
      Object.keys(cleanLinks).forEach((k) => delete cleanLinks[k]);
      Object.assign(cleanLinks, orderedLinks);
    }

    const availableQualities = Object.keys(cleanLinks);
    if (availableQualities.length === 0) {
      const fallback = this.sanitizeStreamUrl(defaultUrl);
      const q = requestedQuality || "auto";
      return {
        url: fallback,
        quality: q,
        chosenUrl: fallback,
        chosenQuality: q,
        availableQualities: [],
        cleanQualityLinks: {},
      };
    }

    // If user explicitly picked a quality (e.g. 480p or 720p or 1080p)
    if (requestedQuality && requestedQuality.toLowerCase() !== "auto") {
      const reqLower = requestedQuality.toLowerCase().trim().replace(/\s*\[(s1|s2|s3)\]/i, "");
      const exactKey = availableQualities.find(
        (q) => q.toLowerCase() === reqLower || q.toLowerCase() === `${reqLower}p`
      );
      if (exactKey && cleanLinks[exactKey]) {
        return {
          url: cleanLinks[exactKey],
          quality: exactKey,
          chosenUrl: cleanLinks[exactKey],
          chosenQuality: exactKey,
          availableQualities,
          cleanQualityLinks: cleanLinks,
        };
      }

      // If exact quality key is not in cleanLinks (e.g. user was on 480p and switched to a server with 720p/1080p master link),
      // pick the closest numeric resolution link so playback switches seamlessly while keeping HLS level targeting intact!
      const reqNum = parseInt(reqLower.replace(/\D/g, ""), 10);
      if (!isNaN(reqNum) && reqNum > 0) {
        let closestKey = availableQualities[0];
        let bestDiff = Infinity;
        for (const k of availableQualities) {
          const kNum = parseInt(k.replace(/\D/g, ""), 10);
          if (!isNaN(kNum) && kNum > 0) {
            const diff = Math.abs(kNum - reqNum);
            if (diff < bestDiff) {
              bestDiff = diff;
              closestKey = k;
            }
          }
        }
        if (closestKey && cleanLinks[closestKey]) {
          return {
            url: cleanLinks[closestKey],
            quality: reqLower,
            chosenUrl: cleanLinks[closestKey],
            chosenQuality: reqLower,
            availableQualities,
            cleanQualityLinks: cleanLinks,
          };
        }
      }
    }

    // Otherwise auto-select optimal quality for user's network & RAM
    const optimalQ = this.getOptimalInitialQuality(availableQualities);
    const chosenUrl =
      cleanLinks[optimalQ] ||
      cleanLinks[availableQualities[0]] ||
      this.sanitizeStreamUrl(defaultUrl);

    return {
      url: chosenUrl,
      quality: optimalQ,
      chosenUrl,
      chosenQuality: optimalQ,
      availableQualities,
      cleanQualityLinks: cleanLinks,
    };
  }

  /**
   * Clears all cached stream extraction tokens from sessionStorage and localStorage.
   */
  public static clearAllStreamCache(): number {
    let removed = 0;
    try {
      this.memoryStreamCache.clear();
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(CACHE_PREFIX)) {
          sessionStorage.removeItem(k);
          removed++;
        }
      }
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(CACHE_PREFIX)) {
          localStorage.removeItem(k);
          removed++;
        }
      }
    } catch {}
    return removed;
  }
}

