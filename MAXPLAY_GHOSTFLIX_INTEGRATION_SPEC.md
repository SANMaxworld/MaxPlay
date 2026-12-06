# 👻 MaxPlay Engine – GhostFlix Independent Server 5 Production Integration Blueprint & AI Command Spec

> **Target Repository:** `https://github.com/SANMaxworld/MaxPlay`  
> **Source Laboratory Repository:** `https://github.com/SANMaxworld/Ghostflix-laboratory.git` (Verified Commit: `617c362`)  
> **Existing Engine 1 (Server 1):** ⚡ **AnimeSalt** (`animesalt.cx`) &mdash; **STRICTLY UNTOUCHED & 100% PRESERVED**  
> **Existing Engine 2 (Server 2):** 🌍 **AnimeWorld** (`watchanimeworld.one`) &mdash; **STRICTLY UNTOUCHED & 100% PRESERVED**  
> **Existing Engine 3 (Server 3):** 🔴 **RedFlix** (`redflix.st`) &mdash; **STRICTLY UNTOUCHED & 100% PRESERVED**  
> **Existing Engine 4 (Server 4):** 🧪 **Toonix** (`toonix.bond`) &mdash; **STRICTLY UNTOUCHED & 100% PRESERVED**  
> **New Engine 5 (Server 5):** 👻 **GhostFlix** (`ghostflix.st` / VidBolt 6-Server Hybrid + Multi-Language MP4 Matrix + HEVC Guard)  

---

## ⚠️ STRICT SAFETY DIRECTIVE FOR THE IMPLEMENTING AI

> [!CAUTION]
> **CRITICAL ZERO-REGRESSION ARCHITECTURE RULE:**
> **AnimeSalt (Server 1)**, **AnimeWorld (Server 2)**, **RedFlix (Server 3)**, and **Toonix (Server 4)** are live in production.
> 1. **DO NOT** delete, rename, or alter existing variables, functions, cache keys, endpoints, or UI elements belonging to Servers 1–4.
> 2. **CRITICAL COLLISION PREVENTED:** Both RedFlix (`redflix.st/play?id=...`) and GhostFlix (`ghostflix.st/play?id=...`) use `/play?id=<tmdbId>` URLs and VidBolt/Rousav infrastructure. You MUST keep GhostFlix isolated via `isGhostFlixUrl()` (explicit `ghostflix.` host or `provider=GHOSTFLIX` / `server5` slot) checked **BEFORE** RedFlix's generic `/\/play\?id=\d+/` fallback so RedFlix links continue hitting `extractRedFlixStream()` untouched and GhostFlix links hit `extractGhostFlixStream()`.
> 3. **GhostFlix MUST operate purely additively as `Server 5` (`quinaryVideoUrl`, `isGhostFlix`, `quinaryVideoSources`):**
>    - Works standalone when only GhostFlix links are present (`Server 5` or primary fallback).
>    - Works in parallel alongside any combination of Servers 1–4.
>    - Maintains automatic failover order:
>      $$\text{Server 1 (AnimeSalt)} \longrightarrow \text{Server 2 (AnimeWorld)} \longrightarrow \text{Server 3 (RedFlix)} \longrightarrow \text{Server 4 (Toonix)} \longrightarrow \text{Server 5 (GhostFlix)}$$

---

## 📋 Component Audit: What to USE vs. What to IGNORE from `Ghostflix-laboratory.git`

The implementing AI MUST extract **only** the production streaming/parsing core from `Ghostflix-laboratory` and discard browser-automation & lab UI harnesses:

| Component in `Ghostflix-laboratory.git` | Action | Exact Target in `MaxPlay` |
| :--- | :---: | :--- |
| **GhostFlix URL Normalizer** (`/tv/<id>` & `/movie/<id>` → `/play?id=<id>&type=<type>`) | ✅ **USE** | `server.ts` (`extractGhostFlixStream`), `smartStreamService.ts`, `public/admin.html`, & `InbuiltStreamScraper.kt` |
| **VidBolt 6-Server Rate-Limit-Safe Failover** (`dracula` → `orion` → `luna` → `quantum` → `vega` → `callisto` with `429` stop guard) | ✅ **USE** | `server.ts` (`extractGhostFlixStream`) & `InbuiltStreamScraper.kt` (`scrapeGhostFlixPipeline`) |
| **HEVC (`H.265`) Black-Screen Mitigation** (demoting `hevc: true` / `/resource/h265/` on Web/Chrome; opt-in for hardware ExoPlayer) | ✅ **USE** | `server.ts` (`isGhostFlixHevcSource`), `smartStreamService.ts`, & `InbuiltStreamScraper.kt` |
| **Multi-Language × Quality Direct MP4 Matrix (`buildMp4LanguageMatrix`)** | ✅ **USE** | Mapped directly into MaxPlay's native `Record<language, Record<quality, url>>` (`quinaryVideoSources` → `InlinePlayer.tsx` & `DownloadSelectionModal.tsx`) |
| **Disguised TS Segment Unwrapping & WebVTT Pass-through** (`proxy.vidbolt.xyz/s/*.mp4` `image/jpeg` → `video/mp2t`, `.png` chunks, `WEBVTT`) | ✅ **USE** | `server.ts` (`/proxy/m3u8` & `/proxy/ts`) and `CorsFreeWebViewClient.kt` |
| **Callisto `hakunaymatata.com` HTTP 206 Byte-Range MP4 Proxy** | ✅ **USE** | `server.ts` (`/api/stream-proxy`) & `DownloadManager.ts` |
| **Kotlin ExoPlayer Media3 Helper** (`src/client/KotlinClientExample.kt`) | ✅ **USE** | `CorsFreeWebViewClient.kt`, `InbuiltStreamScraper.kt`, & `MaxPlayNativeBridge.kt` |
| **Playwright Chromium Controller** (`src/browser/controller.js`) | ❌ **IGNORE** | MaxPlay backend uses lightweight `fetch()` & Android uses `OkHttp`/`WebView` (zero Chromium overhead in prod) |
| **Standalone Cyberpunk Dashboard & SSE Telemetry** (`public/index.html`, `public/app.js`, VU meter, `test.js`) | ❌ **IGNORE** | MaxPlay already has `InlinePlayer.tsx`, `SoloLevelingSelectorModal.tsx`, `DownloadSelectionModal.tsx`, & `public/admin.html` |

