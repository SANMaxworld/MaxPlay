# 🎬 MaxPlay Engine – Toonix Production Integration Blueprint & Master Specification

> **Target Repository:** `https://github.com/SANMaxworld/MaxPlay`  
> **Source Laboratory Verification:** Confirmed working at `https://github.com/SANMaxworld/toonixbond.git`  
> **Existing Engine 1:** ⚡ **AnimeSalt** (Multi-Audio HD) &mdash; **STRICTLY UNTOUCHED & 100% PRESERVED**  
> **Existing Engine 2:** 🌍 **AnimeWorld** (Multi-Audio HD) &mdash; **STRICTLY UNTOUCHED & 100% PRESERVED**  
> **Existing Engine 3:** 🔴 **RedFlix** (16 Audio Tracks HD) &mdash; **STRICTLY UNTOUCHED & 100% PRESERVED**  
> **New Engine 4:** 🧪 **Toonix** (Triple-Engine Universal Hybrid) &mdash; `https://toonix.bond` (SSR HLS + Edge Worker HLS + FastCore Direct MP4)  
> **Emergency Provider:** 🛡️ **Server 1** (Backup Mirror)  

---

## ⚠️ STRICT SAFETY DIRECTIVE: DO NOT TOUCH ANIMESALT, ANIMEWORLD, OR REDFLIX

> [!CAUTION]
> **CRITICAL ARCHITECTURAL RULE FOR AI EXECUTING THIS BLUEPRINT:**
> The existing **AnimeSalt**, **AnimeWorld**, and **RedFlix** engines are in **100% operational condition in production**.
> Under **NO circumstances** should any existing AnimeSalt, AnimeWorld, or RedFlix variable, function, class, style, cache key, regex, toggle, or Kotlin handler be deleted, renamed, or modified.
> 
> **Toonix is to be added as an independent, additive, non-breaking parallel module.**
> 
> All engines must operate side-by-side cleanly:
> - **AnimeSalt Mode:** Functions independently in pure AnimeSalt mode.
> - **AnimeWorld Mode:** Functions independently in pure AnimeWorld mode.
> - **RedFlix Mode:** Functions independently in pure RedFlix mode.
> - **Toonix Mode:** Functions independently in pure Toonix mode.
> - **Multi-Engine Mode (Any combination ON):** Admin presents discrete bulk input boxes, and the player orchestrates automatic fallback hierarchy:
>   $$\text{AnimeSalt} \longrightarrow \text{AnimeWorld} \longrightarrow \text{RedFlix} \longrightarrow \text{Toonix} \longrightarrow \text{Server 1}$$

---

## 📋 What to USE vs. What to IGNORE from `toonixbond`

The AI implementing this specification in `MaxPlay` must strictly extract only the production-relevant logic from `toonixbond` and discard standalone testing harness code:

| Component in `toonixbond` | Action for MaxPlay | Implementation Location in MaxPlay |
| :--- | :---: | :--- |
| **Next.js SSR Stream Derivation** (`/api/stream/s/<id>`) | ✅ **USE** | `server.ts` (`extractToonixStream`), `smartStreamService.ts`, & `InbuiltStreamScraper.kt` |
| **Cloudflare Edge Worker HLS Parser** (`workers.dev/ep/<id>?t=...`) | ✅ **USE** | `server.ts` (`extractToonixStream`), `smartStreamService.ts`, & `InbuiltStreamScraper.kt` |
| **Cloudflare FastCore Worker Direct MP4** (`workers.dev/hx?d=<base64>`) | ✅ **USE** | `server.ts`, `smartStreamService.ts`, & `InbuiltStreamScraper.kt` |
| **High-Speed Node Stream Pipeline** (`Readable.fromWeb(body).pipe(res)`) | ✅ **USE** | `server.ts` (`/proxy/segment` & `/proxy/m3u8`) to eliminate chunk buffering stalls |
| **Toonix Upstream Referer & Origin Injection** (`https://toonix.bond/`) | ✅ **USE** | `server.ts` (`/proxy/m3u8`), `smartStreamService.ts`, & `CorsFreeWebViewClient.kt` |
| **Priority Scoring & Filtering** (`SSR HLS 100 > Edge HLS 80 > MP4 48 > Variants 20`) | ✅ **USE** | `server.ts`, `smartStreamService.ts`, & `public/admin.html` |
| **Kotlin Native Helper** (`src/client/KotlinClientExample.kt`) | ✅ **USE** | `android-kotlin/` (`CorsFreeWebViewClient.kt` & `InbuiltStreamScraper.kt`) |
| **Playwright Browser Controller** (`browser/controller.js`) | ❌ **IGNORE** | Not needed in MaxPlay (MaxPlay uses lightweight HTTP extraction & WebViews) |
| **Standalone Web Diagnostics Dashboard** (`public/index.html`) | ❌ **IGNORE** | MaxPlay has its own React/Tailwind player and `admin.html` portal |
| **SSE Event Stream & Traffic Logger** (`server/api.js`) | ❌ **IGNORE** | Redundant in production OTT app |

