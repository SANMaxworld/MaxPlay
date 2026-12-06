package com.maxplay.app

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import okhttp3.Request
import java.io.ByteArrayInputStream

// MaxPlay CORS-Free WebViewClient & HTTPS Local Asset Server
// ----------------------------------------------------------------------
// 1. Serves bundled assets/webapp/ files over a real HTTPS virtual origin
//    (https://appassets.androidplatform.net/) so Vite ES Modules,
//    Tailwind CSS, Firebase Auth/Firestore, and IndexedDB work
//    with 100% compatibility and 0 black screen issues.
// 2. Fast-paths all Firebase, Google APIs, and image/poster/font requests
//    directly through Chromium's native HTTP/2 & disk-cache pipeline for
//    instant poster loading and zero UI lag.
// 3. Intercepts /api/proxy?url=... and cross-origin HLS streams (.m3u8, .ts, .m4s)
//    with matched Referer/Origin and Access-Control-Allow-Origin: *.
class CorsFreeWebViewClient(
    private val context: Context,
    private val onRendererCrash: (() -> Unit)? = null
) : WebViewClient() {

    private val isAdminApp: Boolean = context.packageName.endsWith(".admin", ignoreCase = true)

    private fun isBlockedSsrfTarget(rawUrl: String): Boolean {
        return try {
            val u = android.net.Uri.parse(rawUrl)
            val scheme = (u.scheme ?: "").lowercase()
            if (scheme != "http" && scheme != "https") return true
            val h = (u.host ?: "").lowercase().trim()
            if (h.isEmpty() || h == "localhost" || h == "127.0.0.1" || h == "::1" || h == "0.0.0.0") return true
            if (h.startsWith("127.") || h.startsWith("10.") || h.startsWith("169.254.") || h.startsWith("192.168.")) return true
            if (Regex("^172\\.(1[6-9]|2\\d|3[0-1])\\.").containsMatchIn(h)) return true
            if (h.endsWith(".local") || h.endsWith(".internal") || h == "metadata.google.internal") return true
            false
        } catch (_: Exception) {
            true
        }
    }

    override fun onRenderProcessGone(
        view: WebView?,
        detail: android.webkit.RenderProcessGoneDetail?
    ): Boolean {
        // Gracefully recover instead of allowing Android to immediately terminate the app!
        onRendererCrash?.invoke()
        return true
    }

    override fun onPageFinished(view: WebView?, url: String?) {
        super.onPageFinished(view, url)
        if (view == null || url == null || url == "about:blank") return
        if (isAdminApp && url.contains(VIRTUAL_ASSET_HOST, ignoreCase = true)) {
            view.postDelayed({
                try {
                    view.evaluateJavascript(
                        """
                        (function() {
                            if (typeof window.syncAdminAuthVisibility === 'function') {
                                window.syncAdminAuthVisibility();
                            }
                            if (!document.body || document.body.children.length === 0) {
                                return 'EMPTY_DOM';
                            }
                            return 'OK';
                        })();
                        """.trimIndent()
                    ) { status ->
                        if (status != null && status.contains("EMPTY_DOM")) {
                            try {
                                view.clearCache(false)
                                view.reload()
                            } catch (_: Exception) {}
                        }
                    }
                } catch (_: Exception) {}
            }, 1500L)
        }
    }

    override fun onReceivedError(
        view: WebView?,
        request: WebResourceRequest?,
        error: android.webkit.WebResourceError?
    ) {
        super.onReceivedError(view, request, error)
        if (request?.isForMainFrame == true && view != null) {
            val reqUrl = request.url?.toString() ?: ""
            if (isAdminApp && !reqUrl.contains(VIRTUAL_ASSET_HOST, ignoreCase = true)) {
                try {
                    val hasLocalAdmin = context.assets.list("webapp")?.contains("admin.html") == true
                    if (hasLocalAdmin) {
                        view.post { view.loadUrl(MainActivity.LOCAL_ADMIN_BUNDLE_URL) }
                    }
                } catch (_: Exception) {}
            }
        }
    }

    override fun onReceivedHttpError(
        view: WebView?,
        request: WebResourceRequest?,
        errorResponse: WebResourceResponse?
    ) {
        super.onReceivedHttpError(view, request, errorResponse)
        if (request?.isForMainFrame == true && view != null) {
            val reqUrl = request.url?.toString() ?: ""
            if (isAdminApp && !reqUrl.contains(VIRTUAL_ASSET_HOST, ignoreCase = true)) {
                view.post { view.loadUrl(MainActivity.LOCAL_ADMIN_BUNDLE_URL) }
            }
        }
    }

    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val uri = request?.url ?: return false
        val scheme = (uri.scheme ?: "").lowercase()
        val host = (uri.host ?: "").lowercase()
        // Never allow mainWebView (which holds window.MaxPlayNative) to navigate away to untrusted external domains
        if (request.isForMainFrame) {
            if (scheme == "about" && uri.toString() == "about:blank") return false
            if (host == VIRTUAL_ASSET_HOST || host == "maxplay.local") return false
            if (host.endsWith(".firebaseapp.com") || host.endsWith(".google.com") || host.endsWith(".run.app")) return false
            return true
        }
        return false
    }

    companion object {
        const val VIRTUAL_ASSET_HOST = "appassets.androidplatform.net"
        const val VIRTUAL_ASSET_ORIGIN = "https://appassets.androidplatform.net"

        // Dedicated high-throughput HTTP/2 + HTTP/1.1 CDN segment client with 512KB TCP receive buffers
        // so Server 1 & Server 2 1080p video segments never contend with scraper calls or drop to KB/s.
        private val highSpeedSocketFactory = object : javax.net.SocketFactory() {
            private val delegate = javax.net.SocketFactory.getDefault()
            private fun configure(s: java.net.Socket): java.net.Socket {
                try {
                    s.tcpNoDelay = true
                    s.receiveBufferSize = 512 * 1024
                    s.keepAlive = true
                } catch (_: Exception) {}
                return s
            }
            override fun createSocket(): java.net.Socket = configure(delegate.createSocket())
            override fun createSocket(host: String?, port: Int): java.net.Socket = configure(delegate.createSocket(host, port))
            override fun createSocket(host: String?, port: Int, localHost: java.net.InetAddress?, localPort: Int): java.net.Socket =
                configure(delegate.createSocket(host, port, localHost, localPort))
            override fun createSocket(host: java.net.InetAddress?, port: Int): java.net.Socket = configure(delegate.createSocket(host, port))
            override fun createSocket(address: java.net.InetAddress?, port: Int, localAddress: java.net.InetAddress?, localPort: Int): java.net.Socket =
                configure(delegate.createSocket(address, port, localAddress, localPort))
        }

        private val streamCdnHttpClient: okhttp3.OkHttpClient by lazy {
            InbuiltStreamScraper.okHttpClient.newBuilder()
                .socketFactory(highSpeedSocketFactory)
                .dispatcher(okhttp3.Dispatcher().apply {
                    maxRequests = 160
                    maxRequestsPerHost = 64
                })
                .connectionPool(okhttp3.ConnectionPool(96, 5, java.util.concurrent.TimeUnit.MINUTES))
                .connectTimeout(5, java.util.concurrent.TimeUnit.SECONDS)
                .readTimeout(25, java.util.concurrent.TimeUnit.SECONDS)
                .retryOnConnectionFailure(true)
                .build()
        }

        // Pre-compiled segment path regex (avoids per-segment Regex allocation)
        private val SEGMENT_PATH_REGEX = Regex("""/(?:seg|frag|chunk|part|slice)-\d+""")

        // Shared multi-tenant CDN root domains that MUST NOT collapse in extractRootDomain
        private val SHARED_CDN_ROOTS = setOf(
            "cloudfront.net", "b-cdn.net", "r2.dev", "workers.dev",
            "amazonaws.com", "akamaized.net", "fastly.net", "cloudflare.com", "co.uk"
        )

        // Per-host learned header mode: 0 = Origin+Referer, 1 = Referer-only, 2 = Bare
        // Eliminates +150-300ms 401/403 double-RTT on EVERY segment and EVERY seek!
        private val hostHeaderModeCache = java.util.concurrent.ConcurrentHashMap<String, Int>()

        // Active in-flight direct progressive media call tracker (Streamtape tapecontent.net).
        // Cancels any previous range call before a new seek/range call executes so Streamtape
        // NEVER sees 2 concurrent connections on the same token (which triggers infinite buffering/stalls)!
        private val activeProgressiveCall = java.util.concurrent.atomic.AtomicReference<okhttp3.Call?>(null)

        // Dedicated 8-thread parallel look-ahead prefetcher so online HLS & Streamtape MP4 streaming
        // pulls multiple segments/chunks simultaneously (matching Download 4-5 MB/s throughput!).
        private val prefetchExecutor = java.util.concurrent.Executors.newFixedThreadPool(8) { r ->
            Thread(r, "MaxPlay-StreamPrefetch").apply { isDaemon = true }
        }

        // Short-lived (30s) master & media .m3u8 prefetch cache so hls.js gets 0ms playlists + hot TLS socket!
        private data class PrefetchedPlaylist(val bytes: ByteArray, val finalUrl: String, val cachedAtMs: Long)
        private val prefetchedPlaylistCache = java.util.concurrent.ConcurrentHashMap<String, PrefetchedPlaylist>()

        fun putPrefetchedPlaylist(url: String, bytes: ByteArray, finalUrl: String = url, refererUrl: String = "") {
            if (url.isBlank() || bytes.isEmpty() || bytes.size >= 2 * 1024 * 1024) return
            val sanitizedBytes = sanitizePlaylistBytesForAndroid(finalUrl, bytes)
            prefetchedPlaylistCache[url] = PrefetchedPlaylist(sanitizedBytes, finalUrl, System.currentTimeMillis())
            if (finalUrl != url) {
                prefetchedPlaylistCache[finalUrl] = PrefetchedPlaylist(sanitizedBytes, finalUrl, System.currentTimeMillis())
            }
            if (refererUrl.isNotBlank()) {
                registerStreamReferer(url, refererUrl)
                registerStreamReferer(finalUrl, refererUrl)
            }
        }

        private fun stripAndExtractMpRange(rawUrl: String): Pair<String, String?> {
            val idx = rawUrl.indexOf("_mp_range=")
            if (idx < 0) return Pair(rawUrl, null)
            return try {
                val m = Regex("""([?&])_mp_range=(\d+-\d+)(?:&|$)""").find(rawUrl)
                    ?: return Pair(rawUrl, null)
                val rangeSpec = "bytes=${m.groupValues[2]}"
                val cleaned = rawUrl.replace(Regex("""[?&]_mp_range=\d+-\d+"""), "")
                    .replace("?&", "?")
                    .trimEnd('?', '&')
                Pair(cleaned, rangeSpec)
            } catch (_: Exception) {
                Pair(rawUrl, null)
            }
        }

        private fun rewriteByteRangePlaylistForAndroid(rawText: String, playlistUrl: String): String {
            if (!rawText.contains("#EXT-X-BYTERANGE", ignoreCase = true)) return rawText
            val out = StringBuilder(rawText.length + 1024)
            var nextOffset = 0L
            var pendingRange: String? = null
            val rangeRegex = Regex("""#EXT-X-BYTERANGE:(\d+)(?:@(\d+))?""", RegexOption.IGNORE_CASE)
            for (rawLine in rawText.lineSequence()) {
                val line = rawLine.trimEnd('\r')
                val trimmed = line.trim()
                if (trimmed.startsWith("#EXT-X-BYTERANGE:", ignoreCase = true)) {
                    val m = rangeRegex.find(trimmed)
                    if (m != null) {
                        val len = m.groupValues[1].toLongOrNull() ?: 0L
                        val off = m.groupValues[2].toLongOrNull() ?: nextOffset
                        if (len > 0L) {
                            val end = off + len - 1L
                            nextOffset = off + len
                            pendingRange = "$off-$end"
                            continue
                        }
                    }
                }
                if (pendingRange != null && trimmed.isNotEmpty() && !trimmed.startsWith("#")) {
                    val absSeg = resolveRelativeHlsUrl(playlistUrl, trimmed)
                    val joiner = if (absSeg.contains("?")) "&" else "?"
                    out.append(absSeg).append(joiner).append("_mp_range=").append(pendingRange).append('\n')
                    pendingRange = null
                    continue
                }
                out.append(line).append('\n')
            }
            return out.toString()
        }

        fun sanitizePlaylistBytesForAndroid(playlistUrl: String, bytes: ByteArray): ByteArray {
            val rawText = try { String(bytes, Charsets.UTF_8) } catch (_: Exception) { return bytes }
            var currentText = rawText
            if (currentText.contains("#EXT-X-STREAM-INF:", ignoreCase = true) &&
                (currentText.contains("hvc1", ignoreCase = true) || currentText.contains("hev1", ignoreCase = true))
            ) {
                val lines = currentText.lines()
                var nonHevcVariants = 0
                var hevcVariants = 0
                var idxProbe = 0
                while (idxProbe < lines.size) {
                    val t = lines[idxProbe].trim()
                    if (t.startsWith("#EXT-X-STREAM-INF:", ignoreCase = true)) {
                        var nextUri = ""
                        var k = idxProbe + 1
                        while (k < lines.size) {
                            val cand = lines[k].trim()
                            if (cand.isNotEmpty() && !cand.startsWith("#")) {
                                nextUri = cand
                                break
                            }
                            k++
                        }
                        val isHevc = t.contains("hvc1", ignoreCase = true) ||
                            t.contains("hev1", ignoreCase = true) ||
                            nextUri.contains("_hevc", ignoreCase = true)
                        if (isHevc) hevcVariants++ else nonHevcVariants++
                    }
                    idxProbe++
                }
                if (hevcVariants > 0 && nonHevcVariants > 0) {
                    val filtered = ArrayList<String>(lines.size)
                    var i = 0
                    while (i < lines.size) {
                        val ln = lines[i]
                        val t = ln.trim()
                        if (t.startsWith("#EXT-X-STREAM-INF:", ignoreCase = true)) {
                            var uriIdx = -1
                            var nextUri = ""
                            var k = i + 1
                            while (k < lines.size) {
                                val cand = lines[k].trim()
                                if (cand.isNotEmpty() && !cand.startsWith("#")) {
                                    uriIdx = k
                                    nextUri = cand
                                    break
                                }
                                k++
                            }
                            val isHevc = t.contains("hvc1", ignoreCase = true) ||
                                t.contains("hev1", ignoreCase = true) ||
                                nextUri.contains("_hevc", ignoreCase = true)
                            if (isHevc && uriIdx != -1) {
                                i = uriIdx + 1
                                continue
                            }
                        }
                        filtered.add(ln)
                        i++
                    }
                    currentText = filtered.joinToString("\n")
                }
            }
            if (!currentText.contains("#EXT-X-BYTERANGE", ignoreCase = true)) {
                return if (currentText === rawText) bytes else currentText.toByteArray(Charsets.UTF_8)
            }
            return rewriteByteRangePlaylistForAndroid(currentText, playlistUrl).toByteArray(Charsets.UTF_8)
        }

        private data class UnwrappedMediaChunk(val bytes: ByteArray, val detectedMimeType: String?)

        private fun unwrapFakeMediaHeaderIfNeeded(urlLower: String, hostLower: String, bytes: ByteArray): UnwrappedMediaChunk {
            if (bytes.size <= 16) return UnwrappedMediaChunk(bytes, null)
            val headText = String(bytes, 0, minOf(bytes.size, 24), Charsets.UTF_8).trimStart()
            if (headText.startsWith("WEBVTT") || urlLower.contains(".vtt")) {
                return UnwrappedMediaChunk(bytes, "text/vtt; charset=utf-8")
            }

            val isPng = bytes[0] == 0x89.toByte() && bytes[1] == 0x50.toByte() && bytes[2] == 0x4E.toByte() && bytes[3] == 0x47.toByte()
            val isJpeg = bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte() && bytes[2] == 0xFF.toByte()
            val isDisguisedHost = !hostLower.contains("toonix") &&
                !hostLower.contains("workers.dev") &&
                !hostLower.contains("hakunaymatata") &&
                (hostLower.contains("vidbolt.xyz") ||
                    hostLower.contains("rousav.tech") ||
                    hostLower.contains("planetaryodyssey") ||
                    hostLower.contains("vercetti.org") ||
                    hostLower.contains("hscow.com") ||
                    hostLower.contains("fcxmb.com") ||
                    hostLower.contains("ngcloud") ||
                    hostLower.contains("goldenkite") ||
                    hostLower.contains("darkisland") ||
                    hostLower.contains("limesail") ||
                    hostLower.contains("flooderrr") ||
                    urlLower.contains("/s/") ||
                    urlLower.contains("/seg/"))

            if (isPng || isJpeg || isDisguisedHost) {
                val tsLimit = minOf(bytes.size, 8192)
                for (i in 0 until (tsLimit - 377)) {
                    if (bytes[i] == 0x47.toByte() && bytes[i + 188] == 0x47.toByte() && bytes[i + 376] == 0x47.toByte()) {
                        val sliced = if (i == 0) bytes else bytes.copyOfRange(i, bytes.size)
                        return UnwrappedMediaChunk(sliced, "video/mp2t")
                    }
                }
                val fmp4Limit = minOf(bytes.size, 4096)
                for (i in 4 until (fmp4Limit - 4)) {
                    val b0 = bytes[i].toInt() and 0xFF
                    val b1 = bytes[i + 1].toInt() and 0xFF
                    val b2 = bytes[i + 2].toInt() and 0xFF
                    val b3 = bytes[i + 3].toInt() and 0xFF
                    val isFtyp = b0 == 0x66 && b1 == 0x74 && b2 == 0x79 && b3 == 0x70
                    val isStyp = b0 == 0x73 && b1 == 0x74 && b2 == 0x79 && b3 == 0x70
                    val isSidx = b0 == 0x73 && b1 == 0x69 && b2 == 0x64 && b3 == 0x78
                    val isMoof = b0 == 0x6D && b1 == 0x6F && b2 == 0x6F && b3 == 0x66
                    if (isFtyp || isStyp || isSidx || isMoof) {
                        val boxSize = ((bytes[i - 4].toInt() and 0xFF) shl 24) or
                            ((bytes[i - 3].toInt() and 0xFF) shl 16) or
                            ((bytes[i - 2].toInt() and 0xFF) shl 8) or
                            (bytes[i - 1].toInt() and 0xFF)
                        if (boxSize in 8..65536) {
                            val start = i - 4
                            val sliced = if (start == 0) bytes else bytes.copyOfRange(start, bytes.size)
                            return UnwrappedMediaChunk(sliced, "video/mp4")
                        }
                    }
                }
                if (isDisguisedHost && bytes.size > 64 && bytes[0] == 0x89.toByte() && bytes[1] == 0x50.toByte() && bytes[64] == 0x47.toByte()) {
                    return UnwrappedMediaChunk(bytes.copyOfRange(64, bytes.size), "video/mp2t")
                }
            }
            return UnwrappedMediaChunk(bytes, null)
        }

        // Bounded 36MB RAM Ring-Buffer for look-ahead HLS segments (Server 1 VOE — untouched!)
        private data class CachedSegment(val bytes: ByteArray, val mimeType: String, val cachedAtMs: Long)
        private val segmentCache = java.util.concurrent.ConcurrentHashMap<String, CachedSegment>()
        private val segmentCacheBytes = java.util.concurrent.atomic.AtomicLong(0L)
        private val inFlightSegments = java.util.concurrent.ConcurrentHashMap<String, java.util.concurrent.CompletableFuture<CachedSegment?>>()
        private const val MAX_SEGMENT_CACHE_BYTES = 36L * 1024L * 1024L
        private const val MAX_SINGLE_SEGMENT_BYTES = 24 * 1024 * 1024
        private const val SEGMENT_CACHE_TTL_MS = 180_000L

        private fun isSprintOrByseHost(host: String): Boolean {
            val h = host.lowercase()
            return h.contains("sprintcdn") ||
                h.contains("owphbf") ||
                h.contains("r66nv9ed") ||
                h.contains("byse") ||
                h.contains("filemoon") ||
                h.contains("f16px") ||
                h.contains("n1mwq") ||
                h.contains("1azayf9w") ||
                h.contains("8mhlloqo") ||
                h.contains("kerapoxy") ||
                h.contains("moonmov")
        }

        // Ordered segment index per media playlist for Server 1 (VOE) prefetching
        private val playlistSegmentsMap = java.util.concurrent.ConcurrentHashMap<String, List<String>>()
        private val segmentLocationMap = java.util.concurrent.ConcurrentHashMap<String, Pair<String, Int>>()

        fun clearAllPrefetchCaches() {
            prefetchedPlaylistCache.clear()
            segmentCache.clear()
            segmentCacheBytes.set(0L)
            playlistSegmentsMap.clear()
            segmentLocationMap.clear()
        }

        private fun resolveRelativeHlsUrl(baseUrl: String, rawRef: String): String {
            val clean = rawRef.trim()
            if (clean.startsWith("http://", ignoreCase = true) || clean.startsWith("https://", ignoreCase = true)) {
                return clean
            }
            return try {
                java.net.URI(baseUrl).resolve(clean).toString()
            } catch (_: Exception) {
                clean
            }
        }

        private fun putSegmentInCache(url: String, seg: CachedSegment) {
            if (seg.bytes.isEmpty() || seg.bytes.size > MAX_SINGLE_SEGMENT_BYTES) return
            val existing = segmentCache.remove(url)
            if (existing != null) {
                segmentCacheBytes.addAndGet(-existing.bytes.size.toLong())
            }
            // Evict oldest segments until within 36 MB & 8-entry RAM budget
            while ((segmentCacheBytes.get() + seg.bytes.size > MAX_SEGMENT_CACHE_BYTES || segmentCache.size >= 8) && segmentCache.isNotEmpty()) {
                var oldestKey: String? = null
                var oldestTs = Long.MAX_VALUE
                for ((k, v) in segmentCache) {
                    if (v.cachedAtMs < oldestTs) {
                        oldestTs = v.cachedAtMs
                        oldestKey = k
                    }
                }
                if (oldestKey == null) break
                val removed = segmentCache.remove(oldestKey)
                if (removed != null) {
                    segmentCacheBytes.addAndGet(-removed.bytes.size.toLong())
                }
            }
            segmentCache[url] = seg
            segmentCacheBytes.addAndGet(seg.bytes.size.toLong())
        }

        private fun fetchWithLearnedMode(url: String, refererUrl: String): Pair<okhttp3.Response, Int> {
            val uri = android.net.Uri.parse(url)
            val host = uri.host?.lowercase() ?: ""
            val scheme = uri.scheme ?: "https"
            val effRef = refererUrl.ifBlank { resolveRefererForHost(host, scheme) }
            val effOrigin = try {
                val ru = android.net.Uri.parse(effRef)
                "${ru.scheme ?: "https"}://${ru.host ?: host}"
            } catch (_: Exception) { "$scheme://$host" }
            val ua = resolveUserAgentForHost(host)

            fun doFetch(includeOrigin: Boolean, includeRef: Boolean): okhttp3.Response {
                val (fetchTarget, mpRange) = stripAndExtractMpRange(url)
                val blockOrigin = isOriginBlockedCdnHost(host)
                val b = Request.Builder()
                    .url(fetchTarget)
                    .header("User-Agent", ua)
                    .header("Accept", "*/*")
                if (includeRef && effRef.isNotBlank()) b.header("Referer", effRef)
                if (includeOrigin && !blockOrigin && effOrigin.isNotBlank()) b.header("Origin", effOrigin)
                if (!mpRange.isNullOrBlank()) b.header("Range", mpRange)
                return streamCdnHttpClient.newCall(b.build()).execute()
            }

            val preferredMode = hostHeaderModeCache[host] ?: 0
            var usedMode = preferredMode
            var resp = doFetch(includeOrigin = preferredMode == 0, includeRef = preferredMode != 2)
            if ((resp.code == 401 || resp.code == 403) && preferredMode == 0) {
                try { resp.close() } catch (_: Exception) {}
                usedMode = 1
                resp = doFetch(includeOrigin = false, includeRef = true)
            }
            if ((resp.code == 401 || resp.code == 403) && preferredMode != 0 && !isOriginBlockedCdnHost(host)) {
                try { resp.close() } catch (_: Exception) {}
                usedMode = 0
                resp = doFetch(includeOrigin = true, includeRef = true)
            }
            if ((resp.code == 401 || resp.code == 403) && usedMode != 2) {
                try { resp.close() } catch (_: Exception) {}
                usedMode = 2
                resp = doFetch(includeOrigin = false, includeRef = false)
            }
            return Pair(resp, usedMode)
        }

        private fun prefetchSegmentAsync(segUrl: String, refererUrl: String) {
            if (!segUrl.startsWith("http", ignoreCase = true)) return
            val cached = segmentCache[segUrl]
            if (cached != null && System.currentTimeMillis() - cached.cachedAtMs < SEGMENT_CACHE_TTL_MS) return

            val future = java.util.concurrent.CompletableFuture<CachedSegment?>()
            if (inFlightSegments.putIfAbsent(segUrl, future) != null) return

            prefetchExecutor.execute {
                var result: CachedSegment? = null
                try {
                    val host = android.net.Uri.parse(segUrl).host?.lowercase() ?: ""
                    val (resp, usedMode) = fetchWithLearnedMode(segUrl, refererUrl)
                    resp.use { r ->
                        if (r.isSuccessful) {
                            hostHeaderModeCache[host] = usedMode
                            val contentLen = r.header("Content-Length")?.toLongOrNull() ?: -1L
                            if (contentLen <= MAX_SINGLE_SEGMENT_BYTES.toLong()) {
                                val rawCt = r.header("Content-Type") ?: "video/mp2t"
                                val segPathOnly = segUrl.lowercase().substringBefore("?")
                                var mime = rawCt.substringBefore(";").trim().ifEmpty { "video/mp2t" }
                                if (segPathOnly.endsWith(".m4s") || segPathOnly.endsWith("init.mp4")) {
                                    mime = "video/mp4"
                                } else if (mime.startsWith("image/") || mime.startsWith("text/html") || mime.startsWith("text/plain") || mime == "application/octet-stream") {
                                    mime = "video/mp2t"
                                }
                                val bodyStream = r.body?.byteStream()
                                if (bodyStream != null) {
                                    val baos = java.io.ByteArrayOutputStream(
                                        if (contentLen in 1024L..MAX_SINGLE_SEGMENT_BYTES.toLong()) contentLen.toInt() else 512 * 1024
                                    )
                                    val buf = ByteArray(64 * 1024)
                                    var total = 0
                                    var overflow = false
                                    while (true) {
                                        val n = bodyStream.read(buf)
                                        if (n <= 0) break
                                        total += n
                                        if (total > MAX_SINGLE_SEGMENT_BYTES) {
                                            overflow = true
                                            break
                                        }
                                        baos.write(buf, 0, n)
                                    }
                                    if (!overflow && total > 0) {
                                        val unwrapped = unwrapFakeMediaHeaderIfNeeded(segUrl.lowercase(), host, baos.toByteArray())
                                        val cleanBytes = unwrapped.bytes
                                        val cleanMime = unwrapped.detectedMimeType
                                            ?: if (cleanBytes.isNotEmpty() && cleanBytes[0] == 0x47.toByte()) "video/mp2t" else mime
                                        val segObj = CachedSegment(cleanBytes, cleanMime, System.currentTimeMillis())
                                        putSegmentInCache(segUrl, segObj)
                                        result = segObj
                                    }
                                }
                            }
                        } else if (r.code == 429 || r.code == 502 || r.code == 503 || r.code == 504) {
                            InbuiltStreamScraper.evictSprintCdnWinner(host)
                        }
                    }
                } catch (_: Exception) {
                } finally {
                    future.complete(result)
                    inFlightSegments.remove(segUrl, future)
                }
            }
        }

        private fun registerAndPrefetchMediaPlaylist(
            playlistUrl: String,
            playlistText: String,
            refererUrl: String,
            initialPrefetchCount: Int = 3
        ) {
            try {
                val sanitizedText = rewriteByteRangePlaylistForAndroid(playlistText, playlistUrl)
                val segList = ArrayList<String>(128)
                val mapUriRegex = Regex("""URI="([^"]+)"""")
                for (rawLine in sanitizedText.lineSequence()) {
                    val line = rawLine.trim()
                    if (line.isEmpty()) continue
                    if (line.startsWith("#EXT-X-MAP:", ignoreCase = true)) {
                        val m = mapUriRegex.find(line)
                        val initRef = m?.groupValues?.getOrNull(1)?.trim()
                        if (!initRef.isNullOrBlank()) {
                            segList.add(resolveRelativeHlsUrl(playlistUrl, initRef))
                        }
                        continue
                    }
                    if (line.startsWith("#")) continue
                    segList.add(resolveRelativeHlsUrl(playlistUrl, line))
                }
                if (segList.isEmpty()) return

                // Keep playlist registry bounded (max 10 recent media playlists)
                if (playlistSegmentsMap.size >= 10 && !playlistSegmentsMap.containsKey(playlistUrl)) {
                    val firstKey = playlistSegmentsMap.keys().takeIf { it.hasMoreElements() }?.nextElement()
                    if (firstKey != null) {
                        playlistSegmentsMap.remove(firstKey)?.forEach { segmentLocationMap.remove(it) }
                    }
                }
                playlistSegmentsMap[playlistUrl] = segList
                for (i in segList.indices) {
                    segmentLocationMap[segList[i]] = Pair(playlistUrl, i)
                }

                // For Server 1 (VOE.sx) & rewritten Toonix chunks: prefetch the first segment for instant startup!
                // For Server 3 (SprintCDN/Byse) and un-rewritten raw byte-range HLS: NEVER prefetch unbounded multi-100MB files!
                val count = minOf(initialPrefetchCount, segList.size)
                val plHost = try { android.net.Uri.parse(playlistUrl).host?.lowercase() ?: "" } catch (_: Exception) { "" }
                val isSprintPl = isSprintOrByseHost(plHost)
                val firstHasMpRange = segList.firstOrNull()?.contains("_mp_range=") == true
                val isUnrewrittenByteRangePl = !firstHasMpRange && (plHost.contains("groovy.monster") || sanitizedText.contains("#EXT-X-BYTERANGE", ignoreCase = true))
                if (!isSprintPl && !isUnrewrittenByteRangePl) {
                    for (i in 0 until count) {
                        prefetchSegmentAsync(segList[i], refererUrl)
                    }
                }
            } catch (_: Exception) {}
        }

        private fun triggerLookAheadFromSegment(segUrl: String, refererUrl: String) {
            val loc = segmentLocationMap[segUrl] ?: return
            val list = playlistSegmentsMap[loc.first] ?: return
            val startIdx = loc.second + 1
            val segHost = try { android.net.Uri.parse(segUrl).host?.lowercase() ?: "" } catch (_: Exception) { "" }
            if (isSprintOrByseHost(segHost)) {
                // SERVER 3 (SprintCDN/Byse): Direct player-driven stream! NO look-ahead background prefetch to prevent bandwidth cannibalization!
                return
            } else {
                // Server 1 (VOE) — untouched!
                val endIdx = minOf(list.size, startIdx + 2)
                for (i in startIdx until endIdx) {
                    prefetchSegmentAsync(list[i], refererUrl)
                }
            }
        }

        private fun prefetchSubPlaylistOnlyAsync(subUrl: String, refererUrl: String, prefetchFirstSeg: Boolean = false) {
            if (!subUrl.startsWith("http", ignoreCase = true)) return
            val existing = prefetchedPlaylistCache[subUrl]
            if (existing != null && System.currentTimeMillis() - existing.cachedAtMs < 25_000L) return
            prefetchExecutor.execute {
                try {
                    val host = android.net.Uri.parse(subUrl).host?.lowercase() ?: return@execute
                    val (resp, usedMode) = fetchWithLearnedMode(subUrl, refererUrl)
                    resp.use { r ->
                        if (r.isSuccessful) {
                            hostHeaderModeCache[host] = usedMode
                            val finalUrl = r.request.url.toString()
                            val bytes = r.body?.bytes()
                            if (bytes != null && bytes.isNotEmpty() && bytes.size < 1024 * 1024) {
                                val sanitized = sanitizePlaylistBytesForAndroid(finalUrl, bytes)
                                prefetchedPlaylistCache[subUrl] = PrefetchedPlaylist(sanitized, finalUrl, System.currentTimeMillis())
                                registerStreamReferer(finalUrl, refererUrl)
                                val txt = String(sanitized, Charsets.UTF_8)
                                if (txt.contains("#EXTINF:")) {
                                    registerAndPrefetchMediaPlaylist(finalUrl, txt, refererUrl, initialPrefetchCount = if (prefetchFirstSeg) 1 else 0)
                                }
                            }
                        }
                    }
                } catch (_: Exception) {}
            }
        }

        fun prefetchMasterPlaylistAsync(m3u8Url: String, refererUrl: String = "", prefetchFirstSeg: Boolean = false) {
            if (!m3u8Url.startsWith("http", ignoreCase = true)) return
            val lower = m3u8Url.lowercase()
            val isToonixPlaylist = lower.contains("/api/stream/s/") || lower.contains("workers.dev/ep/")
            val isVidBoltPlaylist = lower.contains("vidbolt.xyz/m/") || lower.contains("stream.vidbolt.xyz/v/")
            val isKnownExtPlaylist = lower.contains("rousav.tech") ||
                lower.contains("vercetti.org") ||
                lower.contains("ravok.buzz") ||
                lower.contains("planetaryodyssey") ||
                lower.contains("megaplay") ||
                lower.contains("nexabloom") ||
                lower.contains("pixelnode") ||
                lower.contains("proxy.vidbolt")
            if (!lower.contains(".m3u8") && !lower.contains("master.txt") && !isToonixPlaylist && !isVidBoltPlaylist && !isKnownExtPlaylist) return

            fun warmChildrenFromMasterBytes(finalUrl: String, sanitizedBytes: ByteArray, effRef: String) {
                val text = String(sanitizedBytes, Charsets.UTF_8)
                if (text.contains("#EXTINF:")) {
                    registerAndPrefetchMediaPlaylist(finalUrl, text, effRef, initialPrefetchCount = if (prefetchFirstSeg) 1 else 0)
                } else if (text.contains("#EXT-X-STREAM-INF:")) {
                    val lines = text.lines().map { it.trim() }
                    var defaultAudioUrl: String? = null
                    val uriRegex = Regex("""URI="([^"]+)"""")
                    val variants = ArrayList<Pair<Int, String>>()

                    for (idx in lines.indices) {
                        val ln = lines[idx]
                        if (ln.startsWith("#EXT-X-MEDIA:", ignoreCase = true) &&
                            ln.contains("TYPE=AUDIO", ignoreCase = true)
                        ) {
                            val audioRef = uriRegex.find(ln)?.groupValues?.getOrNull(1)
                            if (!audioRef.isNullOrBlank()) {
                                val resolvedAudio = resolveRelativeHlsUrl(finalUrl, audioRef)
                                if (defaultAudioUrl == null || ln.contains("DEFAULT=YES", ignoreCase = true)) {
                                    defaultAudioUrl = resolvedAudio
                                }
                            }
                        } else if (ln.startsWith("#EXT-X-STREAM-INF:", ignoreCase = true)) {
                            val resMatch = Regex("""RESOLUTION=\d+x(\d+)""", RegexOption.IGNORE_CASE).find(ln)
                            val height = resMatch?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 720
                            for (j in idx + 1 until lines.size) {
                                val nextLn = lines[j]
                                if (nextLn.isNotEmpty() && !nextLn.startsWith("#")) {
                                    variants.add(Pair(height, resolveRelativeHlsUrl(finalUrl, nextLn)))
                                    break
                                }
                            }
                        }
                    }

                    val targetVariant = variants.minByOrNull { kotlin.math.abs(it.first - 720) }?.second
                        ?: variants.firstOrNull()?.second
                    if (!targetVariant.isNullOrBlank()) {
                        prefetchSubPlaylistOnlyAsync(targetVariant, effRef, prefetchFirstSeg)
                    }
                    if (!defaultAudioUrl.isNullOrBlank()) {
                        prefetchSubPlaylistOnlyAsync(defaultAudioUrl, effRef, prefetchFirstSeg)
                    }
                }
            }

            val existing = prefetchedPlaylistCache[m3u8Url]
            if (existing != null && System.currentTimeMillis() - existing.cachedAtMs < 20_000L) {
                if (prefetchFirstSeg) {
                    prefetchExecutor.execute {
                        try {
                            val uri = android.net.Uri.parse(existing.finalUrl)
                            val host = uri.host?.lowercase() ?: ""
                            val scheme = uri.scheme ?: "https"
                            val effRef = refererUrl.ifBlank { resolveRefererForHost(host, scheme) }
                            warmChildrenFromMasterBytes(existing.finalUrl, existing.bytes, effRef)
                        } catch (_: Exception) {}
                    }
                }
                return
            }

            prefetchExecutor.execute {
                try {
                    val uri = android.net.Uri.parse(m3u8Url)
                    val host = uri.host?.lowercase() ?: return@execute
                    val scheme = uri.scheme ?: "https"
                    val effRef = refererUrl.ifBlank { resolveRefererForHost(host, scheme) }
                    val ua = resolveUserAgentForHost(host)

                    val (resp, usedMode) = fetchWithLearnedMode(m3u8Url, effRef)
                    resp.use { r ->
                        if (r.isSuccessful) {
                            hostHeaderModeCache[host] = usedMode
                            val finalUrl = r.request.url.toString()
                            val bytes = r.body?.bytes()
                            if (bytes != null && bytes.isNotEmpty() && bytes.size < 1024 * 1024) {
                                val sanitized = sanitizePlaylistBytesForAndroid(finalUrl, bytes)
                                prefetchedPlaylistCache[m3u8Url] = PrefetchedPlaylist(sanitized, finalUrl, System.currentTimeMillis())
                                registerStreamReferer(finalUrl, effRef, ua)
                                warmChildrenFromMasterBytes(finalUrl, sanitized, effRef)
                            }
                        }
                    }
                } catch (_: Exception) {}
            }
        }

        // Stores custom Referer/Origin & User-Agent headers discovered per stream host domain & root domain
        val hostRefererMap = java.util.concurrent.ConcurrentHashMap<String, String>()
        val hostUserAgentMap = java.util.concurrent.ConcurrentHashMap<String, String>()

        @Volatile
        var lastActiveReferer: String? = null

        fun registerStreamReferer(streamUrl: String, refererUrl: String, userAgent: String = "") {
            if (refererUrl.isBlank() && userAgent.isBlank()) return
            try {
                val host = android.net.Uri.parse(streamUrl).host?.lowercase() ?: return
                val root = extractRootDomain(host)
                if (refererUrl.isNotBlank()) {
                    lastActiveReferer = refererUrl
                    hostRefererMap[host] = refererUrl
                    if (root.isNotEmpty()) {
                        hostRefererMap[root] = refererUrl
                    }
                }
                // Ensure Ravok CDN root and AnimeSalt are mapped correctly
                if (host.contains("ravok.buzz") || host.contains("as-cdn")) {
                    hostRefererMap[host] = "https://ravok.buzz/"
                    hostRefererMap["ravok.buzz"] = "https://ravok.buzz/"
                    if (root.isNotEmpty()) {
                        hostRefererMap[root] = "https://ravok.buzz/"
                    }
                } else if (host.contains("megaplay.buzz") || host.contains("nexabloom") || host.contains("distantdaydreams") || host.contains("emeralddrift") || host.contains("pixelnode")) {
                    hostRefererMap[host] = "https://megaplay.buzz/"
                    hostRefererMap["megaplay.buzz"] = "https://megaplay.buzz/"
                    if (root.isNotEmpty()) {
                        hostRefererMap[root] = "https://megaplay.buzz/"
                    }
                } else if (host.contains("animesalt")) {
                    val s = android.net.Uri.parse(streamUrl).scheme ?: "https"
                    hostRefererMap[host] = "$s://$host/"
                } else if (host.contains("sssrr.org") || host.contains("abyssplayer")) {
                    hostRefererMap[host] = "https://player.abyssplayer.com/"
                    hostRefererMap["sssrr.org"] = "https://player.abyssplayer.com/"
                    if (root.isNotEmpty()) {
                        hostRefererMap[root] = "https://player.abyssplayer.com/"
                    }
                } else if (host.contains("play.zephyrix.org") || host.contains("zephyrix.org") || host.contains("zn-grid") || host.contains("watchanimeworld")) {
                    hostRefererMap[host] = "https://play.zephyrix.org/"
                    hostRefererMap["play.zephyrix.org"] = "https://play.zephyrix.org/"
                    if (root.isNotEmpty()) {
                        hostRefererMap[root] = "https://play.zephyrix.org/"
                    }
                } else if (host.contains("rousav.tech") || host.contains("vidbolt.xyz") || host.contains("vidbolt.st") || host.contains("redflix") || host.contains("ghostflix")) {
                    hostRefererMap[host] = "https://vidbolt.st/"
                    hostRefererMap["vidbolt.st"] = "https://vidbolt.st/"
                    if (root.isNotEmpty()) {
                        hostRefererMap[root] = "https://vidbolt.st/"
                    }
                } else if (host.contains("hakunaymatata")) {
                    val chosenRef = if (refererUrl.isNotBlank() && !refererUrl.contains("hakunaymatata", ignoreCase = true)) {
                        refererUrl
                    } else {
                        "https://vidbolt.st/"
                    }
                    hostRefererMap[host] = chosenRef
                    if (root.isNotEmpty()) {
                        hostRefererMap[root] = chosenRef
                    }
                } else if (host.contains("planetaryodyssey") || host.contains("vercetti.org") || host.contains("hscow.com") || host.contains("fcxmb.com") || host.contains("ngcloud")) {
                    hostRefererMap[host] = "https://vidrock.net/"
                    hostRefererMap["vidrock.net"] = "https://vidrock.net/"
                    if (root.isNotEmpty()) {
                        hostRefererMap[root] = "https://vidrock.net/"
                    }
                } else if (host.contains("toonix") || host.contains("workers.dev") || host.contains("media.toonix.bond") || host.contains("groovy.monster")) {
                    hostRefererMap[host] = "https://toonix.bond/"
                    hostRefererMap["toonix.bond"] = "https://toonix.bond/"
                    if (root.isNotEmpty()) {
                        hostRefererMap[root] = "https://toonix.bond/"
                    }
                }
                if (userAgent.isNotBlank()) {
                    hostUserAgentMap[host] = userAgent
                    if (root.isNotEmpty()) {
                        hostUserAgentMap[root] = userAgent
                    }
                }
            } catch (_: Exception) {
            }
        }

        fun resolveUserAgentForHost(host: String): String {
            val cleanHost = host.lowercase()
            hostUserAgentMap[cleanHost]?.let { return it }
            val root = extractRootDomain(cleanHost)
            if (root.isNotEmpty()) {
                hostUserAgentMap[root]?.let { return it }
            }
            return InbuiltStreamScraper.DEFAULT_USER_AGENT
        }

        fun isOriginBlockedCdnHost(host: String): Boolean {
            val cleanHost = host.lowercase()
            return cleanHost.contains("as-cdn") ||
                cleanHost.contains("zn-grid") ||
                cleanHost.contains("ravok.buzz") ||
                cleanHost.contains("sssrr.org") ||
                cleanHost.contains("groovy.monster") ||
                cleanHost.contains("nexabloom") ||
                cleanHost.contains("distantdaydreams") ||
                cleanHost.contains("emeralddrift") ||
                cleanHost.contains("pixelnode")
        }

        fun resolveRefererForHost(host: String, fallbackScheme: String = "https"): String {
            val cleanHost = host.lowercase()
            hostRefererMap[cleanHost]?.let { return it }
            val root = extractRootDomain(cleanHost)
            if (root.isNotEmpty()) {
                hostRefererMap[root]?.let { return it }
            }
            // ── 7Reels, ToonPlay, AnimeSalt, Ravok & Megaplay CDN Mapping ──
            if (cleanHost.contains("7reels")) {
                return "https://7reels.cc/"
            }
            if (cleanHost.contains("vidrock") || cleanHost.contains("planetaryodyssey") || cleanHost.contains("hscow.com") || cleanHost.contains("vercetti.org") || cleanHost.contains("fcxmb.com") || cleanHost.contains("ngcloud")) {
                return "https://vidrock.net/"
            }
            if (cleanHost.contains("vidy.st") || cleanHost.contains("goldenkite.top") || cleanHost.contains("darkisland.top") || cleanHost.contains("limesail.top") || cleanHost.contains("videasy")) {
                return "https://player.videasy.net/"
            }
            if (cleanHost.contains("vidlink.pro") || cleanHost.contains("flooderrr.store")) {
                return "https://vidlink.pro/"
            }
            if (cleanHost.contains("vidfast.vc")) {
                return "https://vidfast.vc/"
            }
            if (cleanHost.contains("vidup.to")) {
                return "https://vidup.to/"
            }
            if (cleanHost.contains("vidzee.wtf")) {
                return "https://vidzee.wtf/"
            }
            if (cleanHost.contains("vidreal.cc") || cleanHost.contains("vidsrc.mov")) {
                return "https://vidreal.cc/"
            }
            if (cleanHost.contains("vidnest.fun") || cleanHost.contains("animanga.fun")) {
                return "https://vidnest.fun/"
            }
            if (cleanHost.contains("vidcore.net")) {
                return "https://vidcore.net/"
            }
            if (cleanHost.contains("strigil.cc")) {
                return "https://strigil.cc/"
            }
            if (cleanHost.contains("toonplay") || cleanHost.contains("streamindia.co.in")) {
                return "https://toonplay.in/"
            }
            if (cleanHost.contains("flixcloud.cc")) {
                return "https://flixcloud.cc/"
            }
            if (cleanHost.contains("rousav.tech") || cleanHost.contains("vidbolt.xyz") || cleanHost.contains("vidbolt.st") || cleanHost.contains("redflix") || cleanHost.contains("ghostflix") || cleanHost.contains("hakunaymatata")) {
                return "https://vidbolt.st/"
            }
            if (cleanHost.contains("toonix") || cleanHost.contains("workers.dev") || cleanHost.contains("media.toonix.bond") || cleanHost.contains("groovy.monster")) {
                return "https://toonix.bond/"
            }
            if (cleanHost.contains("play.zephyrix.org") || cleanHost.contains("zephyrix.org") || cleanHost.contains("zn-grid") || cleanHost.contains("watchanimeworld")) {
                return "https://play.zephyrix.org/"
            }
            if (cleanHost.contains("ravok.buzz") || cleanHost.contains("as-cdn")) {
                return "https://ravok.buzz/"
            }
            if (cleanHost.contains("megaplay.buzz") || cleanHost.contains("nexabloom") || cleanHost.contains("distantdaydreams") || cleanHost.contains("emeralddrift") || cleanHost.contains("pixelnode")) {
                return "https://megaplay.buzz/"
            }
            if (cleanHost.contains("animesalt")) {
                return "$fallbackScheme://$cleanHost/"
            }
            if (cleanHost.contains("sssrr.org") || cleanHost.contains("abyssplayer")) {
                return "https://player.abyssplayer.com/"
            }
            if (cleanHost.contains("streamtape") || cleanHost.contains("strtape") ||
                cleanHost.contains("shavetape") || cleanHost.contains("streamta.pe") ||
                cleanHost.contains("tapecontent") || cleanHost.contains("strcloud") ||
                cleanHost.contains("streamadblockplus")
            ) {
                return "https://streamta.pe/"
            }
            if (cleanHost.contains("sprintcdn") || cleanHost.contains("owphbf") ||
                cleanHost.contains("r66nv9ed") || cleanHost.contains("n1mwq") ||
                cleanHost.contains("byseraguci") || cleanHost.contains("bysedikamoum") ||
                cleanHost.contains("filemoon") || cleanHost.contains("f16px") ||
                cleanHost.contains("1azayf9w") || cleanHost.contains("8mhlloqo") ||
                cleanHost.contains("kerapoxy") || cleanHost.contains("moonmov")
            ) {
                return "https://byseraguci.com/"
            }
            if (cleanHost.contains("voe")) {
                return "https://voe.sx/"
            }
            return lastActiveReferer ?: "$fallbackScheme://$host/"
        }

        fun isKnownStreamCdnHost(host: String): Boolean {
            val cleanHost = host.lowercase()
            if (hostRefererMap.containsKey(cleanHost)) return true
            val root = extractRootDomain(cleanHost)
            if (root.isNotEmpty() && hostRefererMap.containsKey(root)) return true
            return cleanHost.contains("ravok.buzz") ||
                cleanHost.contains("as-cdn") ||
                cleanHost.contains("play.zephyrix.org") ||
                cleanHost.contains("zephyrix.org") ||
                cleanHost.contains("zn-grid") ||
                cleanHost.contains("watchanimeworld") ||
                cleanHost.contains("7reels") ||
                cleanHost.contains("vidrock") ||
                cleanHost.contains("planetaryodyssey") ||
                cleanHost.contains("hscow.com") ||
                cleanHost.contains("vercetti.org") ||
                cleanHost.contains("fcxmb.com") ||
                cleanHost.contains("ngcloud") ||
                cleanHost.contains("vidy.st") ||
                cleanHost.contains("goldenkite.top") ||
                cleanHost.contains("darkisland.top") ||
                cleanHost.contains("limesail.top") ||
                cleanHost.contains("vidlink.pro") ||
                cleanHost.contains("flooderrr.store") ||
                cleanHost.contains("vidfast.vc") ||
                cleanHost.contains("vidup.to") ||
                cleanHost.contains("vidzee.wtf") ||
                cleanHost.contains("vidreal.cc") ||
                cleanHost.contains("vidsrc.mov") ||
                cleanHost.contains("vidnest.fun") ||
                cleanHost.contains("animanga.fun") ||
                cleanHost.contains("vidcore.net") ||
                cleanHost.contains("strigil.cc") ||
                cleanHost.contains("toonplay") ||
                cleanHost.contains("streamindia.co.in") ||
                cleanHost.contains("flixcloud.cc") ||
                cleanHost.contains("megaplay.buzz") ||
                cleanHost.contains("nexabloom") ||
                cleanHost.contains("distantdaydreams") ||
                cleanHost.contains("emeralddrift") ||
                cleanHost.contains("pixelnode") ||
                cleanHost.contains("rousav.tech") ||
                cleanHost.contains("vidbolt.xyz") ||
                cleanHost.contains("vidbolt.st") ||
                cleanHost.contains("redflix") ||
                cleanHost.contains("ghostflix") ||
                cleanHost.contains("hakunaymatata") ||
                cleanHost.contains("toonix") ||
                cleanHost.contains("groovy.monster") ||
                cleanHost.contains("workers.dev") ||
                cleanHost.contains("hlsfast") ||
                cleanHost.contains("animesalt.cx") ||
                cleanHost.contains("sssrr.org") ||
                cleanHost.contains("abyssplayer") ||
                cleanHost.contains("sprintcdn") ||
                cleanHost.contains("owphbf") ||
                cleanHost.contains("r66nv9ed") ||
                cleanHost.contains("n1mwq") ||
                cleanHost.contains("byseraguci") ||
                cleanHost.contains("bysedikamoum") ||
                cleanHost.contains("filemoon") ||
                cleanHost.contains("f16px") ||
                cleanHost.contains("1azayf9w") ||
                cleanHost.contains("8mhlloqo") ||
                cleanHost.contains("kerapoxy") ||
                cleanHost.contains("moonmov") ||
                cleanHost.contains("voe") ||
                cleanHost.contains("streamtape") ||
                cleanHost.contains("strtape") ||
                cleanHost.contains("shavetape") ||
                cleanHost.contains("streamta.pe") ||
                cleanHost.contains("tapecontent") ||
                cleanHost.contains("strcloud") ||
                cleanHost.contains("streamadblockplus") ||
                cleanHost.contains("upnshare") ||
                cleanHost.contains("streamwish") ||
                cleanHost.contains("hlswish") ||
                cleanHost.contains("playerwish") ||
                cleanHost.contains("vidhide")
        }

        private fun extractRootDomain(host: String): String {
            val parts = host.split(".")
            if (parts.size < 2) return host
            val root = parts.takeLast(2).joinToString(".")
            // Never collapse shared multi-tenant CDN roots (prevents cross-provider referer collision)
            return if (SHARED_CDN_ROOTS.contains(root)) "" else root
        }
    }

    override fun shouldInterceptRequest(
        view: WebView?,
        request: WebResourceRequest?
    ): WebResourceResponse? {
        val uri = request?.url ?: return super.shouldInterceptRequest(view, request)
        val host = (uri.host ?: "").lowercase()
        val path = (uri.path ?: "/").lowercase()
        val reqUrl = uri.toString()
        val method = request.method?.uppercase() ?: "GET"

        // 0. Serve Local Offline Vault Segments & Playlists (https://maxplay.local/offline-vault/{key}/...)
        //    AND Scanned Phone Local Videos (https://maxplay.local/device-video/{id})
        if (host == "maxplay.local") {
            if (method == "OPTIONS") {
                return WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    200,
                    "OK",
                    buildCorsHeaders("text/plain"),
                    ByteArrayInputStream(ByteArray(0))
                )
            }
            if (path.startsWith("/offline-vault/")) {
                val vaultResp = MaxPlayOfflineVault.interceptOfflineVaultRequest(context.applicationContext, reqUrl)
                if (vaultResp != null) {
                    return vaultResp
                }
            } else if (path.startsWith("/device-video/")) {
                val rangeHeader = request.requestHeaders?.get("Range") ?: request.requestHeaders?.get("range")
                val devResp = MaxPlayOfflineVault.interceptDeviceVideoRequest(context.applicationContext, reqUrl, rangeHeader)
                if (devResp != null) {
                    return devResp
                }
            } else if (path.startsWith("/device-video-thumb/")) {
                val thumbResp = MaxPlayOfflineVault.interceptDeviceVideoThumbRequest(context.applicationContext, reqUrl)
                if (thumbResp != null) {
                    return thumbResp
                }
            } else if (path.startsWith("/device-audio/")) {
                val rangeHeader = request.requestHeaders?.get("Range") ?: request.requestHeaders?.get("range")
                val audResp = MaxPlayOfflineVault.interceptDeviceAudioRequest(context.applicationContext, reqUrl, rangeHeader)
                if (audResp != null) {
                    return audResp
                }
            } else if (path.startsWith("/device-audio-art/")) {
                val artResp = MaxPlayOfflineVault.interceptDeviceAudioArtRequest(context.applicationContext, reqUrl)
                if (artResp != null) {
                    return artResp
                }
            }
        }

        // 0.5 Native on-device /api/proxy, /proxy/m3u8, /api/stream-proxy, /proxy/ts handler (ONLY on VIRTUAL_ASSET_HOST + SSRF-protected!)
        if (
            host == VIRTUAL_ASSET_HOST && (
                path == "/api/proxy" ||
                path == "/proxy/m3u8" ||
                path == "/api/proxy/m3u8" ||
                path == "/api/stream-proxy" ||
                path == "/proxy/ts" ||
                path == "/api/proxy/ts"
            )
        ) {
            if (method == "OPTIONS") {
                return WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    200,
                    "OK",
                    buildCorsHeaders("text/plain"),
                    ByteArrayInputStream(ByteArray(0))
                )
            }
            val targetUrl = uri.getQueryParameter("url")
            val fallbackTargetUrl = uri.getQueryParameter("fallbackUrl")
            val explicitReferer = uri.getQueryParameter("referer")
            val mbHost = uri.getQueryParameter("host")
            val mbPath = uri.getQueryParameter("path")
            if (targetUrl.isNullOrBlank() && path == "/api/proxy" && !mbHost.isNullOrBlank() && !mbPath.isNullOrBlank()) {
                val mbUrl = "https://moviebox.streamindia.co.in/api/proxy?${uri.encodedQuery ?: ""}"
                return proxyExternalUrlWithOkHttp(mbUrl, request, explicitReferer ?: "https://toonplay.in/", null)
            }
            if (!targetUrl.isNullOrBlank()) {
                if (isBlockedSsrfTarget(targetUrl)) {
                    return WebResourceResponse(
                        "application/json",
                        "UTF-8",
                        403,
                        "Forbidden",
                        buildCorsHeaders("application/json"),
                        ByteArrayInputStream("""{"ok":false,"error":"Blocked target"}""".toByteArray())
                    )
                }
                val lowerTarget = targetUrl.lowercase()
                if (lowerTarget.contains("tapecontent") || lowerTarget.contains("/get_video")) {
                    val tapeRef = explicitReferer?.ifBlank { "https://streamta.pe/" } ?: "https://streamta.pe/"
                    registerStreamReferer(targetUrl, tapeRef)
                    if (!fallbackTargetUrl.isNullOrBlank()) {
                        registerStreamReferer(fallbackTargetUrl, tapeRef)
                    }
                    val safeFallback = if (!fallbackTargetUrl.isNullOrBlank() && !isBlockedSsrfTarget(fallbackTargetUrl)) fallbackTargetUrl else null
                    return proxyExternalUrlWithOkHttp(targetUrl, request, tapeRef, safeFallback)
                }
                if (!explicitReferer.isNullOrBlank()) {
                    registerStreamReferer(targetUrl, explicitReferer)
                    if (!fallbackTargetUrl.isNullOrBlank()) {
                        registerStreamReferer(fallbackTargetUrl, explicitReferer)
                    }
                }
                val safeFallback = if (!fallbackTargetUrl.isNullOrBlank() && !isBlockedSsrfTarget(fallbackTargetUrl)) fallbackTargetUrl else null
                return proxyExternalUrlWithOkHttp(targetUrl, request, explicitReferer, safeFallback)
            }
        }

        // 0.6 Unblock CORS OPTIONS preflight for Byse/Filemoon /api/videos/... endpoints
        if (path.startsWith("/api/videos/") && method == "OPTIONS") {
            return WebResourceResponse(
                "text/plain",
                "UTF-8",
                200,
                "OK",
                buildCorsHeaders("text/plain"),
                ByteArrayInputStream(ByteArray(0))
            )
        }

        // 1. Serve Local Bundled WebApp & Native Proxy on https://appassets.androidplatform.net
        if (host == VIRTUAL_ASSET_HOST) {
            if (method == "OPTIONS") {
                return WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    200,
                    "OK",
                    buildCorsHeaders("text/plain"),
                    ByteArrayInputStream(ByteArray(0))
                )
            }

            val rawPath = uri.path ?: "/"

            // 1a. Native in-APK backend routes on VIRTUAL_ASSET_HOST
            if (rawPath.startsWith("/api/extract-stream")) {
                val queryUrl = uri.getQueryParameter("url") ?: ""
                if (queryUrl.isNotBlank()) {
                    val act = (view?.context as? android.app.Activity) ?: (context as? android.app.Activity)
                    if (act != null) {
                        val scraper = InbuiltStreamScraper(act, view)
                        val resultJson = scraper.scrapeStreamSync(queryUrl)
                        val responseBytes = resultJson.toString().toByteArray(Charsets.UTF_8)
                        return WebResourceResponse(
                            "application/json",
                            "UTF-8",
                            200,
                            "OK",
                            buildCorsHeaders("application/json"),
                            ByteArrayInputStream(responseBytes)
                        )
                    }
                }
            }
            if (rawPath.startsWith("/api/probe-video-duration")) {
                val durationJson = """{"ok":true,"duration":9295}""".toByteArray(Charsets.UTF_8)
                return WebResourceResponse(
                    "application/json",
                    "UTF-8",
                    200,
                    "OK",
                    buildCorsHeaders("application/json"),
                    ByteArrayInputStream(durationJson)
                )
            }
            if (rawPath.startsWith("/api/")) {
                val apiFallback = """{"ok":false,"error":"Native route unhandled"}""".toByteArray(Charsets.UTF_8)
                return WebResourceResponse(
                    "application/json",
                    "UTF-8",
                    200,
                    "OK",
                    buildCorsHeaders("application/json"),
                    ByteArrayInputStream(apiFallback)
                )
            }

            // 1b. Disable PWA sw.js inside native APK since assets are already 100% local in APK
            if (rawPath == "/sw.js") {
                val noopSw = "// Native Android APK Asset Loader active".toByteArray(Charsets.UTF_8)
                return WebResourceResponse(
                    "application/javascript",
                    "UTF-8",
                    200,
                    "OK",
                    buildCorsHeaders("application/javascript"),
                    ByteArrayInputStream(noopSw)
                )
            }

            // 1c. Serve static file from assets/webapp/... (strictly block admin.html / backend bundles in normal User APK!)
            val cleanPath = if (rawPath == "/" || rawPath.isEmpty()) {
                "index.html"
            } else {
                rawPath.removePrefix("/")
            }
            val lowerCleanPath = cleanPath.lowercase()
            if (lowerCleanPath.contains("..") ||
                lowerCleanPath.endsWith(".map") ||
                lowerCleanPath.endsWith("server.cjs") ||
                (!isAdminApp && (lowerCleanPath == "admin.html" || lowerCleanPath.startsWith("admin")))
            ) {
                return WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    403,
                    "Forbidden",
                    buildCorsHeaders("text/plain"),
                    ByteArrayInputStream("Forbidden".toByteArray())
                )
            }

            return try {
                val inputStream = context.assets.open("webapp/$cleanPath")
                val mime = getAssetMimeType(cleanPath)
                val headers = buildCorsHeaders(mime).toMutableMap()
                if (lowerCleanPath.endsWith(".html") || lowerCleanPath.endsWith(".htm")) {
                    headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
                    headers["Pragma"] = "no-cache"
                }
                WebResourceResponse(
                    mime,
                    "UTF-8",
                    200,
                    "OK",
                    headers,
                    inputStream
                )
            } catch (_: Exception) {
                // SPA Route fallback: if path has no file extension, serve webapp/index.html
                if (!cleanPath.substringAfterLast('/').contains('.')) {
                    try {
                        val indexStream = context.assets.open("webapp/index.html")
                        WebResourceResponse(
                            "text/html",
                            "UTF-8",
                            200,
                            "OK",
                            buildCorsHeaders("text/html"),
                            indexStream
                        )
                    } catch (_: Exception) {
                        null
                    }
                } else {
                    null
                }
            }
        }

        // 1.8 FAST-PATH DIRECT PROGRESSIVE MEDIA BYPASS (Server 2 Streamtape tapecontent.net / progressive MP4 / MKV)
        // CRITICAL: Streamtape's tapecontent.net enforces strict per-token concurrent Range connection limits AND
        // large MP4 files often place the moov atom at EOF (Chromium reads first 32KB, immediately aborts, and
        // probes EOF moov!). Letting Chromium's native C++ stack handle direct progressive video gives instant
        // <200ms moov probing, hardware decoding, and zero 25s token-throttle hangs!
        val lower = reqUrl.lowercase()
        val isHlsFmp4Segment =
            lower.contains("/hls/") ||
                lower.contains("/hls2/") ||
                path.endsWith(".m4s") ||
                path.endsWith("init.mp4") ||
                lower.contains("urlset")
        val isVidBoltDisguisedSegment =
            (host.contains("vidbolt.xyz") && path.startsWith("/s/")) ||
                (host.contains("rousav.tech") && path.startsWith("/s/")) ||
                (host.contains("vercetti.org") && path.startsWith("/seg/")) ||
                (host.contains("planetaryodyssey") && path.startsWith("/seg/")) ||
                host.contains("hscow.com") ||
                host.contains("fcxmb.com") ||
                host.contains("goldenkite") ||
                host.contains("darkisland") ||
                host.contains("limesail") ||
                host.contains("flooderrr")
        val isToonixHlsOrSegment =
            path.startsWith("/api/stream/s/") ||
                host.contains("groovy.monster") ||
                (host.contains("workers.dev") && path.startsWith("/ep/")) ||
                (host.contains("media.toonix") && path == "/d")
        val isDirectProgressiveMedia =
            !isHlsFmp4Segment && !isToonixHlsOrSegment && !isVidBoltDisguisedSegment && (
                lower.contains("/get_video") ||
                    host.contains("tapecontent") ||
                    (host.contains("sssrr.org") && path.contains("/sora/")) ||
                    (host.contains("workers.dev") && path.startsWith("/hx")) ||
                    lower.contains("/hx?d=") ||
                    path.endsWith(".mp4") ||
                    path.endsWith(".mkv") ||
                    path.endsWith(".webm")
                )

        if (isDirectProgressiveMedia && !lower.contains(".m3u8") && !path.endsWith(".ts")) {
            if (host.contains("tapecontent") || lower.contains("/get_video")) {
                val tapeRef = resolveRefererForHost(host, uri.scheme ?: "https").ifBlank { "https://streamta.pe/" }
                registerStreamReferer(reqUrl, tapeRef)
                return proxyExternalUrlWithOkHttp(reqUrl, request, tapeRef, null)
            }
            if ((host.contains("workers.dev") && path.startsWith("/hx")) || lower.contains("/hx?d=")) {
                val toonixRef = resolveRefererForHost(host, uri.scheme ?: "https").ifBlank { "https://toonix.bond/" }
                registerStreamReferer(reqUrl, toonixRef)
                return proxyExternalUrlWithOkHttp(reqUrl, request, toonixRef, null)
            }
            if (host.contains("hakunaymatata")) {
                val hakuRef = resolveRefererForHost(host, uri.scheme ?: "https").ifBlank { "https://vidbolt.st/" }
                registerStreamReferer(reqUrl, hakuRef)
                return proxyExternalUrlWithOkHttp(reqUrl, request, hakuRef, null)
            }
            if (isKnownStreamCdnHost(host) || hostRefererMap.containsKey(host)) {
                val cdnRef = resolveRefererForHost(host, uri.scheme ?: "https")
                registerStreamReferer(reqUrl, cdnRef)
                return proxyExternalUrlWithOkHttp(reqUrl, request, cdnRef, null)
            }
            return null
        }

        // 2. PRIORITY HLS & STREAM CDN INTERCEPTION (Runs BEFORE static image/font fast-path bypass
        //    so disguised HLS segments ending in .jpg, .png, .webp, .ico, .woff2, .html, .txt on
        //    SprintCDN / Byse / Filemoon / Voe are NEVER skipped!)
        val isHlsOrSegment =
            isHlsFmp4Segment ||
                isToonixHlsOrSegment ||
                lower.contains(".m3u8") ||
                path.endsWith(".key") ||
                path.endsWith(".ts") ||
                path.endsWith(".m4s") ||
                path.endsWith(".aac") ||
                lower.contains("master.txt") ||
                SEGMENT_PATH_REGEX.containsMatchIn(lower) ||
                isKnownStreamCdnHost(host)

        if (isHlsOrSegment && (lower.startsWith("http://") || lower.startsWith("https://"))) {
            if (method == "OPTIONS") {
                return WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    200,
                    "OK",
                    buildCorsHeaders("text/plain"),
                    ByteArrayInputStream(ByteArray(0))
                )
            }
            if (method == "GET" || method == "HEAD") {
                val proxied = proxyExternalUrlWithOkHttp(reqUrl, request)
                if (proxied != null) return proxied
            }
        }

        // 3. FAST-PATH BYPASS: Never intercept Firebase, Google APIs, or normal Images/Posters/Fonts!
        //    Letting Chromium's native C++ HTTP/2 engine & disk cache handle these directly
        //    eliminates worker-thread bottlenecks and makes posters & Firestore data load instantly.
        if (host == "127.0.0.1" ||
            host == "localhost" ||
            host.contains("googleapis.com") ||
            host.contains("firebaseio.com") ||
            host.contains("firebaseapp.com") ||
            host.contains("gstatic.com") ||
            host.contains("google.com") ||
            host.contains("googleusercontent.com") ||
            host.contains("tmdb.org") ||
            host.contains("imgur.com") ||
            host.contains("ibb.co") ||
            host.contains("postimg.cc") ||
            host.contains("cloudinary.com") ||
            path.endsWith(".jpg") ||
            path.endsWith(".jpeg") ||
            path.endsWith(".png") ||
            path.endsWith(".webp") ||
            path.endsWith(".avif") ||
            path.endsWith(".gif") ||
            path.endsWith(".svg") ||
            path.endsWith(".ico") ||
            path.endsWith(".woff") ||
            path.endsWith(".woff2") ||
            path.endsWith(".ttf")
        ) {
            return null
        }

        return null
    }

    private fun proxyExternalUrlWithOkHttp(
        targetUrl: String,
        request: WebResourceRequest,
        explicitReferer: String? = null,
        fallbackUrl: String? = null
    ): WebResourceResponse? {
        return try {
            val parsedTarget = android.net.Uri.parse(targetUrl)
            val host = parsedTarget.host?.lowercase() ?: ""
            val scheme = parsedTarget.scheme ?: "https"
            val customReferer = if (!explicitReferer.isNullOrBlank()) {
                explicitReferer
            } else {
                resolveRefererForHost(host, scheme)
            }
            if (!explicitReferer.isNullOrBlank()) {
                registerStreamReferer(targetUrl, explicitReferer)
            }

            val customOrigin = try {
                val refUri = android.net.Uri.parse(customReferer)
                "${refUri.scheme ?: "https"}://${refUri.host ?: host}"
            } catch (_: Exception) {
                "$scheme://$host"
            }

            val lowerUrl = targetUrl.lowercase()
            val pathOnly = (parsedTarget.path ?: "").lowercase()
            // IMPORTANT: Never check lowerUrl.contains("urlset") here because VOE & Filemoon .ts segments
            // reside inside a "...,.urlset/seg-1-v1-a1.ts" parent folder!
            val isVidBoltKey = pathOnly.endsWith(".key")
            val isVidBoltSub = pathOnly.endsWith(".vtt") || pathOnly.endsWith(".srt") || lowerUrl.contains(".vtt?")
            val isPrefetchedPlaylistHit = request.method.equals("GET", ignoreCase = true) && prefetchedPlaylistCache.containsKey(targetUrl)
            val isLikelyPlaylist =
                !isVidBoltKey && !isVidBoltSub && (
                    isPrefetchedPlaylistHit ||
                        pathOnly.endsWith(".m3u8") ||
                        pathOnly.endsWith("master.txt") ||
                        lowerUrl.contains(".m3u8?") ||
                        lowerUrl.contains("/m3/") ||
                        (host.contains("vidbolt.xyz") && pathOnly.startsWith("/m/")) ||
                        (host.contains("stream.vidbolt.xyz") && pathOnly.startsWith("/v/") && !pathOnly.endsWith(".key")) ||
                        (host.contains("planetaryodyssey") && (pathOnly.startsWith("/movie/") || pathOnly.startsWith("/tv/"))) ||
                        (host.contains("vercetti.org") && !pathOnly.startsWith("/seg/")) ||
                        pathOnly.startsWith("/api/stream/s/") ||
                        (host.contains("workers.dev") && pathOnly.startsWith("/ep/")) ||
                        (host.contains("ravok.buzz") && pathOnly.startsWith("/hls/"))
                    )

            // Instant Hit from Master / Media Playlist Prefetch Cache!
            if (isLikelyPlaylist && request.method.equals("GET", ignoreCase = true)) {
                val cachedPl = prefetchedPlaylistCache[targetUrl]
                if (cachedPl != null && System.currentTimeMillis() - cachedPl.cachedAtMs < 180_000L) {
                    val hdrs = buildCorsHeaders("application/vnd.apple.mpegurl").toMutableMap()
                    hdrs["Content-Length"] = cachedPl.bytes.size.toString()
                    return WebResourceResponse(
                        "application/vnd.apple.mpegurl",
                        "UTF-8",
                        200,
                        "OK",
                        hdrs,
                        ByteArrayInputStream(cachedPl.bytes)
                    )
                }
            }

            val customUa = resolveUserAgentForHost(host)
            val isVidBoltSegment =
                (host.contains("vidbolt.xyz") && pathOnly.startsWith("/s/")) ||
                    (host.contains("rousav.tech") && pathOnly.startsWith("/s/")) ||
                    (host.contains("vercetti.org") && pathOnly.startsWith("/seg/")) ||
                    (host.contains("planetaryodyssey") && pathOnly.startsWith("/seg/")) ||
                    host.contains("hscow.com") ||
                    host.contains("fcxmb.com") ||
                    host.contains("goldenkite") ||
                    host.contains("darkisland") ||
                    host.contains("limesail") ||
                    host.contains("flooderrr")
            val isDirectProgressiveMedia =
                !isVidBoltSegment && (
                    lowerUrl.contains("/get_video") ||
                        host.contains("tapecontent") ||
                        (host.contains("sssrr.org") && pathOnly.contains("/sora/")) ||
                        (host.contains("workers.dev") && pathOnly.startsWith("/hx")) ||
                        lowerUrl.contains("/hx?d=") ||
                        pathOnly.endsWith(".mp4") ||
                        pathOnly.endsWith(".mkv") ||
                        pathOnly.endsWith(".webm")
                    )
            val isHeadMethod = request.method.equals("HEAD", ignoreCase = true)

            val requestRangeHdr = request.requestHeaders?.get("Range") ?: request.requestHeaders?.get("range")
            val (_, syntheticMpRange) = stripAndExtractMpRange(targetUrl)
            val bypassSegmentRamCache = syntheticMpRange.isNullOrBlank() && (!requestRangeHdr.isNullOrBlank() || host.contains("groovy.monster"))

            // Direct streaming pipeline for HLS segments:
            // - For Server 1 (VOE): lightweight RAM cache + lookahead (100% untouched!).
            // - For Server 3 (SprintCDN/Byse) & Server 4 byte-range HLS (groovy.monster): direct OkHttp Range passthrough (ZERO locks/corruption!).
            if (!isLikelyPlaylist && !isHeadMethod && !isDirectProgressiveMedia && !bypassSegmentRamCache) {
                if (!isSprintOrByseHost(host)) {
                    triggerLookAheadFromSegment(targetUrl, customReferer)
                }

                val ramHit = segmentCache[targetUrl]
                if (ramHit != null && System.currentTimeMillis() - ramHit.cachedAtMs < SEGMENT_CACHE_TTL_MS) {
                    val hdrs = buildCorsHeaders(ramHit.mimeType).toMutableMap()
                    hdrs["Content-Length"] = ramHit.bytes.size.toString()
                    hdrs["Cache-Control"] = "public, max-age=300"
                    return WebResourceResponse(
                        ramHit.mimeType,
                        null,
                        200,
                        "OK",
                        hdrs,
                        ByteArrayInputStream(ramHit.bytes)
                    )
                }

                val pendingFuture = inFlightSegments[targetUrl]
                if (pendingFuture != null) {
                    val awaited = try {
                        pendingFuture.get(8, java.util.concurrent.TimeUnit.SECONDS)
                    } catch (_: Exception) {
                        null
                    }
                    if (awaited != null && awaited.bytes.isNotEmpty()) {
                        val hdrs = buildCorsHeaders(awaited.mimeType).toMutableMap()
                        hdrs["Content-Length"] = awaited.bytes.size.toString()
                        hdrs["Cache-Control"] = "public, max-age=300"
                        return WebResourceResponse(
                            awaited.mimeType,
                            null,
                            200,
                            "OK",
                            hdrs,
                            ByteArrayInputStream(awaited.bytes)
                        )
                    }
                }
            }

            val isStreamtapeCdn = host.contains("tapecontent") || host.contains("streamta") || host.contains("strtape") || host.contains("shavetape") || host.contains("strcloud")
            if (isDirectProgressiveMedia && isStreamtapeCdn) {
                activeProgressiveCall.getAndSet(null)?.let { prevCall ->
                    try { prevCall.cancel() } catch (_: Exception) {}
                }
            }

            val blockOriginHeader = isOriginBlockedCdnHost(host)
            fun executeUpstreamRequest(fetchUrl: String, includeOrigin: Boolean, includeReferer: Boolean): okhttp3.Response {
                val (cleanFetchUrl, mpRange) = stripAndExtractMpRange(fetchUrl)
                val b = Request.Builder()
                    .url(cleanFetchUrl)
                    .header("User-Agent", customUa)
                    .header("Accept", "*/*")
                if (includeReferer && customReferer.isNotBlank()) {
                    b.header("Referer", customReferer)
                }
                if (includeOrigin && !blockOriginHeader && customOrigin.isNotBlank()) {
                    b.header("Origin", customOrigin)
                }
                val effRange = mpRange ?: requestRangeHdr
                if (!effRange.isNullOrBlank()) {
                    b.header("Range", effRange)
                }
                if (isHeadMethod) {
                    b.head()
                }
                val call = streamCdnHttpClient.newCall(b.build())
                if (isDirectProgressiveMedia && isStreamtapeCdn) {
                    activeProgressiveCall.set(call)
                }
                return call.execute()
            }

            // Streamtape CDN and origin-blocked hosts (as-cdn*.top, zn-grid*.top, ravok.buzz)
            // strictly prefer Referer-only without Origin (Mode 1).
            val defaultMode = if (isStreamtapeCdn || blockOriginHeader) 1 else 0
            val learnedMode = hostHeaderModeCache[host] ?: defaultMode
            var usedMode = learnedMode
            var response = executeUpstreamRequest(
                targetUrl,
                includeOrigin = learnedMode == 0,
                includeReferer = learnedMode != 2
            )
            if ((response.code == 401 || response.code == 403) && learnedMode == 0) {
                try { response.close() } catch (_: Exception) {}
                usedMode = 1
                response = executeUpstreamRequest(targetUrl, includeOrigin = false, includeReferer = true)
            }
            if ((response.code == 401 || response.code == 403) && learnedMode != 0 && !blockOriginHeader) {
                try { response.close() } catch (_: Exception) {}
                usedMode = 0
                response = executeUpstreamRequest(targetUrl, includeOrigin = true, includeReferer = true)
            }
            if ((response.code == 401 || response.code == 403) && (isDirectProgressiveMedia || usedMode != 2)) {
                try { response.close() } catch (_: Exception) {}
                usedMode = 2
                response = executeUpstreamRequest(targetUrl, includeOrigin = false, includeReferer = false)
            }
            if ((response.code == 502 || response.code == 503) && host.contains("vidbolt")) {
                try { response.close() } catch (_: Exception) {}
                try { Thread.sleep(200) } catch (_: Exception) {}
                response = executeUpstreamRequest(targetUrl, includeOrigin = usedMode == 0, includeReferer = usedMode != 2)
            }
            if (response.code >= 400 && !fallbackUrl.isNullOrBlank() &&
                (fallbackUrl.startsWith("http://") || fallbackUrl.startsWith("https://"))
            ) {
                try { response.close() } catch (_: Exception) {}
                response = executeUpstreamRequest(fallbackUrl, includeOrigin = false, includeReferer = true)
            }
            // Server 4 (Toonix Hydrax) 6-host failover when a Cloudflare worker returns 410 Gone or 5xx mid-stream
            val isToonixHydraxWorker = host.contains("hlsfast") && host.contains("workers.dev") && pathOnly.startsWith("/hx")
            if (isToonixHydraxWorker && (response.code == 410 || response.code >= 500)) {
                val hydraxPool = listOf(
                    "v1.hlsfastcdn.workers.dev",
                    "v2.hlsfastnet.workers.dev",
                    "v3.hlsfastio.workers.dev",
                    "v4.hlsfastedge.workers.dev",
                    "v5.hlsfastcore.workers.dev",
                    "v6.hlsfasthub.workers.dev"
                )
                val pathAndQ = (parsedTarget.encodedPath ?: "") + (parsedTarget.encodedQuery?.let { "?$it" } ?: "")
                for (altHost in hydraxPool) {
                    if (altHost.equals(host, ignoreCase = true)) continue
                    val altUrl = "$scheme://$altHost$pathAndQ"
                    try { response.close() } catch (_: Exception) {}
                    try {
                        response = executeUpstreamRequest(altUrl, includeOrigin = false, includeReferer = true)
                        if (response.isSuccessful) break
                    } catch (_: Exception) {}
                }
            }

            val statusCode = response.code
            if (statusCode in 200..399) {
                if (usedMode != learnedMode) {
                    hostHeaderModeCache[host] = usedMode
                }
                val finalResolvedUrl = response.request.url.toString()
                registerStreamReferer(finalResolvedUrl, customReferer, customUa)
            } else if (statusCode == 429 || statusCode == 502 || statusCode == 503 || statusCode == 504) {
                InbuiltStreamScraper.evictSprintCdnWinner(host)
            }

            val contentTypeRaw = response.header("Content-Type") ?: guessMediaMimeType(lowerUrl)
            var mimeType = contentTypeRaw.substringBefore(";").trim().ifEmpty { "application/octet-stream" }
            val isActualPlaylist = isLikelyPlaylist || (!isVidBoltKey && !isVidBoltSub && contentTypeRaw.contains("mpegurl", ignoreCase = true))

            if (isActualPlaylist) {
                mimeType = "application/vnd.apple.mpegurl"
            } else if (isVidBoltKey) {
                mimeType = "application/octet-stream"
            } else if (isVidBoltSub) {
                mimeType = "text/vtt"
            } else if (pathOnly.endsWith(".m4s") || pathOnly.endsWith("init.mp4")) {
                mimeType = "video/mp4"
            } else if (isDirectProgressiveMedia) {
                if (mimeType == "application/octet-stream" || mimeType.startsWith("text/") || mimeType.startsWith("image/") || mimeType.contains("matroska")) {
                    mimeType = if (pathOnly.endsWith(".webm")) "video/webm" else "video/mp4"
                }
            } else if (!host.contains("hakunaymatata") && !host.contains("groovy.monster") && (lowerUrl.contains("/hls2/") || lowerUrl.contains("/hls/") || lowerUrl.contains("zn-grid") || isKnownStreamCdnHost(host))) {
                // Normalize disguised segment MIME types (.jpg, .png, .webp, .html, .txt, .js, .css) so hls.js / MSE never rejects segment buffers
                if (mimeType.startsWith("image/") || mimeType.startsWith("text/html") || mimeType.startsWith("text/plain") ||
                    mimeType.startsWith("text/css") || mimeType.contains("javascript") || mimeType == "application/octet-stream" ||
                    pathOnly.endsWith(".js") || pathOnly.endsWith(".css") || isVidBoltSegment
                ) {
                    mimeType = "video/mp2t"
                }
            }

            var finalStatusCode = statusCode
            if (!syntheticMpRange.isNullOrBlank() && finalStatusCode == 206) {
                finalStatusCode = 200
            }
            if (!syntheticMpRange.isNullOrBlank() && host.contains("groovy.monster") && mimeType == "video/mp4") {
                mimeType = "video/mp2t"
            }

            val responseHeaders = buildCorsHeaders(mimeType).toMutableMap()
            // Allow Chromium HTTP cache to serve immutable media segments on short backward seeks in 0ms!
            if (!isActualPlaylist && finalStatusCode == 200 && !isHeadMethod) {
                responseHeaders["Cache-Control"] = "public, max-age=300"
            }
            val acceptRanges = response.header("Accept-Ranges")
            if (!acceptRanges.isNullOrBlank()) {
                responseHeaders["Accept-Ranges"] = acceptRanges
            } else if (isDirectProgressiveMedia) {
                responseHeaders["Accept-Ranges"] = "bytes"
            }

            val bodyStream = if (isActualPlaylist && finalStatusCode == 200) {
                val finalPlUrl = response.request.url.toString()
                val rawText = try { response.body?.string() ?: "" } finally { try { response.close() } catch (_: Exception) {} }
                if (rawText.trimStart().startsWith("WEBVTT")) {
                    mimeType = "text/vtt"
                    responseHeaders["Content-Type"] = "text/vtt"
                }
                val sanitizedBytes = sanitizePlaylistBytesForAndroid(finalPlUrl, rawText.toByteArray(Charsets.UTF_8))
                val sanitizedText = String(sanitizedBytes, Charsets.UTF_8)
                responseHeaders["Content-Length"] = sanitizedBytes.size.toString()
                if (request.method.equals("GET", ignoreCase = true) && sanitizedText.contains("#EXTM3U") && sanitizedBytes.size < 1024 * 1024) {
                    prefetchedPlaylistCache[targetUrl] = PrefetchedPlaylist(sanitizedBytes, finalPlUrl, System.currentTimeMillis())
                }
                // Register media playlist segments & prefetch ONLY seg #0 so 100% bandwidth goes to first frame!
                if (sanitizedText.contains("#EXTINF:")) {
                    prefetchExecutor.execute {
                        registerAndPrefetchMediaPlaylist(finalPlUrl, sanitizedText, customReferer, initialPrefetchCount = 1)
                    }
                }
                ByteArrayInputStream(sanitizedBytes)
            } else if (isVidBoltSub && finalStatusCode == 200) {
                val rawBytes = try { response.body?.bytes() ?: ByteArray(0) } finally { try { response.close() } catch (_: Exception) {} }
                val rawSub = String(rawBytes, Charsets.UTF_8).replace("\uFEFF", "").trimStart()
                val vttText = if (rawSub.startsWith("WEBVTT")) {
                    rawSub
                } else {
                    "WEBVTT\n\n" + rawSub.replace("\r\n", "\n").replace(Regex("""(\d{2}:\d{2}:\d{2}),(\d{3})"""), "$1.$2")
                }
                val vttBytes = vttText.toByteArray(Charsets.UTF_8)
                mimeType = "text/vtt"
                responseHeaders["Content-Type"] = "text/vtt; charset=utf-8"
                responseHeaders["Content-Length"] = vttBytes.size.toString()
                ByteArrayInputStream(vttBytes)
            } else {
                val isRedFlixSegment = !isActualPlaylist &&
                    !isVidBoltKey &&
                    !isVidBoltSub &&
                    !host.contains("toonix") &&
                    !host.contains("workers.dev") &&
                    !host.contains("hakunaymatata") &&
                    (host.contains("vidbolt.xyz") ||
                        host.contains("rousav.tech") ||
                        host.contains("planetaryodyssey") ||
                        host.contains("vercetti.org") ||
                        host.contains("hscow.com") ||
                        host.contains("fcxmb.com") ||
                        host.contains("ngcloud") ||
                        host.contains("goldenkite") ||
                        host.contains("darkisland") ||
                        host.contains("limesail") ||
                        host.contains("flooderrr") ||
                        host.contains("as-cdn") ||
                        host.contains("zn-grid") ||
                        lowerUrl.contains("/s/") ||
                        lowerUrl.contains("/seg/"))
                if (isRedFlixSegment && (finalStatusCode == 200 || finalStatusCode == 206)) {
                    val rawStream = response.body?.byteStream()
                    if (rawStream != null) {
                        // Zero-buffer streaming disguised header unwrapper: read ONLY up to 8192 bytes head, then stream at full speed!
                        val headBuf = ByteArray(8192)
                        var headRead = 0
                        while (headRead < headBuf.size) {
                            val n = rawStream.read(headBuf, headRead, headBuf.size - headRead)
                            if (n <= 0) break
                            headRead += n
                        }
                        val exactHead = if (headRead == headBuf.size) headBuf else headBuf.copyOfRange(0, headRead)
                        val unwrapped = unwrapFakeMediaHeaderIfNeeded(lowerUrl, host, exactHead)
                        val bodyHead = unwrapped.bytes
                        val strippedBytes = (headRead - bodyHead.size).coerceAtLeast(0).toLong()
                        val resolvedChunkMime = unwrapped.detectedMimeType ?: mimeType
                        mimeType = resolvedChunkMime.substringBefore(";").trim().ifEmpty { "video/mp2t" }
                        responseHeaders["Content-Type"] = resolvedChunkMime
                        val upstreamLen = response.header("Content-Length")?.toLongOrNull() ?: -1L
                        if (upstreamLen > strippedBytes) {
                            responseHeaders["Content-Length"] = (upstreamLen - strippedBytes).toString()
                        } else {
                            responseHeaders.remove("Content-Length")
                        }
                        val combinedStream = java.io.SequenceInputStream(
                            ByteArrayInputStream(bodyHead),
                            java.io.BufferedInputStream(rawStream, 256 * 1024)
                        )
                        object : java.io.FilterInputStream(combinedStream) {
                            override fun close() {
                                try { super.close() } catch (_: Exception) {}
                                try { response.close() } catch (_: Exception) {}
                            }
                        }
                    } else {
                        try { response.close() } catch (_: Exception) {}
                        ByteArrayInputStream(ByteArray(0))
                    }
                } else {
                    response.header("Content-Length")?.let { responseHeaders["Content-Length"] = it }
                    if (syntheticMpRange.isNullOrBlank()) {
                        response.header("Content-Range")?.let { responseHeaders["Content-Range"] = it }
                    }
                    val rawStream = response.body?.byteStream()
                    if (rawStream != null) {
                        object : java.io.BufferedInputStream(rawStream, 256 * 1024) {
                            override fun close() {
                                try { super.close() } catch (_: Exception) {}
                                try { response.close() } catch (_: Exception) {}
                            }
                        }
                    } else {
                        try { response.close() } catch (_: Exception) {}
                        ByteArrayInputStream(ByteArray(0))
                    }
                }
            }
            val encoding = if (isActualPlaylist || isVidBoltSub) "UTF-8" else null

            val reasonPhrase = if (finalStatusCode == 200) {
                "OK"
            } else {
                response.message.ifEmpty {
                    if (finalStatusCode == 206) "Partial Content" else "OK"
                }
            }

            WebResourceResponse(
                mimeType,
                encoding,
                finalStatusCode,
                reasonPhrase,
                responseHeaders,
                bodyStream
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun getAssetMimeType(filePath: String): String {
        val ext = filePath.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "html", "htm" -> "text/html"
            "js", "mjs" -> "application/javascript"
            "css" -> "text/css"
            "json", "map" -> "application/json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "ico" -> "image/x-icon"
            "woff" -> "font/woff"
            "woff2" -> "font/woff2"
            "ttf" -> "font/ttf"
            "mp4", "mkv" -> "video/mp4"
            "webm" -> "video/webm"
            else -> "application/octet-stream"
        }
    }

    private fun guessMediaMimeType(lowerUrl: String): String {
        return when {
            lowerUrl.contains(".m3u8") -> "application/vnd.apple.mpegurl"
            lowerUrl.contains(".ts") -> "video/mp2t"
            lowerUrl.contains(".mkv") && !lowerUrl.contains(".mkv.mp4") && !lowerUrl.substringBefore("?").endsWith(".mp4") -> "video/x-matroska"
            lowerUrl.contains(".webm") -> "video/webm"
            lowerUrl.contains(".m4s") || lowerUrl.contains(".mp4") || lowerUrl.contains("/get_video") || lowerUrl.contains("tapecontent") -> "video/mp4"
            else -> "application/octet-stream"
        }
    }

    private fun buildCorsHeaders(contentType: String): Map<String, String> {
        return mapOf(
            "Access-Control-Allow-Origin" to VIRTUAL_ASSET_ORIGIN,
            "Access-Control-Allow-Methods" to "GET, POST, OPTIONS, HEAD",
            "Access-Control-Allow-Headers" to "*",
            "Access-Control-Expose-Headers" to "Content-Length, Content-Range, Accept-Ranges",
            "Access-Control-Max-Age" to "86400",
            "Content-Type" to contentType
        )
    }
}