---

## 1. End-to-End GhostFlix Architecture inside MaxPlay

```mermaid
flowchart TD
    subgraph Admin ["MaxPlay Admin Portal (public/admin.html)"]
        T5["👻 GhostFlix Mode Toggle (Server 5)"]
        D5["Dynamic Domain Config (https://ghostflix.st)"]
        B5["Bulk Input Box 5 (GhostFlix URLs)"]
        MV5["Single Movie Input (#movie-ghostflix-url)"]
        T5 --> D5 --> B5 & MV5
    end

    subgraph Firestore ["Episode & Content Schema (src/types/index.ts)"]
        Doc["ContentItem / Episode Document"]
        Doc -->|"quinaryVideoUrl / ghostflixUrl"| U5["https://ghostflix.st/play?id=84773&type=tv"]
        Doc -->|"isGhostFlix: true"| F5["Server 5 Metadata"]
        Doc -->|"quinaryVideoSources"| M5["Language -> Quality -> URL Map\n(Hindi: {1080p, 480p}, Tamil: {1080p}...)"]
        Doc -->|"ghostflixAudioTracks"| A5["['English', 'Hindi', 'Tamil', 'Telugu'...]"]
    end

    subgraph Backend ["MaxPlay Backend (server.ts)"]
        Ext5["extractGhostFlixStream(url, allowHevc)"]
        Ext5 -->|"Step 1: Dracula / Orion / Luna / Quantum"| HLS["1-URL Multi-Audio Adaptive HLS\n(img.rousav.tech / proxy.vidbolt.xyz/m/)"]
        Ext5 -->|"Step 2: Callisto (hevc:0 filtered)"| Matrix["Multi-Language x Quality MP4 Matrix\n(macdn.hakunaymatata.com/*.mp4)"]
        Ext5 -->|"Step 3: Vega HLS Fallback"| Vega["Disguised JPEG .mp4 TS Playlist\n(proxy.vidbolt.xyz/s/*.mp4)"]

        PM3["/proxy/m3u8 (+ WebVTT pass-through)"]
        PTS["/proxy/ts (Unwraps /s/*.mp4 & .png -> video/mp2t)"]
        PSP["/api/stream-proxy (HTTP 206 Byte-Range MP4 Pipe)"]
    end

    subgraph Player ["MaxPlay Player & Downloader"]
        Sel["SoloLevelingSelectorModal ('server5')"]
        IP["InlinePlayer.tsx\n- Renders HLS ABR tracks OR\n- Native Language x Quality Switcher from quinaryVideoSources"]
        DL["DownloadSelectionModal.tsx & DownloadManager.ts"]
    end

    Admin --> Firestore --> Backend --> Player
```

---

## 2. How Multi-Language × Multi-Quality Direct MP4s Work in MaxPlay

Unlike HLS manifests (`Orion`, `Dracula`, `Luna`) which bundle all audio languages inside one `.m3u8` URL, GhostFlix's **Callisto** engine returns 20–35 standalone `.mp4` files on `macdn.hakunaymatata.com`, one per `(Language, Quality, Codec)` tuple.