---

## 1. Architectural System Flow

```mermaid
flowchart TD
    subgraph AdminPortal ["MaxPlay Admin Portal (public/admin.html)"]
        T1["⚡ AnimeSalt Mode Toggle"]
        T2["🌍 AnimeWorld Mode Toggle"]
        T3["🔴 RedFlix Mode Toggle"]
        T4["🧪 Toonix Mode Toggle"]
        
        D1["AnimeSalt Base Domain\n(animesalt.cx)"]
        D2["AnimeWorld Base Domain\n(watchanimeworld.one)"]
        D3["RedFlix Base Domain\n(redflix.st)"]
        D4["Toonix Base Domain\n(toonix.bond)"]
        
        B1["Bulk Input: Box 1 (AnimeSalt)"]
        B2["Bulk Input: Box 2 (AnimeWorld)"]
        B3["Bulk Input: Box 3 (RedFlix)"]
        B4["Bulk Input: Box 4 (Toonix)"]
        
        Apply["Apply to Season Episodes"]
        T1 & T2 & T3 & T4 --> B1 & B2 & B3 & B4 --> Apply
    end

    subgraph DataSchema ["Firestore & Local Episode Schema"]
        Doc["Episode Document"]
        Doc -->|"videoUrl / animeSaltUrl"| S1["AnimeSalt Master Stream (isAnimeSalt: true)"]
        Doc -->|"secondaryVideoUrl / animeWorldUrl"| S2["AnimeWorld Master Stream (isAnimeWorld: true)"]
        Doc -->|"tertiaryVideoUrl / redflixUrl"| S3["RedFlix Master Stream (isRedFlix: true)"]
        Doc -->|"quaternaryVideoUrl / toonixUrl"| S4["Toonix Master Stream (isToonix: true)"]
        Doc -->|"emergencyMirrorUrl"| S5["Server 1 Emergency Mirror"]
    end

    subgraph BackendProxy ["MaxPlay Server & Proxy (server.ts)"]
        ProxyM3u8["GET /proxy/m3u8\n(Injects Referer: https://toonix.bond/)"]
        ProxySeg["GET /proxy/segment\n(Node.js Stream Pipe for workers.dev/a/ & media.toonix.bond)"]
        ExtAPI["POST /api/extract\n(Provider: TOONIX)"]
        DomainAPI["GET & POST /api/toonix-domain\n(Dynamic Base Domain Config)"]
    end

    subgraph ClientPlayer ["MaxPlay React Player Engine"]
        Modal["Server Selector Modal"]
        Modal -->|"Server 1"| S1
        Modal -->|"Server 2"| S2
        Modal -->|"Server 3"| S3
        Modal -->|"Server 4 (Toonix)"| S4
        
        PlayerEngine["Universal Hybrid Player Engine"]
        PlayerEngine -->|"HLS Stream (/api/stream/s/ or /ep/)"| HlsPlayer["Hls.js ABR Player"]
        PlayerEngine -->|"Progressive MP4 (/hx?d=)"| NativePlayer["HTML5 Native Range Player"]
        
        HlsPlayer -->|"On Fail S1"| S2
        S2 -->|"On Fail S2"| S3
        S3 -->|"On Fail S3"| S4
        S4 -->|"On Fail S4"| S5
    end

    subgraph AndroidLayer ["Native Android (Kotlin / ExoPlayer)"]
        Client["CorsFreeWebViewClient.kt"]
        Client -->|"Host: toonix.bond & workers.dev"| RefInj["Inject Referer: https://toonix.bond/"]
        Client -->|"workers.dev/a/ chunks"| StreamPipe["Direct MPEG-TS Byte Pipe"]
        Scraper["InbuiltStreamScraper.kt"]
        Scraper -->|"ProviderType.TOONIX"| ToonixParser["Triple-Engine Parser (SSR, Edge, FastCore)"]
    end

    Apply --> Doc
    Doc --> ClientPlayer
    ClientPlayer --> BackendProxy
    ClientPlayer <--> AndroidLayer
```