MaxPlay **already supports** nested multi-language progressive sources via `videoSources: Record<string, Record<string, string>>` in [InlinePlayer.tsx](file:///C:/Users/LeNoVo/.gemini/antigravity/scratch/MaxPlay/src/components/player/InlinePlayer.tsx#L723-L1020) and [DownloadSelectionModal.tsx](file:///C:/Users/LeNoVo/.gemini/antigravity/scratch/MaxPlay/src/components/downloads/DownloadSelectionModal.tsx)!

1. **`extractGhostFlixStream()` builds `videoSources` automatically:**
   - Every Callisto source is grouped cleanly into:
     ```json
     "videoSources": {
       "Hindi": { "1080p": "/api/stream-proxy?url=...", "480p": "/api/stream-proxy?url=..." },
       "Tamil": { "1080p": "/api/stream-proxy?url=..." },
       "Telugu": { "1080p": "/api/stream-proxy?url=...", "480p": "/api/stream-proxy?url=..." }
     }
     ```
2. **HEVC (`H.265`) Black-Screen Protection:**
   - On titles like `TV 84773` (*The Rings of Power*), Callisto serves English 4K/1080p **only** as `hevc: true` (`/resource/h265/*.mp4`), which decodes as `0x0` audio-only black screen in Chrome/Electron/WebViews.
   - `extractGhostFlixStream()` defaults `allowHevc = false`:
     - Excludes `hevc: true` tracks from Web `videoSources` whenever safe H.264 / HLS tracks exist.
     - Automatically unlocks **Dracula / Orion Multi-Audio HLS** so English + Hindi + Tamil + Telugu play crisply in H.264!
     - On native Android (`?allowHevc=1` passed from Kotlin ExoPlayer when hardware HEVC is supported), 4K HEVC MP4s remain available.

---

## 3. Exact File-by-File Code Modifications for `MaxPlay`

### File 1: `src/types/index.ts`

Add Server 5 (`GhostFlix`) properties alongside `quaternaryVideoUrl` on **both** `ContentItem` (around line 99) and `Episode` (around line 166):

```typescript
  // 👻 NEW: GhostFlix Server 5 Production Properties (Additive & Non-Breaking)
  isGhostFlix?: boolean;
  ghostflixUrl?: string;
  ghostflixBaseDomain?: string;
  ghostflixSubServer?: string; // e.g. 'dracula' | 'orion' | 'callisto' | 'vega' | 'luna' | 'quantum'
  ghostflixQualityLinks?: Record<string, string>;
  ghostflixAudioTracks?: string[];
  ghostflixDownloadQualities?: any[];
  ghostflixVideoSources?: Record<string, Record<string, string>>;
  quinaryVideoUrl?: string;
  quinaryServerUrl?: string;
  quinaryQualityLinks?: Record<string, string>;
  quinaryVideoSources?: Record<string, Record<string, string>>;
  quinaryAudioTracks?: string[];
  quinaryDownloadQualities?: any[];
```

---

### File 2: `src/utils/serverSelection.ts`

Extend `StreamServerId`, `ServerLinkAvailability`, and `resolveServerWhenMissingOrCorrupt` cleanly:

```typescript
export type StreamServerId = 'server1' | 'server2' | 'server3' | 'server4' | 'server5';

export interface ServerLinkAvailability {
  server1: boolean;
  server2: boolean;
  server3: boolean;
  server4?: boolean;
  server5?: boolean;
}

export function resolveServerWhenMissingOrCorrupt(
  desiredServer: StreamServerId,
  availability: ServerLinkAvailability
): StreamServerId {
  if (desiredServer === 'server1' && availability.server1) return 'server1';
  if (desiredServer === 'server2' && availability.server2) return 'server2';
  if (desiredServer === 'server3' && availability.server3) return 'server3';
  if (desiredServer === 'server4' && availability.server4) return 'server4';
  if (desiredServer === 'server5' && availability.server5) return 'server5';

  if (availability.server1) return 'server1';
  if (availability.server2) return 'server2';
  if (availability.server3) return 'server3';
  if (availability.server4) return 'server4';
  if (availability.server5) return 'server5';

  return desiredServer;
}
```

---

### File 3: `src/utils/streamHelpers.ts`

1. Update union types (lines 1–3):
   ```typescript
   export type ServerSelectionId = 'server1' | 'server2' | 'server3' | 'server4' | 'server5';
   export type StreamProviderKind = 'VOE' | 'BYSE' | 'STREAMTAPE' | 'TOONIX' | 'GHOSTFLIX' | 'DIRECT';
   ```
2. Inside `classifyStreamProvider` (line 8, **before** generic checks):
   ```typescript
   if (
     lower.includes('ghostflix.') ||
     lower.includes('hakunaymatata.com') ||
     lower.includes('stream.vidbolt.xyz')
   ) {
     return 'GHOSTFLIX';
   }
   ```
3. Inside `isHlsManifestUrl` (line 68) — recognize Vega/Quantum/Dracula/Luna HLS routes & prevent disguised `/s/*.mp4` segments from being marked HLS-root:
   ```typescript
   if (lower.includes('/hx?d=') || lower.includes('workers.dev/hx') || lower.includes('proxy.vidbolt.xyz/s/')) return false;
   return (
     lower.includes('.m3u8') ||
     lower.includes('m3u8') ||
     lower.includes('master.txt') ||
     lower.includes('urlset') ||
     lower.includes('/api/stream/s/') ||
     lower.includes('workers.dev/ep/') ||
     lower.includes('proxy.vidbolt.xyz/m/') ||
     lower.includes('stream.vidbolt.xyz/v/')
   );
   ```
4. Inside `orderDownloadCandidateUrls` (lines 135–167) — add `quinaryVideoUrl?: string` and handle `selected === 'server5'`:
   ```typescript
   const s5 = (input.quinaryVideoUrl || '').trim();
   if (selected === 'server5') {
     ordered = [s5, s1, s2, s3, s4];
   } else if (selected === 'server4') {
     ordered = [s4, s1, s2, s3, s5];
   } else if (selected === 'server3') {
     ordered = [s3, s1, s2, s4, s5];
   } else if (selected === 'server2') {
     ordered = [s2, s1, s3, s4, s5];
   } else {
     ordered = [s1, s2, s3, s4, s5];
   }
   ```

---

### File 4: `src/services/smartStreamService.ts`

1. **Base Domain Helper & Collision-Safe Stream Detector (right after `isToonixStream`, around line 98):**
   ```typescript
   export function getGhostFlixBaseDomain(): string {
     try {
       if (typeof localStorage !== "undefined") {
         const saved = localStorage.getItem("maxplay_ghostflix_base_domain");
         if (saved && saved.trim()) return saved.trim().replace(/\/+$/, "");
       }
     } catch {}
     return "https://ghostflix.st";
   }

   export function isGhostFlixStream(url?: string): boolean {
     if (!url) return false;
     const lower = url.toLowerCase();
     return (
       lower.includes("ghostflix.") ||
       lower.includes("hakunaymatata.com") ||
       lower.includes("stream.vidbolt.xyz")
     );
   }
   ```
   **IMPORTANT:** In existing `isRedFlixStream` (line 68), add explicit collision guard so GhostFlix `/play?id=` URLs never misroute to RedFlix:
   ```typescript
   export function isRedFlixStream(url?: string): boolean {
     if (!url) return false;
     const lower = url.toLowerCase();
     if (lower.includes("ghostflix.") || lower.includes("hakunaymatata.com")) return false;
     return lower.includes("redflix.") || lower.includes("rousav.tech") || lower.includes("vidbolt.") || /(\/play\?id=\d+)/.test(lower);
   }
   ```
2. **In `isExtractableSource` (around line 130 & line 210):**
   - Treat `ghostflix.*`, `ghostflix.*/tv/<id>`, `ghostflix.*/movie/<id>`, `stream.vidbolt.xyz/v/`, and `proxy.vidbolt.xyz/m/` as extractable (so VidBolt tokens refresh automatically and multi-language MP4 maps are populated!).
   - Keep `hakunaymatata.com/*.mp4` inside `/api/stream-proxy` so byte-range seeking never buffers in CORS isolation.
3. **In `resolveEmbedReferer` & `normalizeRawUrl`:**
   - If `lower.includes("ghostflix.") || lower.includes("hakunaymatata.") || lower.includes("vidbolt.") || lower.includes("rousav.")`: return `"https://vidbolt.st/"`.
   - Resolve relative GhostFlix watch paths (`/play?id=...`, `/tv/...`, `/movie/...`) when `serverHint === 'server5' || isGhostFlix` against `getGhostFlixBaseDomain()`.
4. **In `extractExternalStream` (around line 1685):**
   - Set `const isGhostFlix = isGhostFlixStream(lowerUrl);`
   - Pass `&allowHevc=${isNativeAndroid ? "1" : "0"}` or `&provider=GHOSTFLIX` so backend serves Web-safe H.264/HLS on browsers and unlocks optional HEVC on Kotlin ExoPlayer!
   - Include `isGhostFlix` in the 25-minute short-TTL group (`const ttlMs = ... : (isAnimeSalt || isAnimeWorld || isRedFlix || isToonix || isGhostFlix ? 25 * 60 * 1000 : ...)`).
   - Propagate `videoSources` from `/api/extract-stream` JSON response into `CachedStreamMetadata` so `ContentDetailScreen.tsx` / `InlinePlayer.tsx` receive Callisto's Multi-Language × Quality matrix automatically!

---

### File 5: `src/services/contentService.ts`

In content & episode Firestore normalization blocks (around lines 153–196), map additive GhostFlix fields cleanly alongside `quaternary*` / `toonix*`:

```typescript
quinaryVideoUrl: data.quinaryVideoUrl || data.quinaryServerUrl || data.quinaryUrl || undefined,
quinaryServerUrl: data.quinaryServerUrl || data.quinaryVideoUrl || data.quinaryUrl || undefined,
quinaryQualityLinks: data.quinaryQualityLinks || data.quinaryServerQualityLinks || undefined,
quinaryVideoSources: data.quinaryVideoSources || data.ghostflixVideoSources || undefined,
quinaryAudioTracks: data.quinaryAudioTracks || data.ghostflixAudioTracks || undefined,
quinaryDownloadQualities: data.quinaryDownloadQualities || data.ghostflixDownloadQualities || undefined,
isGhostFlix: data.isGhostFlix || undefined,
ghostflixUrl: data.ghostflixUrl || undefined,
ghostflixBaseDomain: data.ghostflixBaseDomain || undefined,
ghostflixSubServer: data.ghostflixSubServer || undefined,
ghostflixQualityLinks: data.ghostflixQualityLinks || undefined,
ghostflixAudioTracks: data.ghostflixAudioTracks || undefined,
ghostflixDownloadQualities: data.ghostflixDownloadQualities || undefined,
ghostflixVideoSources: data.ghostflixVideoSources || undefined,
```

---

### File 6: `server.ts` (Core GhostFlix Extractor, Matrix Builder, HEVC Guard & Proxy Fixes)

#### 6.1. Global Domain State & Endpoints (around line 365 & line 4883)
```typescript
let globalGhostFlixBaseDomain = "https://ghostflix.st";

app.get(["/api/ghostflix-domain", "/ghostflix-domain"], (_req: any, res: any) => {
  res.json({ ok: true, success: true, baseDomain: globalGhostFlixBaseDomain, domain: globalGhostFlixBaseDomain });
});

app.post(["/api/ghostflix-domain", "/ghostflix-domain"], (req: any, res: any) => {
  const newDomain = req.body?.baseDomain || req.body?.domain;
  if (newDomain && typeof newDomain === "string" && newDomain.trim()) {
    let clean = newDomain.trim();
    if (!clean.startsWith("http://") && !clean.startsWith("https://")) clean = "https://" + clean;
    globalGhostFlixBaseDomain = clean.replace(/\/+$/, "");
    console.log(`[GhostFlix Config] Updated base domain to: ${globalGhostFlixBaseDomain}`);
  }
  res.json({ ok: true, success: true, baseDomain: globalGhostFlixBaseDomain, domain: globalGhostFlixBaseDomain });
});
```

#### 6.2. Collision-Safe URL Detector & HEVC Filter (place above `isRedFlixUrl` at line 3230)
```typescript
// 👻 Dedicated GhostFlix 6-Server Hybrid Extractor (Orion, Dracula, Luna, Quantum, Vega, Callisto)
function isGhostFlixUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const lower = rawUrl.toLowerCase().trim();
  return (
    lower.includes("ghostflix.") ||
    lower.includes("hakunaymatata.com") ||
    lower.includes("stream.vidbolt.xyz")
  );
}

function isGhostFlixHevcSource(src: any): boolean {
  if (!src) return false;
  if (src.hevc === true) return true;
  const u = String(src.url || "").toLowerCase();
  return u.includes("/resource/h265/");
}
```
And inside `isRedFlixUrl(rawUrl)` (line 3230), add `if (isGhostFlixUrl(rawUrl)) return false;` at the top so GhostFlix URLs NEVER enter `extractRedFlixStream()`.

#### 6.3. Dedicated `extractGhostFlixStream` with Rate-Limit-Safe Server Failover & Callisto Matrix
Place right after `extractToonixStream` (~line 3599):

```typescript
interface GhostFlixExtractResult {
  success: boolean;
  streamUrl: string;
  subServer: string;
  kind: 'hls' | 'mp4';
  isDirectMp4: boolean;
  qualityLinks: Record<string, string>;
  videoSources: Record<string, Record<string, string>>;
  audioTracks: string[];
  downloadQualities: Array<{ id: string; label: string; language?: string; sizeMb: number; sizeBytes: number; url: string; format: string; hevc?: boolean }>;
  error?: string;
}

async function extractGhostFlixStream(
  rawUrl: string,
  serverOrigin: string,
  allowHevc: boolean = false,
  requestedDuration: number = 0
): Promise<GhostFlixExtractResult> {
  let targetUrl = rawUrl.trim();
  const base = (globalGhostFlixBaseDomain || "https://ghostflix.st").replace(/\/+$/, "");
  if (targetUrl.startsWith("/")) {
    targetUrl = `${base}${targetUrl}`;
  }

  // Normalize /tv/<id> or /movie/<id> detail links -> /play?id=<id>&type=<type>
  try {
    const u = new URL(targetUrl);
    if (u.hostname.includes("ghostflix")) {
      const tvMatch = u.pathname.match(/^\/tv\/(\d+)/);
      const movieMatch = u.pathname.match(/^\/movie\/(\d+)/);
      if (tvMatch) targetUrl = `${u.origin}/play?id=${tvMatch[1]}&type=tv${u.search ? "&" + u.search.slice(1) : ""}`;
      else if (movieMatch) targetUrl = `${u.origin}/play?id=${movieMatch[1]}&type=movie${u.search ? "&" + u.search.slice(1) : ""}`;
    }
  } catch {}

  const refParam = `&referer=${encodeURIComponent("https://vidbolt.st/")}`;

  // Direct stream URL shortcut
  if (targetUrl.includes("img.rousav.tech/media/") || targetUrl.includes("proxy.vidbolt.xyz/m/") || targetUrl.includes("stream.vidbolt.xyz/v/")) {
    const proxied = `${serverOrigin}/proxy/m3u8?url=${encodeURIComponent(targetUrl)}${refParam}`;
    return {
      success: true,
      streamUrl: proxied,
      subServer: "direct_hls",
      kind: "hls",
      isDirectMp4: false,
      qualityLinks: { "1080p": proxied, "720p": proxied, "480p": proxied },
      videoSources: {},
      audioTracks: ["English", "Hindi"],
      downloadQualities: []
    };
  }

  if (targetUrl.includes("hakunaymatata.com")) {
    const proxiedMp4 = `${serverOrigin}/api/stream-proxy?url=${encodeURIComponent(targetUrl)}${refParam}`;
    return {
      success: true,
      streamUrl: proxiedMp4,
      subServer: "callisto",
      kind: "mp4",
      isDirectMp4: true,
      qualityLinks: { "1080p": proxiedMp4 },
      videoSources: { Default: { "1080p": proxiedMp4 } },
      audioTracks: ["Default"],
      downloadQualities: [{ id: "1080p", label: "1080p MP4", sizeMb: 0, sizeBytes: 0, url: proxiedMp4, format: "mp4" }]
    };
  }

  // Extract TMDB ID, type (tv/movie), season, episode
  let tmdbId = "";
  let mediaType: "tv" | "movie" = "tv";
  let season = "1";
  let episode = "1";
  try {
    const u = new URL(targetUrl);
    tmdbId = u.searchParams.get("id") || (u.pathname.match(/\/(?:tv|movie)\/(\d+)/) || [])[1] || "";
    mediaType = (u.searchParams.get("type") || (u.pathname.includes("/movie/") ? "movie" : "tv")) as "tv" | "movie";
    season = u.searchParams.get("season") || u.searchParams.get("s") || "1";
    episode = u.searchParams.get("episode") || u.searchParams.get("e") || "1";
  } catch {}

  if (!tmdbId) {
    return { success: false, streamUrl: "", subServer: "", kind: "hls", isDirectMp4: false, qualityLinks: {}, videoSources: {}, audioTracks: [], downloadQualities: [], error: "Unable to parse TMDB ID from GhostFlix URL" };
  }

  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json",
    "Referer": `https://vidbolt.st/${mediaType === "tv" ? `tv/${tmdbId}/${season}/${episode}` : `movie/${tmdbId}`}?theme=E50914&autoPlay=true`,
    "Origin": "https://vidbolt.st"
  };

  // CRITICAL: Query sequentially with gentle spacing and stop immediately on 429 or top Multi-Audio HLS!
  // Order: Dracula/Orion (Multi-Audio H.264 HLS) -> Default -> Callisto (Grouped Multi-Lang MP4s) -> Luna -> Quantum -> Vega
  const serverQueue = ["dracula", "orion", "callisto", "luna", "quantum", "vega"];
  let bestHlsSource: { server: string; url: string; subtitles?: any[] } | null = null;
  let callistoSources: any[] = [];

  for (let i = 0; i < serverQueue.length; i++) {
    const srv = serverQueue[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 450));
    const qs = new URLSearchParams({ type: mediaType, id: tmdbId, hevc: allowHevc ? "1" : "0", only: srv });
    if (mediaType === "tv") {
      qs.set("season", season);
      qs.set("episode", episode);
    }

    try {
      const resp = await fetch(`https://vidbolt.st/api/resolve?${qs.toString()}`, { headers, signal: AbortSignal.timeout(9000) });
      if (resp.status === 429) {
        console.warn(`[GhostFlix] VidBolt 429 rate-limit at server '${srv}', halting further burst.`);
        break;
      }
      if (!resp.ok) continue;
      const data = await resp.json().catch(() => null);
      const sources: any[] = data?.stream?.sources || [];
      if (sources.length === 0) continue;

      if (srv === "callisto" || sources[0].kind === "mp4") {
        callistoSources = sources;
      } else {
        const hlsCandidate = sources.find((s) => s.kind === "hls" || String(s.url).includes(".m3u8") || String(s.url).includes("/m/") || String(s.url).includes("/v/"));
        if (hlsCandidate && !bestHlsSource) {
          bestHlsSource = { server: srv, url: hlsCandidate.url, subtitles: data?.stream?.subtitles };
          // If Dracula or Orion succeeded, also pull Callisto once for multi-lang MP4 downloads & stop!
          if ((srv === "dracula" || srv === "orion") && callistoSources.length === 0) {
            await new Promise((r) => setTimeout(r, 450));
            const cQs = new URLSearchParams({ type: mediaType, id: tmdbId, hevc: allowHevc ? "1" : "0", only: "callisto" });
            if (mediaType === "tv") { cQs.set("season", season); cQs.set("episode", episode); }
            const cResp = await fetch(`https://vidbolt.st/api/resolve?${cQs.toString()}`, { headers, signal: AbortSignal.timeout(8000) }).catch(() => null);
            if (cResp?.ok) {
              const cJson = await cResp.json().catch(() => null);
              if (Array.isArray(cJson?.stream?.sources)) callistoSources = cJson.stream.sources;
            }
          }
          break;
        }
      }
    } catch {}
  }

  // Build Callisto Multi-Language x Multi-Quality videoSources Matrix (HEVC-safe)
  const videoSources: Record<string, Record<string, string>> = {};
  const audioSet = new Set<string>();
  const dlQualities: GhostFlixExtractResult["downloadQualities"] = [];
  const safeCallisto = callistoSources.filter((s) => allowHevc || !isGhostFlixHevcSource(s));
  const usableCallisto = safeCallisto.length > 0 ? safeCallisto : callistoSources;

  for (const s of usableCallisto) {
    if (!s?.url) continue;
    const lang = String(s.language || "English").trim();
    const qual = String(s.quality || "1080p").trim();
    const proxiedMp4 = `${serverOrigin}/api/stream-proxy?url=${encodeURIComponent(s.url)}${refParam}`;
    audioSet.add(lang);
    if (!videoSources[lang]) videoSources[lang] = {};
    if (!videoSources[lang][qual]) {
      videoSources[lang][qual] = proxiedMp4;
      dlQualities.push({
        id: `${lang}-${qual}`,
        label: `${qual} · ${lang}${isGhostFlixHevcSource(s) ? " (HEVC)" : ""}`,
        language: lang,
        sizeMb: 0,
        sizeBytes: 0,
        url: proxiedMp4,
        format: "mp4",
        hevc: isGhostFlixHevcSource(s)
      });
    }
  }

  // Situation A: Multi-Audio HLS (Dracula / Orion / Luna / Quantum / Vega) is available -> Priority 1
  if (bestHlsSource) {
    const proxiedMaster = `${serverOrigin}/proxy/m3u8?url=${encodeURIComponent(bestHlsSource.url)}${refParam}`;
    const qLinks: Record<string, string> = {};
    try {
      const mResp = await fetch(bestHlsSource.url, {
        headers: { "User-Agent": headers["User-Agent"], "Referer": "https://vidbolt.st/", "Origin": "https://vidbolt.st" },
        signal: AbortSignal.timeout(6000)
      });
      if (mResp.ok) {
        const txt = await mResp.text();
        const lines = txt.split("\n");
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i].trim();
          if (line.startsWith("#EXT-X-STREAM-INF:")) {
            const hMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
            const h = hMatch ? parseInt(hMatch[1], 10) : 720;
            const q = h >= 1080 ? "1080p" : h >= 720 ? "720p" : h >= 480 ? "480p" : "360p";
            for (let j = i + 1; j < lines.length; j++) {
              const nl = lines[j].trim();
              if (nl && !nl.startsWith("#")) {
                const abs = nl.startsWith("http") ? nl : new URL(nl, bestHlsSource.url).href;
                qLinks[q] = `${serverOrigin}/proxy/m3u8?url=${encodeURIComponent(abs)}${refParam}`;
                break;
              }
            }
          } else if (line.startsWith("#EXT-X-MEDIA:TYPE=AUDIO")) {
            const nm = line.match(/NAME="([^"]+)"/i)?.[1] || line.match(/LANGUAGE="([^"]+)"/i)?.[1];
            if (nm) audioSet.add(nm);
          }
        }
      }
    } catch {}
    if (Object.keys(qLinks).length === 0) {
      qLinks["1080p"] = proxiedMaster;
      qLinks["720p"] = proxiedMaster;
    }
    return {
      success: true,
      streamUrl: proxiedMaster,
      subServer: bestHlsSource.server,
      kind: "hls",
      isDirectMp4: false,
      qualityLinks: qLinks,
      videoSources,
      audioTracks: Array.from(audioSet).length > 0 ? Array.from(audioSet) : ["English", "Hindi"],
      downloadQualities: dlQualities
    };
  }

  // Situation B: Pure Callisto Direct MP4 Matrix (e.g., Solo Leveling TV 127532)
  if (usableCallisto.length > 0) {
    const preferredOrder = ["English", "Hindi", "Japanese", "Tamil", "Telugu"];
    const firstLang = preferredOrder.find((l) => videoSources[l]) || Object.keys(videoSources)[0];
    const langQuals = videoSources[firstLang] || {};
    const primaryUrl = langQuals["1080p"] || langQuals["720p"] || langQuals["480p"] || Object.values(langQuals)[0];
    return {
      success: true,
      streamUrl: primaryUrl,
      subServer: "callisto",
      kind: "mp4",
      isDirectMp4: true,
      qualityLinks: langQuals,
      videoSources,
      audioTracks: Array.from(audioSet),
      downloadQualities: dlQualities
    };
  }

  return { success: false, streamUrl: "", subServer: "", kind: "hls", isDirectMp4: false, qualityLinks: {}, videoSources: {}, audioTracks: [], downloadQualities: [], error: "No playable GhostFlix streams unlocked" };
}
```

#### 6.4. Hook Fast Path in `handleExtractStream` (around line 3829, **BEFORE** `if (isRedFlixUrl(trimmedUrl))`)
```typescript
      // ====================================================================
      // 👻 DEDICATED GHOSTFLIX 6-SERVER + MP4 MATRIX FAST PATH (Server 5)
      // ====================================================================
      if (isGhostFlixUrl(trimmedUrl) || String(req.body?.provider || req.query?.provider || "").toUpperCase() === "GHOSTFLIX") {
        const allowHevc = req.body?.allowHevc === true || req.query?.allowHevc === "1";
        const host = req.get("host") || "localhost:3000";
        const reqOrigin = String(req.headers.origin || "");
        const isExternalCrossOrigin = Boolean(reqOrigin && !reqOrigin.includes(host) && host.includes("hf.space"));
        const serverOrigin = isExternalCrossOrigin ? `https://${host}` : "";

        const gfResult = await extractGhostFlixStream(trimmedUrl, serverOrigin, allowHevc, requestedDuration);
        if (gfResult.success && gfResult.streamUrl) {
          const ttlMs = 25 * 60 * 1000;
          const expiresAt = now + ttlMs;
          const qualList = Object.keys(gfResult.qualityLinks);
          streamExtractionCache.set(cacheKey, {
            m3u8Url: gfResult.streamUrl,
            rawM3u8Url: trimmedUrl,
            rawQualityLinks: gfResult.qualityLinks,
            expiresAt,
            cachedAt: now,
            qualities: qualList,
            qualityLinks: gfResult.qualityLinks,
            videoSources: gfResult.videoSources,
            downloadQualities: gfResult.downloadQualities,
            audioTracks: gfResult.audioTracks,
            isGhostFlix: true,
            isDirectVideo: gfResult.isDirectMp4,
            format: gfResult.kind === "mp4" ? "mp4" : "m3u8"
          } as any);

          res.status(200).json({
            ok: true,
            success: true,
            url: gfResult.streamUrl,
            streamUrl: gfResult.streamUrl,
            m3u8Url: gfResult.streamUrl,
            rawUrl: trimmedUrl,
            isGhostFlix: true,
            subServer: gfResult.subServer,
            isDirectVideo: gfResult.isDirectMp4,
            isHls: !gfResult.isDirectMp4,
            format: gfResult.kind === "mp4" ? "mp4" : "m3u8",
            qualities: qualList,
            qualityLinks: gfResult.qualityLinks,
            videoSources: gfResult.videoSources,
            downloadQualities: gfResult.downloadQualities,
            audioTracks: gfResult.audioTracks,
            provider: "GHOSTFLIX",
            cached: false,
            expiresAt,
            remainingSeconds: Math.round(ttlMs / 1000)
          });
          return;
        }
        res.status(200).json({ ok: false, success: false, error: gfResult.error || "GhostFlix extraction failed", provider: "GHOSTFLIX" });
        return;
      }