---

## 2. Toonix Reverse-Engineered Stream Mechanics

From comprehensive analysis across 10 distinct titles in `toonixbond`:

| Streaming Tier | Trigger / URL Pattern | Media Container | Sample Working Title | Required Upstream Headers |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1 (Native Next.js SSR HLS)** | `https://toonix.bond/api/stream/s/<id>?t=<token>` | Adaptive Muxed HLS (`.m3u8`) | *Death Note Relight 2*, *Re:ZERO 1x1*, *Doraemon Galaxy Express* | `Referer: https://toonix.bond/`, `Origin: https://toonix.bond` |
| **Tier 2 (Cloudflare Edge Worker HLS)** | `https://*.workers.dev/ep/<epId>?t=<token>` | Edge Worker HLS (`#EXTM3U` with `/a/<id>` chunks) | *Beyblade 1x1*, *Oggy and the Cockroaches 1x1*, *Pokemon 1x1* | `Referer: https://toonix.bond/`, `Origin: https://toonix.bond` |
| **Tier 3 (Cloudflare FastCore Worker MP4)** | `https://*.workers.dev/hx?d=<base64>` | Progressive `video/mp4` with HTTP 206 Partial Range | *Shin Chan 1x2*, *Ben 10 1x1*, *Spider-Man 1x1*, *KonoSuba 1x1* | `Referer: https://toonix.bond/`, `Origin: https://toonix.bond`, Range header |

### Key Discovery: Fast Stream Pipelining for Edge Worker Segments
- **Problem:** Cloudflare worker segments (`workers.dev/a/<id>`) are 10–15 MB encrypted/disguised chunks. When buffered completely in Node memory using `await response.arrayBuffer()`, client players throw `fragLoadingTimeOut` after 10s.
- **Solution in MaxPlay:** Pipe `response.body` directly using Node.js stream pipeline:
  ```typescript
  if ((targetUrl.includes('workers.dev/a/') || targetUrl.includes('media.toonix.bond/d?') || targetHost.includes('workers.dev') || targetHost.includes('toonix.bond')) && response.body) {
      res.setHeader('Content-Type', 'video/mp2t');
      return Readable.fromWeb(response.body).pipe(res);
  }
  ```

---

## 3. Step-by-Step Code Modifications for MaxPlay

### File 1: `src/types/index.ts`
Add additive Toonix properties to both `Content` and `Episode` interfaces:

```typescript
// 🧪 NEW: Toonix Production Properties (Additive & Non-Breaking)
isToonix?: boolean;
toonixUrl?: string;
toonixBaseDomain?: string;
toonixTier?: 'SSR_HLS' | 'WORKER_HLS' | 'DIRECT_MP4';
toonixQualityLinks?: Record<string, string>;
toonixAudioTracks?: string[];
toonixDownloadQualities?: any[];
quaternaryVideoUrl?: string;
quaternaryServerUrl?: string;
quaternaryQualityLinks?: Record<string, string>;
```

---

### File 2: `src/services/smartStreamService.ts`

#### 2.1. Dynamic Base Domain & Stream Detection Helpers (Around line 65)
```typescript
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
```

#### 2.2. Referer Resolution Mapping (Inside `resolveEmbedReferer`, around line 655)
```typescript
if (
  lower.includes("toonix.") ||
  lower.includes("workers.dev") ||
  lower.includes("media.toonix.bond") ||
  lower.includes("hlsfast")
) {
  return "https://toonix.bond/";
}
```

#### 2.3. Native Scraper Provider Detection (Inside `extractExternalStream`, around line 1625)
```typescript
const isToonix =
  lowerUrl.includes("toonix.") ||
  lowerUrl.includes("workers.dev/ep/") ||
  lowerUrl.includes("workers.dev/hx") ||
  lowerUrl.includes("media.toonix.bond") ||
  /(\/watch\/|\/show\/)/.test(lowerUrl);

// Update TTL definition to include isToonix:
const ttlMs = isStreamtape
  ? 30 * 60 * 1000
  : (isAnimeSalt || isAnimeWorld || isRedFlix || isToonix ? 25 * 60 * 1000 : 170 * 60 * 1000);
```

---

### File 3: `src/services/contentService.ts`
Ensure Firestore document deserializers map Toonix properties cleanly:

```typescript
// Inside episode/content mapping blocks:
isToonix: data.isToonix || undefined,
toonixUrl: data.toonixUrl || undefined,
toonixBaseDomain: data.toonixBaseDomain || undefined,
toonixTier: data.toonixTier || undefined,
toonixQualityLinks: data.toonixQualityLinks || undefined,
toonixAudioTracks: data.toonixAudioTracks || undefined,
toonixDownloadQualities: data.toonixDownloadQualities || undefined,
quaternaryVideoUrl: data.quaternaryVideoUrl || undefined,
quaternaryServerUrl: data.quaternaryServerUrl || undefined,
quaternaryQualityLinks: data.quaternaryQualityLinks || undefined,
```

---

### File 4: `src/utils/serverSelection.ts`
Extend server selection types and fallbacks to seamlessly support Server 4 (Toonix):

```typescript
export type StreamServerId = 'server1' | 'server2' | 'server3' | 'server4';

export interface ServerLinkAvailability {
  server1: boolean;
  server2: boolean;
  server3: boolean;
  server4?: boolean;
}

export function resolveServerWhenMissingOrCorrupt(
  desiredServer: StreamServerId,
  availability: ServerLinkAvailability
): StreamServerId {
  if (desiredServer === 'server1' && availability.server1) return 'server1';
  if (desiredServer === 'server2' && availability.server2) return 'server2';
  if (desiredServer === 'server3' && availability.server3) return 'server3';
  if (desiredServer === 'server4' && availability.server4) return 'server4';

  if (availability.server1) return 'server1';
  if (availability.server2) return 'server2';
  if (availability.server3) return 'server3';
  if (availability.server4) return 'server4';

  return desiredServer;
}
```

---

### File 5: `server.ts`

#### 5.1. Global Toonix Base Domain & Endpoint Config (Around line 365)
```typescript
let globalToonixBaseDomain = "https://toonix.bond";

// Endpoints to get and update Toonix dynamic base domain
app.get("/api/toonix-domain", (_req, res) => {
  res.json({ success: true, domain: globalToonixBaseDomain });
});

app.post("/api/toonix-domain", (req, res) => {
  const { domain } = req.body || {};
  if (domain && typeof domain === "string" && domain.trim().startsWith("http")) {
    globalToonixBaseDomain = domain.trim().replace(/\/+$/, "");
    return res.json({ success: true, domain: globalToonixBaseDomain });
  }
  res.status(400).json({ success: false, error: "Valid HTTP/HTTPS domain required" });
});
```