```

#### 6.5. Critical Proxy Upgrades in `/proxy/m3u8` (line 5213 & 5246) and `/proxy/ts` (line 5453)
1. **In `handleProxyM3u8` (around line 5213):** add `h.includes("ghostflix")` & `h.includes("hakunaymatata")` -> `referer = "https://vidbolt.st/";`.
2. **In `handleProxyM3u8` (line 5246):** Pass WebVTT subtitle files cleanly instead of throwing `502`:
   ```typescript
   if (text.trimStart().startsWith("WEBVTT") || targetUrl.toLowerCase().includes(".vtt")) {
     res.setHeader("Access-Control-Allow-Origin", "*");
     res.setHeader("Content-Type", "text/vtt; charset=utf-8");
     return res.status(200).send(text);
   }
   ```
3. **In `handleProxyTs` (line 5453):** Prevent disguised Vega `proxy.vidbolt.xyz/s/*.mp4` TS chunks from being served as `video/mp4`:
   ```typescript
   const isDisguisedVidboltSeg = targetUrl.includes("proxy.vidbolt.xyz/s/");
   if (!isDisguisedVidboltSeg && (targetUrl.includes("workers.dev/a/") || targetUrl.includes("media.toonix.bond/d?") || targetUrl.includes("workers.dev/hx") || targetUrl.includes(".mp4")) && upstream.body) {
     const isMp4 = targetUrl.includes("/hx") || targetUrl.includes(".mp4");
     res.setHeader("Content-Type", isMp4 ? "video/mp4" : "video/mp2t");
     // ... pipe Node stream
   }
   if (isDisguisedVidboltSeg && upstream.body) {
     res.setHeader("Content-Type", "video/mp2t");
     const { Readable } = await import("stream");
     const nodeStream = Readable.fromWeb(upstream.body as any);
     req.on("close", () => { try { nodeStream.destroy(); } catch {} });
     return nodeStream.pipe(res);
   }
   ```

---

### File 7: Player, Selector & Downloader Wiring (`server4` → `server5`)

Update every `'server1' | 'server2' | 'server3' | 'server4'` union cleanly to `'server1' | 'server2' | 'server3' | 'server4' | 'server5'` in:
1. **`src/components/content/SoloLevelingSelectorModal.tsx`** (line 36–38 & 282):
   Add Server 5 option card in rose/violet emerald gradient:
   ```typescript
   {
     id: 'server5' as const,
     name: 'Server 5 (GhostFlix Hybrid)',
     icon: 'globe',
     badge: '👻 6-Engine',
     description: 'Dracula/Orion Multi-Audio HLS & Callisto Multi-Language MP4',
     pill: '05',
   }
   ```
2. **`src/components/player/InlinePlayer.tsx`** (lines 157, 163, 204):
   Extend props union to include `'server5'`. Because `ContentDetailScreen.tsx` passes `quinaryVideoSources` as `videoSources` when `effectiveServer === 'server5'`, **`InlinePlayer` natively renders the Language × Quality selector for Callisto Direct MP4s with zero extra player UI rewrite!**
3. **`src/screens/content/ContentDetailScreen.tsx`** (lines 720–2905):
   - Extract `quinaryServerUrl`, `cleanS5QualityLinks`, `quinaryVideoSources`, `isGhostFlixUpload`.
   - Set `hasValidS5` & push `'server5'` into `availableServers`.
   - Populate `playerVideoSources = quinaryVideoSources` when `effectiveServer === 'server5'` AND trigger `SmartStreamService.extractExternalStream` cleanly for `server5` (`quinaryVideoUrl`).
   - Add `'server5'` as the 5th step in `handleAutomaticServerFallback`.
4. **`src/components/downloads/DownloadSelectionModal.tsx` & `src/services/DownloadManager.ts`:**
   - Extend server union to `'server5'`, deserialize `ghostflixDownloadQualities` / `quinaryVideoSources` / `quinaryVideoUrl`, and wire `server5Meta` cleanly matching `server4Meta`.

---

### File 8: `public/admin.html` (GhostFlix Mode Toggle, Domain Box, & Box 5 Bulk Input)

Mirror Toonix's exact UI section cleanly right below `#toonix-mode-box` (line ~2075) and `#bulk-box-toonix-wrapper` (line ~2445):

1. **Mode Toggle Card (`#ghostflix-mode-box`):**
   - Checkbox `#ghostflix-mode-toggle` calling `toggleGhostFlixMode(this.checked)` (`localStorage` key: `'maxplay_ghostflix_mode'`).
   - Badge `#ghostflix-mode-badge` (`OFF` / `ACTIVE` in rose `#f43f5e`).
2. **Dynamic Domain Box (`#ghostflix-base-domain-box`):**
   - Input `#admin-ghostflix-base-domain` defaulting to `https://ghostflix.st`, saved to `localStorage('maxplay_ghostflix_base_domain')` and synced via `POST /api/ghostflix-domain`.
3. **Single Movie Container (`#movie-ghostflix-container`):**
   - Input `#movie-ghostflix-url` + Verify button (`verifyGhostFlixMovieMasterStream()` -> hits `/api/extract-stream?url=...&provider=GHOSTFLIX`) storing `rawDoc.quinaryVideoUrl`, `rawDoc.ghostflixUrl`, `rawDoc.quinaryVideoSources`, `rawDoc.ghostflixQualityLinks`, `rawDoc.ghostflixAudioTracks`, `rawDoc.isGhostFlix = true`.
4. **Episode Bulk Box 5 (`#bulk-box-ghostflix-wrapper` & `#bulk-ghostflix-links-input`):**
   - Bulk-parses GhostFlix URLs across season episodes (`ep.quinaryVideoUrl`, `ep.ghostflixUrl`, `ep.isGhostFlix = true`) AND auto-falls back to primary `ep.videoUrl` ONLY when Servers 1–4 are all empty (`!saltUrl && !worldUrl && !redflixUrl && !toonixUrl && window.isGhostFlixMode`).

---

### File 9: Native Android Kotlin (`CorsFreeWebViewClient.kt`, `InbuiltStreamScraper.kt`, `MaxPlayNativeBridge.kt`)

1. **`CorsFreeWebViewClient.kt`:**
   - Extend VidBolt/Rousav referer checks (~line 615 & 656 & 707) to include `host.contains("ghostflix")` and `host.contains("hakunaymatata.com")`:
     ```kotlin
     } else if (host.contains("rousav.tech") || host.contains("vidbolt.xyz") || host.contains("vidbolt.st") || host.contains("redflix") || host.contains("ghostflix") || host.contains("hakunaymatata")) {
         hostRefererMap[host] = "https://vidbolt.st/"
         hostRefererMap["vidbolt.st"] = "https://vidbolt.st/"
     ```
   - Ensure `proxy.vidbolt.xyz/s/*.mp4` segments are treated as `isVidBoltOrRousavSeg` MPEG-TS (never forced to `video/mp4`) while `hakunaymatata.com` preserves HTTP 206 Byte-Range streaming.
2. **`InbuiltStreamScraper.kt`:**
   - Add `GHOSTFLIX` to `enum class ProviderType` (~line 73).
   - Detect `host.contains("ghostflix") || host.contains("hakunaymatata") || host.contains("stream.vidbolt.xyz")` BEFORE generic RedFlix check (~line 548) -> returns `ProviderType.GHOSTFLIX`.
   - Add **`scrapeGhostFlixPipeline(sourceUrl: String, allowHevc: Boolean = true)`**:
     - Parses `id`, `type`, `season`, `episode` (normalizing `/tv/<id>` & `/movie/<id>`).
     - Queries `https://vidbolt.st/api/resolve` sequentially across `dracula`, `orion`, `callisto`, `luna`, `quantum`, `vega` with `Referer: https://vidbolt.st/` & `429` stop guard.
     - Builds both `qualityLinks` and `videoSources` (`JSONObject` language -> quality map) + returns `provider = "GHOSTFLIX"`, `isDirectMp4`.
3. **`MaxPlayNativeBridge.kt`:**
   - Map `stage1.optString("provider") == "GHOSTFLIX"` cleanly to `"KOTLIN_GHOSTFLIX_HLS"` or `"KOTLIN_GHOSTFLIX_MP4"` without altering `"KOTLIN_TOONIX_*"` or `"KOTLIN_REDFLIX_*"`.

---

## 4. Real-World GhostFlix Verification Matrix for `MaxPlay` Testing

After implementing all edits above in `MaxPlay` (`npm run build`), verify extraction & playback against these 6 proven titles:

| # | Title | Input GhostFlix URL | Expected Sub-Server | Expected Output Container & Behavior |
| :-: | --- | --- | :---: | --- |
| **1** | **The Rings of Power S1E1** | `https://ghostflix.st/play?id=84773&type=tv` | `dracula` + `callisto` | Dracula 1080p Multi-Audio HLS (`Hindi`, `English`, `Tamil`, `Telugu`, `Kannada`, `Malayalam`) + `videoSources` MP4 map; Web skips Callisto HEVC black-screen trap |
| **2** | **Dune: Part Two** | `https://ghostflix.st/play?id=693134&type=movie` | `orion` | `img.rousav.tech` 1080p HLS with `1. English` + `2. Hindi` + `English [CC]` WebVTT subtitles |
| **3** | **Solo Leveling S1E1** | `https://ghostflix.st/play?id=127532&type=tv` | `callisto` | Direct `H.264` 1080p English MP4 (`hakunaymatata.com`) prioritized over HEVC + full language `videoSources` |
| **4** | **Interstellar (Detail Path)** | `https://ghostflix.st/movie/157336` | `orion` | Auto-normalized `/play?id=157336&type=movie` → `1080p` Multi-Audio HLS (`English` + `Hindi`) |
| **5** | **Stranger Things S1E1** | `https://ghostflix.st/play?id=66732&type=tv` | `orion` | `1080p` HLS stream with clean proxy manifest rewriting |
| **6** | **Breaking Bad S1E1** | `https://ghostflix.st/play?id=1396&type=tv` | `orion` / `dracula` | Full adaptive HLS + multi-language Callisto fallback |

---

## 5. Final AI Acceptance Checklist

- [ ] **Zero Regressions on Servers 1–4:** AnimeSalt (`server1`), AnimeWorld (`server2`), RedFlix (`server3`), and Toonix (`server4`) still resolve and play identically.
- [ ] **RedFlix vs. GhostFlix Isolation:** `redflix.st/play?id=...` hits `extractRedFlixStream()`; `ghostflix.st/play?id=...` hits `extractGhostFlixStream()`.
- [ ] **HEVC Black-Screen Protection:** Web players receive `H.264` MP4 or `H.264` HLS (`allowHevc = false`), never `0x0` audio-only H.265.
- [ ] **Multi-Language MP4 Support:** Callisto multi-language MP4s populate `quinaryVideoSources` (`Record<lang, Record<quality, url>>`) so `InlinePlayer.tsx` & `DownloadSelectionModal.tsx` expose Language & Quality pickers automatically.
- [ ] **Disguised Segment & VTT Proxy Fixes:** `/proxy/m3u8` passes `WEBVTT` cleanly and `/proxy/ts` pipes `proxy.vidbolt.xyz/s/*.mp4` as `video/mp2t`.
- [ ] **Admin UI & Android Parity:** `public/admin.html` (`ghostflix-mode-toggle`, `Box 5`) and `android-kotlin/` (`ProviderType.GHOSTFLIX`, `CorsFreeWebViewClient`) compile cleanly.