#### 5.2. Dedicated Toonix Extractor Method (Around line 3350)
```typescript
function isToonixUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const lower = rawUrl.toLowerCase().trim();
  return (
    lower.includes("toonix.") ||
    lower.includes("workers.dev/ep/") ||
    lower.includes("workers.dev/hx") ||
    lower.includes("media.toonix.bond") ||
    /(\/watch\/|\/show\/)/.test(lower)
  );
}

async function extractToonixStream(rawUrl: string): Promise<{
  streamUrl: string;
  tier: 'SSR_HLS' | 'WORKER_HLS' | 'DIRECT_MP4';
  qualityLinks?: Record<string, string>;
  isDirectMp4: boolean;
}> {
  let targetUrl = rawUrl.trim();
  if (targetUrl.startsWith("/")) {
    targetUrl = `${globalToonixBaseDomain}${targetUrl}`;
  }

  // If already a direct master stream URL:
  if (targetUrl.includes("/api/stream/s/") && !targetUrl.includes("&v=")) {
    return { streamUrl: targetUrl, tier: 'SSR_HLS', isDirectMp4: false };
  }
  if (targetUrl.includes("workers.dev/ep/")) {
    return { streamUrl: targetUrl, tier: 'WORKER_HLS', isDirectMp4: false };
  }
  if (targetUrl.includes("workers.dev/hx") || targetUrl.includes(".mp4")) {
    return { streamUrl: targetUrl, tier: 'DIRECT_MP4', isDirectMp4: true };
  }

  // Fetch page HTML using upstream Referer
  const response = await fetch(targetUrl, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Referer": "https://toonix.bond/",
      "Origin": "https://toonix.bond"
    }
  });

  const html = await response.text();

  // Tier 1: Next.js SSR Master Manifest (/api/stream/s/<id>)
  const ssrMatch = html.match(/\/api\/stream\/s\/[a-zA-Z0-9_-]+/);
  if (ssrMatch) {
    const stream = ssrMatch[0].startsWith("http") ? ssrMatch[0] : `https://toonix.bond${ssrMatch[0]}`;
    return { streamUrl: stream, tier: 'SSR_HLS', isDirectMp4: false };
  }

  // Tier 2: Cloudflare Edge Worker HLS Manifest (/ep/<epId>?t=...)
  const workerEpMatch = html.match(/https?:\/\/[a-zA-Z0-9.-]+\.workers\.dev\/ep\/[^\s"'<>\\]+/);
  if (workerEpMatch) {
    const stream = workerEpMatch[0].replace(/&amp;/g, "&");
    return { streamUrl: stream, tier: 'WORKER_HLS', isDirectMp4: false };
  }

  // Tier 3: Cloudflare FastCore Worker Direct MP4 (/hx?d=...)
  const workerHxMatch = html.match(/https?:\/\/[a-zA-Z0-9.-]+\.workers\.dev\/hx\?[^\s"'<>\\]+/);
  if (workerHxMatch) {
    const stream = workerHxMatch[0].replace(/&amp;/g, "&");
    return { streamUrl: stream, tier: 'DIRECT_MP4', isDirectMp4: true };
  }

  throw new Error("Unable to extract Toonix stream manifest from page content");
}
```

#### 5.3. Proxy Pipeline for Toonix Edge Chunks (Inside `/proxy/m3u8` and `/proxy/segment`)
```typescript
const isToonixTarget = targetHost.includes("toonix") || targetHost.includes("workers.dev");

if (isToonixTarget) {
  if (!referer) referer = "https://toonix.bond/";
  fetchHeaders["Referer"] = referer;
  fetchHeaders["Origin"] = "https://toonix.bond";
}

// Fast Stream Pipelining (Zero memory stall for edge chunks and progressive MP4):
if ((targetUrl.includes("workers.dev/a/") || targetUrl.includes("media.toonix.bond/d?") || targetUrl.includes("workers.dev/hx") || targetUrl.includes(".mp4")) && upstream.body) {
  res.status(upstream.status);
  const isMp4 = targetUrl.includes("/hx") || targetUrl.includes(".mp4");
  res.setHeader("Content-Type", isMp4 ? "video/mp4" : "video/mp2t");
  return Readable.fromWeb(upstream.body as any).pipe(res);
}
```

---

### File 6: `public/admin.html`

#### 6.1. Add Toonix Mode Toggle Card
Under `#redflix-mode-box`, add:
```html
<!-- TOONIX TRIPLE-ENGINE HYBRID MODE TOGGLE -->
<div id="toonix-mode-box" style="background:#111827; border:1px solid #0284c7; border-radius:14px; padding:16px 20px; margin-bottom:18px; box-shadow:0 4px 20px rgba(0,0,0,0.3); display:flex; justify-content:space-between; align-items:center;">
  <div style="display:flex; align-items:center; gap:12px;">
    <span style="font-size:24px;">🧪</span>
    <div>
      <div style="display:flex; align-items:center; gap:8px;">
        <span style="font-size:15px; font-weight:800; color:#fff; letter-spacing:0.3px;">Toonix Hybrid Engine Mode</span>
        <span id="toonix-mode-badge" style="font-size:10px; font-weight:800; text-transform:uppercase; padding:2px 8px; border-radius:10px; background:rgba(255,255,255,0.1); color:#aaa; letter-spacing:0.5px;">OFF</span>
      </div>
      <p style="font-size:12px; color:var(--text-secondary); margin:3px 0 0 0; line-height:1.4;">
        Triple-Engine Hybrid Engine for Anime & Cartoons. Supports Tier 1 SSR HLS, Tier 2 Edge Worker HLS, and Tier 3 FastCore MP4.
      </p>
    </div>
  </div>
  <div style="display:flex; align-items:center; gap:12px;">
    <span id="toonix-toggle-status-label" style="font-size:12px; font-weight:700; color:var(--text-tertiary);">Standard Mode</span>
    <label class="switch" style="position:relative; display:inline-block; width:50px; height:26px; margin:0; cursor:pointer;">
      <input type="checkbox" id="toonix-mode-toggle" onchange="toggleToonixMode(this.checked)" style="opacity:0; width:0; height:0;">
      <span class="slider round" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#374151; transition:.3s; border-radius:26px;"></span>
    </label>
  </div>
</div>
```

#### 6.2. Add Dynamic Base Domain Configuration Box
```html
<div id="toonix-base-domain-box" style="background:rgba(2,132,199,0.1); border:1px solid rgba(56,189,248,0.35); border-radius:12px; padding:12px 18px; margin-bottom:18px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
  <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:240px;">
    <i class="fa-solid fa-shield-halved" style="color:#38BDF8; font-size:18px;"></i>
    <div>
      <span style="font-size:13px; font-weight:800; color:#BAE6FD;">Toonix Base Domain (Dynamic Domain Security)</span>
      <p style="font-size:11px; color:var(--text-tertiary); margin:2px 0 0 0; line-height:1.4;">
        If Toonix changes domains, update this setting. Relative paths will dynamically resolve against this domain!
      </p>
    </div>
  </div>
  <div style="display:flex; align-items:center; gap:8px;">
    <input type="url" id="admin-toonix-base-domain" placeholder="https://toonix.bond" value="https://toonix.bond" style="background:#0F172A; border:1px solid #0284c7; color:#fff; font-size:12px; padding:6px 10px; border-radius:6px; min-width:200px;">
    <button type="button" class="btn btn-primary btn-xs" onclick="saveAdminToonixBaseDomain()">Save Domain</button>
  </div>
</div>
```

#### 6.3. Add Bulk Episode Input Box (Box 4)
In the season episodes editor modal, add an input textarea for Box 4 (Toonix Episode URLs).
When applied:
```javascript
if (window.isToonixMode && toonixLines[i]) {
  const tUrl = toonixLines[i].trim();
  ep.isToonix = true;
  ep.toonixUrl = tUrl;
  ep.toonixBaseDomain = window.adminToonixBaseDomain || "https://toonix.bond";
  ep.quaternaryVideoUrl = tUrl;
}
```

---

### File 7: `android-kotlin/app/src/main/java/com/maxplay/app/CorsFreeWebViewClient.kt`

#### 7.1. Upstream Host Referer Mapping (Around line 585)
```kotlin
} else if (host.contains("toonix") || host.contains("workers.dev") || host.contains("media.toonix.bond")) {
    hostRefererMap[host] = "https://toonix.bond/"
    hostRefererMap["toonix.bond"] = "https://toonix.bond/"
    if (root.isNotEmpty()) {
        hostRefererMap[root] = "https://toonix.bond/"
    }
```

#### 7.2. Clean Host Referer Return (Around line 620)
```kotlin
if (cleanHost.contains("toonix") || cleanHost.contains("workers.dev") || cleanHost.contains("media.toonix.bond")) {
    return "https://toonix.bond/"
}
```

---

### File 8: `android-kotlin/app/src/main/java/com/maxplay/app/InbuiltStreamScraper.kt`

#### 8.1. Register `TOONIX` in `ProviderType` Enum (Around line 70)
```kotlin
enum class ProviderType {
    VOE,
    STREAMTAPE,
    ANIMESALT,
    ANIMETWORLD,
    REDFLIX,
    TOONIX,
    GENERIC
}
```

#### 8.2. Provider Domain Classifier (Around line 550)
```kotlin
// Layer 1A-4: Explicit Toonix domain match
if (host.contains("toonix") || host.contains("workers.dev") || host.contains("media.toonix.bond") || url.contains("/watch/") || url.contains("/show/")) {
    return ProviderType.TOONIX
}
```

#### 8.3. Dedicated Toonix Scraper Pipeline (Around line 1200)
```kotlin
/**
 * =========================================================================
 * PIPELINE 5: DEDICATED TOONIX TRIPLE-ENGINE HYBRID SCRAPER
 * =========================================================================
 */
private fun scrapeToonixPipeline(sourceUrl: String, customHeaders: Map<String, String>): JSONObject {
    val trimmed = sourceUrl.trim()
    val ref = "https://toonix.bond/"

    // 1. If already a direct master stream URL, return immediately
    if (trimmed.contains("/api/stream/s/") && !trimmed.contains("&v=")) {
        return buildSuccessResponse(trimmed, ref, "toonix_ssr_hls", ProviderType.TOONIX)
    }
    if (trimmed.contains("workers.dev/ep/")) {
        return buildSuccessResponse(trimmed, ref, "toonix_worker_hls", ProviderType.TOONIX)
    }
    if (trimmed.contains("workers.dev/hx") || trimmed.contains(".mp4")) {
        return buildSuccessResponse(trimmed, ref, "toonix_fastcore_mp4", ProviderType.TOONIX)
    }

    // 2. Fetch page HTML
    val pageHtml = try {
        fetchHtmlWithOkHttp(trimmed, mapOf("Referer" to ref, "Origin" to "https://toonix.bond"))
    } catch (_: Exception) { "" }

    if (pageHtml.isNotEmpty()) {
        // Tier 1: Next.js SSR Master Manifest
        val ssrMatch = Regex("""/api/stream/s/[a-zA-Z0-9_-]+""").find(pageHtml)
        if (ssrMatch != null) {
            val stream = if (ssrMatch.value.startsWith("http")) ssrMatch.value else "https://toonix.bond${ssrMatch.value}"
            return buildSuccessResponse(stream, ref, "toonix_ssr_hls", ProviderType.TOONIX)
        }

        // Tier 2: Cloudflare Edge Worker HLS Manifest
        val workerEpMatch = Regex("""https?://[a-zA-Z0-9.-]+\.workers\.dev/ep/[^\s"'<>\\]+""").find(pageHtml)
        if (workerEpMatch != null) {
            val stream = workerEpMatch.value.replace("&amp;", "&")
            return buildSuccessResponse(stream, ref, "toonix_worker_hls", ProviderType.TOONIX)
        }

        // Tier 3: Cloudflare FastCore Worker Direct MP4
        val workerHxMatch = Regex("""https?://[a-zA-Z0-9.-]+\.workers\.dev/hx\?[^\s"'<>\\]+""").find(pageHtml)
        if (workerHxMatch != null) {
            val stream = workerHxMatch.value.replace("&amp;", "&")
            return buildSuccessResponse(stream, ref, "toonix_fastcore_mp4", ProviderType.TOONIX)
        }
    }

    return JSONObject().apply {
        put("ok", false)
        put("provider", ProviderType.TOONIX.name)
        put("error", "Failed to extract Toonix stream from $trimmed")
    }
}
```

---

## 4. Title Verification Matrix (10 Real-World Test Titles)

The implementing AI can test against these 10 verified URLs to guarantee 100% functionality across all three tiers:

| # | Title | Streaming Tier | Target Test URL | Expected Extracted Master Stream |
|:---:|---|:---:|---|---|
| **1** | **Death Note Relight 2** | Tier 1 (SSR HLS) | `https://toonix.bond/watch/death-note-relight-2-ls-successors` | `https://toonix.bond/api/stream/s/5PYTXD2ZJJ8A4IY` |
| **2** | **Re:ZERO 1x1** | Tier 1 (SSR HLS) | `https://toonix.bond/show/rezero-starting-life-in-another-world/1/1` | `https://toonix.bond/api/stream/s/C8iyqfazs23IcGP` |
| **3** | **Doraemon Galaxy Express** | Tier 1 (Movie HLS) | `https://toonix.bond/watch/doraemon-nobita-and-the-galaxy-super-express` | `https://v4.hlsfastedge.workers.dev/ep/682da68afda56ae` |
| **4** | **Beyblade 1x1** | Tier 2 (Worker HLS) | `https://toonix.bond/show/beyblade/1/1` | `https://v6.hlsfasthub.workers.dev/ep/688c93d478acbac` |
| **5** | **Oggy and Cockroaches 1x1** | Tier 2 (Worker HLS) | `https://toonix.bond/show/oggy-and-the-cockroaches/1/1` | `https://v4.hlsfastedge.workers.dev/ep/693ac662184e77f` |
| **6** | **Pokemon 1x1** | Tier 2 (Worker HLS) | `https://toonix.bond/show/pokemon/1/1` | `https://v5.hlsfastcore.workers.dev/ep/684d70f77a9a416` |
| **7** | **Shin Chan 1x2** | Tier 3 (FastCore MP4) | `https://toonix.bond/show/shin-chan/1/2` | `https://v2.hlsfastnet.workers.dev/hx?d=...` |
| **8** | **Ben 10 1x1** | Tier 3 (FastCore MP4) | `https://toonix.bond/show/ben-10/1/1` | `https://v4.hlsfastedge.workers.dev/ep/6823eda93d34005` |
| **9** | **Spider-Man 1x1** | Tier 3 (FastCore MP4) | `https://toonix.bond/show/spider-man/1/1` | `https://v4.hlsfastedge.workers.dev/hx?d=...` |
| **10** | **KonoSuba 1x1** | Tier 3 (FastCore MP4) | `https://toonix.bond/show/konosuba-gods-blessing-on-this-wonderful-world/1/1` | `https://v1.hlsfastcdn.workers.dev/hx?d=...` |

---

## 5. Final AI Execution Checklist & Acceptance Criteria

- [ ] **Zero Regressions:** AnimeSalt, AnimeWorld, and RedFlix continue to function 100% without modified behavior or deleted code.
- [ ] **Additive Types:** `isToonix`, `toonixUrl`, `toonixTier`, and `quaternaryVideoUrl` compiled into `src/types/index.ts`.
- [ ] **Dual-Engine Player Support:** Web player handles both HLS (`/api/stream/s/` & `/ep/`) and Direct MP4 (`/hx?d=`) without throwing `manifestParsingError`.
- [ ] **Stream Pipelining:** Node.js stream pipeline configured in `server.ts` for `workers.dev/a/` and `media.toonix.bond/d?` to prevent buffering timeouts.
- [ ] **Admin Integration:** `public/admin.html` includes Toonix Mode toggle, dynamic base domain configuration, and Box 4 episode bulk input.
- [ ] **Android Native Scraper:** `InbuiltStreamScraper.kt` and `CorsFreeWebViewClient.kt` recognize `toonix.bond` and `workers.dev` with `Referer: https://toonix.bond/`.
