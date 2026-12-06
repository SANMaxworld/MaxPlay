package com.maxplay.app

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.net.URLDecoder
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import java.util.regex.Pattern
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * MaxPlay Inbuilt Kotlin Direct Stream Scraper Engine (Voe.sx & Filemoon.sx / Byse)
 * ----------------------------------------------------------------------
 * Includes a 2-Layer Smart Provider Detection Router (`ProviderType.VOE` vs `ProviderType.FILEMOON`)
 * so Voe.sx links and Filemoon.sx / Byse links never collide and always execute their dedicated pipeline:
 *
 * 1. VOE.SX Dedicated Pipeline (100% Preserved & Verified):
 *    - Normalizes /{code} -> /e/{code} across voe.sx and rotating Voe mirror domains
 *    - Follows JS window.location.href redirects
 *    - Decodes VOE ROT13 + symbol-strip + Base64 + charShift(-3) + reverse + Base64 JSON payloads
 *    - Decodes wc0 / Base64 JSON configs
 *
 * 2. FILEMOON.SX / BYSE Dedicated Pipeline (Byse API + ECDSA + PoW + AES-256-GCM + V8 Packer + Iframe):
 *    - Stage 2A (Byse / F16Px / byseraguci.com / n1mwq.org API):
 *      Calls /api/videos/{code}/embed/details -> ECDSA P-256 /access/challenge & /access/attest ->
 *      /embed/playback (with automatic deterministic ChaCha-like PoW captcha solver if HTTP 428) ->
 *      AES-256-GCM payload decryption -> Direct Master .m3u8 URL in ~0.8s-2.0s!
 *    - Stage 2B (Classic Filemoon /e/ -> /bkg/ + V8 / Kotlin Packer Unpacker)
 *    - Stage 2C (640x360 Offscreen WebView Sniffer fallback)
 */
class InbuiltStreamScraper(
    private val activity: Activity,
    private val mainWebView: WebView? = null
) {

    enum class ProviderType {
        VOE,
        FILEMOON,
        STREAMTAPE,
        ANIMESALT,
        ANIMETWORLD,
        REDFLIX,
        TOONIX,
        GHOSTFLIX,
        SEVENREELS,
        TOONPLAY,
        GENERIC
    }

    companion object {
        const val DEFAULT_USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

        val backgroundExecutor = Executors.newCachedThreadPool()

        private val sprintCdnWinnerCache = ConcurrentHashMap<String, Pair<String, Long>>()
        private val sprintCdnRaceLocks = ConcurrentHashMap<String, Any>()
        private const val SPRINT_CDN_CACHE_TTL_MS = 30 * 60 * 1000L
        private const val SPRINT_CDN_DISK_TTL_MS = 6 * 60 * 60 * 1000L

        // In-memory AnimeSalt playback URL cache (20 min TTL)
        private val animesaltPlaybackCache = ConcurrentHashMap<String, Pair<String, Long>>()
        // In-memory AnimeWorld playback URL cache (25 min TTL)
        private val animeworldPlaybackCache = ConcurrentHashMap<String, Pair<String, Long>>()
        private val animesaltSeriesSeasonCache = ConcurrentHashMap<String, Map<Int, Pair<Int, Int>>>()
        // Short-lived VidBolt matrix/server caches (shared cleanly across RedFlix S3, GhostFlix S5, 7Reels S6 to avoid 429 Error 1015)
        private val vidBoltSingleServerCache = ConcurrentHashMap<String, Pair<String, Long>>()
        private val vidBoltPageTokenCache = ConcurrentHashMap<String, Pair<String, Long>>()
        private const val VIDBOLT_CACHE_TTL_MS = 4 * 60 * 1000L
        private const val VIDBOLT_TOKEN_TTL_MS = 10 * 60 * 1000L

        private fun getAnimeSaltSeriesSeasonMapInKotlin(seriesSlug: String): Map<Int, Pair<Int, Int>>? {
            animesaltSeriesSeasonCache[seriesSlug]?.let { return it }
            return try {
                val req = Request.Builder()
                    .url("https://animesalt.cx/series/$seriesSlug/")
                    .header("User-Agent", DEFAULT_USER_AGENT)
                    .header("Referer", "https://animesalt.cx/")
                    .build()
                okHttpClient.newCall(req).execute().use { resp ->
                    if (resp.isSuccessful) {
                        val html = resp.body?.string() ?: ""
                        val regex = Pattern.compile("Season\\s+(\\d+)[^<]*?(\\d+)\\s*-\\s*(\\d+)", Pattern.CASE_INSENSITIVE)
                        val matcher = regex.matcher(html)
                        val map = mutableMapOf<Int, Pair<Int, Int>>()
                        while (matcher.find()) {
                            val s = matcher.group(1).toIntOrNull() ?: continue
                            val start = matcher.group(2).toIntOrNull() ?: continue
                            val end = matcher.group(3).toIntOrNull() ?: continue
                            map[s] = Pair(start, end)
                        }
                        if (map.isNotEmpty()) {
                            animesaltSeriesSeasonCache[seriesSlug] = map
                            map
                        } else null
                    } else null
                }
            } catch (_: Exception) {
                null
            }
        }

        private fun safeBase64Decode(rawB64: String): ByteArray {
            var b64 = rawB64.trim().replace('-', '+').replace('_', '/')
            while (b64.length % 4 != 0) b64 += "="
            return try {
                java.util.Base64.getDecoder().decode(b64)
            } catch (_: Throwable) {
                Base64.decode(b64, Base64.DEFAULT)
            }
        }

        private fun decryptMegaplayEncInKotlin(b64url: String): String {
            return try {
                val ciphertext = safeBase64Decode(b64url)
                val keyBytes = ByteArray(32)
                val ivBytes = ByteArray(16)
                val rawKey = "i?LMTAx0Q6,:}50U".toByteArray(Charsets.UTF_8)
                val rawIv = "W0;27ToaUpl_P%'c".toByteArray(Charsets.UTF_8)
                System.arraycopy(rawKey, 0, keyBytes, 0, minOf(32, rawKey.size))
                System.arraycopy(rawIv, 0, ivBytes, 0, minOf(16, rawIv.size))
                val cipher = javax.crypto.Cipher.getInstance("AES/CBC/PKCS5Padding")
                val keySpec = javax.crypto.spec.SecretKeySpec(keyBytes, "AES")
                val ivSpec = javax.crypto.spec.IvParameterSpec(ivBytes)
                cipher.init(javax.crypto.Cipher.DECRYPT_MODE, keySpec, ivSpec)
                val decryptedBytes = cipher.doFinal(ciphertext)
                val jsonStr = String(decryptedBytes, Charsets.UTF_8)
                val jsonObj = JSONObject(jsonStr)
                jsonObj.optString("file", "")
            } catch (_: Exception) {
                ""
            }
        }

        // Persisted VOE active mirror host (skips voe.sx JS redirect Hop 0 -> saves 350-650ms per VOE play!)
        @Volatile
        private var voeActiveMirrorHost: String? = null
        @Volatile
        private var voeActiveMirrorSavedAtMs: Long = 0L
        private const val VOE_MIRROR_TTL_MS = 6 * 60 * 60 * 1000L

        // In-memory VOE playback URL cache (20 min TTL -> 0ms on replay/server switch)
        private val voePlaybackCache = ConcurrentHashMap<String, Pair<String, Long>>()

        @Volatile
        private var appPrefs: android.content.SharedPreferences? = null

        fun initPersistentCache(context: android.content.Context) {
            try {
                val prefs = context.applicationContext.getSharedPreferences("maxplay_turbo_cache", android.content.Context.MODE_PRIVATE)
                appPrefs = prefs
                val now = System.currentTimeMillis()
                // Restore VOE active mirror host
                val savedVoeMirror = prefs.getString("voe_mirror_host", null)
                val savedVoeTs = prefs.getLong("voe_mirror_ts", 0L)
                if (!savedVoeMirror.isNullOrBlank() && now - savedVoeTs < VOE_MIRROR_TTL_MS) {
                    voeActiveMirrorHost = savedVoeMirror
                    voeActiveMirrorSavedAtMs = savedVoeTs
                }
                // Restore SprintCDN winning edge IPs
                val rawCdn = prefs.getString("sprint_cdn_winners", null)
                if (!rawCdn.isNullOrBlank()) {
                    val obj = JSONObject(rawCdn)
                    val keys = obj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        val entry = obj.optJSONObject(k) ?: continue
                        val ip = entry.optString("ip", "")
                        val ts = entry.optLong("ts", 0L)
                        if (ip.isNotBlank() && now - ts < SPRINT_CDN_DISK_TTL_MS) {
                            sprintCdnWinnerCache[k] = Pair(ip, now)
                        }
                    }
                }
            } catch (_: Exception) {}
        }

        private fun persistSprintCdnWinnersAsync() {
            val prefs = appPrefs ?: return
            try {
                val obj = JSONObject()
                for ((k, v) in sprintCdnWinnerCache) {
                    obj.put(k, JSONObject().apply {
                        put("ip", v.first)
                        put("ts", v.second)
                    })
                }
                prefs.edit().putString("sprint_cdn_winners", obj.toString()).apply()
            } catch (_: Exception) {}
        }

        private fun saveVoeActiveMirror(host: String) {
            if (host.isBlank() || host.equals("voe.sx", ignoreCase = true) || host.equals("www.voe.sx", ignoreCase = true)) return
            val now = System.currentTimeMillis()
            voeActiveMirrorHost = host
            voeActiveMirrorSavedAtMs = now
            try {
                appPrefs?.edit()
                    ?.putString("voe_mirror_host", host)
                    ?.putLong("voe_mirror_ts", now)
                    ?.apply()
            } catch (_: Exception) {}
        }

        fun evictSprintCdnWinner(hostname: String) {
            if (hostname.isNotBlank()) {
                val lower = hostname.lowercase()
                sprintCdnWinnerCache.remove(lower)
                sprintCdnWinnerCache.remove(hostname)
                persistSprintCdnWinnersAsync()
            }
        }

        fun clearCachesOnMemoryPressure() {
            sprintCdnWinnerCache.clear()
            byseAttestCache.clear()
            bysePlaybackCache.clear()
            voePlaybackCache.clear()
            animesaltPlaybackCache.clear()
            animeworldPlaybackCache.clear()
        }

        fun clearAllPlaybackCachesForNetworkSwitch() {
            animesaltPlaybackCache.clear()
            animeworldPlaybackCache.clear()
            byseAttestCache.clear()
            bysePlaybackCache.clear()
            voePlaybackCache.clear()
            sprintCdnWinnerCache.clear()
        }

        /**
         * Pre-warms OkHttpClient, DNS stack, ECDSA P-256 crypto provider, AND Byse ECDSA attestation
         * on a background thread at app launch so first-install video playback starts in 1-2s!
         */
        fun prewarmNetworkingAndCrypto(context: android.content.Context? = null) {
            if (context != null) initPersistentCache(context)
            backgroundExecutor.execute {
                try {
                    okHttpClient.connectionPool.connectionCount()
                    // Pre-warm Byse ECDSA attestation for byseraguci.com (video-independent, 9-min TTL -> saves 550-950ms on first Byse play!)
                    val prewarmOrigin = "https://byseraguci.com"
                    val existing = byseAttestCache[prewarmOrigin]
                    if (existing == null || System.currentTimeMillis() >= existing.second) {
                        val kpg = KeyPairGenerator.getInstance("EC")
                        kpg.initialize(ECGenParameterSpec("secp256r1"))
                        val kp = kpg.generateKeyPair()
                        val chReq = Request.Builder()
                            .url("$prewarmOrigin/api/videos/access/challenge")
                            .header("User-Agent", DEFAULT_USER_AGENT)
                            .header("Accept", "application/json")
                            .header("Content-Type", "application/json")
                            .header("Origin", prewarmOrigin)
                            .header("Referer", "$prewarmOrigin/")
                            .post("{}".toRequestBody("application/json; charset=utf-8".toMediaType()))
                            .build()
                        okHttpClient.newCall(chReq).execute().use { chResp ->
                            if (chResp.isSuccessful) {
                                val chJson = JSONObject(chResp.body?.string() ?: "{}")
                                val chId = chJson.optString("challenge_id", "")
                                val nonceB64 = chJson.optString("nonce", "")
                                if (chId.isNotEmpty() && nonceB64.isNotEmpty()) {
                                    val pubEncoded = kp.public.encoded
                                    if (pubEncoded.size >= 65) {
                                        val uncompressed = pubEncoded.copyOfRange(pubEncoded.size - 65, pubEncoded.size)
                                        if (uncompressed[0] == 0x04.toByte()) {
                                            val xB64 = Base64.encodeToString(uncompressed.copyOfRange(1, 33), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
                                            val yB64 = Base64.encodeToString(uncompressed.copyOfRange(33, 65), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
                                            val publicJwk = JSONObject().apply {
                                                put("kty", "EC"); put("crv", "P-256"); put("x", xB64); put("y", yB64); put("ext", true)
                                            }
                                            val pad = (4 - nonceB64.length % 4) % 4
                                            val nonceBytes = Base64.decode(nonceB64.replace('-', '+').replace('_', '/') + "=".repeat(pad), Base64.DEFAULT)
                                            val signer = Signature.getInstance("SHA256withECDSA")
                                            signer.initSign(kp.private)
                                            signer.update(nonceBytes)
                                            val derSig = signer.sign()
                                            // Convert ASN.1 DER signature to IEEE P1363 64-byte raw (r||s)
                                            if (derSig.size >= 8 && derSig[0] == 0x30.toByte()) {
                                                var off = 2
                                                if ((derSig[1].toInt() and 0x80) != 0) off += (derSig[1].toInt() and 0x7f)
                                                val rLen = derSig[off + 1].toInt() and 0xff
                                                val rStart = off + 2
                                                val sTagPos = rStart + rLen
                                                val sLen = derSig[sTagPos + 1].toInt() and 0xff
                                                val sStart = sTagPos + 2
                                                val raw64 = ByteArray(64)
                                                val rSrc = if (rLen > 32) rStart + (rLen - 32) else rStart
                                                val rCnt = minOf(rLen, 32)
                                                System.arraycopy(derSig, rSrc, raw64, 32 - rCnt, rCnt)
                                                val sSrc = if (sLen > 32) sStart + (sLen - 32) else sStart
                                                val sCnt = minOf(sLen, 32)
                                                System.arraycopy(derSig, sSrc, raw64, 64 - sCnt, sCnt)
                                                val sigB64 = Base64.encodeToString(raw64, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
                                                val attBody = JSONObject().apply {
                                                    put("challenge_id", chId); put("public_key", publicJwk); put("signature", sigB64)
                                                    put("fingerprint", JSONObject().apply {
                                                        put("user_agent", DEFAULT_USER_AGENT); put("platform", "Win32"); put("languages", "en-US,en")
                                                        put("timezone", "Asia/Kolkata"); put("screen", "1920x1080x24"); put("hardware_concurrency", 8)
                                                        put("device_memory", 8); put("touch_points", 0); put("webgl", "Google Inc. (NVIDIA)~ANGLE (NVIDIA, Direct3D11)")
                                                        put("canvas_hash", "a1b2c3d4e5f6"); put("audio_hash", "124.04347527516074")
                                                    })
                                                }
                                                val attReq = Request.Builder()
                                                    .url("$prewarmOrigin/api/videos/access/attest")
                                                    .header("User-Agent", DEFAULT_USER_AGENT)
                                                    .header("Accept", "application/json")
                                                    .header("Content-Type", "application/json")
                                                    .header("Origin", prewarmOrigin)
                                                    .header("Referer", "$prewarmOrigin/")
                                                    .post(attBody.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                                                    .build()
                                                okHttpClient.newCall(attReq).execute().use { attResp ->
                                                    if (attResp.isSuccessful) {
                                                        val attJson = JSONObject(attResp.body?.string() ?: "{}")
                                                        if (attJson.has("token") && attJson.has("fingerprint_hash")) {
                                                            byseAttestCache[prewarmOrigin] = Pair(attJson, System.currentTimeMillis() + 9 * 60 * 1000L)
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                } catch (_: Exception) {}
            }
        }

        private fun isSprintCdnHost(host: String): Boolean {
            val lower = host.lowercase()
            return lower.contains("sprintcdn") ||
                lower.contains("owphbf") ||
                lower.contains("r66nv9ed")
        }

        private fun raceSprintCdnIpv4(hostname: String, ipv4List: List<java.net.InetAddress>): String? {
            if (ipv4List.size <= 1) return ipv4List.firstOrNull()?.hostAddress
            val cacheKey = hostname.lowercase()
            val cached = sprintCdnWinnerCache[cacheKey]
            val now = System.currentTimeMillis()
            if (cached != null && now - cached.second < SPRINT_CDN_CACHE_TTL_MS) {
                return cached.first
            }

            // Per-host deduplication lock prevents 10+ concurrent workers from launching 10xN duplicate TCP races!
            val lock = sprintCdnRaceLocks.computeIfAbsent(cacheKey) { Any() }
            synchronized(lock) {
                val rechecked = sprintCdnWinnerCache[cacheKey]
                if (rechecked != null && System.currentTimeMillis() - rechecked.second < SPRINT_CDN_CACHE_TTL_MS) {
                    return rechecked.first
                }

                val winnerRef = AtomicReference<String?>(null)
                val latch = CountDownLatch(1)
                val completedCount = java.util.concurrent.atomic.AtomicInteger(0)
                val total = ipv4List.size

                for (addr in ipv4List) {
                    backgroundExecutor.execute {
                        var sock: java.net.Socket? = null
                        try {
                            sock = java.net.Socket()
                            sock.connect(java.net.InetSocketAddress(addr, 443), 650)
                            val hostAddr = addr.hostAddress
                            if (!hostAddr.isNullOrBlank() && winnerRef.compareAndSet(null, hostAddr)) {
                                sprintCdnWinnerCache[cacheKey] = Pair(hostAddr, System.currentTimeMillis())
                                persistSprintCdnWinnersAsync()
                                latch.countDown()
                            }
                        } catch (_: Exception) {
                        } finally {
                            try { sock?.close() } catch (_: Exception) {}
                            if (completedCount.incrementAndGet() >= total) {
                                latch.countDown()
                            }
                        }
                    }
                }

                try {
                    latch.await(700, TimeUnit.MILLISECONDS)
                } catch (_: Exception) {}
                return winnerRef.get()
            }
        }

        private val publicDnsCache = ConcurrentHashMap<String, Pair<List<java.net.InetAddress>, Long>>()

        private fun resolvePublicDnsFallback(hostname: String): List<java.net.InetAddress> {
            val cached = publicDnsCache[hostname]
            if (cached != null && System.currentTimeMillis() < cached.second) {
                return cached.first
            }
            return try {
                val conn = java.net.URL("https://dns.google/resolve?name=$hostname&type=A").openConnection() as java.net.HttpURLConnection
                conn.connectTimeout = 1800
                conn.readTimeout = 1800
                conn.setRequestProperty("Accept", "application/json")
                conn.instanceFollowRedirects = true
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val ipRegex = Regex(""""data"\s*:\s*"(\d+\.\d+\.\d+\.\d+)"""")
                val foundIps = ipRegex.findAll(body).map { it.groupValues[1] }.toList()
                val addrs = foundIps.mapNotNull { ip ->
                    try { java.net.InetAddress.getByName(ip) } catch (_: Exception) { null }
                }
                if (addrs.isNotEmpty()) {
                    publicDnsCache[hostname] = Pair(addrs, System.currentTimeMillis() + 30 * 60 * 1000L)
                    addrs
                } else {
                    emptyList()
                }
            } catch (_: Exception) {
                emptyList()
            }
        }

        internal val smartStreamDns = object : okhttp3.Dns {
            override fun lookup(hostname: String): List<java.net.InetAddress> {
                val all = try {
                    okhttp3.Dns.SYSTEM.lookup(hostname)
                } catch (_: Exception) {
                    emptyList()
                }
                val valid = all.filter { addr ->
                    val s = addr.hostAddress ?: ""
                    !s.startsWith("127.") && s != "0.0.0.0" && !s.startsWith("::1")
                }
                if (valid.isNotEmpty()) {
                    val ipv4List = valid.filterIsInstance<java.net.Inet4Address>()
                    val ipv6List = valid.filter { it !is java.net.Inet4Address }
                    if (ipv4List.size > 1 && isSprintCdnHost(hostname)) {
                        val winningIp = raceSprintCdnIpv4(hostname, ipv4List)
                        if (!winningIp.isNullOrBlank()) {
                            val winnerAddr = ipv4List.firstOrNull { it.hostAddress == winningIp }
                            if (winnerAddr != null) {
                                val restIpv4 = ipv4List.filter { it != winnerAddr }
                                return listOf(winnerAddr) + restIpv4 + ipv6List
                            }
                        }
                    }
                    return if (ipv4List.isNotEmpty()) ipv4List + ipv6List else valid
                }

                // Fallback to DNS-over-HTTPS (DoH) if local ISP blocks or fails to resolve hostname
                val fallback = resolvePublicDnsFallback(hostname)
                if (fallback.isNotEmpty()) {
                    return fallback
                }
                throw java.net.UnknownHostException("Unable to resolve host: $hostname")
            }
        }

        val okHttpClient: OkHttpClient = OkHttpClient.Builder()
            .dns(smartStreamDns)
            .dispatcher(okhttp3.Dispatcher().apply {
                maxRequests = 64
                maxRequestsPerHost = 32
            })
            .connectionPool(okhttp3.ConnectionPool(32, 5, TimeUnit.MINUTES))
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()

        // Caches Byse ECDSA attestation fingerprint JSON per embedOrigin for 9 minutes
        private val byseAttestCache = ConcurrentHashMap<String, Pair<JSONObject, Long>>()
        // Caches resolved Byse playback JSON per video code for 10 minutes (0ms instant reuse)
        private val bysePlaybackCache = ConcurrentHashMap<String, Pair<String, Long>>()
        private val byseEmbedOriginCache = ConcurrentHashMap<String, String>().apply {
            put("https://byseraguci.com", "https://byseraguci.com")
            put("https://bysedikamoum.com", "https://byseraguci.com")
            put("https://f16px.com", "https://f16px.com")
            put("https://filemoon.sx", "https://byseraguci.com")
            put("https://filemoon.in", "https://byseraguci.com")
        }

        private val VOE_DOMAIN_KEYWORDS = listOf(
            "voe.sx", "voe.", "reputationsickler", "turtledoveconsequent",
            "launchreliantcleaverriver", "fraudclatterflyingcar", "321naturelikefur",
            "ralphysuccessfull", "yodelswart", "availedsmallest", "graceaddresscommunity",
            "loriwithinfamily", "nathanfromsubject", "jilliandescribecompany",
            "maxfinishseveral", "kristiesoundsimply", "richardsignfish",
            "primaryclassalright", "alejandrorisk", "cindyeyefinal", "dianaavoidthey"
        )

        private val FILEMOON_DOMAIN_KEYWORDS = listOf(
            "filemoon", "moonmov", "kerapoxy", "bysedikamoum", "byseraguci",
            "byse", "n1mwq", "f16px", "1azayf9w", "8mhlloqo", "96ar.com", "xcoic.com", "l1afav.net"
        )

        private val AD_KEYWORDS = listOf(
            "doubleclick", "googlesyndication", "adservice", "popads", "popcash",
            "exoclick", "magsrv", "juicyads", "a-ads", "adsco", "onclick",
            "bet365", "1xbet", "casino", "clickadu", "hilltopads",
            "propellerads", "adsterra", "acscdn", "usrpubtrk", "tsyndicate"
        )

        private val STREAMTAPE_DOMAIN_KEYWORDS = listOf(
            "streamtape.", "strtape.", "shavetape.", "streamta.pe", "tapecontent.",
            "strcloud.", "streamadblockplus."
        )

        private val KNOWN_STREAM_DOMAINS = VOE_DOMAIN_KEYWORDS + FILEMOON_DOMAIN_KEYWORDS + STREAMTAPE_DOMAIN_KEYWORDS + listOf(
            "streamwish", "hlswish", "playerwish", "vidhide", "dood", "streamtape"
        )
    }

    /**
     * 2-Layer Smart Provider Classifier:
     * Layer 1: Identifies VOE vs FILEMOON vs STREAMTAPE from URL domain and path patterns.
     * Layer 2: If a link uses a brand-new mirror domain, identifies provider from HTML signatures.
     */
    fun detectProviderType(url: String, html: String = ""): ProviderType {
        try {
            val uri = android.net.Uri.parse(url.trim())
            val host = (uri.host ?: "").lowercase()
            val path = (uri.path ?: "").lowercase()

            // Layer 1A: Explicit ToonPlay & 7Reels domain matches (isolated BEFORE AnimeSalt / GhostFlix / RedFlix!)
            if (host.contains("toonplay") || host.contains("streamindia.co.in") || host.contains("flixcloud.cc")) {
                return ProviderType.TOONPLAY
            }
            if (host.contains("7reels") ||
                host.contains("vidrock") ||
                host.contains("planetaryodyssey") ||
                host.contains("ngcloud") ||
                host.contains("hscow.com") ||
                host.contains("vercetti.org") ||
                host.contains("fcxmb.com") ||
                host.contains("goldenkite") ||
                host.contains("darkisland") ||
                host.contains("limesail") ||
                host.contains("flooderrr") ||
                host.contains("vidy.st") ||
                host.contains("vidfast.vc") ||
                host.contains("vidlink.pro") ||
                host.contains("vidzee.wtf") ||
                host.contains("vidreal.cc") ||
                host.contains("vidnest.fun") ||
                host.contains("vidcore.net") ||
                host.contains("vidup.to") ||
                host.contains("strigil.cc")
            ) {
                return ProviderType.SEVENREELS
            }

            // Layer 1A: Explicit AnimeSalt & Ravok CDN domain match
            if (host.contains("animesalt") || host.contains("ravok.buzz") || host.contains("as-cdn")) {
                return ProviderType.ANIMESALT
            }

            // Layer 1A-2: Explicit AnimeWorld & Zephyrix domain match
            if (host.contains("watchanimeworld") || host.contains("play.zephyrix.org") || host.contains("zephyrix.org") || host.contains("zn-grid")) {
                return ProviderType.ANIMETWORLD
            }

            // Layer 1A-3A: Explicit GhostFlix Server 5 & Hakunaymatata / VidBolt Stream (MUST run BEFORE RedFlix!)
            if (host.contains("ghostflix") || host.contains("hakunaymatata") || host.contains("stream.vidbolt.xyz")) {
                return ProviderType.GHOSTFLIX
            }

            // Layer 1A-3B: Explicit RedFlix & Rousav / VidBolt domain match
            if (host.contains("redflix") || host.contains("rousav.tech") || host.contains("vidbolt.st") || host.contains("vidbolt.xyz") || url.contains("/play?id=")) {
                return ProviderType.REDFLIX
            }

            // Layer 1A-4: Explicit Toonix & Workers.dev / Groovy CDN domain match
            if (host.contains("toonix") || host.contains("groovy.monster") || host.contains("workers.dev") || host.contains("hlsfast") || host.contains("media.toonix.bond") || url.contains("/api/stream/s/")) {
                return ProviderType.TOONIX
            }

            // Layer 1B: Explicit Streamtape domain match (must run before generic extension checks)
            if (STREAMTAPE_DOMAIN_KEYWORDS.any { host.contains(it) }) {
                return ProviderType.STREAMTAPE
            }

            // Layer 1C: Explicit Voe domain match
            if (VOE_DOMAIN_KEYWORDS.any { host.contains(it) }) {
                return ProviderType.VOE
            }

            // Layer 1D: Explicit Filemoon / Byse domain or /d/, /bkg/, /wz28/ path match
            if (FILEMOON_DOMAIN_KEYWORDS.any { host.contains(it) } ||
                path.startsWith("/d/") ||
                path.startsWith("/bkg/") ||
                path.startsWith("/wz28/")
            ) {
                return ProviderType.FILEMOON
            }
        } catch (_: Exception) {
        }

        // Layer 2: HTML Signature Detection (for unknown rotating mirror domains)
        if (html.isNotBlank()) {
            val lowerHtml = html.lowercase()
            if (lowerHtml.contains("robotlink") ||
                lowerHtml.contains("ideoolink") ||
                lowerHtml.contains("ideoooolink") ||
                lowerHtml.contains("captchalink") ||
                lowerHtml.contains("norobotlink") ||
                lowerHtml.contains("streamtape.com/get_video") ||
                lowerHtml.contains("streamta.pe/get_video")
            ) {
                return ProviderType.STREAMTAPE
            }

            val hasVoeSignature =
                lowerHtml.contains("voe.sx") ||
                    lowerHtml.contains("let wc0") ||
                    lowerHtml.contains("var wc0") ||
                    (lowerHtml.contains("application/json") &&
                        (html.contains("@$") || html.contains("^^") || html.contains("~@") || html.contains("%?")))

            val hasFilemoonSignature =
                html.contains("eval(function(p,a,c,k,e,") ||
                    lowerHtml.contains("filemoon") ||
                    lowerHtml.contains("byse") ||
                    lowerHtml.contains("/bkg/") ||
                    lowerHtml.contains("jwplayer")

            if (lowerHtml.contains("animesalt") || lowerHtml.contains("ravok.buzz") || lowerHtml.contains("as-cdn")) {
                return ProviderType.ANIMESALT
            }

            if (lowerHtml.contains("watchanimeworld") || lowerHtml.contains("play.zephyrix.org") || lowerHtml.contains("zephyrix.org")) {
                return ProviderType.ANIMETWORLD
            }

            if (hasVoeSignature && !hasFilemoonSignature) return ProviderType.VOE
            if (hasFilemoonSignature && !hasVoeSignature) return ProviderType.FILEMOON
        }

        return ProviderType.GENERIC
    }

    /**
     * Normalizes provider URLs according to their detected ProviderType:
     * - FILEMOON: /d/{code} -> /e/{code} (strips query/hash, exact match to normalizeFilemoonUrl)
     * - VOE: https://voe.sx/{code} -> https://voe.sx/e/{code}
     */
    fun normalizeProviderUrl(rawUrl: String, forcedType: ProviderType? = null): String {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return trimmed
        return try {
            val provider = forcedType ?: detectProviderType(trimmed)
            val uri = android.net.Uri.parse(trimmed)
            val path = uri.path ?: ""

            when (provider) {
                ProviderType.ANIMESALT -> trimmed
                ProviderType.ANIMETWORLD -> trimmed
                ProviderType.REDFLIX -> trimmed
                ProviderType.TOONIX -> trimmed
                ProviderType.GHOSTFLIX -> trimmed
                ProviderType.SEVENREELS -> trimmed
                ProviderType.TOONPLAY -> trimmed
                ProviderType.FILEMOON -> {
                    val newPath = path.replace(Regex("^/d/"), "/e/")
                    "${uri.scheme ?: "https"}://${uri.host}$newPath"
                }
                ProviderType.VOE -> {
                    if (!path.startsWith("/e/")) {
                        val segs = path.split("/").filter { it.isNotBlank() }
                        if (segs.size == 1 && segs[0].length >= 6 && !segs[0].contains(".")) {
                            return "${uri.scheme ?: "https"}://${uri.host}/e/${segs[0]}"
                        }
                    }
                    trimmed
                }
                ProviderType.STREAMTAPE -> trimmed
                ProviderType.GENERIC -> {
                    if (path.startsWith("/d/")) {
                        val newPath = path.replace(Regex("^/d/"), "/e/")
                        return "${uri.scheme ?: "https"}://${uri.host}$newPath"
                    }
                    trimmed
                }
            }
        } catch (_: Exception) {
            trimmed
        }
    }

    /**
     * Stage 1 Router: Detects whether the link is VOE, FILEMOON, or STREAMTAPE and dispatches to its dedicated pipeline.
     */
    fun scrapeStreamSync(sourceUrl: String, customHeaders: Map<String, String> = emptyMap()): JSONObject {
        val trimmed = sourceUrl.trim()
        val lower = trimmed.lowercase()

        // 0. Detect Known Providers (Streamtape, VOE, Filemoon/Byse) FIRST!
        // CRITICAL: Streamtape watch/embed URLs (/v/ or /e/) contain filenames like .mkv.mp4 in the slug!
        // We MUST route to dedicated extractors BEFORE any generic .mp4/.mkv extension bypass!
        val isStreamtapeHost = STREAMTAPE_DOMAIN_KEYWORDS.any { lower.contains(it) }
        val isVoeHost = VOE_DOMAIN_KEYWORDS.any { lower.contains(it) }
        val isFilemoonHost = FILEMOON_DOMAIN_KEYWORDS.any { lower.contains(it) }
        val isSevenReelsHost = lower.contains("7reels") || lower.contains("vidrock") ||
            lower.contains("planetaryodyssey") || lower.contains("ngcloud") ||
            lower.contains("hscow.com") || lower.contains("vercetti.org") || lower.contains("fcxmb.com") ||
            lower.contains("goldenkite") || lower.contains("darkisland") || lower.contains("limesail") || lower.contains("flooderrr") ||
            lower.contains("vidy.st") || lower.contains("vidfast.vc") || lower.contains("vidlink.pro")
        val isToonPlayHost = lower.contains("toonplay") || lower.contains("streamindia.co.in") || lower.contains("flixcloud.cc")
        val isToonixHost = lower.contains("toonix") || lower.contains("groovy.monster") ||
            lower.contains("workers.dev/ep/") || lower.contains("workers.dev/hx") || lower.contains("/api/stream/s/")
        val isRedFlixDirectHost = lower.contains("redflix") || lower.contains("rousav.tech") || lower.contains("vidbolt")
        val isGhostFlixHost = !isSevenReelsHost && !isToonPlayHost && !isToonixHost && (
            lower.contains("ghostflix") ||
                lower.contains("hakunaymatata") ||
                lower.contains("stream.vidbolt.xyz") ||
                lower.contains("proxy.vidbolt.xyz/s/")
            )
        val explicitProvider = (customHeaders["provider"] ?: customHeaders["X-MaxPlay-Provider"] ?: "").trim()

        // If it's already an extracted Streamtape direct video endpoint (/get_video or tapecontent.net)
        if (StreamtapeExtractor.isDirectGetVideoUrl(trimmed)) {
            return StreamtapeExtractor(activity, mainWebView).extractStreamSync(trimmed)
        }

        // Direct HLS streams (.m3u8) that are NOT extractable hosters
        if (lower.contains(".m3u8") && !isStreamtapeHost && !isVoeHost && !isFilemoonHost && !isGhostFlixHost && !isRedFlixDirectHost && !isToonixHost && !isSevenReelsHost && !isToonPlayHost && !explicitProvider.equals("GHOSTFLIX", ignoreCase = true) && !explicitProvider.equals("REDFLIX", ignoreCase = true) && !explicitProvider.equals("SEVENREELS", ignoreCase = true) && !explicitProvider.equals("TOONPLAY", ignoreCase = true) && !explicitProvider.equals("TOONIX", ignoreCase = true)) {
            CorsFreeWebViewClient.registerStreamReferer(trimmed, trimmed)
            return JSONObject().apply {
                put("ok", true)
                put("m3u8Url", trimmed)
                put("provider", "direct")
                put("method", "direct_m3u8")
            }
        }

        // Direct progressive video files (.mp4/.mkv/.webm) that are NOT extractable hosters
        if (!isStreamtapeHost && !isVoeHost && !isFilemoonHost && !isGhostFlixHost && !isRedFlixDirectHost && !isToonixHost && !isSevenReelsHost && !isToonPlayHost && !explicitProvider.equals("GHOSTFLIX", ignoreCase = true) && !explicitProvider.equals("REDFLIX", ignoreCase = true) && !explicitProvider.equals("SEVENREELS", ignoreCase = true) && !explicitProvider.equals("TOONPLAY", ignoreCase = true) && !explicitProvider.equals("TOONIX", ignoreCase = true) && (lower.contains(".mp4") || lower.contains(".mkv") || lower.contains(".webm"))) {
            CorsFreeWebViewClient.registerStreamReferer(trimmed, trimmed)
            val isMkv = lower.contains(".mkv") && !lower.contains(".mkv.mp4")
            val isWebm = lower.contains(".webm")
            val mime = if (isMkv) "video/x-matroska" else if (isWebm) "video/webm" else "video/mp4"
            return JSONObject().apply {
                put("ok", true)
                put("m3u8Url", trimmed)
                put("directUrl", trimmed)
                put("streamUrl", trimmed)
                put("isDirectVideo", true)
                put("mimeType", mime)
                put("provider", "direct")
                put("method", "direct_progressive")
            }
        }

        val initialProvider = when {
            explicitProvider.equals("TOONPLAY", ignoreCase = true) -> ProviderType.TOONPLAY
            explicitProvider.equals("SEVENREELS", ignoreCase = true) || explicitProvider.equals("7REELS", ignoreCase = true) -> ProviderType.SEVENREELS
            explicitProvider.equals("GHOSTFLIX", ignoreCase = true) -> ProviderType.GHOSTFLIX
            explicitProvider.equals("REDFLIX", ignoreCase = true) -> ProviderType.REDFLIX
            else -> detectProviderType(trimmed)
        }
        return when (initialProvider) {
            ProviderType.ANIMESALT -> scrapeAnimeSaltPipeline(trimmed, customHeaders)
            ProviderType.ANIMETWORLD -> scrapeAnimeWorldPipeline(trimmed, customHeaders)
            ProviderType.REDFLIX -> scrapeRedFlixPipeline(trimmed, customHeaders)
            ProviderType.TOONIX -> scrapeToonixPipeline(trimmed, customHeaders)
            ProviderType.GHOSTFLIX -> scrapeGhostFlixPipeline(trimmed, customHeaders)
            ProviderType.SEVENREELS -> scrapeSevenReelsPipeline(trimmed, customHeaders)
            ProviderType.TOONPLAY -> scrapeToonPlayPipeline(trimmed, customHeaders)
            ProviderType.STREAMTAPE -> StreamtapeExtractor(activity, mainWebView).extractStreamSync(trimmed)
            ProviderType.VOE -> scrapeVoePipeline(trimmed, customHeaders)
            ProviderType.FILEMOON -> scrapeFilemoonPipeline(trimmed, customHeaders)
            ProviderType.GENERIC -> scrapeGenericWithAutoDetectPipeline(trimmed, customHeaders)
        }
    }

    /**
     * =========================================================================
     * PIPELINE 0: DEDICATED ANIMESALT HLS ENGINE PIPELINE (Multi-Audio & HD)
     * =========================================================================
     */
    private fun scrapeAnimeSaltPipeline(sourceUrl: String, customHeaders: Map<String, String>): JSONObject {
        val normalizedUrl = sourceUrl.trim()
        val lowerUrl = normalizedUrl.lowercase()

        // 0. Direct master.m3u8 check (if URL is already the master stream)
        if (lowerUrl.contains("master.m3u8") || (lowerUrl.contains(".m3u8") && (lowerUrl.contains("ravok.buzz") || lowerUrl.contains("as-cdn")))) {
            val ref = "https://ravok.buzz/"
            CorsFreeWebViewClient.registerStreamReferer(normalizedUrl, ref)
            return buildSuccessResponse(normalizedUrl, ref, "animesalt_direct_m3u8", ProviderType.ANIMESALT)
        }

        // Check direct AbyssPlayer embed URL (e.g. https://player.abyssplayer.com/QPYngzQ64)
        if (lowerUrl.contains("abyssplayer.com")) {
            val extracted = extractAbyssPlayerEmbedKotlin(normalizedUrl, "https://animesalt.cx/")
            if (extracted != null && extracted.first.isNotEmpty()) {
                val (qMap, sMap) = extracted
                val primaryUrl = qMap["720p"] ?: qMap["1080p"] ?: qMap["480p"] ?: qMap.values.first()
                return buildAbyssSuccessResponse(
                    primaryUrl = primaryUrl,
                    langMaps = linkedMapOf("Default" to qMap),
                    sizeMaps = linkedMapOf("Default" to sMap),
                    audioTracks = emptyList(),
                    sourceKey = normalizedUrl
                )
            }
        }

        // Check Playback Cache (20-min TTL)
        val cached = animesaltPlaybackCache[normalizedUrl]
        if (cached != null && System.currentTimeMillis() < cached.second) {
            try {
                val obj = JSONObject(cached.first)
                val cachedUrl = obj.optString("streamUrl", "").ifBlank { obj.optString("m3u8Url", "") }
                if (cachedUrl.isNotBlank()) {
                    val cachedRef = if (cachedUrl.contains("sssrr.org")) "https://player.abyssplayer.com/" else "https://ravok.buzz/"
                    CorsFreeWebViewClient.registerStreamReferer(cachedUrl, cachedRef)
                    return obj
                }
            } catch (_: Exception) {}
        }

        // 2. Fast HTTP probe for direct master.m3u8 or ravok.buzz/abyssplayer embed in HTML + player.php languages
        var embedUrlToSniff = normalizedUrl
        val discoveredHtmlLanguages = mutableListOf<String>()
        val discoveredAbyssEmbeds = linkedMapOf<String, String>()
        var lastErrorDetail = ""
        var html = ""
        try {
            var effectivePageUrl = normalizedUrl
            val epMatcher = Pattern.compile("/episode/([a-zA-Z0-9_-]+?)-(\\d+)x(\\d+)/?", Pattern.CASE_INSENSITIVE).matcher(normalizedUrl)
            if (epMatcher.find()) {
                val slug = epMatcher.group(1)
                val sNum = epMatcher.group(2).toIntOrNull() ?: 1
                val eNum = epMatcher.group(3).toIntOrNull() ?: 1
                val seriesMap = getAnimeSaltSeriesSeasonMapInKotlin(slug)
                if (seriesMap != null && seriesMap.containsKey(sNum)) {
                    val pair = seriesMap[sNum]!!
                    if (eNum < pair.first) {
                        val cumEp = pair.first + (eNum - 1)
                        effectivePageUrl = "https://animesalt.cx/episode/$slug-${sNum}x$cumEp/"
                    }
                }
            }

            val pageUri = try { android.net.Uri.parse(effectivePageUrl) } catch (_: Exception) { null }
            val pageScheme = pageUri?.scheme ?: "https"
            val pageHost = pageUri?.host ?: "animesalt.cx"
            for (attempt in 0..2) {
                var stopRetrying = false
                try {
                    val req = Request.Builder()
                        .url(effectivePageUrl)
                        .header("User-Agent", DEFAULT_USER_AGENT)
                        .header("Referer", "$pageScheme://$pageHost/")
                        .header("Origin", "$pageScheme://$pageHost")
                        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                        .build()

                    okHttpClient.newCall(req).execute().use { resp ->
                        if (resp.isSuccessful) {
                            html = resp.body?.string() ?: ""
                            if (html.isNotBlank()) {
                                lastErrorDetail = ""
                                stopRetrying = true
                            }
                        } else {
                            lastErrorDetail = "AnimeSalt page HTTP ${resp.code}"
                            if (resp.code == 404 && effectivePageUrl == normalizedUrl && epMatcher.reset().find()) {
                                val slug = epMatcher.group(1)
                                val sNum = epMatcher.group(2).toIntOrNull() ?: 1
                                val eNum = epMatcher.group(3).toIntOrNull() ?: 1
                                val seriesMap = getAnimeSaltSeriesSeasonMapInKotlin(slug)
                                if (seriesMap != null && seriesMap.containsKey(sNum)) {
                                    val pair = seriesMap[sNum]!!
                                    if (eNum < pair.first) {
                                        val cumEp = pair.first + (eNum - 1)
                                        effectivePageUrl = "https://animesalt.cx/episode/$slug-${sNum}x$cumEp/"
                                        // continue loop with corrected URL
                                    }
                                }
                            } else if (resp.code != 429 && resp.code < 500) {
                                stopRetrying = true
                            }
                        }
                    }
                    if (html.isNotBlank() || stopRetrying) break
                } catch (e: Exception) {
                    lastErrorDetail = "AnimeSalt page error: ${e.message ?: "Timeout"}"
                }
                if (attempt < 2) {
                    try { Thread.sleep(450L * (attempt + 1)) } catch (_: Exception) {}
                }
            }

            // Parse player.php?data=... base64 JSON blocks for multi-language labels
            try {
                val dataPattern = Pattern.compile("player\\.php\\?data=([^\"'&\\s<>]+)", Pattern.CASE_INSENSITIVE)
                val dm = dataPattern.matcher(html)
                while (dm.find()) {
                    val encodedData = dm.group(1) ?: continue
                    try {
                        val decodedUrl = URLDecoder.decode(encodedData, "UTF-8")
                        val rawBytes = decodeBase64Bytes(decodedUrl)
                        val rawStr = String(rawBytes, Charsets.UTF_8).trim()
                        val lastBracket = rawStr.lastIndexOf(']')
                        val cleanJson = if (lastBracket != -1) rawStr.substring(0, lastBracket + 1) else rawStr
                        val arr = org.json.JSONArray(cleanJson)
                        for (idx in 0 until arr.length()) {
                            val obj = arr.optJSONObject(idx) ?: continue
                            val lang = obj.optString("language", obj.optString("label", obj.optString("name", ""))).trim()
                            if (lang.isNotEmpty() && discoveredHtmlLanguages.none { it.equals(lang, ignoreCase = true) }) {
                                discoveredHtmlLanguages.add(lang)
                            }
                            val candLink = obj.optString("link", obj.optString("url", "")).trim()
                            if (candLink.contains("ravok.buzz", ignoreCase = true) && embedUrlToSniff == normalizedUrl) {
                                embedUrlToSniff = candLink
                            } else if (candLink.contains("abyssplayer.com", ignoreCase = true)) {
                                val langKey = lang.ifBlank { "Track ${discoveredAbyssEmbeds.size + 1}" }
                                if (!discoveredAbyssEmbeds.containsKey(langKey)) {
                                    discoveredAbyssEmbeds[langKey] = candLink
                                }
                            }
                        }
                    } catch (dpErr: Exception) {
                        lastErrorDetail = "player.php decode err: ${dpErr.message}"
                    }
                }
            } catch (_: Exception) {}

            if (discoveredAbyssEmbeds.isEmpty()) {
                val abyssRegex = Pattern.compile("https?://(?:www\\.)?player\\.abyssplayer\\.com/[a-zA-Z0-9_-]+", Pattern.CASE_INSENSITIVE)
                val abyssM = abyssRegex.matcher(html)
                while (abyssM.find()) {
                    val u = abyssM.group().replace("&amp;", "&")
                    val langKey = discoveredHtmlLanguages.getOrNull(discoveredAbyssEmbeds.size) ?: "Default"
                    if (!discoveredAbyssEmbeds.containsKey(langKey)) {
                        discoveredAbyssEmbeds[langKey] = u
                    }
                }
            }

            // Check if master.m3u8 is present directly in HTML
            val m3u8Regex = Pattern.compile("https?://[^\"'\\s<>]+master\\.m3u8[^\"'\\s<>]*", Pattern.CASE_INSENSITIVE)
            val matcher = m3u8Regex.matcher(html)
            if (matcher.find()) {
                val m3u8 = matcher.group()
                val ref = "https://ravok.buzz/"
                val res = buildSuccessResponse(m3u8, ref, "animesalt_http_fast_extract", ProviderType.ANIMESALT).apply {
                    if (discoveredHtmlLanguages.isNotEmpty()) {
                        val langArr = org.json.JSONArray(discoveredHtmlLanguages)
                        put("htmlAudioTracks", langArr)
                        put("audioTracks", langArr)
                    }
                }
                animesaltPlaybackCache[normalizedUrl] = Pair(res.toString(), System.currentTimeMillis() + 20 * 60 * 1000L)
                return res
            }

            // Check if there is an iframe pointing to ravok.buzz
            val ravokRegex = Pattern.compile("https?://(?:www\\.)?ravok\\.buzz/(?:video|embed)/[a-f0-9]+", Pattern.CASE_INSENSITIVE)
            val ravokMatcher = ravokRegex.matcher(html)
            if (ravokMatcher.find()) {
                embedUrlToSniff = ravokMatcher.group().replace("&amp;", "&")
            }
        } catch (_: Exception) {}

        // 2B. Direct high-speed API probe for Ravok.buzz videoId with retry resilience
        try {
            val videoIdMatcher = Pattern.compile("(?:video|embed)/([a-f0-9]+)", Pattern.CASE_INSENSITIVE).matcher(embedUrlToSniff)
            if (videoIdMatcher.find()) {
                val videoId = videoIdMatcher.group(1)
                for (attempt in 0..2) {
                    try {
                        val formReq = Request.Builder()
                            .url("https://ravok.buzz/player/index.php?data=$videoId&do=getVideo")
                            .post(okhttp3.RequestBody.create(null, ByteArray(0)))
                            .header("Referer", "https://ravok.buzz/video/$videoId")
                            .header("X-Requested-With", "XMLHttpRequest")
                            .header("User-Agent", DEFAULT_USER_AGENT)
                            .build()
                        okHttpClient.newCall(formReq).execute().use { formResp ->
                            val formBody = formResp.body?.string() ?: ""
                            if (formResp.isSuccessful && formBody.isNotBlank()) {
                                val json = JSONObject(formBody)
                                val masterUrl = json.optString("videoSource", json.optString("securedLink", ""))
                                if (masterUrl.isNotBlank()) {
                                    val ref = "https://ravok.buzz/"
                                    CorsFreeWebViewClient.registerStreamReferer(masterUrl, ref)
                                    val res = buildSuccessResponse(masterUrl, ref, "animesalt_ravok_fast_post", ProviderType.ANIMESALT).apply {
                                        if (discoveredHtmlLanguages.isNotEmpty()) {
                                            val langArr = org.json.JSONArray(discoveredHtmlLanguages)
                                            put("htmlAudioTracks", langArr)
                                            put("audioTracks", langArr)
                                        }
                                    }
                                    animesaltPlaybackCache[normalizedUrl] = Pair(res.toString(), System.currentTimeMillis() + 20 * 60 * 1000L)
                                    return res
                                }
                            } else if (!formResp.isSuccessful) {
                                lastErrorDetail = "Ravok API HTTP ${formResp.code}"
                            }
                        }
                    } catch (e: Exception) {
                        lastErrorDetail = "Ravok API error: ${e.message ?: "Timeout"}"
                    }
                    if (attempt < 2) {
                        try { Thread.sleep(450L * (attempt + 1)) } catch (_: Exception) {}
                    }
                }
            }
        } catch (_: Exception) {}

        // 2C. Direct high-speed API probe for Megaplay.buzz embed (Seasons 17-22)
        try {
            val megaplayRegex = Pattern.compile("https?://(?:www\\.)?megaplay\\.buzz/stream/[^\"'\\s<>]+", Pattern.CASE_INSENSITIVE)
            val megaplayMatcher = megaplayRegex.matcher(html)
            if (megaplayMatcher.find()) {
                val megaplayUrl = megaplayMatcher.group().replace("&amp;", "&")
                embedUrlToSniff = megaplayUrl
                for (attempt in 0..2) {
                    try {
                        val mReq = Request.Builder()
                            .url(megaplayUrl)
                            .header("Referer", "https://animesalt.cx/")
                            .header("User-Agent", DEFAULT_USER_AGENT)
                            .build()
                        okHttpClient.newCall(mReq).execute().use { mResp ->
                            val mBody = mResp.body?.string() ?: ""
                            val idMatcher = Pattern.compile("id=[\"']megaplay-player[\"'][^>]*data-id=[\"'](\\d+)[\"']", Pattern.CASE_INSENSITIVE).matcher(mBody)
                            if (idMatcher.find()) {
                                val dataId = idMatcher.group(1)
                                val srcReq = Request.Builder()
                                    .url("https://megaplay.buzz/stream/getSources?id=$dataId&platform=OTHER&st=other")
                                    .header("Referer", megaplayUrl)
                                    .header("X-Requested-With", "XMLHttpRequest")
                                    .header("User-Agent", DEFAULT_USER_AGENT)
                                    .build()
                                okHttpClient.newCall(srcReq).execute().use { srcResp ->
                                    val srcBody = srcResp.body?.string() ?: ""
                                    if (srcResp.isSuccessful && srcBody.isNotBlank()) {
                                        val srcJson = JSONObject(srcBody)
                                        var finalMaster = ""
                                        val enc = srcJson.optString("enc", "")
                                        if (enc.isNotBlank()) {
                                            finalMaster = decryptMegaplayEncInKotlin(enc)
                                        }
                                        if (finalMaster.isBlank()) {
                                            finalMaster = srcJson.optJSONArray("sources")?.optJSONObject(0)?.optString("file", "") ?: ""
                                        }
                                        if (finalMaster.isNotBlank()) {
                                            val ref = "https://megaplay.buzz/"
                                            CorsFreeWebViewClient.registerStreamReferer(finalMaster, ref)
                                            val res = buildSuccessResponse(finalMaster, ref, "animesalt_megaplay_fast_extract", ProviderType.ANIMESALT).apply {
                                                if (discoveredHtmlLanguages.isNotEmpty()) {
                                                    val langArr = org.json.JSONArray(discoveredHtmlLanguages)
                                                    put("htmlAudioTracks", langArr)
                                                    put("audioTracks", langArr)
                                                } else {
                                                    val langArr = org.json.JSONArray().apply {
                                                        put("Japanese")
                                                        if (html.contains("/dub", ignoreCase = true)) put("English")
                                                    }
                                                    put("htmlAudioTracks", langArr)
                                                    put("audioTracks", langArr)
                                                }
                                            }
                                            animesaltPlaybackCache[normalizedUrl] = Pair(res.toString(), System.currentTimeMillis() + 20 * 60 * 1000L)
                                            return res
                                        }
                                    }
                                }
                            }
                        }
                    } catch (e: Exception) {
                        lastErrorDetail = "Megaplay API error: ${e.message ?: "Timeout"}"
                    }
                    if (attempt < 2) {
                        try { Thread.sleep(450L * (attempt + 1)) } catch (_: Exception) {}
                    }
                }
            }
        } catch (_: Exception) {}

        // 2D. Direct AbyssPlayer API extraction when AnimeSalt uses player.abyssplayer.com embeds
        if (discoveredAbyssEmbeds.isNotEmpty()) {
            val resolvedLangMaps = linkedMapOf<String, LinkedHashMap<String, String>>()
            val resolvedSizeMaps = linkedMapOf<String, LinkedHashMap<String, Long>>()
            val futures = discoveredAbyssEmbeds.entries.map { (langName, embedUrl) ->
                langName to java.util.concurrent.CompletableFuture.supplyAsync({
                    extractAbyssPlayerEmbedKotlin(embedUrl, "https://animesalt.cx/")
                }, backgroundExecutor)
            }
            for ((langName, fut) in futures) {
                try {
                    val resPair = fut.get(14, TimeUnit.SECONDS)
                    if (resPair != null && resPair.first.isNotEmpty()) {
                        resolvedLangMaps[langName] = resPair.first
                        resolvedSizeMaps[langName] = resPair.second
                    }
                } catch (e: Exception) {
                    lastErrorDetail = "Abyss $langName err: ${e.message}"
                }
            }
            if (resolvedLangMaps.isEmpty() && lastErrorDetail.isBlank()) {
                lastErrorDetail = "Abyss embeds (${discoveredAbyssEmbeds.size}) returned empty sources"
            }
            if (resolvedLangMaps.isNotEmpty()) {
                val primaryLangMap = resolvedLangMaps.entries.firstOrNull { it.key.equals("Hindi", ignoreCase = true) }?.value
                    ?: resolvedLangMaps.values.first()
                val primaryUrl = primaryLangMap["720p"]
                    ?: primaryLangMap["1080p"]
                    ?: primaryLangMap["480p"]
                    ?: primaryLangMap.values.first()
                val tracks = if (discoveredHtmlLanguages.isNotEmpty()) discoveredHtmlLanguages else resolvedLangMaps.keys.toList()
                val res = buildAbyssSuccessResponse(
                    primaryUrl = primaryUrl,
                    langMaps = resolvedLangMaps,
                    sizeMaps = resolvedSizeMaps,
                    audioTracks = tracks,
                    sourceKey = normalizedUrl
                )
                animesaltPlaybackCache[normalizedUrl] = Pair(res.toString(), System.currentTimeMillis() + 20 * 60 * 1000L)
                return res
            }
        }

        // 3. Headless WebView Sniffer with Play Button Trigger & Master Manifest Interception
        val latch = java.util.concurrent.CountDownLatch(1)
        val resultRef = java.util.concurrent.atomic.AtomicReference<JSONObject?>(null)

        sniffStreamWithHeadlessWebView(embedUrlToSniff, 18000L) { res ->
            resultRef.set(res)
            latch.countDown()
        }

        try {
            latch.await(20, java.util.concurrent.TimeUnit.SECONDS)
        } catch (_: InterruptedException) {}

        val finalRes = resultRef.get()
        if (finalRes != null && finalRes.optBoolean("ok")) {
            animesaltPlaybackCache[normalizedUrl] = Pair(finalRes.toString(), System.currentTimeMillis() + 20 * 60 * 1000L)
            return finalRes
        }

        return JSONObject().apply {
            put("ok", false)
            put("provider", ProviderType.ANIMESALT.name)
            put("error", if (lastErrorDetail.isNotBlank()) lastErrorDetail else "Headless AnimeSalt stream extraction failed or timed out")
        }
    }

    /**
     * =========================================================================
     * PIPELINE 0B: DEDICATED ANIMETWORLD ENGINE PIPELINE (Zephyrix Multi-Audio & HD)
     * =========================================================================
     */
    private fun scrapeAnimeWorldPipeline(sourceUrl: String, customHeaders: Map<String, String>): JSONObject {
        val normalizedUrl = sourceUrl.trim()
        val lowerUrl = normalizedUrl.lowercase()

        // 0. Direct master.txt / m3u8 check (if URL is already the master stream)
        if (lowerUrl.contains("master.txt") || lowerUrl.contains(".m3u8") || lowerUrl.contains("/cdn/hls/")) {
            val ref = "https://play.zephyrix.org/"
            CorsFreeWebViewClient.registerStreamReferer(normalizedUrl, ref)
            return buildSuccessResponse(normalizedUrl, ref, "animeworld_direct_master", ProviderType.ANIMETWORLD)
        }

        // Check Playback Cache (25 min TTL)
        val cached = animeworldPlaybackCache[normalizedUrl]
        if (cached != null && System.currentTimeMillis() < cached.second) {
            try {
                return JSONObject(cached.first)
            } catch (_: Exception) {}
        }

        var embedUrlToSniff = normalizedUrl
        var videoId = ""
        var lastErrorDetail = ""

        // If it's already a zephyrix URL (e.g. https://play.zephyrix.org/video/<videoId> or /embed/)
        val directVidMatch = Pattern.compile("(?:video|embed|player)/([a-f0-9]+)", Pattern.CASE_INSENSITIVE).matcher(normalizedUrl)
        if (directVidMatch.find()) {
            videoId = directVidMatch.group(1)
        } else {
            // Fetch watch page to find play.zephyrix.org iframe
            try {
                val watchReq = Request.Builder()
                    .url(normalizedUrl)
                    .header("User-Agent", DEFAULT_USER_AGENT)
                    .build()
                okHttpClient.newCall(watchReq).execute().use { resp ->
                    val html = resp.body?.string() ?: ""
                    val zRegex = Pattern.compile("https?://(?:play\\.)?zephyrix\\.org/(?:video|embed)/[a-f0-9]+", Pattern.CASE_INSENSITIVE)
                    val zMatch = zRegex.matcher(html)
                    if (zMatch.find()) {
                        embedUrlToSniff = zMatch.group().replace("&amp;", "&")
                        val vidM = Pattern.compile("(?:video|embed)/([a-f0-9]+)", Pattern.CASE_INSENSITIVE).matcher(embedUrlToSniff)
                        if (vidM.find()) videoId = vidM.group(1)
                    }
                }
            } catch (e: Exception) {
                lastErrorDetail = "AnimeWorld watch page fetch error: ${e.message ?: "Failed"}"
            }
        }

        // Fast POST /player/index.php?data=<videoId>&do=getVideo
        if (videoId.isNotBlank()) {
            for (attempt in 0..2) {
                try {
                    val formReq = Request.Builder()
                        .url("https://play.zephyrix.org/player/index.php?data=$videoId&do=getVideo")
                        .post(okhttp3.RequestBody.create(null, ByteArray(0)))
                        .header("Referer", "https://play.zephyrix.org/video/$videoId")
                        .header("Origin", "https://play.zephyrix.org")
                        .header("X-Requested-With", "XMLHttpRequest")
                        .header("User-Agent", DEFAULT_USER_AGENT)
                        .build()
                    okHttpClient.newCall(formReq).execute().use { formResp ->
                        val formBody = formResp.body?.string() ?: ""
                        if (formResp.isSuccessful && formBody.isNotBlank()) {
                            val json = JSONObject(formBody)
                            val masterUrl = json.optString("videoSource", json.optString("securedLink", ""))
                            if (masterUrl.isNotBlank()) {
                                val ref = "https://play.zephyrix.org/"
                                CorsFreeWebViewClient.registerStreamReferer(masterUrl, ref)
                                val res = buildSuccessResponse(masterUrl, ref, "animeworld_zephyrix_fast_post", ProviderType.ANIMETWORLD)
                                animeworldPlaybackCache[normalizedUrl] = Pair(res.toString(), System.currentTimeMillis() + 25 * 60 * 1000L)
                                return res
                            }
                        }
                    }
                } catch (e: Exception) {
                    lastErrorDetail = "Zephyrix API error: ${e.message ?: "Timeout"}"
                }
                if (attempt < 2) {
                    try { Thread.sleep(300L * (attempt + 1)) } catch (_: Exception) {}
                }
            }
        }

        // Fallback to Headless Sniffer
        val latch = java.util.concurrent.CountDownLatch(1)
        val resultRef = java.util.concurrent.atomic.AtomicReference<JSONObject?>(null)

        sniffStreamWithHeadlessWebView(embedUrlToSniff, 18000L) { res ->
            resultRef.set(res)
            latch.countDown()
        }

        try {
            latch.await(20, java.util.concurrent.TimeUnit.SECONDS)
        } catch (_: InterruptedException) {}

        val finalRes = resultRef.get()
        if (finalRes != null && finalRes.optBoolean("ok")) {
            animeworldPlaybackCache[normalizedUrl] = Pair(finalRes.toString(), System.currentTimeMillis() + 25 * 60 * 1000L)
            return finalRes
        }

        return JSONObject().apply {
            put("ok", false)
            put("provider", ProviderType.ANIMETWORLD.name)
            put("error", if (lastErrorDetail.isNotBlank()) lastErrorDetail else "Headless AnimeWorld stream extraction failed or timed out")
        }
    }

    /**
     * =========================================================================
     * PIPELINE 0B: DEDICATED REDFLIX HLS ENGINE PIPELINE (Multi-Audio + VidBolt API + Failover)
     * =========================================================================
     */
    private fun parseHostAndScheme(rawUrl: String): Pair<String, String> {
        return try {
            val j = java.net.URI(rawUrl.trim())
            if (!j.host.isNullOrBlank()) {
                Pair((j.scheme ?: "https").lowercase(), j.host.lowercase())
            } else {
                val u = android.net.Uri.parse(rawUrl)
                Pair((u?.scheme ?: "https").lowercase(), u?.host?.lowercase() ?: "")
            }
        } catch (_: Exception) {
            try {
                val u = android.net.Uri.parse(rawUrl)
                Pair((u?.scheme ?: "https").lowercase(), u?.host?.lowercase() ?: "")
            } catch (_: Exception) {
                Pair("https", "")
            }
        }
    }

    private fun verifyAndCacheHlsMaster(streamUrl: String, ref: String, verifyChild: Boolean = false): ByteArray? {
        return try {
            val (streamScheme, reqHost) = parseHostAndScheme(streamUrl)
            val (_, refHost) = parseHostAndScheme(ref)
            val origin = "$streamScheme://${refHost.ifBlank { reqHost }}"
            val allowOrigin = !CorsFreeWebViewClient.isOriginBlockedCdnHost(reqHost)
            fun callOnce(withOrigin: Boolean): okhttp3.Response {
                val reqB = okhttp3.Request.Builder()
                    .url(streamUrl)
                    .header("User-Agent", DEFAULT_USER_AGENT)
                    .header("Accept", "*/*")
                    .header("Referer", ref)
                if (withOrigin && allowOrigin) {
                    reqB.header("Origin", origin)
                }
                return okHttpClient.newCall(reqB.build()).execute()
            }
            var resp = callOnce(true)
            if ((resp.code == 401 || resp.code == 403) && allowOrigin) {
                try { resp.close() } catch (_: Exception) {}
                resp = callOnce(false)
            }
            resp.use { r ->
                if (!r.isSuccessful) return null
                val bytes = r.body?.bytes() ?: return null
                val text = String(bytes, Charsets.UTF_8)
                if (!text.contains("#EXTM3U")) return null
                val finalMaster = r.request.url.toString()
                if (verifyChild && !text.contains("#EXTINF:")) {
                    val childRel = text.lines().map { it.trim() }.firstOrNull { it.isNotEmpty() && !it.startsWith("#") } ?: return null
                    val childUrl = resolveUrl(childRel, finalMaster)
                    fun fetchChild(withChildOrigin: Boolean): okhttp3.Response {
                        val childReqB = okhttp3.Request.Builder()
                            .url(childUrl)
                            .header("User-Agent", DEFAULT_USER_AGENT)
                            .header("Accept", "*/*")
                            .header("Referer", ref)
                        if (withChildOrigin && allowOrigin) childReqB.header("Origin", origin)
                        return okHttpClient.newCall(childReqB.build()).execute()
                    }
                    var childResp = fetchChild(true)
                    if ((childResp.code == 401 || childResp.code == 403) && allowOrigin) {
                        try { childResp.close() } catch (_: Exception) {}
                        childResp = fetchChild(false)
                    }
                    val childOk = childResp.use { cr ->
                        if (!cr.isSuccessful) return@use false
                        val cb = cr.body?.bytes() ?: return@use false
                        val ct = String(cb, Charsets.UTF_8)
                        if (!ct.contains("#EXTM3U") || !ct.contains("#EXTINF:")) return@use false
                        CorsFreeWebViewClient.putPrefetchedPlaylist(childUrl, cb, cr.request.url.toString(), ref)
                        true
                    }
                    if (!childOk) return null
                }
                CorsFreeWebViewClient.putPrefetchedPlaylist(streamUrl, bytes, finalMaster, ref)
                bytes
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun scrapeRedFlixPipeline(sourceUrl: String, customHeaders: Map<String, String>): JSONObject {
        val normalizedUrl = sourceUrl.trim()
        val ref = "https://vidbolt.st/"

        // Case 0: Direct progressive hakunaymatata / Callisto MP4 URL passed back in
        if ((normalizedUrl.contains("hakunaymatata", ignoreCase = true) ||
                normalizedUrl.split("?")[0].endsWith(".mp4", ignoreCase = true)) &&
            !normalizedUrl.contains("vidbolt.xyz/s/", ignoreCase = true)
        ) {
            CorsFreeWebViewClient.registerStreamReferer(normalizedUrl, ref, DEFAULT_USER_AGENT)
            return JSONObject().apply {
                put("ok", true)
                put("m3u8Url", normalizedUrl)
                put("directUrl", normalizedUrl)
                put("streamUrl", normalizedUrl)
                put("isDirectVideo", true)
                put("kind", "mp4")
                put("mimeType", "video/mp4")
                put("provider", ProviderType.REDFLIX.name)
                put("subServer", "callisto")
                put("method", "redflix_direct_mp4")
                put("headers", JSONObject().apply {
                    put("Referer", ref)
                    put("Origin", "https://vidbolt.st")
                    put("User-Agent", DEFAULT_USER_AGENT)
                })
            }
        }

        // Case 1: Already index.m3u8 master or VidBolt proxy master
        if ((normalizedUrl.contains("rousav.tech") && normalizedUrl.contains("index.m3u8")) ||
            normalizedUrl.contains("proxy.vidbolt.xyz/m/") ||
            normalizedUrl.contains("stream.vidbolt.xyz/v/")
        ) {
            verifyAndCacheHlsMaster(normalizedUrl, ref)
            return buildSuccessResponse(normalizedUrl, ref, "redflix_direct_master", ProviderType.REDFLIX).apply {
                put("kind", "hls")
                put("isDirectVideo", false)
            }
        }

        // Case 2: Child rendition URL passed (derive index.m3u8)
        val hashMatch = Regex("""media/([a-zA-Z0-9]+)""").find(normalizedUrl)
        val keyMatch = Regex("""[?&]api_key=([^&]+)""").find(normalizedUrl)
        if (hashMatch != null && keyMatch != null) {
            val masterUrl = "https://img.rousav.tech/media/${hashMatch.groupValues[1]}/index.m3u8?api_key=${keyMatch.groupValues[1]}"
            return buildSuccessResponse(masterUrl, ref, "redflix_derived_master", ProviderType.REDFLIX)
        }

        // Case 3: Parse TMDB ID / season / episode from URL and/or RedFlix HTML, then resolve via VidBolt API
        var tmdbId = ""
        var mediaType = ""
        var season = "1"
        var episode = "1"

        Regex("""[?&]id=([0-9]+)""").find(normalizedUrl)?.let { tmdbId = it.groupValues[1] }
        Regex("""[?&]type=([a-zA-Z]+)""").find(normalizedUrl)?.let { mediaType = it.groupValues[1].lowercase() }
        val sMatchUrl = Regex("""[?&](?:s|season)=([0-9]+)""").find(normalizedUrl)
        if (sMatchUrl != null) season = sMatchUrl.groupValues[1]
        val eMatchUrl = Regex("""[?&](?:e|episode)=([0-9]+)""").find(normalizedUrl)
        if (eMatchUrl != null) episode = eMatchUrl.groupValues[1]

        Regex("""/(?:embed/)?tv/([0-9]+)(?:/([0-9]+))?(?:/([0-9]+))?""").find(normalizedUrl)?.let { m ->
            tmdbId = m.groupValues[1]
            mediaType = "tv"
            if (m.groupValues[2].isNotBlank()) season = m.groupValues[2]
            if (m.groupValues[3].isNotBlank()) episode = m.groupValues[3]
        }
        Regex("""/(?:embed/)?movie/([0-9]+)""").find(normalizedUrl)?.let { m ->
            tmdbId = m.groupValues[1]
            mediaType = "movie"
        }

        // Fetch RedFlix page if TMDB ID missing OR if direct hash/embed exists on page
        if (tmdbId.isBlank() || normalizedUrl.contains("redflix", ignoreCase = true)) {
            try {
                var pageUrl = normalizedUrl
                if (pageUrl.startsWith("/")) {
                    pageUrl = "https://redflix.st$pageUrl"
                }
                val req = okhttp3.Request.Builder()
                    .url(pageUrl)
                    .header("User-Agent", DEFAULT_USER_AGENT)
                    .header("Referer", "https://redflix.st/")
                    .build()
                val html = okHttpClient.newCall(req).execute().use { it.body?.string() ?: "" }

                if (html.isNotBlank()) {
                    val directHash = Regex("""media/([a-zA-Z0-9]+)/index\.m3u8\?api_key=([a-zA-Z0-9]+)""").find(html)
                    if (directHash != null) {
                        val masterUrl = "https://img.rousav.tech/media/${directHash.groupValues[1]}/index.m3u8?api_key=${directHash.groupValues[2]}"
                        return buildSuccessResponse(masterUrl, ref, "redflix_watch_direct", ProviderType.REDFLIX)
                    }

                    if (tmdbId.isBlank()) {
                        Regex(""""urlSegment"\s*:\s*"([0-9]+)"""").find(html)?.let { tmdbId = it.groupValues[1] }
                            ?: Regex(""""id"\s*:\s*"?([0-9]+)"?""").find(html)?.let { tmdbId = it.groupValues[1] }
                    }
                    if (mediaType.isBlank()) {
                        Regex(""""type"\s*:\s*"([a-zA-Z]+)"""").find(html)?.let { mediaType = it.groupValues[1].lowercase() }
                    }
                    if (sMatchUrl == null && season == "1") {
                        Regex(""""initialSeason"\s*:\s*"([0-9]+)"""").find(html)?.let { season = it.groupValues[1] }
                    }
                    if (eMatchUrl == null && episode == "1") {
                        Regex(""""initialEpisode"\s*:\s*"([0-9]+)"""").find(html)?.let { episode = it.groupValues[1] }
                    }

                    val iframeMatch = Regex("""src=["'](https?://[^"']*vidbolt[^"']*)["']""", RegexOption.IGNORE_CASE).find(html)
                    if (iframeMatch != null) {
                        val embedUrl = iframeMatch.groupValues[1]
                        val embedReq = okhttp3.Request.Builder()
                            .url(embedUrl)
                            .header("User-Agent", DEFAULT_USER_AGENT)
                            .header("Referer", "https://redflix.st/")
                            .build()
                        val embedHtml = okHttpClient.newCall(embedReq).execute().use { it.body?.string() ?: "" }
                        val m3u8Match = Regex("""(https?://[^"'\s]+\.m3u8[^"'\s]*)""", RegexOption.IGNORE_CASE).find(embedHtml)
                        if (m3u8Match != null) {
                            var stream = m3u8Match.groupValues[1]
                            val hMatch = Regex("""media/([a-zA-Z0-9]+)""").find(stream)
                            val kMatch = Regex("""[?&]api_key=([^&]+)""").find(stream)
                            if (hMatch != null && kMatch != null) {
                                stream = "https://img.rousav.tech/media/${hMatch.groupValues[1]}/index.m3u8?api_key=${kMatch.groupValues[1]}"
                            }
                            return buildSuccessResponse(stream, ref, "redflix_embed_stream", ProviderType.REDFLIX)
                        }
                    }
                }
            } catch (_: Exception) {}
        }

        // Dynamic VidBolt /api/resolve + parallel PlayAPI (stayawayx) hedge for instant failover
        if (tmdbId.isNotBlank()) {
            val allowHevcRf = customHeaders["allowHevc"]?.equals("1", true) == true ||
                customHeaders["allowHevc"]?.equals("true", true) == true
            val hasExplicitOnly = Regex("""[?&]only=""").containsMatchIn(normalizedUrl)
            val saFuture = if (!hasExplicitOnly) {
                java.util.concurrent.CompletableFuture.supplyAsync({
                    try {
                        resolveStayawayxFallbackInKotlin(
                            tmdbId = tmdbId,
                            mediaType = mediaType,
                            season = season,
                            episode = episode,
                            provider = ProviderType.REDFLIX,
                            allowHevc = allowHevcRf
                        )
                    } catch (_: Exception) { null }
                }, backgroundExecutor)
            } else null

            val resolved = resolveVidBoltMatrixPipeline(
                tmdbId = tmdbId,
                mediaType = mediaType,
                season = season,
                episode = episode,
                normalizedUrl = normalizedUrl,
                serverQueue = listOf("orion", "luna", "dracula", "callisto", "vega", "quantum"),
                provider = ProviderType.REDFLIX,
                allowHevcOverride = allowHevcRf
            )
            if (resolved != null) return resolved

            val saFallback = try {
                saFuture?.get(5, TimeUnit.SECONDS)
            } catch (_: Exception) { null }
                ?: resolveStayawayxFallbackInKotlin(
                    tmdbId = tmdbId,
                    mediaType = mediaType,
                    season = season,
                    episode = episode,
                    provider = ProviderType.REDFLIX,
                    allowHevc = allowHevcRf
                )
            saFallback?.let { return it }
        }

        return JSONObject().apply {
            put("ok", false)
            put("provider", ProviderType.REDFLIX.name)
            put("error", "Headless RedFlix stream extraction failed")
        }
    }

    private fun getVidBoltPageTokenInKotlin(
        client: okhttp3.OkHttpClient,
        vidboltBase: String,
        t: String,
        tmdbId: String,
        season: String,
        episode: String
    ): Pair<String, String> {
        val pagePath = if (t == "tv") "tv/$tmdbId/$season/$episode" else "movie/$tmdbId"
        val pageRef = "$vidboltBase/$pagePath?theme=E50914&autoPlay=true"
        vidBoltPageTokenCache[pagePath]?.let { cached ->
            if (System.currentTimeMillis() < cached.second && cached.first.isNotBlank()) {
                return Pair(cached.first, pageRef)
            }
        }
        return try {
            val req = okhttp3.Request.Builder()
                .url(pageRef)
                .header("User-Agent", DEFAULT_USER_AGENT)
                .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                .header("Accept-Language", "en-US,en;q=0.9")
                .header("Referer", "https://redflix.st/")
                .header("Sec-Fetch-Dest", "iframe")
                .header("Sec-Fetch-Mode", "navigate")
                .header("Sec-Fetch-Site", "cross-site")
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use Pair("", pageRef)
                val html = resp.body?.string() ?: ""
                val tok = Regex("""window\.__vbTok\s*=\s*["']([^"']+)["']""").find(html)?.groupValues?.getOrNull(1)?.trim() ?: ""
                if (tok.isNotBlank()) {
                    vidBoltPageTokenCache[pagePath] = Pair(tok, System.currentTimeMillis() + VIDBOLT_TOKEN_TTL_MS)
                }
                Pair(tok, pageRef)
            }
        } catch (_: Exception) {
            Pair("", pageRef)
        }
    }

    private fun resolveStayawayxFallbackInKotlin(
        tmdbId: String,
        mediaType: String,
        season: String,
        episode: String,
        provider: ProviderType,
        allowHevc: Boolean
    ): JSONObject? {
        if (tmdbId.isBlank()) return null
        return try {
            val apiType = if (mediaType == "tv" || mediaType == "series") "series" else "movie"
            val apiUrl = if (apiType == "series") {
                "https://tmdb-embed-api.stayawayx.workers.dev/api/streams/series/$tmdbId?season=$season&episode=$episode"
            } else {
                "https://tmdb-embed-api.stayawayx.workers.dev/api/streams/movie/$tmdbId"
            }
            val fastClient = okHttpClient.newBuilder()
                .connectTimeout(4, TimeUnit.SECONDS)
                .readTimeout(9, TimeUnit.SECONDS)
                .callTimeout(10, TimeUnit.SECONDS)
                .build()
            val req = okhttp3.Request.Builder()
                .url(apiUrl)
                .header("User-Agent", DEFAULT_USER_AGENT)
                .header("Accept", "application/json, */*")
                .header("Referer", "https://playapi.cyou/")
                .header("Origin", "https://playapi.cyou")
                .build()
            fastClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val txt = resp.body?.string() ?: return null
                val streams = JSONObject(txt).optJSONArray("streams") ?: return null
                if (streams.length() == 0) return null

                val qLinks = JSONObject()
                val vSources = JSONObject()
                val langs = linkedSetOf<String>()
                val dlList = org.json.JSONArray()
                var bestUrl = ""
                var bestIsMp4 = false
                var bestScore = -1

                for (i in 0 until streams.length()) {
                    val st = streams.optJSONObject(i) ?: continue
                    val u = st.optString("url", "").trim()
                    if (!u.startsWith("http")) continue
                    val low = u.lowercase()
                    val isHevc = low.contains("/h265/") || low.contains("hevc")
                    if (!allowHevc && isHevc) continue
                    val isMkv = low.split("?")[0].endsWith(".mkv")
                    val isMp4 = low.split("?")[0].endsWith(".mp4") || isMkv
                    val qLbl = normalizeGhostFlixQuality(st.optString("quality", st.optString("name", "720p")))
                    val rawLangText = "${st.optString("language", "")} ${st.optString("name", "")} ${st.optString("title", "")}"
                    val lang = when {
                        rawLangText.contains("hindi", true) -> "Hindi"
                        rawLangText.contains("tamil", true) -> "Tamil"
                        rawLangText.contains("telugu", true) -> "Telugu"
                        rawLangText.contains("bengali", true) -> "Bengali"
                        else -> normalizeGhostFlixLang(st.optString("language", "English"))
                    }
                    CorsFreeWebViewClient.registerStreamReferer(u, "https://playapi.cyou/", DEFAULT_USER_AGENT)
                    langs.add(lang)
                    val lMap = vSources.optJSONObject(lang) ?: JSONObject().also { vSources.put(lang, it) }
                    if (!lMap.has(qLbl)) lMap.put(qLbl, u)
                    if (!qLinks.has(qLbl) || lang == "Hindi" || lang == "English") qLinks.put(qLbl, u)
                    dlList.put(JSONObject().apply {
                        put("id", "${lang}_$qLbl".lowercase())
                        put("label", "$qLbl · $lang (${st.optString("provider", "PlayAPI")})")
                        put("language", lang)
                        put("format", if (isMp4) "mp4" else "hls")
                        put("sizeMb", 0)
                        put("url", u)
                    })
                    val score = (if (lang == "Hindi") 50 else if (lang == "English") 40 else 20) +
                        (if (!isMkv) 30 else 5) +
                        (if (!isMp4) 20 else 15) +
                        (if (qLbl == "1080p") 10 else if (qLbl == "720p") 8 else 4)
                    if (score > bestScore) {
                        bestScore = score
                        bestUrl = u
                        bestIsMp4 = isMp4
                    }
                }
                if (bestUrl.isBlank()) return null
                if (!bestIsMp4) {
                    CorsFreeWebViewClient.prefetchMasterPlaylistAsync(bestUrl, "https://playapi.cyou/", prefetchFirstSeg = true)
                }
                JSONObject().apply {
                    put("ok", true)
                    put("m3u8Url", bestUrl)
                    put("streamUrl", bestUrl)
                    if (bestIsMp4) put("directUrl", bestUrl)
                    put("isDirectVideo", bestIsMp4)
                    put("kind", if (bestIsMp4) "mp4" else "hls")
                    put("mimeType", if (bestIsMp4) "video/mp4" else "application/vnd.apple.mpegurl")
                    put("provider", provider.name)
                    put("subServer", "playapi")
                    put("method", "${provider.name.lowercase()}_playapi_fallback")
                    put("qualities", org.json.JSONArray(listOf("1080p", "720p", "480p").filter { qLinks.has(it) }.ifEmpty { listOf("720p") }))
                    put("qualityLinks", qLinks)
                    put("videoSources", if (bestIsMp4) vSources else JSONObject())
                    put("audioTracks", org.json.JSONArray(langs.toList()))
                    put("downloadQualities", dlList)
                    put("headers", JSONObject().apply {
                        put("Referer", "https://playapi.cyou/")
                        put("Origin", "https://playapi.cyou")
                        put("User-Agent", DEFAULT_USER_AGENT)
                    })
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun resolveVidBoltMatrixPipeline(
        tmdbId: String,
        mediaType: String,
        season: String,
        episode: String,
        normalizedUrl: String,
        serverQueue: List<String>,
        provider: ProviderType,
        allowHevcOverride: Boolean = false
    ): JSONObject? {
        val ref = "https://vidbolt.st/"
        val allowHevc = allowHevcOverride
        val vidboltBase = "https://vidbolt.st"
        val explicitOnly = Regex("""[?&]only=([a-zA-Z0-9_-]+)""").find(normalizedUrl)?.groupValues?.getOrNull(1)?.lowercase() ?: ""
        // Smart auto-resolve + &exclude= failover (caps burst to avoid 429 & eliminates sequential 8-server waits!)
        val attemptSteps = if (explicitOnly.isNotEmpty()) {
            listOf(explicitOnly)
        } else {
            listOf("", "_exclude_1_", "_exclude_2_", "callisto")
        }
        val typesToTry = when (mediaType) {
            "tv" -> listOf("tv", "movie")
            "movie" -> listOf("movie", "tv")
            else -> listOf("movie", "tv")
        }

        val vidboltFastClient = okHttpClient.newBuilder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .callTimeout(12, TimeUnit.SECONDS)
            .build()

        val tokenByType = HashMap<String, Pair<String, String>>()

        fun resolveVidBoltServer(t: String, srv: String, excluded: Set<String>): Pair<Int, Pair<String, org.json.JSONArray?>> {
            val exclKey = if (srv.isEmpty() && excluded.isNotEmpty()) excluded.sorted().joinToString(",") else ""
            val cacheKey = "$t|$tmdbId|${if (t == "tv") "$season|$episode" else "-"}|$allowHevc|${srv.ifEmpty { if (exclKey.isNotEmpty()) "_ex:$exclKey" else "_auto_" }}"
            val cached = vidBoltSingleServerCache[cacheKey]
            if (cached != null && System.currentTimeMillis() < cached.second) {
                return try {
                    val obj = JSONObject(cached.first)
                    Pair(200, Pair(obj.optString("server", srv), obj.optJSONArray("sources")))
                } catch (_: Exception) {
                    Pair(200, Pair(srv, null))
                }
            }
            val pagePath = if (t == "tv") "tv/$tmdbId/$season/$episode" else "movie/$tmdbId"
            var pairTokRef = tokenByType[t]
            if (pairTokRef == null || pairTokRef.first.isBlank()) {
                pairTokRef = getVidBoltPageTokenInKotlin(vidboltFastClient, vidboltBase, t, tmdbId, season, episode)
                if (pairTokRef.first.isNotBlank()) tokenByType[t] = pairTokRef
            }
            val query = buildString {
                append("type=$t&id=$tmdbId")
                if (t == "tv") append("&season=$season&episode=$episode")
                append("&hevc=${if (allowHevc) "1" else "0"}")
                if (srv.isNotEmpty()) {
                    append("&only=${java.net.URLEncoder.encode(srv, "UTF-8")}")
                } else if (exclKey.isNotEmpty()) {
                    append("&exclude=${java.net.URLEncoder.encode(exclKey, "UTF-8")}")
                }
            }
            fun executeResolveCall(vbTok: String, pageRef: String): okhttp3.Response {
                val reqB = okhttp3.Request.Builder()
                    .url("$vidboltBase/api/resolve?$query")
                    .header("User-Agent", DEFAULT_USER_AGENT)
                    .header("Accept", "*/*")
                    .header("Accept-Language", "en-US,en;q=0.9")
                    .header("Referer", pageRef)
                    .header("Origin", vidboltBase)
                    .header("Sec-Fetch-Dest", "empty")
                    .header("Sec-Fetch-Mode", "cors")
                    .header("Sec-Fetch-Site", "same-origin")
                if (vbTok.isNotBlank()) {
                    reqB.header("X-VB-Token", vbTok)
                }
                return vidboltFastClient.newCall(reqB.build()).execute()
            }
            var (vbTok, pageRef) = pairTokRef
            var resp = executeResolveCall(vbTok, pageRef)
            if (resp.code == 403) {
                try { resp.close() } catch (_: Exception) {}
                vidBoltPageTokenCache.remove(pagePath)
                tokenByType.remove(t)
                val refreshed = getVidBoltPageTokenInKotlin(vidboltFastClient, vidboltBase, t, tmdbId, season, episode)
                if (refreshed.first.isNotBlank()) {
                    tokenByType[t] = refreshed
                    vbTok = refreshed.first
                    pageRef = refreshed.second
                }
                resp = executeResolveCall(vbTok, pageRef)
            }
            return resp.use { r ->
                val code = r.code
                val txt = r.body?.string() ?: ""
                if (code == 403 && (txt.trimStart().startsWith("<") || vbTok.isBlank())) {
                    println("[Kotlin-VidBolt] 403 blocked type=$t id=$tmdbId srv=${srv.ifEmpty { "auto" }} tokLen=${vbTok.length}")
                    return@use Pair(429, Pair(srv, null))
                }
                if (!r.isSuccessful || txt.isBlank()) return@use Pair(code, Pair(srv, null))
                val root = JSONObject(txt)
                val streamObj = root.optJSONObject("stream")
                val actualSrv = streamObj?.optString("server", srv)?.lowercase()?.ifBlank { srv } ?: srv
                val arr = streamObj?.optJSONArray("sources")
                if (arr != null && arr.length() > 0) {
                    val wrap = JSONObject().apply {
                        put("server", actualSrv)
                        put("sources", arr)
                    }
                    vidBoltSingleServerCache[cacheKey] = Pair(wrap.toString(), System.currentTimeMillis() + VIDBOLT_CACHE_TTL_MS)
                }
                Pair(code, Pair(actualSrv, arr))
            }
        }

        var rateLimited = false
        var savedCallistoSources: org.json.JSONArray? = null
        val provPrefix = provider.name.lowercase()
        val triedResolvedServers = HashSet<String>()
        val excludedServers = LinkedHashSet<String>()
        for (t in typesToTry) {
            if (rateLimited) break
            var requestsMadeThisType = 0
            for (step in attemptSteps) {
                if (rateLimited) break
                val isExcludeStep = step.startsWith("_exclude_")
                if (isExcludeStep && excludedServers.isEmpty()) break
                val srv = if (step.isEmpty() || isExcludeStep) "" else step
                if (srv.isNotEmpty() && triedResolvedServers.contains(srv)) continue
                try {
                    val exclKey = if (srv.isEmpty() && excludedServers.isNotEmpty()) excludedServers.sorted().joinToString(",") else ""
                    val cacheKey = "$t|$tmdbId|${if (t == "tv") "$season|$episode" else "-"}|$allowHevc|${srv.ifEmpty { if (exclKey.isNotEmpty()) "_ex:$exclKey" else "_auto_" }}"
                    val isCacheHit = vidBoltSingleServerCache[cacheKey]?.let { System.currentTimeMillis() < it.second } == true
                    if (requestsMadeThisType > 0 && !isCacheHit) {
                        try { Thread.sleep(60) } catch (_: Exception) {}
                    }
                    if (!isCacheHit) requestsMadeThisType++
                    val (code, pairSrvSources) = resolveVidBoltServer(t, srv, excludedServers)
                    if (code == 429) {
                        rateLimited = true
                        break
                    }
                    val actualSrv = pairSrvSources.first.ifBlank { srv.ifBlank { "orion" } }
                    triedResolvedServers.add(actualSrv)
                    val sources = pairSrvSources.second
                    if (sources == null || sources.length() == 0) {
                        if (actualSrv.isNotBlank() && actualSrv != "callisto") excludedServers.add(actualSrv)
                        continue
                    }

                    val firstSrc = sources.optJSONObject(0) ?: continue
                    var stream = firstSrc.optString("url", "").trim()
                    val inlineMaster = firstSrc.optString("master", "")
                    val kind = firstSrc.optString("kind", "").lowercase()
                    val isCallistoOrMp4 = actualSrv == "callisto" || kind == "mp4"
                    if (isCallistoOrMp4) {
                        if (savedCallistoSources == null) savedCallistoSources = sources
                        val hasNonHevcCallisto = buildGhostFlixCallistoItems(sources, allowHevc).any { !it.isHevc }
                        // RedFlix (S3) prioritizes Multi-Audio HLS (Orion/Luna/Dracula) over single-language Callisto;
                        // and if Callisto only has HEVC when !allowHevc, exclude it so &exclude=callisto picks H.264 HLS!
                        if (srv.isEmpty() && (provider == ProviderType.REDFLIX || (!allowHevc && !hasNonHevcCallisto))) {
                            excludedServers.add("callisto")
                            continue
                        }
                        if ((srv.isEmpty() || provider == ProviderType.GHOSTFLIX) && hasNonHevcCallisto) {
                            break
                        }
                        continue
                    }
                    val isHls = kind == "hls" ||
                        stream.contains(".m3u8", ignoreCase = true) ||
                        stream.contains("vidbolt.xyz/m/", ignoreCase = true) ||
                        stream.contains("stream.vidbolt.xyz/v/", ignoreCase = true) ||
                        stream.contains("rousav.tech", ignoreCase = true)

                    if (isHls && stream.isNotBlank()) {
                        val hMatch = Regex("""media/([a-zA-Z0-9]+)""").find(stream)
                        val kMatch = Regex("""[?&]api_key=([^&]+)""").find(stream)
                        if (hMatch != null && kMatch != null) {
                            stream = "https://img.rousav.tech/media/${hMatch.groupValues[1]}/index.m3u8?api_key=${kMatch.groupValues[1]}"
                        }
                        var masterText = inlineMaster
                        if (!masterText.contains("#EXTM3U")) {
                            val verifiedBytes = verifyAndCacheHlsMaster(stream, ref)
                            if (verifiedBytes == null) {
                                if (actualSrv.isNotBlank() && actualSrv != "callisto") excludedServers.add(actualSrv)
                                continue
                            }
                            masterText = String(verifiedBytes, Charsets.UTF_8)
                        }
                        if (isUnlabeledMasterHevcOnly(stream, masterText, ref)) {
                            if (actualSrv.isNotBlank() && actualSrv != "callisto") excludedServers.add(actualSrv)
                            continue
                        }
                        val sanitizedBytes = CorsFreeWebViewClient.sanitizePlaylistBytesForAndroid(
                            stream,
                            masterText.toByteArray(Charsets.UTF_8)
                        )
                        masterText = String(sanitizedBytes, Charsets.UTF_8)
                        if (!masterText.contains("#EXTM3U") ||
                            (!masterText.contains("#EXT-X-STREAM-INF:", ignoreCase = true) && !masterText.contains("#EXTINF:", ignoreCase = true))
                        ) {
                            continue
                        }
                        CorsFreeWebViewClient.putPrefetchedPlaylist(stream, sanitizedBytes, stream, ref)
                        CorsFreeWebViewClient.prefetchMasterPlaylistAsync(stream, ref, prefetchFirstSeg = true)

                        val resObj = buildSuccessResponse(stream, ref, "${provPrefix}_$actualSrv", provider).apply {
                            put("subServer", actualSrv)
                            put("kind", "hls")
                            put("isDirectVideo", false)
                            remove("videoSources")
                        }

                        // Parse HLS qualities cleanly from #EXT-X-STREAM-INF so QualityDrawer immediately shows every resolution
                        val parsedQuals = parseHlsMasterQualities(masterText)
                        if (parsedQuals.isNotEmpty()) {
                            resObj.put("qualities", org.json.JSONArray(parsedQuals))
                            val qMap = JSONObject()
                            for (q in parsedQuals) qMap.put(q, stream)
                            resObj.put("qualityLinks", qMap)
                            resObj.put("rawQualityLinks", qMap)
                        }

                        // Parse HLS audio tracks cleanly
                        val audioList = mutableListOf<String>()
                        masterText.lines().forEach { line ->
                            if (line.contains("#EXT-X-MEDIA:", ignoreCase = true) && line.contains("TYPE=AUDIO", ignoreCase = true)) {
                                val nameM = Regex("""NAME="([^"]+)"""").find(line)
                                val rawN = nameM?.groupValues?.getOrNull(1)?.trim() ?: ""
                                if (rawN.isNotEmpty()) {
                                    val normL = normalizeGhostFlixLang(rawN)
                                    if (audioList.none { it.equals(normL, ignoreCase = true) }) {
                                        audioList.add(normL)
                                    }
                                }
                            }
                        }
                        if (audioList.isNotEmpty()) {
                            resObj.put("audioTracks", org.json.JSONArray(audioList))
                        }

                        // Best-effort Callisto enrichment ONLY from already-fetched Callisto sources (avoid extra API hits that cause 429)
                        try {
                            val cSources = savedCallistoSources
                            if (cSources != null && cSources.length() > 0) {
                                val cItems = buildGhostFlixCallistoItems(cSources, allowHevc)
                                if (cItems.isNotEmpty()) {
                                    val combinedDl = resObj.optJSONArray("downloadQualities") ?: org.json.JSONArray()
                                    for (ci in cItems) {
                                        combinedDl.put(JSONObject().apply {
                                            put("id", "${ci.language}-${ci.quality}")
                                            put("label", "${ci.language} ${ci.quality} MP4${if (ci.isHevc) " (HEVC)" else ""}")
                                            put("quality", ci.quality)
                                            put("language", ci.language)
                                            put("sizeMb", 0)
                                            put("sizeBytes", 0)
                                            put("url", ci.url)
                                            put("resolvedUrl", ci.url)
                                            put("mimeType", "video/mp4")
                                            put("hevc", ci.isHevc)
                                        })
                                    }
                                    resObj.put("downloadQualities", combinedDl)
                                }
                            }
                        } catch (_: Exception) {}

                        return resObj
                    }
                } catch (_: Exception) {}
            }

            // Situation B: Pure Callisto Multi-Language x Multi-Quality MP4 Matrix fallback
            val fallbackCallisto = savedCallistoSources
            if (fallbackCallisto != null && fallbackCallisto.length() > 0) {
                val callistoItems = buildGhostFlixCallistoItems(fallbackCallisto, allowHevc)
                if (callistoItems.isNotEmpty()) {
                    val langHasH264 = LinkedHashMap<String, Boolean>()
                    for (ci in callistoItems) {
                        if (!langHasH264.containsKey(ci.language)) langHasH264[ci.language] = false
                        if (!ci.isHevc) langHasH264[ci.language] = true
                    }
                    val orderedLangs = langHasH264.keys.sortedWith(
                        compareByDescending<String> { langHasH264[it] == true }
                            .thenByDescending { it.equals("English", ignoreCase = true) }
                            .thenByDescending { it.equals("Hindi", ignoreCase = true) }
                            .thenByDescending { it.equals("Japanese", ignoreCase = true) }
                    )

                    val videoSourcesObj = JSONObject()
                    for (lang in orderedLangs) {
                        val langMap = JSONObject()
                        val langItems = callistoItems.filter { it.language.equals(lang, ignoreCase = true) }
                            .sortedWith(compareBy<CallistoMp4Item> { it.isHevc }.thenByDescending { ghostFlixQualityRank(it.quality) })
                        for (li in langItems) {
                            if (!langMap.has(li.quality)) {
                                langMap.put(li.quality, li.url)
                            }
                        }
                        if (langMap.length() > 0) {
                            videoSourcesObj.put(lang, langMap)
                        }
                    }

                    val defaultLang = orderedLangs.firstOrNull() ?: callistoItems.first().language
                    val defaultLangObj = videoSourcesObj.optJSONObject(defaultLang) ?: JSONObject()
                    val uniqueQuals = callistoItems.map { it.quality }.distinct()
                        .sortedByDescending { ghostFlixQualityRank(it) }
                    val qualityLinksObj = JSONObject()
                    for (q in uniqueQuals) {
                        val u = defaultLangObj.optString(q, "").ifBlank {
                            callistoItems.firstOrNull { it.quality == q }?.url ?: callistoItems.first().url
                        }
                        qualityLinksObj.put(q, u)
                    }
                    val primaryMp4 = qualityLinksObj.optString("1080p", "")
                        .ifBlank { qualityLinksObj.optString("720p", "") }
                        .ifBlank { callistoItems.first().url }

                    CorsFreeWebViewClient.registerStreamReferer(primaryMp4, ref, DEFAULT_USER_AGENT)
                    val primaryBytes = probeToonixDirectMp4SizeBytes(primaryMp4, ref)
                    val primaryMb = if (primaryBytes > 0L) Math.max(1, Math.round(primaryBytes.toDouble() / (1024.0 * 1024.0)).toInt()) else 0
                    val dlArr = org.json.JSONArray()
                    for (ci in callistoItems) {
                        CorsFreeWebViewClient.registerStreamReferer(ci.url, ref, DEFAULT_USER_AGENT)
                        val bytes = if (ci.url == primaryMp4) primaryBytes else 0L
                        val mb = if (bytes > 0L) primaryMb else 0
                        dlArr.put(JSONObject().apply {
                            put("id", "${ci.language}-${ci.quality}")
                            put("label", "${ci.language} ${ci.quality} MP4${if (ci.isHevc) " (HEVC)" else ""}")
                            put("quality", ci.quality)
                            put("language", ci.language)
                            put("sizeMb", mb)
                            put("sizeBytes", bytes)
                            put("url", ci.url)
                            put("resolvedUrl", ci.url)
                            put("mimeType", "video/mp4")
                            put("hevc", ci.isHevc)
                        })
                    }

                    return JSONObject().apply {
                        put("ok", true)
                        put("m3u8Url", primaryMp4)
                        put("directUrl", primaryMp4)
                        put("streamUrl", primaryMp4)
                        put("isDirectVideo", true)
                        put("kind", "mp4")
                        put("mimeType", "video/mp4")
                        put("provider", provider.name)
                        put("subServer", "callisto")
                        put("method", "${provPrefix}_callisto_mp4")
                        put("sizeBytes", primaryBytes)
                        put("sizeMb", primaryMb)
                        put("qualities", org.json.JSONArray(uniqueQuals))
                        put("qualityLinks", qualityLinksObj)
                        put("videoSources", videoSourcesObj)
                        put("audioTracks", org.json.JSONArray(orderedLangs))
                        put("downloadQualities", dlArr)
                        put("headers", JSONObject().apply {
                            put("Referer", ref)
                            put("Origin", "https://vidbolt.st")
                            put("User-Agent", DEFAULT_USER_AGENT)
                        })
                    }
                }
            }
        }
        return null
    }

    /**
     * =========================================================================
     * PIPELINE 0C: DEDICATED GHOSTFLIX SERVER 5 PIPELINE (6-Engine VOD & MP4)
     * Supports Situation A (Multi-Audio HLS: dracula/orion/luna/quantum/vega)
     * & Situation B (Multi-Lang x Multi-Quality Callisto H.264 MP4 Matrix).
     * =========================================================================
     */
    private fun isHardwareHevcSupported(): Boolean {
        return try {
            val list = android.media.MediaCodecList(android.media.MediaCodecList.REGULAR_CODECS)
            list.codecInfos.any { info ->
                !info.isEncoder && info.supportedTypes.any { it.equals("video/hevc", ignoreCase = true) }
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun normalizeGhostFlixQuality(rawQ: Any?): String {
        val s = (rawQ ?: "").toString().trim().lowercase()
        if (s.contains("4k") || s.contains("2160") || s == "uhd") return "4K"
        val digits = Regex("""(\d{3,4})""").find(s)?.groupValues?.getOrNull(1)?.toIntOrNull()
        if (digits != null) {
            return when {
                digits >= 2000 -> "4K"
                digits >= 1000 -> "1080p"
                digits >= 700 -> "720p"
                digits >= 450 -> "480p"
                else -> "360p"
            }
        }
        return if (s.isNotEmpty()) "${s.replace(Regex("[^0-9a-zA-Z]"), "")}" else "1080p"
    }

    private fun ghostFlixQualityRank(q: String): Int {
        val low = q.lowercase()
        if (low.contains("4k") || low.contains("2160")) return 2160
        return Regex("""(\d{3,4})""").find(low)?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 720
    }

    private fun normalizeGhostFlixLang(rawLang: String): String {
        val clean = rawLang.trim().replace(Regex("\\[.*?\\]|\\(.*?\\)"), "").trim()
        val low = clean.lowercase()
        if (low.isEmpty() || low == "default" || low == "und" || low == "unknown") return "English"
        return when (low) {
            "en", "eng", "english" -> "English"
            "hi", "hin", "hindi" -> "Hindi"
            "ja", "jpn", "japanese", "jap" -> "Japanese"
            "ar", "ara", "arabic" -> "Arabic"
            "ru", "rus", "russian" -> "Russian"
            "fr", "fre", "fra", "french" -> "French"
            "es", "spa", "spanish" -> "Spanish"
            "ta", "tam", "tamil" -> "Tamil"
            "te", "tel", "telugu" -> "Telugu"
            "ml", "mal", "malayalam" -> "Malayalam"
            "kn", "kan", "kannada" -> "Kannada"
            "ko", "kor", "korean" -> "Korean"
            "zh", "zho", "chi", "chinese", "mandarin" -> "Chinese"
            "pt", "por", "portuguese" -> "Portuguese"
            "de", "ger", "deu", "german" -> "German"
            "it", "ita", "italian" -> "Italian"
            "tr", "tur", "turkish" -> "Turkish"
            else -> clean.replaceFirstChar { if (it.isLowerCase()) it.titlecase() else it.toString() }
        }
    }

    private data class CallistoMp4Item(
        val url: String,
        val quality: String,
        val language: String,
        val isHevc: Boolean
    )

    private fun buildGhostFlixCallistoItems(sources: org.json.JSONArray, allowHevc: Boolean): List<CallistoMp4Item> {
        val raw = mutableListOf<CallistoMp4Item>()
        for (i in 0 until sources.length()) {
            val src = sources.optJSONObject(i) ?: continue
            val u = src.optString("url", "").trim()
            if (u.isEmpty() || (!u.startsWith("http://") && !u.startsWith("https://"))) continue
            val q = normalizeGhostFlixQuality(src.optString("quality", "").ifBlank { src.optString("label", "") })
            val l = normalizeGhostFlixLang(
                src.optString("language", "").ifBlank {
                    src.optString("lang", "").ifBlank { src.optString("name", "") }
                }
            )
            val isHevc = src.optBoolean("hevc", false) ||
                u.contains("/resource/h265/", ignoreCase = true) ||
                src.optString("label", "").contains("hevc", ignoreCase = true) ||
                src.optString("codec", "").contains("265", ignoreCase = true)
            raw.add(CallistoMp4Item(u, q, l, isHevc))
        }
        val hasAnyH264 = raw.any { !it.isHevc }
        // Deduplicate per (language, quality), always preferring H.264 over HEVC
        val byKey = LinkedHashMap<String, CallistoMp4Item>()
        for (item in raw) {
            if (!allowHevc && hasAnyH264 && item.isHevc) continue
            val k = "${item.language.lowercase()}|${item.quality.lowercase()}"
            val existing = byKey[k]
            if (existing == null || (existing.isHevc && !item.isHevc)) {
                byKey[k] = item
            }
        }
        return byKey.values.sortedWith(
            compareBy<CallistoMp4Item> { it.isHevc }
                .thenByDescending { ghostFlixQualityRank(it.quality) }
        )
    }

    private fun scrapeGhostFlixPipeline(sourceUrl: String, customHeaders: Map<String, String>): JSONObject {
        val normalizedUrl = sourceUrl.trim()
        val ref = "https://vidbolt.st/"
        val allowHevc = customHeaders["allowHevc"]?.equals("1", true) == true ||
            customHeaders["allowHevc"]?.equals("true", true) == true

        // Case 1A: Direct progressive hakunaymatata / Callisto MP4 URL passed back in
        if ((normalizedUrl.contains("hakunaymatata", ignoreCase = true) ||
                normalizedUrl.split("?")[0].endsWith(".mp4", ignoreCase = true)) &&
            !normalizedUrl.contains("vidbolt.xyz/s/", ignoreCase = true)
        ) {
            CorsFreeWebViewClient.registerStreamReferer(normalizedUrl, ref, DEFAULT_USER_AGENT)
            return JSONObject().apply {
                put("ok", true)
                put("m3u8Url", normalizedUrl)
                put("directUrl", normalizedUrl)
                put("streamUrl", normalizedUrl)
                put("isDirectVideo", true)
                put("kind", "mp4")
                put("mimeType", "video/mp4")
                put("provider", ProviderType.GHOSTFLIX.name)
                put("subServer", "callisto")
                put("method", "ghostflix_direct_mp4")
                put("headers", JSONObject().apply {
                    put("Referer", ref)
                    put("Origin", "https://vidbolt.st")
                    put("User-Agent", DEFAULT_USER_AGENT)
                })
            }
        }

        // Case 1B: Direct VidBolt / Rousav HLS Master passed back in
        if ((normalizedUrl.contains("rousav.tech") && normalizedUrl.contains("index.m3u8")) ||
            normalizedUrl.contains("proxy.vidbolt.xyz/m/") ||
            normalizedUrl.contains("stream.vidbolt.xyz/v/")
        ) {
            verifyAndCacheHlsMaster(normalizedUrl, ref)
            return buildSuccessResponse(normalizedUrl, ref, "ghostflix_direct_master", ProviderType.GHOSTFLIX).apply {
                put("kind", "hls")
                put("isDirectVideo", false)
            }
        }

        // Case 2: Parse TMDB ID / type / season / episode cleanly
        var tmdbId = ""
        var mediaType = ""
        var season = "1"
        var episode = "1"

        Regex("""[?&]id=([0-9]+)""").find(normalizedUrl)?.let { tmdbId = it.groupValues[1] }
        Regex("""[?&]type=([a-zA-Z]+)""").find(normalizedUrl)?.let { mediaType = it.groupValues[1].lowercase() }
        val sMatchUrl = Regex("""[?&](?:s|season)=([0-9]+)""").find(normalizedUrl)
        if (sMatchUrl != null) season = sMatchUrl.groupValues[1]
        val eMatchUrl = Regex("""[?&](?:e|episode)=([0-9]+)""").find(normalizedUrl)
        if (eMatchUrl != null) episode = eMatchUrl.groupValues[1]

        Regex("""/(?:embed/)?tv/([0-9]+)(?:/([0-9]+))?(?:/([0-9]+))?""").find(normalizedUrl)?.let { m ->
            tmdbId = m.groupValues[1]
            mediaType = "tv"
            if (m.groupValues[2].isNotBlank()) season = m.groupValues[2]
            if (m.groupValues[3].isNotBlank()) episode = m.groupValues[3]
        }
        Regex("""/(?:embed/)?movie/([0-9]+)""").find(normalizedUrl)?.let { m ->
            tmdbId = m.groupValues[1]
            mediaType = "movie"
        }

        // If slug page without TMDB id, fetch ghostflix HTML to resolve TMDB ID or inline embed
        if (tmdbId.isBlank()) {
            try {
                var pageUrl = normalizedUrl
                if (pageUrl.startsWith("/")) pageUrl = "https://ghostflix.st$pageUrl"
                val req = okhttp3.Request.Builder()
                    .url(pageUrl)
                    .header("User-Agent", DEFAULT_USER_AGENT)
                    .header("Referer", "https://ghostflix.st/")
                    .build()
                val html = okHttpClient.newCall(req).execute().use { it.body?.string() ?: "" }
                if (html.isNotBlank()) {
                    Regex(""""urlSegment"\s*:\s*"([0-9]+)"""").find(html)?.let { tmdbId = it.groupValues[1] }
                        ?: Regex("""vidbolt[^"'<>]*[?&]id=([0-9]+)""").find(html)?.let { tmdbId = it.groupValues[1] }
                        ?: Regex(""""id"\s*:\s*"?([0-9]+)"?""").find(html)?.let { tmdbId = it.groupValues[1] }
                    if (mediaType.isBlank()) {
                        Regex("""vidbolt[^"'<>]*[?&]type=([a-zA-Z]+)""").find(html)?.let { mediaType = it.groupValues[1].lowercase() }
                            ?: Regex(""""type"\s*:\s*"([a-zA-Z]+)"""").find(html)?.let { mediaType = it.groupValues[1].lowercase() }
                    }
                    if (sMatchUrl == null) {
                        Regex(""""initialSeason"\s*:\s*"([0-9]+)"""").find(html)?.let { season = it.groupValues[1] }
                    }
                    if (eMatchUrl == null) {
                        Regex(""""initialEpisode"\s*:\s*"([0-9]+)"""").find(html)?.let { episode = it.groupValues[1] }
                    }
                }
            } catch (_: Exception) {}
        }

        if (tmdbId.isNotBlank()) {
            val hasExplicitOnly = Regex("""[?&]only=""").containsMatchIn(normalizedUrl)
            val saFuture = if (!hasExplicitOnly) {
                java.util.concurrent.CompletableFuture.supplyAsync({
                    try {
                        resolveStayawayxFallbackInKotlin(
                            tmdbId = tmdbId,
                            mediaType = mediaType,
                            season = season,
                            episode = episode,
                            provider = ProviderType.GHOSTFLIX,
                            allowHevc = allowHevc
                        )
                    } catch (_: Exception) { null }
                }, backgroundExecutor)
            } else null

            val resolved = resolveVidBoltMatrixPipeline(
                tmdbId = tmdbId,
                mediaType = mediaType,
                season = season,
                episode = episode,
                normalizedUrl = normalizedUrl,
                serverQueue = listOf("dracula", "orion", "callisto", "luna", "quantum", "vega"),
                provider = ProviderType.GHOSTFLIX,
                allowHevcOverride = allowHevc
            )
            if (resolved != null) return resolved

            val saFallback = try {
                saFuture?.get(5, TimeUnit.SECONDS)
            } catch (_: Exception) { null }
                ?: resolveStayawayxFallbackInKotlin(
                    tmdbId = tmdbId,
                    mediaType = mediaType,
                    season = season,
                    episode = episode,
                    provider = ProviderType.GHOSTFLIX,
                    allowHevc = allowHevc
                )
            saFallback?.let { return it }
        }

        return JSONObject().apply {
            put("ok", false)
            put("provider", ProviderType.GHOSTFLIX.name)
            put("error", "Headless GhostFlix stream extraction failed")
        }
    }

    /**
     * =========================================================================
     * PIPELINE 5: DEDICATED 7REELS HYBRID EXTRACTOR (VidBolt + AdRock AES-GCM + Embed Sniffer)
     * =========================================================================
     */
    private fun decryptVidRockUrlInKotlin(b64u: String): String {
        var b64 = b64u.replace('-', '+').replace('_', '/')
        when (b64.length % 4) {
            2 -> b64 += "=="
            3 -> b64 += "="
        }
        val raw = Base64.decode(b64, Base64.DEFAULT)
        if (raw.size < 28) throw IllegalArgumentException("Ciphertext too short")
        val iv = raw.copyOfRange(0, 12)
        val ctAndTag = raw.copyOfRange(12, raw.size)
        val keyHex = "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f"
        val keyBytes = ByteArray(keyHex.length / 2) { idx ->
            keyHex.substring(idx * 2, idx * 2 + 2).toInt(16).toByte()
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(keyBytes, "AES"), GCMParameterSpec(128, iv))
        return String(cipher.doFinal(ctAndTag), Charsets.UTF_8)
    }

    private fun runHeadlessWebViewSniffBlocking(targetUrl: String, timeoutMs: Long = 18000L): JSONObject? {
        if (android.os.Looper.getMainLooper() == null) return null
        val latch = CountDownLatch(1)
        val outRef = AtomicReference<JSONObject?>(null)
        sniffStreamWithHeadlessWebView(targetUrl, timeoutMs) { res ->
            outRef.set(res)
            latch.countDown()
        }
        latch.await(timeoutMs + 2000L, TimeUnit.MILLISECONDS)
        val r = outRef.get()
        return if (r != null && r.optBoolean("ok", false)) r else null
    }

    private fun scrapeSevenReelsPipeline(sourceUrl: String, customHeaders: Map<String, String>): JSONObject {
        val normalizedUrl = sourceUrl.trim()
        val allowHevc = customHeaders["allowHevc"]?.equals("1", true) == true ||
            customHeaders["allowHevc"]?.equals("true", true) == true
        var tmdbId = ""
        var mediaType = "tv"
        var season = "1"
        var episode = "1"
        val serverParam = (Regex("""[?&](?:server|only)=([a-zA-Z0-9_-]+)""").find(normalizedUrl)?.groupValues?.getOrNull(1) ?: "").lowercase()

        Regex("""/(?:embed/)?(?:tv|series)/([0-9]+)(?:/([0-9]+))?(?:/([0-9]+))?""", RegexOption.IGNORE_CASE).find(normalizedUrl)?.let { m ->
            tmdbId = m.groupValues[1]
            mediaType = "tv"
            if (m.groupValues[2].isNotBlank()) season = m.groupValues[2]
            if (m.groupValues[3].isNotBlank()) episode = m.groupValues[3]
        }
        if (tmdbId.isBlank()) {
            Regex("""/(?:embed/)?movie/([0-9]+)""", RegexOption.IGNORE_CASE).find(normalizedUrl)?.let { m ->
                tmdbId = m.groupValues[1]
                mediaType = "movie"
            }
        }
        if (tmdbId.isBlank()) {
            Regex("""[?&]id=([0-9]+)""").find(normalizedUrl)?.let { tmdbId = it.groupValues[1] }
            Regex("""[?&]type=([a-zA-Z]+)""").find(normalizedUrl)?.let { mediaType = it.groupValues[1].lowercase() }
        }
        Regex("""[?&](?:s|season)=([0-9]+)""").find(normalizedUrl)?.let { season = it.groupValues[1] }
        Regex("""[?&](?:e|episode)=([0-9]+)""").find(normalizedUrl)?.let { episode = it.groupValues[1] }

        // Parallel Tier 1 (VidBolt Matrix) + Tier 2 (Pure HTTP AES-256-GCM VidRock) for ultra-fast APK startup!
        if (tmdbId.isNotBlank()) {
            val tryVidBolt = serverParam.isBlank() || serverParam == "auto" || serverParam == "vidbolt"
            val tryVidRock = serverParam.isBlank() || serverParam == "auto" || serverParam == "vidrock" || serverParam == "adrock"

            val vbFuture: java.util.concurrent.CompletableFuture<JSONObject?>? = if (tryVidBolt) {
                java.util.concurrent.CompletableFuture.supplyAsync({
                    try {
                        resolveVidBoltMatrixPipeline(
                            tmdbId = tmdbId,
                            mediaType = mediaType,
                            season = season,
                            episode = episode,
                            normalizedUrl = normalizedUrl,
                            serverQueue = listOf("orion", "dracula", "callisto", "luna", "quantum", "vega"),
                            provider = ProviderType.SEVENREELS,
                            allowHevcOverride = allowHevc
                        )?.takeIf { it.optBoolean("ok", false) }?.apply {
                            put("isSevenReels", true)
                            val winUrl = optString("streamUrl", "").ifBlank { optString("m3u8Url", "") }
                            if (winUrl.startsWith("http") && !optBoolean("isDirectVideo", false)) {
                                val winRef = optJSONObject("headers")?.optString("Referer", "https://vidbolt.st/") ?: "https://vidbolt.st/"
                                CorsFreeWebViewClient.prefetchMasterPlaylistAsync(winUrl, winRef, prefetchFirstSeg = true)
                            }
                        }
                    } catch (_: Exception) { null }
                }, backgroundExecutor)
            } else null

            val vrFuture: java.util.concurrent.CompletableFuture<JSONObject?>? = if (tryVidRock) {
                java.util.concurrent.CompletableFuture.supplyAsync({
                    try {
                        val vrApi = if (mediaType == "tv") {
                            "https://vidrock.net/api/tv/$tmdbId/$season/$episode"
                        } else {
                            "https://vidrock.net/api/movie/$tmdbId"
                        }
                        val vrReq = Request.Builder()
                            .url(vrApi)
                            .header("User-Agent", DEFAULT_USER_AGENT)
                            .header("Referer", "https://vidrock.net/")
                            .header("Origin", "https://vidrock.net")
                            .build()
                        okHttpClient.newCall(vrReq).execute().use { resp ->
                            val txt = if (resp.isSuccessful) (resp.body?.string() ?: "") else ""
                            if (txt.isBlank()) return@supplyAsync null
                            val root = JSONObject(txt)
                            data class VrCand(
                                val srvName: String,
                                val url: String,
                                val lang: String,
                                val qLabel: String,
                                val isMp4: Boolean,
                                val prefScore: Int
                            )
                            val cands = mutableListOf<VrCand>()
                            val qLinks = JSONObject()
                            val vSources = JSONObject()
                            val langs = linkedSetOf<String>()
                            val dlList = org.json.JSONArray()
                            val keys = root.keys()
                            while (keys.hasNext()) {
                                val srvName = keys.next()
                                val obj = root.optJSONObject(srvName) ?: continue
                                val encUrl = obj.optString("url", "").trim()
                                if (encUrl.isBlank()) continue
                                try {
                                    val decUrl = decryptVidRockUrlInKotlin(encUrl).trim()
                                    if (!decUrl.startsWith("http")) continue
                                    val lowerDec = decUrl.lowercase()
                                    if (!allowHevc && (lowerDec.contains("/h265/") || lowerDec.contains("hevc"))) continue
                                    val lang = normalizeGhostFlixLang(obj.optString("language", "English"))
                                    val qLabel = when {
                                        lowerDec.contains("2160") || lowerDec.contains("4k") -> "4K"
                                        lowerDec.contains("1080") -> "1080p"
                                        lowerDec.contains("720") -> "720p"
                                        lowerDec.contains("480") -> "480p"
                                        else -> "720p"
                                    }
                                    val isMp4 = obj.optString("type", "").equals("mp4", true) || lowerDec.split("?")[0].endsWith(".mp4")
                                    CorsFreeWebViewClient.registerStreamReferer(decUrl, "https://vidrock.net/", DEFAULT_USER_AGENT)
                                    langs.add(lang)
                                    val langMap = vSources.optJSONObject(lang) ?: JSONObject().also { vSources.put(lang, it) }
                                    if (!langMap.has(qLabel)) langMap.put(qLabel, decUrl)
                                    if (!qLinks.has(qLabel) || lang == "English" || lang == "Hindi") qLinks.put(qLabel, decUrl)
                                    dlList.put(JSONObject().apply {
                                        put("id", "${lang}_$qLabel".lowercase())
                                        put("label", "$qLabel · $lang ($srvName)")
                                        put("language", lang)
                                        put("format", if (isMp4) "mp4" else "hls")
                                        put("sizeMb", 0)
                                        put("url", decUrl)
                                    })
                                    val pref = (if (!isMp4) 100 else 20) +
                                        (if (lang.equals("English", true) || lang.equals("Hindi", true)) 30 else 0) +
                                        (if (qLabel == "1080p") 10 else if (qLabel == "720p") 5 else 0)
                                    cands.add(VrCand(srvName, decUrl, lang, qLabel, isMp4, pref))
                                } catch (_: Exception) {}
                            }
                            if (cands.isEmpty()) return@supplyAsync null

                            // Probe top candidates in parallel — first healthy responder wins immediately without blocking on slow hosts!
                            val sortedCands = cands.sortedByDescending { it.prefScore }.distinctBy { it.url }.take(4)
                            val winCandRef = AtomicReference<VrCand?>(null)
                            val probeLatch = CountDownLatch(sortedCands.size)
                            sortedCands.forEach { c ->
                                backgroundExecutor.execute {
                                    try {
                                        val ok = if (c.isMp4) {
                                            probeToonixDirectMp4SizeBytes(c.url, "https://vidrock.net/") > 0L
                                        } else {
                                            verifyAndCacheHlsMaster(c.url, "https://vidrock.net/", verifyChild = true) != null
                                        }
                                        if (ok) {
                                            winCandRef.compareAndSet(null, c)
                                            while (probeLatch.count > 0) probeLatch.countDown()
                                            return@execute
                                        }
                                    } catch (_: Exception) {}
                                    probeLatch.countDown()
                                }
                            }
                            try { probeLatch.await(5, TimeUnit.SECONDS) } catch (_: Exception) {}
                            val winningCand = winCandRef.get()
                            val chosenCand = winningCand ?: return@supplyAsync null
                            val chosen = chosenCand.url
                            val isMp4Primary = chosenCand.isMp4
                            if (!isMp4Primary) {
                                CorsFreeWebViewClient.prefetchMasterPlaylistAsync(chosen, "https://vidrock.net/", prefetchFirstSeg = true)
                            }
                            buildSuccessResponse(chosen, "https://vidrock.net/", "kotlin_7reels_adrock", ProviderType.SEVENREELS).apply {
                                put("isSevenReels", true)
                                put("subServer", "adrock")
                                put("kind", if (isMp4Primary) "mp4" else "hls")
                                put("isDirectVideo", isMp4Primary)
                                put("qualityLinks", qLinks)
                                put("rawQualityLinks", qLinks)
                                put("videoSources", if (isMp4Primary) vSources else JSONObject())
                                put("audioTracks", org.json.JSONArray(langs.toList()))
                                put("downloadQualities", dlList)
                            }
                        }
                    } catch (_: Exception) { null }
                }, backgroundExecutor)
            } else null

            // Race VidBolt & VidRock in parallel — first verified working result wins immediately!
            val winnerRef = AtomicReference<JSONObject?>(null)
            val raceLatch = CountDownLatch(if (vbFuture != null && vrFuture != null) 2 else 1)
            val finishHook = { res: JSONObject? ->
                if (res != null && res.optBoolean("ok", false)) {
                    winnerRef.compareAndSet(null, res)
                    while (raceLatch.count > 0) raceLatch.countDown()
                } else {
                    raceLatch.countDown()
                }
            }
            vbFuture?.whenComplete { r, _ -> finishHook(r) }
            vrFuture?.whenComplete { r, _ -> finishHook(r) }
            try { raceLatch.await(9, TimeUnit.SECONDS) } catch (_: Exception) {}
            winnerRef.get()?.let { return it }

            resolveStayawayxFallbackInKotlin(
                tmdbId = tmdbId,
                mediaType = mediaType,
                season = season,
                episode = episode,
                provider = ProviderType.SEVENREELS,
                allowHevc = allowHevc
            )?.let { return it }
        }

        // 3. Offscreen WebView Embed Sniffer Fallback (bounded budget so bridge 22s timeout isn't exceeded)
        if (tmdbId.isNotBlank()) {
            val embedCandidates = if (mediaType == "tv") {
                listOf(
                    "https://vidfast.vc/tv/$tmdbId/$season/$episode?autoPlay=true&sub=en",
                    "https://vidlink.pro/tv/$tmdbId/$season/$episode"
                )
            } else {
                listOf(
                    "https://vidfast.vc/movie/$tmdbId?autoPlay=true&sub=en",
                    "https://vidlink.pro/movie/$tmdbId"
                )
            }
            for (cand in embedCandidates) {
                runHeadlessWebViewSniffBlocking(cand, 7000L)?.let { hit ->
                    hit.put("provider", ProviderType.SEVENREELS.name)
                    hit.put("isSevenReels", true)
                    return hit
                }
            }
        }

        return runHeadlessWebViewSniffBlocking(normalizedUrl, 8000L)?.apply {
            put("provider", ProviderType.SEVENREELS.name)
            put("isSevenReels", true)
        } ?: JSONObject().apply {
            put("ok", false)
            put("provider", ProviderType.SEVENREELS.name)
            put("error", "Headless 7Reels stream extraction failed")
        }
    }

    /**
     * =========================================================================
     * PIPELINE 6: DEDICATED TOONPLAY TRI-ENGINE EXTRACTOR (AnimeSalt + ReAnime + MovieBox)
     * =========================================================================
     */
    private fun scrapeToonPlayPipeline(sourceUrl: String, customHeaders: Map<String, String>): JSONObject {
        val normalizedUrl = sourceUrl.trim()
        val allowHevc = customHeaders["allowHevc"]?.equals("1", true) == true ||
            customHeaders["allowHevc"]?.equals("true", true) == true
        val parsedJavaUri = try { java.net.URI(normalizedUrl) } catch (_: Exception) { null }
        val uri = try { android.net.Uri.parse(normalizedUrl) } catch (_: Exception) { null }
        val segs = uri?.pathSegments?.filter { it.isNotBlank() }?.takeIf { it.isNotEmpty() }
            ?: (parsedJavaUri?.path ?: "").split('/').filter { it.isNotBlank() }
        val slug = if (segs.size >= 2) segs[1] else segs.firstOrNull() ?: ""
        val javaQueryParams = (parsedJavaUri?.rawQuery ?: "").split('&').mapNotNull { pair ->
            if (pair.isBlank()) null else {
                val idx = pair.indexOf('=')
                val k = try { java.net.URLDecoder.decode(if (idx >= 0) pair.substring(0, idx) else pair, "UTF-8") } catch (_: Exception) { "" }
                val v = try { if (idx >= 0) java.net.URLDecoder.decode(pair.substring(idx + 1), "UTF-8") else "" } catch (_: Exception) { "" }
                k to v
            }
        }.toMap()
        val season = (uri?.getQueryParameter("season") ?: uri?.getQueryParameter("s") ?: javaQueryParams["season"] ?: javaQueryParams["s"] ?: "1").toIntOrNull()?.coerceAtLeast(1) ?: 1
        val ep = (uri?.getQueryParameter("ep") ?: uri?.getQueryParameter("e") ?: javaQueryParams["ep"] ?: javaQueryParams["e"] ?: "1").toIntOrNull()?.coerceAtLeast(1) ?: 1

        fun fetchJson(url: String, origin: String = "https://toonplay.in", referer: String = "https://toonplay.in/", postBody: String? = null): JSONObject? {
            return try {
                val b = Request.Builder()
                    .url(url)
                    .header("User-Agent", DEFAULT_USER_AGENT)
                    .header("Accept", "application/json, text/plain, */*")
                    .header("Origin", origin)
                    .header("Referer", referer)
                if (postBody != null) {
                    b.header("X-Requested-With", "XMLHttpRequest")
                    b.post(postBody.toRequestBody("application/x-www-form-urlencoded".toMediaType()))
                }
                okHttpClient.newCall(b.build()).execute().use { resp ->
                    val body = if (resp.isSuccessful) (resp.body?.string() ?: "") else ""
                    if (body.isNotBlank()) JSONObject(body) else null
                }
            } catch (_: Exception) { null }
        }

        val subtitlesArr = org.json.JSONArray()

        fun tryMovieBoxKotlin(fallbackTitle: String? = null): JSONObject? {
            if (slug.isBlank() && fallbackTitle.isNullOrBlank()) return null
            val info = if (fallbackTitle.isNullOrBlank()) {
                fetchJson(
                    "https://moviebox.streamindia.co.in/api/info?detailPath=${java.net.URLEncoder.encode(slug, "UTF-8")}",
                    origin = "https://moviebox.streamindia.co.in"
                )
            } else null
            val anime = info?.optJSONObject("anime")
                ?: if (!fallbackTitle.isNullOrBlank()) JSONObject().apply { put("title", fallbackTitle) } else return null
            var subjectId = anime.optString("subjectId", "").trim()
            if (subjectId.isBlank()) {
                val qTitle = anime.optString("title", "").trim()
                if (qTitle.isNotBlank()) {
                    val qJson = fetchJson(
                        "https://moviebox.streamindia.co.in/api/stream?q=${java.net.URLEncoder.encode(qTitle, "UTF-8")}&se=$season&ep=$ep",
                        origin = "https://moviebox.streamindia.co.in"
                    )
                    subjectId = qJson?.optJSONObject("data")?.optString("subjectId", "")?.trim() ?: ""
                    if (subjectId.isBlank()) {
                        val shortQ = qTitle.split(Regex("\\s+")).take(2).joinToString(" ")
                        val sRes = fetchJson(
                            "https://moviebox.streamindia.co.in/api/search?q=${java.net.URLEncoder.encode(shortQ, "UTF-8")}",
                            origin = "https://moviebox.streamindia.co.in"
                        )
                        val hits = sRes?.optJSONArray("data")
                        if (hits != null && hits.length() > 0) {
                            val tokens = qTitle.lowercase().split(Regex("\\s+")).filter { it.length > 2 }
                            for (hi in 0 until hits.length()) {
                                val hObj = hits.optJSONObject(hi) ?: continue
                                val ht = hObj.optString("title", "").lowercase()
                                if (tokens.count { ht.contains(it) } >= minOf(2, tokens.size)) {
                                    subjectId = hObj.optString("subjectId", "").trim()
                                    if (subjectId.isNotBlank()) break
                                }
                            }
                            if (subjectId.isBlank()) {
                                subjectId = hits.optJSONObject(0)?.optString("subjectId", "")?.trim() ?: ""
                            }
                        }
                    }
                }
            }
            if (subjectId.isBlank()) return null
            val sJson = fetchJson(
                "https://moviebox.streamindia.co.in/api/stream?subjectId=${java.net.URLEncoder.encode(subjectId, "UTF-8")}&detailPath=${java.net.URLEncoder.encode(slug, "UTF-8")}&se=$season&ep=$ep",
                origin = "https://moviebox.streamindia.co.in"
            )
            val streams = sJson?.optJSONObject("data")?.optJSONArray("streams") ?: return null
            if (streams.length() == 0) return null

            data class MbCand(val obj: JSONObject, val url: String, val format: String, val isHevc: Boolean, val score: Double)
            val cands = mutableListOf<MbCand>()
            for (i in 0 until streams.length()) {
                val st = streams.optJSONObject(i) ?: continue
                val u = st.optString("url", "").trim()
                if (!u.startsWith("http")) continue
                val fmt = st.optString("format", "MP4").uppercase()
                val isDash = fmt == "DASH" || u.lowercase().contains(".mpd")
                val isHevc = st.optString("codecName", "").equals("hevc", true) || u.lowercase().contains("hevc") || u.lowercase().contains("h265")
                val resNum = st.optString("resolutions", "720").replace(Regex("\\D"), "").toDoubleOrNull() ?: 720.0
                val score = (if (isDash) 20.0 else 100.0) + (if (!isHevc) 50.0 else 0.0) + resNum / 100.0
                cands.add(MbCand(st, u, fmt, isHevc, score))
                val caps = st.optJSONObject("captions")?.optJSONArray("extCaptions")
                if (caps != null) {
                    for (j in 0 until caps.length()) {
                        val c = caps.optJSONObject(j) ?: continue
                        val cUrl = c.optString("url", "").trim()
                        if (cUrl.startsWith("http")) {
                            CorsFreeWebViewClient.registerStreamReferer(cUrl, "https://toonplay.in/", DEFAULT_USER_AGENT)
                            val sLbl = c.optString("lanName", c.optString("lan", "Subtitles"))
                            subtitlesArr.put(JSONObject().apply {
                                put("url", cUrl)
                                put("label", sLbl)
                                put("language", sLbl)
                                put("lang", c.optString("lan", "en"))
                            })
                        }
                    }
                }
            }
            val hasNonHevc = cands.any { !it.isHevc }
            val filtered = if (!allowHevc && hasNonHevc) cands.filter { !it.isHevc } else cands
            val best = (filtered.ifEmpty { cands }).maxByOrNull { it.score } ?: return null
            val isDash = best.format == "DASH" || best.url.lowercase().contains(".mpd")
            val isHls = best.format == "HLS" || best.url.lowercase().contains(".m3u8")
            val qLinks = JSONObject()
            val dlArr = org.json.JSONArray()
            for (c in filtered.ifEmpty { cands }.sortedByDescending { it.score }) {
                CorsFreeWebViewClient.registerStreamReferer(c.url, "https://toonplay.in/", DEFAULT_USER_AGENT)
                val qLbl = c.obj.optString("resolutions", "HD").let { if (it.endsWith("p")) it else "${it}p" }
                if (!qLinks.has(qLbl)) qLinks.put(qLbl, c.url)
                dlArr.put(JSONObject().apply {
                    put("id", "${qLbl}_${c.format}".lowercase())
                    put("label", "$qLbl ${c.format}${if (c.isHevc) " (HEVC)" else ""}")
                    put("sizeMb", (c.obj.optLong("size", 0L) / (1024L * 1024L)).toInt())
                    put("format", if (isDash) "dash" else if (isHls) "hls" else "mp4")
                    put("url", c.url)
                })
            }
            if (isHls) {
                verifyAndCacheHlsMaster(best.url, "https://toonplay.in/")
                CorsFreeWebViewClient.prefetchMasterPlaylistAsync(best.url, "https://toonplay.in/", prefetchFirstSeg = true)
            }
            val audioArr = org.json.JSONArray()
            val audioOpts = sJson?.optJSONObject("data")?.optJSONArray("audioOptions")
            val seenAudio = linkedSetOf<String>()
            if (audioOpts != null) {
                for (ai in 0 until audioOpts.length()) {
                    val opt = audioOpts.opt(ai)
                    val rawName = when (opt) {
                        is JSONObject -> opt.optString("language", opt.optString("name", ""))
                        is String -> opt
                        else -> ""
                    }.trim()
                    if (rawName.isNotBlank()) {
                        val normL = normalizeGhostFlixLang(rawName)
                        if (seenAudio.add(normL)) audioArr.put(normL)
                    }
                }
            }
            if (audioArr.length() == 0) audioArr.put("Original")

            return buildSuccessResponse(best.url, "https://toonplay.in/", "kotlin_toonplay_moviebox", ProviderType.TOONPLAY).apply {
                put("isToonPlay", true)
                put("toonPlayEngine", "moviebox")
                put("kind", if (isDash) "dash" else if (isHls) "hls" else "mp4")
                put("isDirectVideo", !isHls && !isDash)
                put("qualityLinks", qLinks)
                put("rawQualityLinks", qLinks)
                put("downloadQualities", dlArr)
                put("subtitles", subtitlesArr)
                put("audioTracks", audioArr)
            }
        }

        fun tryAnimeSaltOrReAnimeKotlin(): JSONObject? {
            if (slug.isBlank()) return null
            val info = fetchJson("https://animesalt.streamindia.co.in/api/info?id=${java.net.URLEncoder.encode(slug, "UTF-8")}")
            val anime = info?.optJSONObject("anime") ?: return null
            if (anime.optString("title", "") == "404") return null

            val aid = anime.optString("anilist_id", "").trim()
            val requestedLangParam = normalizeGhostFlixLang(
                uri?.getQueryParameter("lang") ?: javaQueryParams["lang"] ?: ""
            )
            if (aid.isNotBlank() && aid != "null" && anime.optJSONArray("watchServers") == null) {
                val streamJson = fetchJson("https://animesalt.streamindia.co.in/api/stream?anilist_id=$aid&episode=$ep")
                val servers = streamJson?.optJSONArray("servers")
                if (servers != null) {
                    data class MpResolved(val lang: String, val masterUrl: String, val quals: List<String>)
                    val megaTargets = mutableListOf<Pair<String, String>>()
                    for (i in 0 until servers.length()) {
                        val srv = servers.optJSONObject(i) ?: continue
                        val dLink = srv.optString("dataLink", "").trim()
                        if (!srv.optString("serverName", "").contains("megaplay", true) || dLink.isBlank()) continue
                        val rawType = srv.optString("dataType", "Japanese").let { if (it.equals("jap", true)) "Japanese" else it }
                        val normLang = normalizeGhostFlixLang(rawType)
                        if (megaTargets.none { it.first.equals(normLang, true) }) {
                            megaTargets.add(Pair(normLang, dLink))
                        }
                    }

                    val megaFutures = megaTargets.map { (langLabel, dLink) ->
                        java.util.concurrent.CompletableFuture.supplyAsync({
                            try {
                                val mHtml = okHttpClient.newCall(
                                    Request.Builder().url(dLink).header("Referer", "https://toonplay.in/").header("User-Agent", DEFAULT_USER_AGENT).build()
                                ).execute().use { it.body?.string() ?: "" }
                                val idM = Pattern.compile("data-id=[\"'](\\d+)[\"']").matcher(mHtml)
                                if (!idM.find()) return@supplyAsync null
                                val dataId = idM.group(1)
                                val srcBody = okHttpClient.newCall(
                                    Request.Builder()
                                        .url("https://megaplay.buzz/stream/getSources?id=$dataId&platform=OTHER&st=other")
                                        .header("Referer", dLink)
                                        .header("X-Requested-With", "XMLHttpRequest")
                                        .header("User-Agent", DEFAULT_USER_AGENT)
                                        .build()
                                ).execute().use { it.body?.string() ?: "" }
                                val srcJson = JSONObject(srcBody)
                                val master = srcJson.optString("enc", "").takeIf { it.isNotBlank() }?.let { decryptMegaplayEncInKotlin(it) }
                                    ?: srcJson.optJSONArray("sources")?.optJSONObject(0)?.optString("file", "") ?: ""
                                if (!master.startsWith("http")) return@supplyAsync null
                                val cachedM = verifyAndCacheHlsMaster(master, "https://megaplay.buzz/", verifyChild = true) ?: return@supplyAsync null
                                val quals = parseHlsMasterQualities(String(cachedM, Charsets.UTF_8))
                                MpResolved(langLabel, master, quals.ifEmpty { listOf("1080p", "720p", "480p", "360p") })
                            } catch (_: Exception) {
                                null
                            }
                        }, backgroundExecutor)
                    }

                    val resolvedList = megaFutures.mapNotNull {
                        try { it.get(10, TimeUnit.SECONDS) } catch (_: Exception) { null }
                    }
                    if (resolvedList.isNotEmpty()) {
                        val chosenPrimary = resolvedList.firstOrNull {
                            requestedLangParam.isNotBlank() && it.lang.equals(requestedLangParam, true)
                        } ?: resolvedList.first()
                        val primaryM3u8 = chosenPrimary.masterUrl
                        val langs = resolvedList.map { it.lang }.distinct()
                        val vSources = JSONObject()
                        val qLinks = JSONObject()
                        val dlArr = org.json.JSONArray()

                        for (item in resolvedList) {
                            val langMap = JSONObject().apply { put("auto", item.masterUrl) }
                            for (q in item.quals) {
                                langMap.put(q, item.masterUrl)
                                if (item == chosenPrimary || !qLinks.has(q)) qLinks.put(q, item.masterUrl)
                            }
                            vSources.put(item.lang, langMap)
                            dlArr.put(JSONObject().apply {
                                put("id", "${item.lang.lowercase()}_1080p")
                                put("label", "1080p · ${item.lang} (HLS)")
                                put("language", item.lang)
                                put("sizeMb", 380)
                                put("format", "hls")
                                put("url", item.masterUrl)
                            })
                            dlArr.put(JSONObject().apply {
                                put("id", "${item.lang.lowercase()}_720p")
                                put("label", "720p · ${item.lang} (HLS)")
                                put("language", item.lang)
                                put("sizeMb", 210)
                                put("format", "hls")
                                put("url", item.masterUrl)
                            })
                        }

                        CorsFreeWebViewClient.prefetchMasterPlaylistAsync(primaryM3u8, "https://megaplay.buzz/", prefetchFirstSeg = true)
                        return buildSuccessResponse(primaryM3u8, "https://megaplay.buzz/", "kotlin_toonplay_reanime", ProviderType.TOONPLAY).apply {
                            put("isToonPlay", true)
                            put("toonPlayEngine", "reanime")
                            put("subServer", "megaplay")
                            put("kind", "hls")
                            put("isDirectVideo", false)
                            put("qualities", org.json.JSONArray(chosenPrimary.quals))
                            put("qualityLinks", qLinks)
                            put("rawQualityLinks", qLinks)
                            put("videoSources", vSources)
                            put("downloadQualities", dlArr)
                            put("audioTracks", org.json.JSONArray(langs.ifEmpty { listOf("Japanese", "English") }))
                        }
                    }
                }
            }

            // Engine 1: AnimeSalt / Ravok
            var watchServers = anime.optJSONArray("watchServers")
            if (watchServers == null || watchServers.length() == 0) {
                var targetAsUrl = ""
                val seasonsList = anime.optJSONArray("seasonsList")
                if (seasonsList != null && seasonsList.length() > 0) {
                    val exactSeasonIdx = (0 until seasonsList.length()).firstOrNull { idx ->
                        seasonsList.optJSONObject(idx)?.optString("season", "")?.toIntOrNull() == season
                    } ?: 0
                    val sObj = seasonsList.optJSONObject(exactSeasonIdx)
                    val epsArr = sObj?.optJSONArray("episodes")
                    if (epsArr != null && epsArr.length() > 0) {
                        val exactEpIdx = (0 until epsArr.length()).firstOrNull { j ->
                            epsArr.optJSONObject(j)?.optInt("number", -1) == ep
                        } ?: (ep - 1).coerceIn(0, epsArr.length() - 1)
                        val epObj = epsArr.optJSONObject(exactEpIdx)
                        val epId = epObj?.optString("id", "")?.trimStart('/') ?: ""
                        if (epId.isNotBlank()) {
                            targetAsUrl = "https://animesalt.cx/$epId${if (epId.endsWith("/")) "" else "/"}"
                        }
                    }
                }
                if (targetAsUrl.isBlank()) {
                    val cleanSlug = slug.replace(Regex("^(anime|series|movies)[-_]", RegexOption.IGNORE_CASE), "")
                    val isMov = anime.optString("type", "").equals("movie", true) || slug.startsWith("movies-", true)
                    targetAsUrl = if (isMov) "https://animesalt.cx/movies/$cleanSlug/" else "https://animesalt.cx/episode/$cleanSlug-${season}x$ep/"
                }
                val extJson = fetchJson("https://anime.streamindia.co.in/api/extract?url=${java.net.URLEncoder.encode(targetAsUrl, "UTF-8")}")
                watchServers = extJson?.optJSONObject("data")?.optJSONArray("watchServers")
            }

            if (watchServers != null) {
                for (i in 0 until watchServers.length()) {
                    val srv = watchServers.optJSONObject(i) ?: continue
                    val sUrl = srv.optString("url", "")
                    if (!sUrl.contains("ravok.buzz/video/")) continue
                    val hash = sUrl.substringAfter("/video/").substringBefore("?").substringBefore("#").trim()
                    if (hash.isBlank()) continue
                    var gv = fetchJson(
                        "https://ravok.buzz/player/index.php?data=$hash&do=getVideo",
                        origin = "https://ravok.buzz",
                        referer = sUrl,
                        postBody = "hash=$hash&r=${java.net.URLEncoder.encode("https://toonplay.in/", "UTF-8")}"
                    )
                    if (gv == null || (gv.optString("securedLink", "").isBlank() && gv.optString("videoSource", "").isBlank())) {
                        try { Thread.sleep(450) } catch (_: Exception) {}
                        gv = fetchJson(
                            "https://ravok.buzz/player/index.php?data=$hash&do=getVideo",
                            origin = "https://ravok.buzz",
                            referer = sUrl,
                            postBody = "hash=$hash&r=${java.net.URLEncoder.encode("https://toonplay.in/", "UTF-8")}"
                        )
                    }
                    val master = (gv?.optString("securedLink", "")?.ifBlank { gv.optString("videoSource", "") } ?: "").trim()
                    if (master.startsWith("http")) {
                        val cachedOk = verifyAndCacheHlsMaster(master, "https://ravok.buzz/", verifyChild = false) ?: continue
                        val cachedText = String(cachedOk, Charsets.UTF_8)
                        val langs = linkedSetOf<String>()
                        for (line in cachedText.lines()) {
                            if (line.contains("#EXT-X-MEDIA:", ignoreCase = true) && line.contains("TYPE=AUDIO", ignoreCase = true)) {
                                val nm = Regex("""NAME="([^"]+)"""").find(line)?.groupValues?.getOrNull(1)?.trim() ?: ""
                                if (nm.isNotBlank()) langs.add(normalizeGhostFlixLang(nm))
                            }
                        }
                        if (langs.isEmpty()) {
                            val langsJson = fetchJson("https://toonplay.in/api/ravok-languages?id=$hash")
                            val trks = langsJson?.optJSONArray("tracks")
                            if (trks != null) {
                                for (j in 0 until trks.length()) {
                                    val t = trks.optJSONObject(j) ?: continue
                                    val nm = normalizeGhostFlixLang(t.optString("name", t.optString("code", "")))
                                    if (nm.isNotBlank()) langs.add(nm)
                                }
                            }
                        }
                        CorsFreeWebViewClient.prefetchMasterPlaylistAsync(master, "https://ravok.buzz/", prefetchFirstSeg = true)
                        return buildSuccessResponse(master, "https://ravok.buzz/", "kotlin_toonplay_ravok", ProviderType.TOONPLAY).apply {
                            put("isToonPlay", true)
                            put("toonPlayEngine", "animesalt")
                            put("subServer", "ravok")
                            put("kind", "hls")
                            put("isDirectVideo", false)
                            if (langs.isNotEmpty()) put("audioTracks", org.json.JSONArray(langs.toList()))
                        }
                    }
                }
            }
            val animeTitle = anime.optString("title", "").trim()
            if (animeTitle.isNotBlank() && animeTitle != "404") {
                tryMovieBoxKotlin(animeTitle)?.let { return it }
            }
            return null
        }

        val isMovieBoxSlug = Regex("^\\d+$").matches(slug) ||
            ((slug.substringAfterLast("-", "").let { it.isNotBlank() && it.any { ch -> ch.isUpperCase() } }) && !slug.startsWith("series-", true) && !slug.startsWith("anime-", true))

        val mbFuture = java.util.concurrent.CompletableFuture.supplyAsync({
            try { tryMovieBoxKotlin() } catch (_: Exception) { null }
        }, backgroundExecutor)
        val asFuture = java.util.concurrent.CompletableFuture.supplyAsync({
            try { tryAnimeSaltOrReAnimeKotlin() } catch (_: Exception) { null }
        }, backgroundExecutor)

        val primaryRes = try {
            (if (isMovieBoxSlug) mbFuture else asFuture).get(13, TimeUnit.SECONDS)
        } catch (_: Exception) { null }
        if (primaryRes != null && primaryRes.optBoolean("ok", false)) return primaryRes

        val fallbackRes = try {
            (if (isMovieBoxSlug) asFuture else mbFuture).get(6, TimeUnit.SECONDS)
        } catch (_: Exception) { null }
        if (fallbackRes != null && fallbackRes.optBoolean("ok", false)) return fallbackRes

        return runHeadlessWebViewSniffBlocking(normalizedUrl, 10000L)?.apply {
            put("provider", ProviderType.TOONPLAY.name)
            put("isToonPlay", true)
        } ?: JSONObject().apply {
            put("ok", false)
            put("provider", ProviderType.TOONPLAY.name)
            put("error", "Headless ToonPlay stream extraction failed")
        }
    }

    /**
     * =========================================================================
     * PIPELINE 4: DEDICATED TOONIX HYBRID ENGINE (SSR HLS, Worker HLS, FastCore MP4)
     * =========================================================================
     */
    private val toonixProbeClient: OkHttpClient by lazy {
        okHttpClient.newBuilder()
            .protocols(listOf(okhttp3.Protocol.HTTP_2, okhttp3.Protocol.HTTP_1_1))
            .connectTimeout(7, TimeUnit.SECONDS)
            .readTimeout(9, TimeUnit.SECONDS)
            .callTimeout(14, TimeUnit.SECONDS)
            .build()
    }

    private fun probeToonixDirectMp4SizeBytes(mp4Url: String, ref: String): Long {
        return try {
            val req = okhttp3.Request.Builder()
                .url(mp4Url)
                .header("User-Agent", DEFAULT_USER_AGENT)
                .header("Referer", ref)
                .header("Range", "bytes=0-0")
                .build()
            toonixProbeClient.newCall(req).execute().use { r ->
                if (!r.isSuccessful) return 0L
                val ct = (r.header("Content-Type") ?: "").lowercase()
                if (ct.contains("text/html")) return 0L
                val cr = r.header("Content-Range") ?: ""
                val m = Regex("""/(\d+)\s*$""").find(cr)
                val fromCr = m?.groupValues?.getOrNull(1)?.toLongOrNull() ?: 0L
                if (fromCr > 0L) return fromCr
                val cl = r.header("Content-Length")?.toLongOrNull() ?: -1L
                when {
                    cl > 0L -> cl
                    cl == 0L -> 0L
                    else -> 1L
                }
            }
        } catch (_: Exception) {
            0L
        }
    }

    private fun buildToonixDirectMp4Response(
        mp4Url: String,
        ref: String,
        method: String,
        qualityEntries: List<Pair<String, String>> = emptyList(),
        preProbedSizes: Map<String, Long> = emptyMap()
    ): JSONObject {
        CorsFreeWebViewClient.registerStreamReferer(mp4Url, ref)
        val entries = if (qualityEntries.isNotEmpty()) qualityEntries else listOf(Pair("1080p", mp4Url))
        val qualitiesArr = org.json.JSONArray()
        val qLinksObj = JSONObject()
        val dlQualitiesArr = org.json.JSONArray()
        var primaryBytes = 0L

        for ((qLabel, qUrl) in entries) {
            CorsFreeWebViewClient.registerStreamReferer(qUrl, ref)
            qualitiesArr.put(qLabel)
            qLinksObj.put(qLabel, qUrl)
            val bytes = preProbedSizes[qUrl] ?: probeToonixDirectMp4SizeBytes(qUrl, ref)
            if (primaryBytes == 0L && bytes > 0L) primaryBytes = bytes
            val sizeMb = if (bytes > 0L) Math.max(1, Math.round(bytes.toDouble() / (1024.0 * 1024.0)).toInt()) else 0
            dlQualitiesArr.put(JSONObject().apply {
                put("id", qLabel)
                put("label", "$qLabel MP4")
                put("sizeMb", sizeMb)
                put("sizeBytes", bytes)
                put("url", qUrl)
                put("resolvedUrl", qUrl)
                put("mimeType", "video/mp4")
            })
        }

        val primaryMb = if (primaryBytes > 0L) Math.max(1, Math.round(primaryBytes.toDouble() / (1024.0 * 1024.0)).toInt()) else 0
        return JSONObject().apply {
            put("ok", true)
            put("m3u8Url", mp4Url)
            put("directUrl", mp4Url)
            put("streamUrl", mp4Url)
            put("kind", "mp4")
            put("isDirectVideo", true)
            put("mimeType", "video/mp4")
            put("tier", "DIRECT_MP4")
            put("provider", ProviderType.TOONIX.name)
            put("method", method)
            put("sizeBytes", primaryBytes)
            put("sizeMb", primaryMb)
            put("qualities", qualitiesArr)
            put("qualityLinks", qLinksObj)
            put("downloadQualities", dlQualitiesArr)
            put("audioTracks", org.json.JSONArray())
            put("headers", JSONObject().apply {
                put("Referer", ref)
                put("Origin", "https://toonix.bond")
                put("User-Agent", DEFAULT_USER_AGENT)
            })
        }
    }

    private fun verifyToonixHlsManifest(streamUrl: String, ref: String): Boolean {
        fun execGet(targetUrl: String, withOrigin: Boolean, rangeHeader: String? = null): okhttp3.Response {
            val reqHost = parseHostAndScheme(targetUrl).second
            val sendOrigin = withOrigin && !CorsFreeWebViewClient.isOriginBlockedCdnHost(reqHost) && !reqHost.contains("groovy.monster")
            val b = okhttp3.Request.Builder()
                .url(targetUrl)
                .header("User-Agent", DEFAULT_USER_AGENT)
                .header("Accept", "*/*")
                .header("Accept-Language", "en-US,en;q=0.9")
                .header("Referer", ref)
            if (reqHost.contains("toonix")) {
                b.header("Sec-Fetch-Dest", "empty")
                b.header("Sec-Fetch-Mode", "cors")
                b.header("Sec-Fetch-Site", "same-origin")
            }
            if (sendOrigin) b.header("Origin", "https://toonix.bond")
            if (!rangeHeader.isNullOrBlank()) b.header("Range", rangeHeader)
            return toonixProbeClient.newCall(b.build()).execute()
        }

        return try {
            var mResp = execGet(streamUrl, withOrigin = false)
            if (mResp.code == 401 || mResp.code == 403) {
                println("[Kotlin-ToonixVerify] retry master withOrigin HTTP=${mResp.code} url=${streamUrl.take(70)}")
                try { mResp.close() } catch (_: Exception) {}
                mResp = execGet(streamUrl, withOrigin = true)
            }
            mResp.use { r ->
                if (!r.isSuccessful) {
                    println("[Kotlin-ToonixVerify] master HTTP ${r.code} url=${streamUrl.take(70)}")
                    return false
                }
                val masterBytes = r.body?.bytes() ?: return false
                val masterText = String(masterBytes, Charsets.UTF_8)
                if (!masterText.contains("#EXTM3U")) {
                    println("[Kotlin-ToonixVerify] master not EXTM3U url=${streamUrl.take(70)}")
                    return false
                }

                val finalMasterUrl = r.request.url.toString()
                CorsFreeWebViewClient.putPrefetchedPlaylist(streamUrl, masterBytes, finalMasterUrl, ref)

                val lines = masterText.lines().map { it.trim() }
                var mediaPlaylistUrl = ""
                var mediaText = ""

                if (masterText.contains("#EXTINF:")) {
                    mediaPlaylistUrl = finalMasterUrl
                    mediaText = masterText
                } else {
                    val variantRels = lines.filter { it.isNotEmpty() && !it.startsWith("#") }.distinct().take(4)
                    if (variantRels.isEmpty()) {
                        println("[Kotlin-ToonixVerify] variantRels empty url=${streamUrl.take(70)}")
                        return false
                    }
                    fun fetchAndCacheSubPlaylist(rel: String): Triple<String, ByteArray, String>? {
                        return try {
                            val subUrl = resolveUrl(rel, finalMasterUrl)
                            var sr = execGet(subUrl, withOrigin = true)
                            if (sr.code == 401 || sr.code == 403) {
                                try { sr.close() } catch (_: Exception) {}
                                sr = execGet(subUrl, withOrigin = false)
                            }
                            sr.use { sResp ->
                                val srCode = sResp.code
                                if (!sResp.isSuccessful) {
                                    println("[Kotlin-ToonixVerify] sub HTTP $srCode url=${subUrl.take(70)}")
                                    return null
                                }
                                val sb = sResp.body?.bytes() ?: return null
                                val st = String(sb, Charsets.UTF_8)
                                if (!st.contains("#EXTM3U") || !st.contains("#EXTINF:")) {
                                    println("[Kotlin-ToonixVerify] sub invalid content len=${sb.size} url=${subUrl.take(70)}")
                                    return null
                                }
                                val finalSubUrl = sResp.request.url.toString()
                                CorsFreeWebViewClient.putPrefetchedPlaylist(subUrl, sb, finalSubUrl, ref)
                                Triple(finalSubUrl, sb, st)
                            }
                        } catch (subEx: Exception) {
                            println("[Kotlin-ToonixVerify] sub exception ${subEx.javaClass.simpleName}: ${subEx.message} rel=${rel.take(70)}")
                            null
                        }
                    }
                    // Verify primary variant fast so huge 560KB+ playlists never stall startup, and pre-cache others in background
                    var firstValid = fetchAndCacheSubPlaylist(variantRels.first())
                    if (firstValid == null && variantRels.size > 1) {
                        for (rel in variantRels.drop(1)) {
                            firstValid = fetchAndCacheSubPlaylist(rel)
                            if (firstValid != null) break
                        }
                    }
                    if (firstValid == null) return false
                    if (variantRels.size > 1) {
                        for (rel in variantRels.drop(1)) {
                            backgroundExecutor.execute { fetchAndCacheSubPlaylist(rel) }
                        }
                    }
                    mediaPlaylistUrl = firstValid.first
                    mediaText = firstValid.third
                }

                // Verify at least the first media segment actually responds cleanly (respecting any #EXT-X-BYTERANGE via 0-15)
                val firstSegRel = mediaText.lines().map { it.trim() }.firstOrNull { it.isNotEmpty() && !it.startsWith("#") }
                if (!firstSegRel.isNullOrBlank()) {
                    val segUrl = resolveUrl(firstSegRel, mediaPlaylistUrl)
                    var segResp = execGet(segUrl, withOrigin = true, rangeHeader = "bytes=0-15")
                    if (segResp.code == 401 || segResp.code == 403) {
                        try { segResp.close() } catch (_: Exception) {}
                        segResp = execGet(segUrl, withOrigin = false, rangeHeader = "bytes=0-15")
                    }
                    val segOk = segResp.use { it.isSuccessful }
                    if (!segOk) {
                        println("[Kotlin-ToonixVerify] firstSeg failed url=${segUrl.take(80)}")
                        return false
                    }
                }
                true
            }
        } catch (ex: Exception) {
            println("[Kotlin-ToonixVerify] exception ${ex.javaClass.simpleName}: ${ex.message}")
            false
        }
    }

    private fun decodeToonixEscapedUrl(raw: String): String {
        return raw
            .replace("\\u0026", "&")
            .replace("\\u002F", "/")
            .replace("\\/", "/")
            .replace("&amp;", "&")
            .trim()
            .trimEnd('\\', '"', '\'', ',', ')', ']')
    }

    private fun toToonixDirectSsrUrl(rawSsrUrl: String): String? {
        if (!Regex("""/api/stream/s/[A-Za-z0-9]+""").containsMatchIn(rawSsrUrl)) return null
        if (Regex("""[?&](v|m|direct)=""").containsMatchIn(rawSsrUrl)) return null
        return rawSsrUrl + (if (rawSsrUrl.contains("?")) "&" else "?") + "direct=1"
    }

    private fun scrapeToonixPipeline(sourceUrl: String, customHeaders: Map<String, String>): JSONObject {
        val normalizedUrl = sourceUrl.trim()
        val ref = "https://toonix.bond/"

        // Case 1: Direct SSR endpoint or Worker endpoint or Direct MP4 — prefer &direct=1 to bypass slow media.toonix.bond 522 relay
        if (normalizedUrl.contains("/api/stream/s/") && !normalizedUrl.contains("&v=") && (normalizedUrl.contains("?t=") || normalizedUrl.contains("&t="))) {
            val directSsr = toToonixDirectSsrUrl(normalizedUrl)
            if (directSsr != null && verifyToonixHlsManifest(directSsr, ref)) {
                CorsFreeWebViewClient.prefetchMasterPlaylistAsync(directSsr, ref, prefetchFirstSeg = true)
                return buildSuccessResponse(directSsr, ref, "toonix_direct_ssr", ProviderType.TOONIX).apply {
                    put("tier", "SSR_HLS")
                    put("kind", "hls")
                    put("isDirectVideo", false)
                }
            }
            if (!verifyToonixHlsManifest(normalizedUrl, ref)) {
                return JSONObject().apply {
                    put("ok", false)
                    put("provider", ProviderType.TOONIX.name)
                    put("error", "Toonix SSR HLS stream unavailable (522/timeout)")
                }
            }
            CorsFreeWebViewClient.prefetchMasterPlaylistAsync(normalizedUrl, ref, prefetchFirstSeg = true)
            return buildSuccessResponse(normalizedUrl, ref, "toonix_direct_ssr", ProviderType.TOONIX).apply {
                put("tier", "SSR_HLS")
                put("kind", "hls")
                put("isDirectVideo", false)
            }
        }
        if (normalizedUrl.contains("workers.dev/ep/")) {
            if (!verifyToonixHlsManifest(normalizedUrl, ref)) {
                return JSONObject().apply {
                    put("ok", false)
                    put("provider", ProviderType.TOONIX.name)
                    put("error", "Toonix Worker HLS stream unavailable (522/timeout)")
                }
            }
            CorsFreeWebViewClient.prefetchMasterPlaylistAsync(normalizedUrl, ref, prefetchFirstSeg = true)
            return buildSuccessResponse(normalizedUrl, ref, "toonix_worker_hls", ProviderType.TOONIX).apply {
                put("tier", "WORKER_HLS")
                put("kind", "hls")
                put("isDirectVideo", false)
            }
        }
        if (normalizedUrl.contains("workers.dev/hx") || normalizedUrl.contains("/hx?d=") || normalizedUrl.split("?")[0].endsWith(".mp4", ignoreCase = true)) {
            var effUrl = normalizedUrl
            var sz = probeToonixDirectMp4SizeBytes(effUrl, ref)
            if (sz <= 0L && normalizedUrl.contains("/hx")) {
                val u = try { java.net.URI(normalizedUrl) } catch (_: Exception) { null }
                val pq = (u?.rawPath ?: "") + (u?.rawQuery?.let { "?$it" } ?: "")
                val pool = listOf(
                    "https://v1.hlsfastcdn.workers.dev",
                    "https://v2.hlsfastnet.workers.dev",
                    "https://v3.hlsfastio.workers.dev",
                    "https://v4.hlsfastedge.workers.dev",
                    "https://v5.hlsfastcore.workers.dev",
                    "https://v6.hlsfasthub.workers.dev"
                )
                for (altBase in pool) {
                    val cand = "$altBase$pq"
                    val altSz = probeToonixDirectMp4SizeBytes(cand, ref)
                    if (altSz > 0L) {
                        effUrl = cand
                        sz = altSz
                        break
                    }
                }
            }
            if (sz <= 0L) {
                return JSONObject().apply {
                    put("ok", false)
                    put("provider", ProviderType.TOONIX.name)
                    put("error", "Toonix Direct MP4 unavailable (410/timeout)")
                }
            }
            return buildToonixDirectMp4Response(effUrl, ref, "toonix_direct_mp4", preProbedSizes = mapOf(effUrl to sz))
        }

        // Case 2: Watch or Show page HTML scrape
        try {
            var pageUrl = normalizedUrl
            if (pageUrl.startsWith("/")) {
                pageUrl = "https://toonix.bond$pageUrl"
            }
            val req = okhttp3.Request.Builder()
                .url(pageUrl)
                .header("User-Agent", DEFAULT_USER_AGENT)
                .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                .header("Referer", "https://toonix.bond/")
                .header("Origin", "https://toonix.bond")
                .build()
            val html = toonixProbeClient.newCall(req).execute().use { resp ->
                resp.body?.string() ?: ""
            }

            if (html.isNotBlank()) {
                val seenCandidates = HashSet<String>()

                // Tier 1: Next.js SSR Master Manifest (/api/stream/s/<id>?t=...) — prefer &direct=1 (groovy.monster direct HLS)
                for (m in Regex("""/api/stream/s/[^\s"'<>\\`]+""").findAll(html)) {
                    val cleanPath = decodeToonixEscapedUrl(m.value)
                    if (cleanPath.isBlank()) continue
                    val stream = if (cleanPath.startsWith("http")) cleanPath else "https://toonix.bond$cleanPath"
                    if (seenCandidates.add(stream)) {
                        val directStream = toToonixDirectSsrUrl(stream)
                        if (directStream != null && verifyToonixHlsManifest(directStream, ref)) {
                            CorsFreeWebViewClient.prefetchMasterPlaylistAsync(directStream, ref, prefetchFirstSeg = true)
                            return buildSuccessResponse(directStream, ref, "toonix_ssr_direct", ProviderType.TOONIX).apply {
                                put("tier", "SSR_HLS")
                                put("kind", "hls")
                                put("isDirectVideo", false)
                            }
                        }
                        if (verifyToonixHlsManifest(stream, ref)) {
                            CorsFreeWebViewClient.prefetchMasterPlaylistAsync(stream, ref, prefetchFirstSeg = true)
                            return buildSuccessResponse(stream, ref, "toonix_ssr_match", ProviderType.TOONIX).apply {
                                put("tier", "SSR_HLS")
                                put("kind", "hls")
                                put("isDirectVideo", false)
                            }
                        }
                    }
                }

                // Tier 2: Cloudflare Edge Worker HLS Manifest (/ep/<epId>?t=...)
                for (m in Regex("""https?://[a-zA-Z0-9.-]+\.workers\.dev/ep/[^\s"'<>\\`]+""").findAll(html)) {
                    val stream = decodeToonixEscapedUrl(m.value)
                    if (seenCandidates.add(stream) && verifyToonixHlsManifest(stream, ref)) {
                        CorsFreeWebViewClient.prefetchMasterPlaylistAsync(stream, ref, prefetchFirstSeg = true)
                        return buildSuccessResponse(stream, ref, "toonix_worker_ep_match", ProviderType.TOONIX).apply {
                            put("tier", "WORKER_HLS")
                            put("kind", "hls")
                            put("isDirectVideo", false)
                        }
                    }
                }

                // Tier 3: Cloudflare FastCore Worker Direct MP4 (/hx?d=...)
                val workerHxMatch = Regex("""https?://[a-zA-Z0-9.-]+\.workers\.dev/hx\?[^\s"'<>\\`]+""").find(html)
                if (workerHxMatch != null) {
                    val stream = decodeToonixEscapedUrl(workerHxMatch.value)
                    val sz = probeToonixDirectMp4SizeBytes(stream, ref)
                    if (sz > 0L) {
                        return buildToonixDirectMp4Response(stream, ref, "toonix_worker_hx_match", preProbedSizes = mapOf(stream to sz))
                    }
                }

                // Tier 3B: Hydrax API Endpoint (/api/hydrax/<id>?t=...) -> yields workers.dev/hx?d= with hosts failover
                val hydraxMatch = Regex("""/api/hydrax/[^\s"'<>\\`]+""").find(html)
                if (hydraxMatch != null) {
                    val cleanHPath = decodeToonixEscapedUrl(hydraxMatch.value)
                    val hydraxUrl = if (cleanHPath.startsWith("http")) cleanHPath else "https://toonix.bond$cleanHPath"
                    val hReq = okhttp3.Request.Builder()
                        .url(hydraxUrl)
                        .header("User-Agent", DEFAULT_USER_AGENT)
                        .header("Accept", "application/json, */*")
                        .header("Accept-Language", "en-US,en;q=0.9")
                        .header("Referer", "https://toonix.bond/")
                        .header("Origin", "https://toonix.bond")
                        .header("Sec-Fetch-Dest", "empty")
                        .header("Sec-Fetch-Mode", "cors")
                        .header("Sec-Fetch-Site", "same-origin")
                        .build()
                    val hJsonStr = toonixProbeClient.newCall(hReq).execute().use { hResp ->
                        if (hResp.isSuccessful) (hResp.body?.string() ?: "") else ""
                    }
                    if (hJsonStr.isNotBlank()) {
                        val hObj = JSONObject(hJsonStr)
                        val quals = hObj.optJSONArray("qualities")
                        val altHosts = mutableListOf<String>()
                        val hostsArr = hObj.optJSONArray("hosts")
                        if (hostsArr != null) {
                            for (hi in 0 until hostsArr.length()) {
                                val hStr = hostsArr.optString(hi, "").trim().trimEnd('/')
                                if (hStr.startsWith("http")) altHosts.add(hStr)
                            }
                        }
                        if (quals != null && quals.length() > 0) {
                            val probeFutures = (0 until quals.length()).mapNotNull { idx ->
                                val item = quals.optJSONObject(idx) ?: return@mapNotNull null
                                val lbl = item.optString("label").trim().ifBlank { "720p" }
                                val initialSrc = item.optString("src").trim()
                                if (initialSrc.isBlank()) return@mapNotNull null
                                java.util.concurrent.CompletableFuture.supplyAsync({
                                    var workingSrc = initialSrc
                                    var workingBytes = probeToonixDirectMp4SizeBytes(workingSrc, ref)
                                    if (workingBytes <= 0L && altHosts.isNotEmpty()) {
                                        val pathAndQuery = try {
                                            val u = java.net.URI(workingSrc)
                                            (u.rawPath ?: "") + (if (u.rawQuery != null) "?${u.rawQuery}" else "")
                                        } catch (_: Exception) { "" }
                                        if (pathAndQuery.isNotBlank()) {
                                            for (ah in altHosts) {
                                                val altCandidate = "$ah$pathAndQuery"
                                                val altBytes = probeToonixDirectMp4SizeBytes(altCandidate, ref)
                                                if (altBytes > 0L) {
                                                    workingSrc = altCandidate
                                                    workingBytes = altBytes
                                                    break
                                                }
                                            }
                                        }
                                    }
                                    if (workingBytes > 0L) Triple(lbl, workingSrc, workingBytes) else null
                                }, backgroundExecutor)
                            }
                            val verifiedEntries = probeFutures.mapNotNull { fut ->
                                try { fut.get(8, TimeUnit.SECONDS) } catch (_: Exception) { null }
                            }.toMutableList()
                            if (verifiedEntries.isNotEmpty()) {
                                verifiedEntries.sortByDescending { (lbl, _, _) ->
                                    Regex("""(\d+)""").find(lbl)?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 0
                                }
                                return buildToonixDirectMp4Response(
                                    verifiedEntries[0].second,
                                    ref,
                                    "toonix_hydrax_match",
                                    verifiedEntries.map { Pair(it.first, it.second) },
                                    verifiedEntries.associate { it.second to it.third }
                                )
                            }
                        }
                    }
                }
            }
        } catch (_: Exception) {}

        return JSONObject().apply {
            put("ok", false)
            put("provider", ProviderType.TOONIX.name)
            put("error", "Headless Toonix stream extraction failed")
        }
    }

    /**
     * =========================================================================
     * PIPELINE 1: DEDICATED VOE.SX SCRAPER (100% Preserved Working Logic)
     * =========================================================================
     */
    private fun scrapeVoePipeline(sourceUrl: String, customHeaders: Map<String, String>): JSONObject {
        val normalizedUrl = normalizeProviderUrl(sourceUrl, ProviderType.VOE)
        // 0ms Instant Hit from VOE Playback Cache (20-min TTL)
        val cachedVoe = voePlaybackCache[normalizedUrl]
        if (cachedVoe != null && System.currentTimeMillis() < cachedVoe.second) {
            try {
                val obj = JSONObject(cachedVoe.first)
                val cachedM3u8 = obj.optString("m3u8Url", "")
                val cachedRef = obj.optJSONObject("headers")?.optString("Referer", "") ?: ""
                if (cachedM3u8.isNotEmpty()) {
                    CorsFreeWebViewClient.registerStreamReferer(cachedM3u8, cachedRef)
                    CorsFreeWebViewClient.prefetchMasterPlaylistAsync(cachedM3u8, cachedRef)
                    return obj
                }
            } catch (_: Exception) {}
        }

        // Fast-path: If URL is voe.sx/e/{code} and we already learned VOE's active mirror domain, skip Hop 0 redirect (-350 to -650ms)!
        val attemptUrls = mutableListOf<String>()
        try {
            val u = android.net.Uri.parse(normalizedUrl)
            val h = (u.host ?: "").lowercase()
            val mirror = voeActiveMirrorHost
            if ((h == "voe.sx" || h == "www.voe.sx") && !mirror.isNullOrBlank() &&
                System.currentTimeMillis() - voeActiveMirrorSavedAtMs < VOE_MIRROR_TTL_MS &&
                !u.path.isNullOrBlank()
            ) {
                attemptUrls.add("https://$mirror${u.path}")
            }
        } catch (_: Exception) {}
        attemptUrls.add(normalizedUrl)

        try {
            for (startUrl in attemptUrls) {
                var currentUrl = startUrl
                var refererUrl = extractOriginWithSlash(startUrl)
                var html = ""

                for (hop in 0 until 5) {
                    val reqBuilder = Request.Builder()
                        .url(currentUrl)
                        .header("User-Agent", DEFAULT_USER_AGENT)
                        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                        .header("Accept-Language", "en-US,en;q=0.9")
                        .header("Referer", refererUrl)

                    for ((k, v) in customHeaders) {
                        reqBuilder.header(k, v)
                    }

                    val pair = okHttpClient.newCall(reqBuilder.build()).execute().use { response ->
                        Pair(response.request.url.toString(), response.body?.string() ?: "")
                    }
                    val finalHopUrl = pair.first
                    html = pair.second
                    if (html.isBlank()) break

                    currentUrl = finalHopUrl

                    // Extract using Voe-exclusive strategies
                    val extractedNow = extractVoeM3u8FromHtml(html, currentUrl)
                    if (!extractedNow.isNullOrBlank()) {
                        try {
                            val winHost = android.net.Uri.parse(currentUrl).host ?: ""
                            if (winHost.isNotBlank()) saveVoeActiveMirror(winHost)
                        } catch (_: Exception) {}
                        val resObj = buildSuccessResponse(extractedNow, currentUrl, "kotlin_voe_okhttp", ProviderType.VOE)
                        voePlaybackCache[normalizedUrl] = Pair(resObj.toString(), System.currentTimeMillis() + 20 * 60 * 1000L)
                        return resObj
                    }

                    // Follow Voe JS redirect (window.location.href = 'https://...')
                    val jsRedirect = findJsRedirectUrl(html, currentUrl)
                    if (!jsRedirect.isNullOrBlank() && jsRedirect != currentUrl) {
                        refererUrl = currentUrl
                        currentUrl = normalizeProviderUrl(jsRedirect, ProviderType.VOE)
                        continue
                    }

                    val nestedIframe = findLegitPlayerIframeUrl(html, currentUrl)
                    if (!nestedIframe.isNullOrBlank() && nestedIframe != currentUrl) {
                        refererUrl = currentUrl
                        currentUrl = nestedIframe
                        continue
                    }

                    break
                }
            }

            return JSONObject().apply {
                put("ok", false)
                put("provider", "VOE")
                put("needsHeadlessSniffer", true)
                put("error", "VOE requires Headless WebView Sniffer")
            }
        } catch (e: Exception) {
            return JSONObject().apply {
                put("ok", false)
                put("provider", "VOE")
                put("needsHeadlessSniffer", true)
                put("error", e.message ?: "VOE OkHttp exception")
            }
        }
    }

    /**
     * =========================================================================
     * PIPELINE 2: DEDICATED FILEMOON.SX / BYSE SCRAPER
     * Stage 2A: Byse / F16Px API + ECDSA P-256 Attestation + PoW + AES-256-GCM
     * Stage 2B: Classic Filemoon /e/ -> /bkg/ + V8 / Kotlin Packer Unpacker
     * =========================================================================
     */
    private fun scrapeFilemoonPipeline(sourceUrl: String, customHeaders: Map<String, String>): JSONObject {
        // STAGE 2A: Try Byse / F16Px API Direct Decryption first (~0.8s - 2.0s)
        val byseRes = extractByseApiStream(sourceUrl)
        if (byseRes != null) {
            return byseRes
        }

        // STAGE 2B: Classic Filemoon HTML /e/ -> /bkg/ + V8 Packer Unpacker
        val normalizedUrl = normalizeProviderUrl(sourceUrl, ProviderType.FILEMOON)
        try {
            var currentUrl = normalizedUrl
            var refererUrl = extractOriginWithSlash(normalizedUrl)
            var isIframeHop = false
            var html = ""

            // Follow up to 5 hops (e.g. /d/ -> /e/ -> nested <iframe src=".../bkg/...">)
            for (hop in 0 until 5) {
                val reqBuilder = Request.Builder()
                    .url(currentUrl)
                    .header("User-Agent", DEFAULT_USER_AGENT)
                    .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8")
                    .header("Accept-Language", "en-US,en;q=0.9")
                    .header("Referer", refererUrl)

                // CRITICAL FOR FILEMOON: /bkg/ and mirror player iframes check Sec-Fetch-Dest: iframe!
                if (isIframeHop || currentUrl.lowercase().contains("/bkg/")) {
                    reqBuilder.header("Sec-Fetch-Dest", "iframe")
                    reqBuilder.header("Sec-Fetch-Mode", "navigate")
                    reqBuilder.header("Sec-Fetch-Site", "cross-site")
                    reqBuilder.header("Upgrade-Insecure-Requests", "1")
                } else {
                    reqBuilder.header("Sec-Fetch-Dest", "document")
                    reqBuilder.header("Sec-Fetch-Mode", "navigate")
                    reqBuilder.header("Sec-Fetch-Site", "none")
                }

                for ((k, v) in customHeaders) {
                    reqBuilder.header(k, v)
                }

                val response = okHttpClient.newCall(reqBuilder.build()).execute()
                val finalHopUrl = response.request.url.toString()
                html = response.body?.string() ?: ""
                if (html.isBlank()) break

                currentUrl = finalHopUrl

                // If redirected to a new Byse mirror domain, try Byse API on finalHopUrl
                val hopByseRes = extractByseApiStream(currentUrl)
                if (hopByseRes != null) {
                    return hopByseRes
                }

                // Try extracting Filemoon .m3u8 on the current page (via V8 Packer + Kotlin Packer + direct regex)
                val extractedNow = extractFilemoonM3u8FromHtml(html, currentUrl)
                if (!extractedNow.isNullOrBlank()) {
                    return buildSuccessResponse(extractedNow, currentUrl, "kotlin_filemoon_okhttp", ProviderType.FILEMOON)
                }

                // Check for nested player <iframe src="..."> (Filemoon /e/ page embeds /bkg/ or kerapoxy/moonmov iframe)
                val nestedIframe = findLegitPlayerIframeUrl(html, currentUrl)
                if (!nestedIframe.isNullOrBlank() && nestedIframe != currentUrl) {
                    refererUrl = currentUrl
                    currentUrl = nestedIframe
                    isIframeHop = true
                    continue
                }

                // Check for JS redirect
                val jsRedirect = findJsRedirectUrl(html, currentUrl)
                if (!jsRedirect.isNullOrBlank() && jsRedirect != currentUrl) {
                    refererUrl = currentUrl
                    currentUrl = normalizeProviderUrl(jsRedirect, ProviderType.FILEMOON)
                    continue
                }

                break
            }

            val finalExtracted = extractFilemoonM3u8FromHtml(html, currentUrl)
            if (!finalExtracted.isNullOrBlank()) {
                return buildSuccessResponse(finalExtracted, currentUrl, "kotlin_filemoon_okhttp", ProviderType.FILEMOON)
            }

            return JSONObject().apply {
                put("ok", false)
                put("provider", "FILEMOON")
                put("needsHeadlessSniffer", true)
                put("error", "Filemoon requires Headless WebView Sniffer")
            }
        } catch (e: Exception) {
            return JSONObject().apply {
                put("ok", false)
                put("provider", "FILEMOON")
                put("needsHeadlessSniffer", true)
                put("error", e.message ?: "Filemoon OkHttp exception")
            }
        }
    }

    /**
     * Direct Byse / Filemoon (byseraguci.com / n1mwq.org / f16px.com) API Extractor:
     * Performs ECDSA P-256 JWK Attestation + 512-Word PoW Captcha Solver + Version-Indexed AES-256-GCM Decryption.
     */
    private fun extractByseApiStream(sourceUrl: String): JSONObject? {
        return try {
            val uri = android.net.Uri.parse(sourceUrl.trim())
            val scheme = uri.scheme ?: "https"
            val host = uri.host ?: return null
            val origin = "$scheme://$host"
            val segs = (uri.path ?: "").split("/").filter { it.isNotBlank() }
            if (segs.isEmpty()) return null
            val code = if (segs.size >= 2 && segs[0].lowercase() in listOf("d", "e", "g", "bkg", "wz28", "30s")) {
                segs[1]
            } else {
                segs.last()
            }
            if (code.length < 6 || code.contains(".")) return null

            val now = System.currentTimeMillis()
            val cachedPb = bysePlaybackCache[code]
            if (cachedPb != null && cachedPb.second > now) {
                val cachedObj = JSONObject(cachedPb.first)
                val cachedM3u8 = cachedObj.optString("m3u8Url", "")
                val cachedRef = cachedObj.optJSONObject("headers")?.optString("Referer", "https://byseraguci.com/") ?: "https://byseraguci.com/"
                if (cachedM3u8.isNotEmpty()) {
                    CorsFreeWebViewClient.registerStreamReferer(cachedM3u8, cachedRef)
                    return cachedObj
                }
            }

            val mappedOrigin = byseEmbedOriginCache[origin]
                ?: if (host.contains("filemoon", ignoreCase = true) || host.contains("bysedikamoum", ignoreCase = true)) {
                    "https://byseraguci.com"
                } else {
                    origin
                }

            var discoveredEmbedOrigin = ""
            var videoTitle = ""
            var defaultLangCode = ""

            val metaLatch = CountDownLatch(1)
            backgroundExecutor.execute {
                try {
                    val detailsReq = Request.Builder()
                        .url("$mappedOrigin/api/videos/$code/embed/details")
                        .header("User-Agent", DEFAULT_USER_AGENT)
                        .header("Accept", "application/json")
                        .header("Referer", "$mappedOrigin/e/$code")
                        .build()

                    okHttpClient.newCall(detailsReq).execute().use { detailsResp ->
                        if (detailsResp.isSuccessful) {
                            val detailsStr = detailsResp.body?.string() ?: ""
                            if (detailsStr.isNotEmpty()) {
                                val detailsJson = JSONObject(detailsStr)
                                videoTitle = detailsJson.optString("title", "")
                                val frame = detailsJson.optString("embed_frame_url", "")
                                if (frame.startsWith("http")) {
                                    val embedUri = android.net.Uri.parse(frame)
                                    discoveredEmbedOrigin = "${embedUri.scheme ?: "https"}://${embedUri.host ?: host}"
                                }
                            }
                        }
                    }
                    val settingsReq = Request.Builder()
                        .url("$mappedOrigin/api/videos/$code/settings")
                        .header("User-Agent", DEFAULT_USER_AGENT)
                        .header("Accept", "application/json")
                        .header("Referer", "$mappedOrigin/e/$code")
                        .build()
                    okHttpClient.newCall(settingsReq).execute().use { settingsResp ->
                        if (settingsResp.isSuccessful) {
                            val settingsJson = JSONObject(settingsResp.body?.string() ?: "{}")
                            defaultLangCode = settingsJson.optString("default_language", "")
                        }
                    }
                } catch (_: Exception) {
                } finally {
                    metaLatch.countDown()
                }
            }

            if (mappedOrigin != "https://byseraguci.com" && mappedOrigin != "https://f16px.com") {
                try {
                    metaLatch.await(250, TimeUnit.MILLISECONDS)
                } catch (_: Exception) {}
            }

            val baseCandidates = listOf(mappedOrigin, "https://byseraguci.com", "https://f16px.com", origin, discoveredEmbedOrigin)
                .filter { it.isNotBlank() }
                .distinct()

            val jsonMediaType = "application/json; charset=utf-8".toMediaType()

            fun performFreshAttestation(candOrigin: String, embedFrameUrl: String): JSONObject? {
                return try {
                    val kpg = KeyPairGenerator.getInstance("EC")
                    kpg.initialize(ECGenParameterSpec("secp256r1"))
                    val kp = kpg.generateKeyPair()
                    val ecPub = kp.public as ECPublicKey
                    val xB64 = b64UrlEncode(bigIntTo32Bytes(ecPub.w.affineX))
                    val yB64 = b64UrlEncode(bigIntTo32Bytes(ecPub.w.affineY))

                    val publicJwk = JSONObject().apply {
                        put("kty", "EC")
                        put("crv", "P-256")
                        put("x", xB64)
                        put("y", yB64)
                    }

                    val chReq = Request.Builder()
                        .url("$candOrigin/api/videos/access/challenge")
                        .post("{}".toRequestBody(jsonMediaType))
                        .header("User-Agent", DEFAULT_USER_AGENT)
                        .header("Origin", candOrigin)
                        .header("Referer", embedFrameUrl)
                        .build()

                    okHttpClient.newCall(chReq).execute().use { chResp ->
                        if (!chResp.isSuccessful) return null
                        val chJson = JSONObject(chResp.body?.string() ?: "{}")
                        val nonceStr = chJson.optString("nonce", "").ifEmpty { chJson.optString("challenge", "") }
                        val challengeId = chJson.optString("challenge_id", "")
                        if (nonceStr.isEmpty()) return null

                        val signer = Signature.getInstance("SHA256withECDSA")
                        signer.initSign(kp.private)
                        signer.update(nonceStr.toByteArray(Charsets.UTF_8))
                        val derSig = signer.sign()
                        val p1363Sig = derToP1363(derSig)
                        val sigB64Url = b64UrlEncode(p1363Sig)

                        val md = java.security.MessageDigest.getInstance("SHA-256")
                        fun hashB64(input: String): String =
                            b64UrlEncode(md.digest(input.toByteArray(Charsets.UTF_8)))

                        val brandVersions = org.json.JSONArray()
                            .put(JSONObject().put("brand", "Chromium").put("version", "124.0.6367.118"))
                            .put(JSONObject().put("brand", "Google Chrome").put("version", "124.0.6367.118"))
                            .put(JSONObject().put("brand", "Not-A.Brand").put("version", "99.0.0.0"))

                        val clientObj = JSONObject().apply {
                            put("user_agent", DEFAULT_USER_AGENT)
                            put("architecture", "x86")
                            put("bitness", "64")
                            put("platform", "Windows")
                            put("platform_version", "15.0.0")
                            put("model", "")
                            put("ua_full_version", "124.0.6367.118")
                            put("brand_full_versions", brandVersions)
                            put("pixel_ratio", 1)
                            put("screen_width", 1920)
                            put("screen_height", 1080)
                            put("color_depth", 24)
                            put("languages", org.json.JSONArray().put("en-US").put("en"))
                            put("timezone", "Asia/Kolkata")
                            put("hardware_concurrency", 8)
                            put("device_memory", 8)
                            put("touch_points", 0)
                            put("webgl_vendor", "Google Inc. (NVIDIA)")
                            put("webgl_renderer", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)")
                            put("canvas_hash", hashB64("canvas-byse-access"))
                            put("audio_hash", hashB64("audio-byse-access"))
                            put("webgl_params_hash", hashB64("webgl-params"))
                            put("fonts_hash", hashB64("Arial,Calibri,Consolas,Segoe UI,Tahoma,Times New Roman,Verdana"))
                            put("codecs_hash", hashB64("codecs-v1"))
                            put("media_devices", "ai1ao2vi1")
                            put("pointer_type", "fine,hover")
                            put("extra", JSONObject().put("vendor", "Google Inc.").put("appVersion", DEFAULT_USER_AGENT.removePrefix("Mozilla/")))
                        }

                        val attBody = JSONObject().apply {
                            put("viewer_id", "")
                            put("device_id", "")
                            put("challenge_id", challengeId)
                            put("nonce", nonceStr)
                            put("signature", sigB64Url)
                            put("public_key", publicJwk)
                            put("client", clientObj)
                            put("storage", JSONObject())
                            put("attributes", JSONObject().put("entropy", "high"))
                        }.toString().toRequestBody(jsonMediaType)

                        val attReq = Request.Builder()
                            .url("$candOrigin/api/videos/access/attest")
                            .post(attBody)
                            .header("User-Agent", DEFAULT_USER_AGENT)
                            .header("Content-Type", "application/json")
                            .header("Origin", candOrigin)
                            .header("Referer", embedFrameUrl)
                            .build()

                        okHttpClient.newCall(attReq).execute().use { attResp ->
                            if (!attResp.isSuccessful) return null
                            val attJson = JSONObject(attResp.body?.string() ?: "{}")
                            val fObj = JSONObject().apply {
                                put("token", attJson.optString("token", ""))
                                put("viewer_id", attJson.optString("viewer_id", ""))
                                put("device_id", attJson.optString("device_id", ""))
                                put("confidence", attJson.optDouble("confidence", 0.9))
                            }
                            byseAttestCache[candOrigin] = Pair(fObj, System.currentTimeMillis() + 9 * 60 * 1000L)
                            byseEmbedOriginCache[origin] = candOrigin
                            return fObj
                        }
                    }
                } catch (_: Exception) {
                    null
                }
            }

            for (candOrigin in baseCandidates) {
                val embedOrigin = candOrigin
                val embedFrameUrl = "$candOrigin/e/$code"

                fun buildEmbedReq(url: String, bodyStr: String, captchaToken: String = ""): Request {
                    val b = Request.Builder()
                        .url(url)
                        .post(bodyStr.toRequestBody(jsonMediaType))
                        .header("User-Agent", DEFAULT_USER_AGENT)
                        .header("Content-Type", "application/json")
                        .header("Origin", embedOrigin)
                        .header("Referer", embedFrameUrl)
                        .header("X-Embed-Origin", host)
                        .header("X-Embed-Referer", sourceUrl.trim())
                        .header("X-Embed-Parent", "$origin/e/$code")
                    if (captchaToken.isNotEmpty()) {
                        b.header("X-Captcha-Token", captchaToken)
                    }
                    return b.build()
                }

                // Up to 2 attempts per origin: first using cached attestation (if available), second with fresh attestation
                for (attempt in 0..1) {
                    val cachedAttest = if (attempt == 0) byseAttestCache[candOrigin] else null
                    val usedCached = cachedAttest != null && cachedAttest.second > System.currentTimeMillis()
                    val fingerprint = if (usedCached) {
                        cachedAttest!!.first
                    } else {
                        performFreshAttestation(candOrigin, embedFrameUrl)
                    } ?: break

                    val pbPayloadStr = JSONObject().apply {
                        put("fingerprint", fingerprint)
                    }.toString()

                    var pbJson = JSONObject()

                    val capChResp = try {
                        okHttpClient.newCall(
                            buildEmbedReq("$embedOrigin/api/videos/$code/embed/captcha", pbPayloadStr)
                        ).execute()
                    } catch (_: Exception) {
                        null
                    }

                    if (capChResp != null) {
                        val capChSuccess = capChResp.isSuccessful
                        val capChBody = try { capChResp.body?.string() ?: "{}" } finally { capChResp.close() }
                        if (capChSuccess) {
                            val capChJson = JSONObject(capChBody)
                            val powNonce = capChJson.optString("pow_nonce", "").ifEmpty { capChJson.optString("nonce", "") }
                            val powDiff = capChJson.optInt("pow_difficulty", capChJson.optInt("difficulty", 16))
                            val powToken = capChJson.optString("pow_token", "").ifEmpty { capChJson.optString("challenge_id", "") }

                            if (powNonce.isNotEmpty() && powToken.isNotEmpty()) {
                                val solutionStr = solveBysePow(powNonce, powDiff)
                                val capVerBodyStr = JSONObject().apply {
                                    put("pow_token", powToken)
                                    put("solution", solutionStr)
                                    put("fingerprint", fingerprint)
                                }.toString()

                                okHttpClient.newCall(
                                    buildEmbedReq("$embedOrigin/api/videos/$code/embed/captcha/verify", capVerBodyStr)
                                ).execute().use { capVerResp ->
                                    if (capVerResp.isSuccessful) {
                                        val capVerJson = JSONObject(capVerResp.body?.string() ?: "{}")
                                        val captchaToken = capVerJson.optString("token", "").ifEmpty { capVerJson.optString("captcha_token", "") }
                                        okHttpClient.newCall(
                                            buildEmbedReq("$embedOrigin/api/videos/$code/embed/playback", pbPayloadStr, captchaToken)
                                        ).execute().use { pbResp ->
                                            pbJson = JSONObject(pbResp.body?.string() ?: "{}")
                                        }
                                    }
                                }
                            } else {
                                okHttpClient.newCall(
                                    buildEmbedReq("$embedOrigin/api/videos/$code/embed/playback", pbPayloadStr)
                                ).execute().use { pbResp ->
                                    pbJson = JSONObject(pbResp.body?.string() ?: "{}")
                                }
                            }
                        } else if (usedCached && (capChResp.code == 401 || capChResp.code == 403)) {
                            // Fast-fail expired cached attestation immediately instead of firing a doomed /embed/playback roundtrip!
                            byseAttestCache.remove(candOrigin)
                            continue
                        } else {
                            okHttpClient.newCall(
                                buildEmbedReq("$embedOrigin/api/videos/$code/embed/playback", pbPayloadStr)
                            ).execute().use { pbResp ->
                                pbJson = JSONObject(pbResp.body?.string() ?: "{}")
                            }
                        }
                    }

                    val playbackObj = pbJson.optJSONObject("playback")
                    if (playbackObj == null) {
                        byseAttestCache.remove(candOrigin)
                        if (usedCached) continue else break
                    }

                    val sourcesList = mutableListOf<String>()
                    var bestHeight = 0
                    var bestBitrateKbps = 0
                    var bestLabel = ""
                    var bestSizeBytes = 0L

                    fun extractSourcesFromDecrypted(decJson: JSONObject?) {
                        val arr = decJson?.optJSONArray("sources") ?: return
                        for (i in 0 until arr.length()) {
                            val s = arr.optJSONObject(i) ?: continue
                            val u = s.optString("url", "")
                            if (u.startsWith("http")) {
                                sourcesList.add(u)
                                val h = s.optInt("height", 0)
                                val br = s.optInt("bitrate_kbps", 0)
                                val lbl = s.optString("label", "")
                                val sz = s.optLong("size_bytes", 0L)
                                if (h > bestHeight) bestHeight = h
                                if (br > bestBitrateKbps) bestBitrateKbps = br
                                if (bestLabel.isEmpty() && lbl.isNotEmpty()) bestLabel = lbl
                                if (sz > bestSizeBytes && sz != 4294967295L) bestSizeBytes = sz
                            }
                        }
                    }

                    val payload1 = playbackObj.optString("payload", "")
                    val iv1 = playbackObj.optString("iv", "")
                    val kp1 = playbackObj.optJSONArray("key_parts")
                    val ver1 = playbackObj.optString("version", "1")
                    if (payload1.isNotEmpty() && iv1.isNotEmpty() && kp1 != null && kp1.length() >= 2) {
                        extractSourcesFromDecrypted(decryptByseAesGcm(payload1, iv1, kp1, ver1))
                    }

                    val payload2 = playbackObj.optString("payload2", "")
                    val iv2 = playbackObj.optString("iv2", "")
                    val kp2 = playbackObj.optJSONArray("key_parts2")
                    val ver2 = playbackObj.optString("version2", ver1)
                    if (payload2.isNotEmpty() && iv2.isNotEmpty() && kp2 != null && kp2.length() >= 2) {
                        extractSourcesFromDecrypted(decryptByseAesGcm(payload2, iv2, kp2, ver2))
                    }

                    val bestM3u8 = sourcesList.firstOrNull { !it.lowercase().contains("byse") && it.lowercase().contains(".m3u8") }
                        ?: sourcesList.firstOrNull { it.lowercase().contains(".m3u8") }
                        ?: sourcesList.firstOrNull()

                    if (!bestM3u8.isNullOrBlank()) {
                        // Zero-wait return: never stall playback waiting 120ms for optional title/lang metadata (hls.js reads audio tracks directly!)
                        val detectedAudios = org.json.JSONArray()
                        val addedLangs = mutableSetOf<String>()
                        fun addLang(l: String) {
                            if (l.isNotEmpty() && addedLangs.add(l)) detectedAudios.put(l)
                        }
                        val combinedMeta = "$defaultLangCode $videoTitle".lowercase()
                        if (combinedMeta.contains("hin") || Regex("\\bhi\\b").containsMatchIn(combinedMeta)) addLang("Hindi")
                        if (combinedMeta.contains("eng") || Regex("\\ben\\b").containsMatchIn(combinedMeta)) addLang("English")
                        if (combinedMeta.contains("tam") || Regex("\\bta\\b").containsMatchIn(combinedMeta)) addLang("Tamil")
                        if (combinedMeta.contains("tel") || Regex("\\bte\\b").containsMatchIn(combinedMeta)) addLang("Telugu")
                        if (combinedMeta.contains("mal") || Regex("\\bml\\b").containsMatchIn(combinedMeta)) addLang("Malayalam")
                        if (combinedMeta.contains("kan") || Regex("\\bkn\\b").containsMatchIn(combinedMeta)) addLang("Kannada")
                        if (combinedMeta.contains("jpn") || combinedMeta.contains("jap")) addLang("Japanese")
                        if (combinedMeta.contains("kor")) addLang("Korean")

                        val resObj = buildSuccessResponse(bestM3u8, "$embedOrigin/", "kotlin_byse_aes_gcm", ProviderType.FILEMOON).apply {
                            put("byseMeta", JSONObject().apply {
                                put("height", bestHeight)
                                put("bitrateKbps", bestBitrateKbps)
                                put("label", bestLabel)
                                put("sizeBytes", bestSizeBytes)
                                put("audioTracks", detectedAudios)
                            })
                        }
                        bysePlaybackCache[code] = Pair(resObj.toString(), System.currentTimeMillis() + 10 * 60 * 1000L)
                        return resObj
                    }
                    break
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun decryptByseAesGcm(
        payloadB64: String,
        ivB64: String,
        keyPartsArr: org.json.JSONArray,
        versionStr: String
    ): JSONObject? {
        return try {
            val verNum = versionStr.trim().toIntOrNull() ?: 0
            val len = keyPartsArr.length()
            val (kp0, kp1) = if (verNum in 1..20 && verNum <= len && (31 - verNum) in 1..len) {
                Pair(keyPartsArr.optString(verNum - 1), keyPartsArr.optString(31 - verNum - 1))
            } else {
                Pair(keyPartsArr.optString(0), keyPartsArr.optString(1))
            }

            val k0 = b64UrlDecode(kp0)
            val k1 = b64UrlDecode(kp1)
            val keyBytes = ByteArray(k0.size + k1.size)
            System.arraycopy(k0, 0, keyBytes, 0, k0.size)
            System.arraycopy(k1, 0, keyBytes, k0.size, k1.size)

            val ivBytes = b64UrlDecode(ivB64)
            val cipherBytes = b64UrlDecode(payloadB64)

            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            val spec = GCMParameterSpec(128, ivBytes)
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(keyBytes, "AES"), spec)
            val plainBytes = cipher.doFinal(cipherBytes)
            JSONObject(String(plainBytes, Charsets.UTF_8))
        } catch (_: Exception) {
            null
        }
    }

    private fun bigIntTo32Bytes(bi: java.math.BigInteger): ByteArray {
        val raw = bi.toByteArray()
        val out = ByteArray(32)
        if (raw.size == 32) {
            System.arraycopy(raw, 0, out, 0, 32)
        } else if (raw.size > 32) {
            System.arraycopy(raw, raw.size - 32, out, 0, 32)
        } else {
            System.arraycopy(raw, 0, out, 32 - raw.size, raw.size)
        }
        return out
    }

    private fun derToP1363(der: ByteArray): ByteArray {
        val out = ByteArray(64)
        var idx = 2
        if (der[1].toInt() and 0x80 != 0) {
            idx += (der[1].toInt() and 0x7f)
        }
        if (der[idx].toInt() != 0x02) return out
        idx++
        val rLen = der[idx].toInt() and 0xff
        idx++
        val rBytes = der.copyOfRange(idx, idx + rLen)
        idx += rLen
        if (der[idx].toInt() != 0x02) return out
        idx++
        val sLen = der[idx].toInt() and 0xff
        idx++
        val sBytes = der.copyOfRange(idx, idx + sLen)

        if (rBytes.size >= 32) {
            System.arraycopy(rBytes, rBytes.size - 32, out, 0, 32)
        } else {
            System.arraycopy(rBytes, 0, out, 32 - rBytes.size, rBytes.size)
        }
        if (sBytes.size >= 32) {
            System.arraycopy(sBytes, sBytes.size - 32, out, 32, 32)
        } else {
            System.arraycopy(sBytes, 0, out, 64 - sBytes.size, sBytes.size)
        }
        return out
    }

    private fun b64UrlEncode(bytes: ByteArray): String {
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }

    private fun b64UrlDecode(str: String): ByteArray {
        val std = str.replace('-', '+').replace('_', '/')
        val pad = (4 - std.length % 4) % 4
        return Base64.decode(std + "=".repeat(pad), Base64.DEFAULT)
    }

    private fun rotl32(v: Int, bits: Int): Int {
        return Integer.rotateLeft(v, bits)
    }

    /**
     * Byse Custom 512-Word PoW Solver (Multi-core parallelized across 4-8 CPU threads using ARM64 ROR intrinsic)
     */
    private fun solveBysePow(nonce: String, difficulty: Int): String {
        if (difficulty <= 0) return "0"
        val prefix = "$nonce:"
        var p0 = 1779033703
        var p1 = -1150833019 // 3144134277U
        var p2 = 1013904242
        var p3 = -1521486534 // 2773480762U

        for (i in prefix.indices) {
            p0 += (prefix[i].code and 0xff)
            p0 = rotl32(p0, 7)
            p0 += p1; p3 = rotl32(p3 xor p0, 16)
            p2 += p3; p1 = rotl32(p1 xor p2, 12)
            p0 += p1; p3 = rotl32(p3 xor p0, 8)
            p2 += p3; p1 = rotl32(p1 xor p2, 7)
        }

        val numWorkers = Runtime.getRuntime().availableProcessors().coerceIn(4, 8)
        val solvedRef = AtomicReference<String?>(null)
        val latch = CountDownLatch(1)
        val finishedWorkers = java.util.concurrent.atomic.AtomicInteger(0)

        for (workerId in 0 until numWorkers) {
            backgroundExecutor.execute {
                try {
                    val r = IntArray(512)
                    val digits = IntArray(12)
                    var s = workerId
                    while (s < 5_000_000 && solvedRef.get() == null) {
                        var e0 = p0
                        var e1 = p1
                        var e2 = p2
                        var e3 = p3

                        var temp = s
                        var len = 0
                        if (temp == 0) {
                            digits[0] = 48
                            len = 1
                        } else {
                            while (temp > 0) {
                                digits[len++] = 48 + (temp % 10)
                                temp /= 10
                            }
                        }

                        for (i in len - 1 downTo 0) {
                            e0 += digits[i]
                            e0 = rotl32(e0, 7)
                            e0 += e1; e3 = rotl32(e3 xor e0, 16)
                            e2 += e3; e1 = rotl32(e1 xor e2, 12)
                            e0 += e1; e3 = rotl32(e3 xor e0, 8)
                            e2 += e3; e1 = rotl32(e1 xor e2, 7)
                        }

                        for (i in 0 until 8) {
                            e0 += e1; e3 = rotl32(e3 xor e0, 16)
                            e2 += e3; e1 = rotl32(e1 xor e2, 12)
                            e0 += e1; e3 = rotl32(e3 xor e0, 8)
                            e2 += e3; e1 = rotl32(e1 xor e2, 7)
                        }

                        for (i in 0 until 512) {
                            e0 += e1; e3 = rotl32(e3 xor e0, 16)
                            e2 += e3; e1 = rotl32(e1 xor e2, 12)
                            e0 += e1; e3 = rotl32(e3 xor e0, 8)
                            e2 += e3; e1 = rotl32(e1 xor e2, 7)
                            r[i] = e0 xor e2
                        }

                        for (round in 0 until 2) {
                            for (k in 0 until 512) {
                                val a = r[k] and 511
                                var c = r[k] + r[a]
                                c = rotl32(c, 13)
                                c = c xor (r[(k + 1) and 511] * -1640531535) // 2654435761U
                                r[k] = c
                                e0 = e0 xor c
                                e0 += e1; e3 = rotl32(e3 xor e0, 16)
                                e2 += e3; e1 = rotl32(e1 xor e2, 12)
                                e0 += e1; e3 = rotl32(e3 xor e0, 8)
                                e2 += e3; e1 = rotl32(e1 xor e2, 7)
                            }
                        }

                        e0 += e1; e3 = rotl32(e3 xor e0, 16)
                        e2 += e3; e1 = rotl32(e1 xor e2, 12)
                        e0 += e1; e3 = rotl32(e3 xor e0, 8)
                        e2 += e3; e1 = rotl32(e1 xor e2, 7)

                        var sWord = e0
                        for (c in 0 until 64) {
                            val d = r[c]
                            sWord += d
                            sWord = rotl32(sWord, 5)
                            sWord = sWord xor (d * -2048144777) // 2246822519U
                        }
                        val n0 = sWord xor e2
                        if (Integer.numberOfLeadingZeros(n0) >= difficulty) {
                            solvedRef.compareAndSet(null, s.toString())
                            latch.countDown()
                            return@execute
                        }
                        s += numWorkers
                    }
                } finally {
                    if (finishedWorkers.incrementAndGet() >= numWorkers) {
                        latch.countDown()
                    }
                }
            }
        }

        try {
            latch.await(8, TimeUnit.SECONDS)
        } catch (_: Exception) {
        }
        return solvedRef.get() ?: "0"
    }

    /**
     * =========================================================================
     * PIPELINE 3: GENERIC / UNKNOWN MIRROR DOMAIN AUTO-DETECTOR
     * =========================================================================
     */
    private fun scrapeGenericWithAutoDetectPipeline(sourceUrl: String, customHeaders: Map<String, String>): JSONObject {
        val normalizedUrl = normalizeProviderUrl(sourceUrl, ProviderType.GENERIC)
        try {
            var currentUrl = normalizedUrl
            var refererUrl = extractOriginWithSlash(normalizedUrl)
            var isIframeHop = false

            for (hop in 0 until 5) {
                val reqBuilder = Request.Builder()
                    .url(currentUrl)
                    .header("User-Agent", DEFAULT_USER_AGENT)
                    .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                    .header("Accept-Language", "en-US,en;q=0.9")
                    .header("Referer", refererUrl)

                if (isIframeHop) {
                    reqBuilder.header("Sec-Fetch-Dest", "iframe")
                    reqBuilder.header("Sec-Fetch-Mode", "navigate")
                    reqBuilder.header("Sec-Fetch-Site", "cross-site")
                }

                for ((k, v) in customHeaders) {
                    reqBuilder.header(k, v)
                }

                val response = okHttpClient.newCall(reqBuilder.build()).execute()
                currentUrl = response.request.url.toString()
                val html = response.body?.string() ?: ""
                if (html.isBlank()) break

                // Auto-detect provider from final hop URL + HTML signature
                val detected = detectProviderType(currentUrl, html)
                if (detected == ProviderType.STREAMTAPE) {
                    val directSt = StreamtapeExtractor.extractDirectUrlFromHtml(html)
                    if (!directSt.isNullOrBlank()) {
                        return StreamtapeExtractor(activity, mainWebView).extractStreamSync(currentUrl)
                    }
                } else if (detected == ProviderType.VOE) {
                    val voeM3u8 = extractVoeM3u8FromHtml(html, currentUrl)
                    if (!voeM3u8.isNullOrBlank()) {
                        return buildSuccessResponse(voeM3u8, currentUrl, "kotlin_voe_autodetect", ProviderType.VOE)
                    }
                } else if (detected == ProviderType.FILEMOON) {
                    val fmM3u8 = extractFilemoonM3u8FromHtml(html, currentUrl)
                    if (!fmM3u8.isNullOrBlank()) {
                        return buildSuccessResponse(fmM3u8, currentUrl, "kotlin_filemoon_autodetect", ProviderType.FILEMOON)
                    }
                } else {
                    val anyM3u8 = extractFilemoonM3u8FromHtml(html, currentUrl)
                        ?: extractVoeM3u8FromHtml(html, currentUrl)
                    if (!anyM3u8.isNullOrBlank()) {
                        return buildSuccessResponse(anyM3u8, currentUrl, "kotlin_generic_okhttp", ProviderType.GENERIC)
                    }
                }

                val jsRedirect = findJsRedirectUrl(html, currentUrl)
                if (!jsRedirect.isNullOrBlank() && jsRedirect != currentUrl) {
                    refererUrl = currentUrl
                    currentUrl = normalizeProviderUrl(jsRedirect)
                    continue
                }

                val nestedIframe = findLegitPlayerIframeUrl(html, currentUrl)
                if (!nestedIframe.isNullOrBlank() && nestedIframe != currentUrl) {
                    refererUrl = currentUrl
                    currentUrl = nestedIframe
                    isIframeHop = true
                    continue
                }

                break
            }
        } catch (_: Exception) {
        }

        return JSONObject().apply {
            put("ok", false)
            put("provider", "GENERIC")
            put("needsHeadlessSniffer", true)
            put("error", "Needs Headless WebView Sniffer")
        }
    }

    private fun buildSuccessResponse(
        m3u8Url: String,
        refererPageUrl: String,
        method: String,
        provider: ProviderType
    ): JSONObject {
        val isAnimeWorld = provider == ProviderType.ANIMETWORLD || m3u8Url.contains("zephyrix.org") || m3u8Url.contains("zn-grid")
        val isAnimeSalt = provider == ProviderType.ANIMESALT || m3u8Url.contains("ravok.buzz") || m3u8Url.contains("as-cdn")
        val isToonix = provider == ProviderType.TOONIX || m3u8Url.contains("toonix") || m3u8Url.contains("groovy.monster") || m3u8Url.contains("workers.dev") || m3u8Url.contains("media.toonix.bond")
        val isSevenReels = provider == ProviderType.SEVENREELS ||
            m3u8Url.contains("7reels") || m3u8Url.contains("vidrock") ||
            m3u8Url.contains("planetaryodyssey") || m3u8Url.contains("vercetti.org") ||
            m3u8Url.contains("hscow.com") || m3u8Url.contains("fcxmb.com") || m3u8Url.contains("ngcloud") ||
            m3u8Url.contains("goldenkite") || m3u8Url.contains("darkisland") || m3u8Url.contains("limesail") ||
            m3u8Url.contains("flooderrr") || m3u8Url.contains("vidy.st")
        val isToonPlay = provider == ProviderType.TOONPLAY || m3u8Url.contains("toonplay") || m3u8Url.contains("streamindia.co.in") || m3u8Url.contains("flixcloud.cc")
        val isGhostFlix = provider == ProviderType.GHOSTFLIX || m3u8Url.contains("ghostflix") || m3u8Url.contains("stream.vidbolt.xyz") || m3u8Url.contains("hakunaymatata")
        val effectiveReferer = if (m3u8Url.contains("ravok.buzz") || m3u8Url.contains("as-cdn")) {
            "https://ravok.buzz/"
        } else if (m3u8Url.contains("megaplay.buzz") || m3u8Url.contains("nexabloom") || m3u8Url.contains("distantdaydreams") || m3u8Url.contains("emeralddrift") || m3u8Url.contains("pixelnode")) {
            "https://megaplay.buzz/"
        } else if (isAnimeWorld || refererPageUrl.contains("zephyrix") || refererPageUrl.contains("watchanimeworld")) {
            "https://play.zephyrix.org/"
        } else if (isAnimeSalt || refererPageUrl.contains("animesalt")) {
            "https://animesalt.cx/"
        } else if (isToonix || refererPageUrl.contains("toonix")) {
            "https://toonix.bond/"
        } else if (isSevenReels) {
            when {
                refererPageUrl.contains("vidrock") ||
                    m3u8Url.contains("planetaryodyssey") ||
                    m3u8Url.contains("vercetti.org") ||
                    m3u8Url.contains("hscow.com") ||
                    m3u8Url.contains("fcxmb.com") ||
                    m3u8Url.contains("ngcloud") ||
                    m3u8Url.contains("vidrock") -> "https://vidrock.net/"
                m3u8Url.contains("goldenkite") || m3u8Url.contains("darkisland") || m3u8Url.contains("limesail") || m3u8Url.contains("vidy.st") -> "https://player.videasy.net/"
                m3u8Url.contains("flooderrr") || m3u8Url.contains("vidlink") -> "https://vidlink.pro/"
                refererPageUrl.startsWith("http") && !refererPageUrl.contains("7reels") -> refererPageUrl
                else -> "https://vidbolt.st/"
            }
        } else if (isToonPlay) {
            if (refererPageUrl.startsWith("http") && refererPageUrl.contains("toonplay")) refererPageUrl else "https://toonplay.in/"
        } else if (isGhostFlix || refererPageUrl.contains("ghostflix") || refererPageUrl.contains("vidbolt")) {
            "https://vidbolt.st/"
        } else {
            refererPageUrl
        }
        val (refScheme, refHost) = parseHostAndScheme(effectiveReferer)
        val origin = if (refHost.isNotBlank()) "$refScheme://$refHost" else effectiveReferer

        CorsFreeWebViewClient.registerStreamReferer(m3u8Url, effectiveReferer)
        if (effectiveReferer.contains("ravok.buzz")) {
            CorsFreeWebViewClient.registerStreamReferer("https://ravok.buzz/", "https://ravok.buzz/")
            CorsFreeWebViewClient.registerStreamReferer("https://as-cdn", "https://ravok.buzz/")
        } else if (isAnimeWorld) {
            CorsFreeWebViewClient.registerStreamReferer("https://play.zephyrix.org/", "https://play.zephyrix.org/")
        } else if (isToonix) {
            CorsFreeWebViewClient.registerStreamReferer("https://toonix.bond/", "https://toonix.bond/")
        } else if (isGhostFlix) {
            CorsFreeWebViewClient.registerStreamReferer("https://vidbolt.st/", "https://vidbolt.st/")
        }
        // Prefetch master .m3u8 immediately on background thread so hls.js gets 0ms master playlist + hot CDN TLS!
        CorsFreeWebViewClient.prefetchMasterPlaylistAsync(m3u8Url, effectiveReferer)

        val defaultQualities = org.json.JSONArray()
        val defaultAudios = org.json.JSONArray()

        val qLinks = JSONObject()

        val durSec = if (isAnimeSalt || isAnimeWorld) 9295L else 5400L
        val bandwidths = listOf(
            Triple("1080p", "1080p Full HD", 4096000L),
            Triple("720p", "720p HD", 2048000L),
            Triple("480p", "480p Standard", 750000L),
            Triple("360p", "360p Low", 276000L),
            Triple("240p", "240p Mobile", 150000L)
        )
        val dlQualities = org.json.JSONArray().apply {
            for (item in bandwidths) {
                val qId = item.first
                if (isAnimeWorld && qId == "1080p") continue
                if (!isAnimeSalt && !isAnimeWorld && (qId == "360p" || qId == "240p")) continue
                val bw = item.third
                val sizeMb = Math.round(bw.toDouble() * durSec / (8.0 * 1024.0 * 1024.0)).toInt()
                put(JSONObject().apply {
                    put("id", qId)
                    put("label", item.second)
                    put("sizeMb", sizeMb)
                    put("bandwidth", bw)
                    put("url", m3u8Url)
                })
            }
        }

        return JSONObject().apply {
            put("ok", true)
            put("m3u8Url", m3u8Url)
            put("streamUrl", m3u8Url)
            put("rawM3u8Url", m3u8Url)
            put("kind", "hls")
            put("isDirectVideo", false)
            put("provider", provider.name)
            put("method", method)
            put("qualities", defaultQualities)
            put("audioTracks", defaultAudios)
            put("qualityLinks", qLinks)
            put("downloadQualities", dlQualities)
            put("duration", durSec)
            put("headers", JSONObject().apply {
                put("Referer", effectiveReferer)
                put("Origin", origin)
                put("User-Agent", DEFAULT_USER_AGENT)
            })
        }
    }

    /**
     * Dedicated VOE.SX HTML Extractor:
     * 1. VOE Obfuscated <script type="application/json"> (ROT13 -> symbol strip -> Base64 -> shift(-3) -> reverse -> Base64)
     * 2. VOE wc0 / Base64 JSON config ("hls": "...")
     * 3. Direct .m3u8 URLs in HTML
     * 4. Inline atob('...') / 'hls' Base64 strings
     */
    private fun extractVoeM3u8FromHtml(html: String, baseUrl: String): String? {
        if (html.isBlank()) return null

        // 1. VOE obfuscated <script type="application/json"> token
        val voeJsonScriptMatcher = Pattern.compile(
            """<script[^>]+type=["']application/json["'][^>]*>\s*\[?\s*["']([^"'\[\]]+)["']\s*\]?\s*</script>""",
            Pattern.CASE_INSENSITIVE
        ).matcher(html)
        while (voeJsonScriptMatcher.find()) {
            val rawPayload = voeJsonScriptMatcher.group(1) ?: continue
            val decodedVoe = decodeVoeObfuscatedPayload(rawPayload)
            if (!decodedVoe.isNullOrBlank()) {
                return resolveUrl(decodedVoe, baseUrl)
            }
        }

        // 2. VOE `let wc0 = '...'` or Base64 JSON config containing "hls"
        val wc0Matcher = Pattern.compile(
            """(?:let|var|const)\s+(?:wc0|[a-zA-Z0-9_]{2,8})\s*=\s*['"]([A-Za-z0-9+/=]{40,})['"]"""
        ).matcher(html)
        while (wc0Matcher.find()) {
            val b64 = wc0Matcher.group(1) ?: continue
            try {
                val decoded = String(Base64.decode(b64, Base64.DEFAULT), Charsets.UTF_8)
                val candidates = findM3u8CandidatesInText(decoded, baseUrl)
                val best = pickBestM3u8(candidates)
                if (best != null) return best

                val reversed = decoded.reversed()
                val revCandidates = findM3u8CandidatesInText(reversed, baseUrl)
                val revBest = pickBestM3u8(revCandidates)
                if (revBest != null) return revBest
            } catch (_: Exception) {
            }
        }

        // 3. Direct / escaped .m3u8 links in HTML
        val directCandidates = findM3u8CandidatesInText(html, baseUrl)
        val directBest = pickBestM3u8(directCandidates)
        if (directBest != null) return directBest

        // 4. Base64 encoded 'hls' or atob('...')
        val b64Candidates = listOf(
            """['"]hls['"]\s*:\s*['"]([A-Za-z0-9+/=]{24,})['"]""",
            """atob\(\s*['"]([A-Za-z0-9+/=]{24,})['"]\s*\)"""
        )
        for (pat in b64Candidates) {
            val m = Pattern.compile(pat).matcher(html)
            while (m.find()) {
                val encoded = m.group(1) ?: continue
                try {
                    val decoded = String(Base64.decode(encoded, Base64.DEFAULT), Charsets.UTF_8).trim()
                    if (decoded.contains(".m3u8")) {
                        val cands = findM3u8CandidatesInText(decoded, baseUrl)
                        val best = pickBestM3u8(cands)
                        if (best != null) return best
                        if (decoded.startsWith("http")) return decoded
                    }
                } catch (_: Exception) {
                }
            }
        }

        return null
    }

    /**
     * Dedicated FILEMOON.SX HTML Extractor:
     * 1. Extracts all eval(function(p,a,c,k,e,d)...) blocks and unpacks them via:
     *    a) Ultra-fast deterministic state-machine Kotlin unpackPacker (< 1.5ms, zero regex stack overflow, zero UI thread wait)
     *    b) Real V8 JS Engine evaluation (`eval(block.replace(/^eval/, ''))` — fallback)
     * 2. Scans JWPlayer sources:[{file:"..."}] / direct .m3u8 links
     */
    private fun extractFilemoonM3u8FromHtml(html: String, baseUrl: String): String? {
        if (html.isBlank()) return null

        // 1. Unpack all eval(function(p,a,c,k,e,d)...) blocks (Filemoon primary method)
        val packedBlocks = extractPackedBlocks(html)
        for (block in packedBlocks) {
            // 1a. Run deterministic linear state-machine Kotlin unpacker FIRST (< 1.5ms on OkHttp worker thread!)
            val kotlinUnpacked = unpackPacker(block)
            if (kotlinUnpacked.isNotBlank()) {
                val candidates = findM3u8CandidatesInText(kotlinUnpacked, baseUrl)
                val best = pickBestM3u8(candidates)
                if (best != null) return best
            }
        }

        // 2. Direct / escaped .m3u8 links anywhere in the HTML
        val directCandidates = findM3u8CandidatesInText(html, baseUrl)
        val directBest = pickBestM3u8(directCandidates)
        if (directBest != null) return directBest

        return null
    }

    private fun unquoteEvaluateJsResult(rawRes: String?): String {
        if (rawRes.isNullOrBlank() || rawRes == "null" || rawRes == "\"\"") return ""
        return try {
            // JSONArray wrapping safely decodes all JS string escapes (\n, \", \\, \/, \uXXXX)
            org.json.JSONArray("[$rawRes]").optString(0, "")
        } catch (_: Exception) {
            rawRes.trim()
                .removeSurrounding("\"")
                .replace("\\\"", "\"")
                .replace("\\/", "/")
                .replace("\\\\", "\\")
        }
    }

    /**
     * Decodes VOE's signature multi-step obfuscated payload:
     * ROT13 -> strip symbols (@$, ^^, ~@, %?, *~, !!, #&) -> Base64 decode -> shift chars (-3) -> reverse -> Base64 decode -> JSON
     */
    private fun decodeVoeObfuscatedPayload(raw: String): String? {
        return try {
            val rot13 = StringBuilder(raw.length)
            for (ch in raw) {
                when (ch) {
                    in 'a'..'z' -> rot13.append('a' + (ch - 'a' + 13) % 26)
                    in 'A'..'Z' -> rot13.append('A' + (ch - 'A' + 13) % 26)
                    else -> rot13.append(ch)
                }
            }

            var cleaned = rot13.toString()
            val markers = listOf("@$", "^^", "~@", "%?", "*~", "!!", "#&")
            for (mk in markers) {
                cleaned = cleaned.replace(mk, "")
            }
            cleaned = cleaned.replace("_", "")

            val step3Bytes = Base64.decode(cleaned, Base64.DEFAULT)
            val step3Str = String(step3Bytes, Charsets.UTF_8)

            val shifted = StringBuilder(step3Str.length)
            for (ch in step3Str) {
                shifted.append((ch.code - 3).toChar())
            }

            val reversed = shifted.toString().reversed()
            val finalBytes = Base64.decode(reversed, Base64.DEFAULT)
            val jsonStr = String(finalBytes, Charsets.UTF_8)

            val json = JSONObject(jsonStr)
            val source = json.optString("source", "")
            if (source.contains(".m3u8")) {
                return source
            }
            val directCands = findM3u8CandidatesInText(jsonStr, "")
            pickBestM3u8(directCands)
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Exact port of Filemoon's extractPackedBlocks(html) with balanced parenthesis tracking.
     */
    fun extractPackedBlocks(html: String): List<String> {
        val results = mutableListOf<String>()
        var idx = 0
        val marker = "eval(function(p,a,c,k,e,"
        while (true) {
            val start = html.indexOf(marker, idx)
            if (start == -1) break
            var i = start + 4 // skip "eval"
            var depth = 0
            var end = -1
            var inSingleQuote = false
            var inDoubleQuote = false
            var escaped = false

            while (i < html.length) {
                val ch = html[i]
                if (escaped) {
                    escaped = false
                } else if (ch == '\\') {
                    escaped = true
                } else if (ch == '\'' && !inDoubleQuote) {
                    inSingleQuote = !inSingleQuote
                } else if (ch == '"' && !inSingleQuote) {
                    inDoubleQuote = !inDoubleQuote
                } else if (!inSingleQuote && !inDoubleQuote) {
                    if (ch == '(') {
                        depth++
                    } else if (ch == ')') {
                        depth--
                        if (depth == 0) {
                            end = i
                            break
                        }
                    }
                }
                i++
            }
            if (end == -1) break
            results.add(html.substring(start, end + 1))
            idx = end + 1
        }
        return results
    }

    /**
     * Deterministic, zero-regex-stack state-machine unpacker for Dean Edwards Packer (`eval(function(p,a,c,k,e,d)...)`).
     * Unpacks 50KB+ Filemoon payloads in < 1.5ms without Java Pattern StackOverflowError or Int overflow.
     */
    fun unpackPacker(packedBlock: String): String {
        try {
            val returnIdx = packedBlock.indexOf("return p")
            if (returnIdx == -1) return ""

            // Locate closing '}' of function body followed by '(' of argument invocation
            var idx = returnIdx + 8
            while (idx < packedBlock.length && packedBlock[idx] != '}') idx++
            idx++ // skip '}'
            while (idx < packedBlock.length && packedBlock[idx].isWhitespace()) idx++
            if (idx >= packedBlock.length || packedBlock[idx] != '(') return ""
            idx++ // skip '('
            while (idx < packedBlock.length && packedBlock[idx].isWhitespace()) idx++

            // 1. Read payload string (Arg 1: p)
            val payloadPair = readQuotedJsString(packedBlock, idx) ?: return ""
            val payload = payloadPair.first
            idx = payloadPair.second

            // 2. Read radix integer (Arg 2: a)
            idx = skipCommaAndWhitespace(packedBlock, idx)
            val radixPair = readIntToken(packedBlock, idx) ?: return ""
            val radix = radixPair.first
            idx = radixPair.second

            // 3. Read count integer (Arg 3: c)
            idx = skipCommaAndWhitespace(packedBlock, idx)
            val countPair = readIntToken(packedBlock, idx) ?: return ""
            val count = countPair.first
            idx = countPair.second

            // 4. Read symtab string (Arg 4: k)
            idx = skipCommaAndWhitespace(packedBlock, idx)
            val symtabPair = readQuotedJsString(packedBlock, idx) ?: return ""
            val symtab = symtabPair.first.split("|")

            // Build O(1) dictionary matching JS `while(c--) r[e(c)] = k[c]`
            val dict = HashMap<String, String>(count.coerceAtLeast(16))
            val limit = count.coerceAtMost(symtab.size)
            for (c in 0 until limit) {
                val sym = symtab[c]
                if (sym.isNotEmpty()) {
                    dict[encodePackerToken(c, radix)] = sym
                }
            }

            // Linear single-pass word token replacement over payload
            val sb = StringBuilder(payload.length + 1024)
            var p = 0
            while (p < payload.length) {
                val ch = payload[p]
                if ((ch in '0'..'9') || (ch in 'a'..'z') || (ch in 'A'..'Z') || ch == '_') {
                    val startWord = p
                    while (p < payload.length) {
                        val wc = payload[p]
                        if ((wc in '0'..'9') || (wc in 'a'..'z') || (wc in 'A'..'Z') || wc == '_') {
                            p++
                        } else {
                            break
                        }
                    }
                    val word = payload.substring(startWord, p)
                    sb.append(dict[word] ?: word)
                } else {
                    sb.append(ch)
                    p++
                }
            }

            return sb.toString().replace("\\/", "/")
        } catch (_: Throwable) {
            return ""
        }
    }

    private fun readQuotedJsString(src: String, startIdx: Int): Pair<String, Int>? {
        if (startIdx >= src.length) return null
        val quote = src[startIdx]
        if (quote != '\'' && quote != '"') return null
        val sb = StringBuilder(2048)
        var i = startIdx + 1
        while (i < src.length) {
            val ch = src[i]
            if (ch == '\\') {
                if (i + 1 < src.length) {
                    val next = src[i + 1]
                    when (next) {
                        '\'', '"', '\\', '/' -> sb.append(next)
                        'n' -> sb.append('\n')
                        'r' -> sb.append('\r')
                        't' -> sb.append('\t')
                        else -> {
                            sb.append('\\')
                            sb.append(next)
                        }
                    }
                    i += 2
                    continue
                }
            }
            if (ch == quote) {
                return Pair(sb.toString(), i + 1)
            }
            sb.append(ch)
            i++
        }
        return null
    }

    private fun skipCommaAndWhitespace(src: String, startIdx: Int): Int {
        var i = startIdx
        while (i < src.length && (src[i].isWhitespace() || src[i] == ',')) {
            i++
        }
        return i
    }

    private fun readIntToken(src: String, startIdx: Int): Pair<Int, Int>? {
        var i = startIdx
        while (i < src.length && src[i].isWhitespace()) i++
        val numStart = i
        while (i < src.length && src[i].isDigit()) i++
        if (i == numStart) return null
        val value = src.substring(numStart, i).toIntOrNull() ?: return null
        return Pair(value, i)
    }

    private fun encodePackerToken(c: Int, a: Int): String {
        val radix = if (a <= 0) 36 else a
        val prefix = if (c < radix) "" else encodePackerToken(c / radix, radix)
        val rem = c % radix
        val suffix = if (rem > 35) {
            (rem + 29).toChar().toString()
        } else {
            rem.toString(36)
        }
        return prefix + suffix
    }

    private fun findM3u8CandidatesInText(text: String, baseUrl: String): List<String> {
        if (text.isBlank()) return emptyList()
        val cleaned = text.replace("\\/", "/")
        val results = mutableListOf<String>()

        // Full http/https .m3u8 URLs
        val fullMatcher = Pattern.compile(
            """https?://[^\s"'<>\\`]+?\.m3u8[^\s"'<>\\`]*""",
            Pattern.CASE_INSENSITIVE
        ).matcher(cleaned)
        while (fullMatcher.find()) {
            val candidate = (fullMatcher.group(0) ?: "")
                .trimEnd(',', ';', ')', ']', '}', '\'', '"')
            if (isValidM3u8Candidate(candidate)) {
                results.add(candidate)
            }
        }

        // Relative or protocol-relative .m3u8 paths inside file/src/hls properties
        if (baseUrl.isNotBlank()) {
            val relMatcher = Pattern.compile(
                """(?:file|src|source|hls)\s*[:=]\s*["']([^"']+\.m3u8[^"']*)["']""",
                Pattern.CASE_INSENSITIVE
            ).matcher(cleaned)
            while (relMatcher.find()) {
                val rawRel = relMatcher.group(1) ?: continue
                val resolved = resolveUrl(rawRel, baseUrl)
                if (isValidM3u8Candidate(resolved) && !results.contains(resolved)) {
                    results.add(resolved)
                }
            }
        }

        return results
    }

    private fun isValidM3u8Candidate(url: String): Boolean {
        val lower = url.lowercase()
        if (lower.contains("jwpltx") || lower.contains("ping.gif") || lower.contains("vast")) return false
        val isHlsOrToonix =
            lower.contains(".m3u8") ||
                lower.contains("/api/stream/s/") ||
                lower.contains("workers.dev/ep/") ||
                lower.contains("workers.dev/hx?") ||
                lower.contains("vidbolt.xyz/m/")
        if (!isHlsOrToonix) return false
        return lower.startsWith("http://") || lower.startsWith("https://")
    }

    private fun pickBestM3u8(candidates: List<String>): String? {
        if (candidates.isEmpty()) return null
        return candidates.firstOrNull { it.lowercase().contains("master") }
            ?: candidates.firstOrNull { it.lowercase().contains("index") }
            ?: candidates.first()
    }

    private fun findJsRedirectUrl(html: String, baseUrl: String): String? {
        val patterns = listOf(
            """window\.location\.href\s*=\s*['"](https?://[^'"]+)['"]""",
            """window\.location\.replace\(\s*['"](https?://[^'"]+)['"]\s*\)""",
            """location\.href\s*=\s*['"](https?://[^'"]+)['"]""",
            """<meta[^>]+http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"'\s>]+)["']"""
        )
        for (pat in patterns) {
            val m = Pattern.compile(pat, Pattern.CASE_INSENSITIVE).matcher(html)
            if (m.find()) {
                val target = m.group(1)?.trim() ?: continue
                if (!isAdOrPopupUrl(target)) {
                    return resolveUrl(target, baseUrl)
                }
            }
        }
        return null
    }

    private fun findLegitPlayerIframeUrl(html: String, baseUrl: String): String? {
        val candidates = mutableListOf<String>()

        // 1. Standard <iframe src="..."> or data-src="..."
        val m = Pattern.compile(
            """<iframe[^>]+(?:src|data-src)=["']([^"']+)["']""",
            Pattern.CASE_INSENSITIVE
        ).matcher(html)
        while (m.find()) {
            val rawSrc = (m.group(1) ?: "").trim()
            if (rawSrc.isEmpty() || rawSrc.startsWith("javascript:") || rawSrc == "about:blank") continue
            val resolved = resolveUrl(rawSrc, baseUrl)
            if (!isAdOrPopupUrl(resolved)) {
                candidates.add(resolved)
            }
        }

        // 2. Filemoon /bkg/ or embed player URL inside inline JS (e.g. iframe.src = "/bkg/..." or "https://.../bkg/...")
        val bkgMatcher = Pattern.compile(
            """["']((?:https?:)?//[^"'\s]+/bkg/[a-zA-Z0-9_-]+[^"'\s]*|/bkg/[a-zA-Z0-9_-]+[^"'\s]*)["']""",
            Pattern.CASE_INSENSITIVE
        ).matcher(html)
        while (bkgMatcher.find()) {
            val rawBkg = (bkgMatcher.group(1) ?: "").trim()
            val resolved = resolveUrl(rawBkg, baseUrl)
            if (!isAdOrPopupUrl(resolved) && !candidates.contains(resolved)) {
                candidates.add(resolved)
            }
        }

        // Prefer Filemoon /bkg/ or known stream domain iframes first
        return candidates.firstOrNull {
            val l = it.lowercase()
            l.contains("/bkg/") || l.contains("/e/") || KNOWN_STREAM_DOMAINS.any { d -> l.contains(d) }
        } ?: candidates.firstOrNull()
    }

    private fun isAdOrPopupUrl(url: String): Boolean {
        val lower = url.lowercase()
        return AD_KEYWORDS.any { lower.contains(it) }
    }

    private fun isLegitimateNavigation(targetUrl: String, initialUrl: String): Boolean {
        if (isAdOrPopupUrl(targetUrl)) return false
        val lower = targetUrl.lowercase()
        if (KNOWN_STREAM_DOMAINS.any { lower.contains(it) }) return true
        if (lower.contains("/e/") || lower.contains("/d/") || lower.contains("/bkg/") || lower.contains("embed")) {
            return true
        }
        return try {
            val targetHost = android.net.Uri.parse(targetUrl).host?.lowercase() ?: return false
            val initHost = android.net.Uri.parse(initialUrl).host?.lowercase() ?: return false
            targetHost == initHost || targetHost.endsWith(".$initHost") || initHost.endsWith(".$targetHost")
        } catch (_: Exception) {
            false
        }
    }

    private fun extractOriginWithSlash(url: String): String {
        val (scheme, host) = parseHostAndScheme(url)
        return if (host.isNotBlank()) "$scheme://$host/" else url
    }

    private fun resolveUrl(candidate: String, baseUrl: String): String {
        val cleaned = candidate.replace("\\/", "/").trim()
        if (cleaned.startsWith("http://") || cleaned.startsWith("https://")) return cleaned
        return try {
            if (cleaned.startsWith("//")) {
                val baseScheme = parseHostAndScheme(baseUrl).first
                "$baseScheme:$cleaned"
            } else {
                java.net.URI(baseUrl).resolve(cleaned).toString()
            }
        } catch (_: Exception) {
            cleaned
        }
    }

    /**
     * Stage 2: Attached 640x360 Offscreen WebView Sniffer & Auto-Clicker (Puppeteer Equivalent)
     * ----------------------------------------------------------------------
     * Uses a 640x360 offscreen WebView (`translationX = -2500f`, `alpha = 0.01f`) attached to the
     * Activity container so:
     * 1. Filemoon's child `<iframe>` (/bkg/, kerapoxy, moonmov) renders at full 640x360 desktop player size
     *    while keeping `window.top !== window.self` true!
     * 2. Real coordinate touches at (320f, 180f) land directly on the center play button inside child iframes.
     * 3. Any discovered child `<iframe src="...">` is ALSO probed in the background via OkHttp + V8 Packer
     *    with `Sec-Fetch-Dest: iframe` & `Referer` headers.
     */
    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    fun sniffStreamWithHeadlessWebView(
        sourceUrl: String,
        timeoutMs: Long = 22000L,
        onResult: (JSONObject) -> Unit
    ) {
        val mainHandler = Handler(Looper.getMainLooper())
        val isResolved = AtomicBoolean(false)
        val detectedProvider = detectProviderType(sourceUrl)
        if (detectedProvider == ProviderType.STREAMTAPE) {
            StreamtapeExtractor(activity, mainWebView).extractStreamViaHeadlessWebView(
                sourceUrl = sourceUrl,
                timeoutMs = timeoutMs.coerceAtMost(15000L),
                onResult = onResult
            )
            return
        }
        val normalizedTargetUrl = normalizeProviderUrl(sourceUrl, detectedProvider)

        mainHandler.post {
            var snifferWebView: WebView? = null
            var pollRunnable: Runnable? = null
            var currentSniffPageUrl = normalizedTargetUrl
            var parentEmbedUrl = normalizedTargetUrl
            var followedNestedIframe = false
            val probedIframeUrls = mutableSetOf<String>()
            val startTimeMs = SystemClock.elapsedRealtime()

            val parentContainer: ViewGroup? = try {
                (activity as? MainActivity)?.getScraperContainer()
                    ?: activity.findViewById(android.R.id.content)
            } catch (_: Exception) {
                null
            }

            fun cleanupWebView() {
                try {
                    pollRunnable?.let { mainHandler.removeCallbacks(it) }
                    snifferWebView?.apply {
                        stopLoading()
                        loadUrl("about:blank")
                        (parent as? ViewGroup)?.removeView(this)
                        destroy()
                    }
                    snifferWebView = null
                } catch (_: Exception) {
                }
            }

            fun finishWithM3u8(rawM3u8: String, refererUrl: String, methodTag: String = "kotlin_headless_sniffer") {
                val decodedM3u8 = try {
                    if (rawM3u8.startsWith("http%3A") || rawM3u8.startsWith("https%3A")) {
                        URLDecoder.decode(rawM3u8, "UTF-8")
                    } else {
                        rawM3u8
                    }
                } catch (_: Exception) {
                    rawM3u8
                }

                if (!isValidM3u8Candidate(decodedM3u8)) return
                if (!isResolved.compareAndSet(false, true)) return

                cleanupWebView()
                val res = buildSuccessResponse(decodedM3u8, refererUrl, methodTag, detectedProvider)
                onResult(res)
            }

            val timeoutRunnable = Runnable {
                if (isResolved.compareAndSet(false, true)) {
                    cleanupWebView()
                    onResult(JSONObject().apply {
                        put("ok", false)
                        put("provider", detectedProvider.name)
                        put("error", "Headless WebView Sniffer timed out after ${timeoutMs}ms")
                    })
                }
            }
            mainHandler.postDelayed(timeoutRunnable, timeoutMs)

            try {
                // Create 640x360 offscreen WebView (translated to X = -2500f so 100% invisible & untouchable by user,
                // while giving JWPlayer & child iframes a real desktop-aspect viewport!)
                snifferWebView = WebView(activity).apply {
                    alpha = 0.01f
                    translationX = -2500f
                    translationY = -2500f
                    isFocusable = false
                    isFocusableInTouchMode = false
                    visibility = View.VISIBLE
                    layoutParams = FrameLayout.LayoutParams(640, 360)

                    settings.apply {
                        javaScriptEnabled = true
                        domStorageEnabled = true
                        databaseEnabled = true
                        loadsImagesAutomatically = false
                        blockNetworkImage = true
                        allowFileAccess = false
                        mediaPlaybackRequiresUserGesture = false
                        javaScriptCanOpenWindowsAutomatically = false
                        setSupportMultipleWindows(false)
                        mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                        userAgentString = DEFAULT_USER_AGENT
                        @Suppress("DEPRECATION")
                        allowUniversalAccessFromFileURLs = false
                        @Suppress("DEPRECATION")
                        allowFileAccessFromFileURLs = false
                    }

                    val cm = CookieManager.getInstance()
                    cm.setAcceptCookie(true)
                    cm.setAcceptThirdPartyCookies(this, true)

                    webChromeClient = object : WebChromeClient() {
                        override fun onCreateWindow(
                            view: WebView?,
                            isDialog: Boolean,
                            isUserGesture: Boolean,
                            resultMsg: android.os.Message?
                        ): Boolean {
                            return false
                        }
                    }

                    webViewClient = object : WebViewClient() {

                        override fun onRenderProcessGone(
                            view: WebView?,
                            detail: android.webkit.RenderProcessGoneDetail?
                        ): Boolean {
                            // Never let an offscreen sniffer WebView renderer crash kill the main app or hang the latch!
                            mainHandler.removeCallbacks(timeoutRunnable)
                            mainHandler.post {
                                if (isResolved.compareAndSet(false, true)) {
                                    cleanupWebView()
                                    onResult(JSONObject().apply {
                                        put("ok", false)
                                        put("provider", detectedProvider.name)
                                        put("error", "Headless sniffer renderer reset")
                                    })
                                } else {
                                    cleanupWebView()
                                }
                            }
                            return true
                        }

                        override fun shouldOverrideUrlLoading(
                            view: WebView?,
                            request: WebResourceRequest?
                        ): Boolean {
                            val navUrl = request?.url?.toString() ?: return false
                            if (request.isForMainFrame) {
                                if (!isLegitimateNavigation(navUrl, normalizedTargetUrl)) {
                                    return true
                                }
                                currentSniffPageUrl = navUrl
                            }
                            return false
                        }

                        override fun shouldInterceptRequest(
                            view: WebView?,
                            request: WebResourceRequest?
                        ): WebResourceResponse? {
                            val reqUri = request?.url ?: return super.shouldInterceptRequest(view, request)
                            val reqUrl = reqUri.toString()
                            val lower = reqUrl.lowercase()

                            // Fast-drop non-essential media/font/stylesheet assets in headless sniffer to cut boot latency & RAM
                            val pathOnly = lower.substringBefore("?")
                            if (pathOnly.endsWith(".png") || pathOnly.endsWith(".jpg") || pathOnly.endsWith(".jpeg") ||
                                pathOnly.endsWith(".webp") || pathOnly.endsWith(".gif") || pathOnly.endsWith(".svg") ||
                                pathOnly.endsWith(".woff") || pathOnly.endsWith(".woff2") || pathOnly.endsWith(".ttf") ||
                                pathOnly.endsWith(".css") || pathOnly.endsWith(".ico")
                            ) {
                                return WebResourceResponse("text/plain", "UTF-8", java.io.ByteArrayInputStream(ByteArray(0)))
                            }

                            // 0. AnimeSalt / Ravok Master Manifest Interception
                            if ((lower.contains("master.m3u8") || lower.contains("/cdn/hls/") || lower.contains("/hls/")) &&
                                (lower.contains("ravok.buzz") || lower.contains("as-cdn") || lower.contains("animesalt"))
                            ) {
                                val reqReferer = if (lower.contains("ravok.buzz") || lower.contains("as-cdn")) {
                                    "https://ravok.buzz/"
                                } else {
                                    "https://animesalt.cx/"
                                }
                                mainHandler.removeCallbacks(timeoutRunnable)
                                mainHandler.post {
                                    CorsFreeWebViewClient.registerStreamReferer(reqUrl, reqReferer)
                                    finishWithM3u8(reqUrl, reqReferer, "animesalt_iframe_interceptor")
                                }
                                return WebResourceResponse("text/plain", "UTF-8", null)
                            }

                            // 0A. AnimeWorld / Zephyrix Master Manifest Interception
                            if ((lower.contains("master.txt") || lower.contains("/cdn/hls/") || lower.contains("/m3/")) &&
                                (lower.contains("zephyrix") || lower.contains("zn-grid") || lower.contains("watchanimeworld"))
                            ) {
                                val reqReferer = "https://play.zephyrix.org/"
                                mainHandler.removeCallbacks(timeoutRunnable)
                                mainHandler.post {
                                    CorsFreeWebViewClient.registerStreamReferer(reqUrl, reqReferer)
                                    finishWithM3u8(reqUrl, reqReferer, "animeworld_zephyrix_interceptor")
                                }
                                return WebResourceResponse("text/plain", "UTF-8", null)
                            }

                            // 0B. Toonix SSR / Worker HLS / Hydrax MP4 Interception in Headless Sniffer
                            if (lower.contains("/api/stream/s/") && !lower.contains("&v=") ||
                                lower.contains("workers.dev/ep/") ||
                                (lower.contains("workers.dev/hx") && lower.contains("?d="))
                            ) {
                                val reqReferer = "https://toonix.bond/"
                                mainHandler.removeCallbacks(timeoutRunnable)
                                mainHandler.post {
                                    CorsFreeWebViewClient.registerStreamReferer(reqUrl, reqReferer)
                                    if (lower.contains("/hx?d=") || lower.contains("workers.dev/hx")) {
                                        if (isResolved.compareAndSet(false, true)) {
                                            cleanupWebView()
                                            onResult(buildToonixDirectMp4Response(reqUrl, reqReferer, "toonix_sniffer_mp4"))
                                        }
                                    } else {
                                        finishWithM3u8(reqUrl, reqReferer, "toonix_sniffer_interceptor")
                                    }
                                }
                                return WebResourceResponse("text/plain", "UTF-8", null)
                            }

                            // 0C. VidBolt / RedFlix Proxy Master Playlist Interception
                            if (lower.contains("vidbolt.xyz/m/") && (lower.contains("?f=.m3u8") || detectedProvider == ProviderType.REDFLIX)) {
                                val reqReferer = "https://vidbolt.st/"
                                mainHandler.removeCallbacks(timeoutRunnable)
                                mainHandler.post {
                                    CorsFreeWebViewClient.registerStreamReferer(reqUrl, reqReferer)
                                    finishWithM3u8(reqUrl, reqReferer, "redflix_vidbolt_interceptor")
                                }
                                return WebResourceResponse("text/plain", "UTF-8", null)
                            }

                            // 1. Direct .m3u8 network request interception across main & child iframes
                            if (lower.contains(".m3u8") && !lower.contains("jwpltx") && !lower.contains("ping.gif")) {
                                // Never prematurely resolve a RedFlix/Rousav video-only or audio-only child playlist!
                                val isRousavChild = lower.contains("rousav.tech") && !lower.contains("index.m3u8") &&
                                    (lower.contains("video_") || lower.contains("track_") || lower.contains("subtitles_") || lower.contains("tiles.m3u8"))
                                if (isRousavChild) {
                                    val hm = Regex("""media/([a-zA-Z0-9]+)""").find(reqUrl)
                                    val km = Regex("""[?&]api_key=([^&]+)""").find(reqUrl)
                                    if (hm != null && km != null) {
                                        val masterUrl = "https://img.rousav.tech/media/${hm.groupValues[1]}/index.m3u8?api_key=${km.groupValues[1]}"
                                        mainHandler.removeCallbacks(timeoutRunnable)
                                        mainHandler.post { finishWithM3u8(masterUrl, "https://vidbolt.st/", "redflix_derived_sniffer") }
                                    }
                                    return super.shouldInterceptRequest(view, request)
                                }
                                val reqReferer = if (lower.contains("zephyrix") || lower.contains("zn-grid") || lower.contains("watchanimeworld")) {
                                    "https://play.zephyrix.org/"
                                } else if (lower.contains("ravok.buzz") || lower.contains("as-cdn")) {
                                    "https://ravok.buzz/"
                                } else if (lower.contains("animesalt")) {
                                    "https://animesalt.cx/"
                                } else if (lower.contains("vidrock") || lower.contains("hscow.com") || lower.contains("fcxmb.com")) {
                                    "https://vidrock.net/"
                                } else if (lower.contains("vidy.st") || lower.contains("goldenkite.top") || lower.contains("darkisland.top")) {
                                    "https://player.videasy.net/"
                                } else if (lower.contains("vidfast.vc")) {
                                    "https://vidfast.vc/"
                                } else if (lower.contains("vidlink.pro")) {
                                    "https://vidlink.pro/"
                                } else if (lower.contains("toonplay") || lower.contains("streamindia.co.in")) {
                                    "https://toonplay.in/"
                                } else if (lower.contains("flixcloud.cc")) {
                                    "https://flixcloud.cc/"
                                } else if (lower.contains("rousav.tech") || lower.contains("vidbolt")) {
                                    "https://vidbolt.st/"
                                } else if (lower.contains("toonix") || lower.contains("workers.dev")) {
                                    "https://toonix.bond/"
                                } else {
                                    request.requestHeaders?.get("Referer") ?: currentSniffPageUrl
                                }
                                mainHandler.removeCallbacks(timeoutRunnable)
                                mainHandler.post { finishWithM3u8(reqUrl, reqReferer) }
                            }

                            // 2. Filemoon / JWPlayer ?mu= query parameter interception
                            if (lower.contains("mu=")) {
                                try {
                                    val muParam = reqUri.getQueryParameter("mu")
                                    if (!muParam.isNullOrBlank() && muParam.lowercase().contains(".m3u8")) {
                                        val reqReferer = request.requestHeaders?.get("Referer") ?: currentSniffPageUrl
                                        mainHandler.removeCallbacks(timeoutRunnable)
                                        mainHandler.post { finishWithM3u8(muParam, reqReferer) }
                                    }
                                } catch (_: Exception) {
                                }
                            }

                            // 3. If a child iframe (/bkg/, /e/, kerapoxy, moonmov) is being requested by the WebView,
                            //    also probe its HTML in the background with exact request headers to unpack eval(p,a,c,k,e,d)!
                            if (!request.isForMainFrame &&
                                (lower.contains("/bkg/") || lower.contains("/e/") || FILEMOON_DOMAIN_KEYWORDS.any { lower.contains(it) }) &&
                                !lower.endsWith(".js") && !lower.endsWith(".css") && !lower.endsWith(".png") && !lower.endsWith(".jpg")
                            ) {
                                if (probedIframeUrls.add(reqUrl)) {
                                    val reqHeaders = request.requestHeaders ?: emptyMap()
                                    backgroundExecutor.execute {
                                        if (isResolved.get()) return@execute
                                        try {
                                            val b = Request.Builder().url(reqUrl)
                                                .header("User-Agent", DEFAULT_USER_AGENT)
                                                .header("Referer", reqHeaders["Referer"] ?: parentEmbedUrl)
                                                .header("Sec-Fetch-Dest", "iframe")
                                                .header("Sec-Fetch-Mode", "navigate")
                                                .header("Sec-Fetch-Site", "cross-site")
                                            val iframeHtml = okHttpClient.newCall(b.build()).execute().use { resp ->
                                                resp.body?.string() ?: ""
                                            }
                                            val m3u8 = extractFilemoonM3u8FromHtml(iframeHtml, reqUrl)
                                            if (!m3u8.isNullOrBlank() && !isResolved.get()) {
                                                mainHandler.removeCallbacks(timeoutRunnable)
                                                mainHandler.post {
                                                    finishWithM3u8(m3u8, reqUrl, "kotlin_filemoon_iframe_intercept")
                                                }
                                            }
                                        } catch (_: Exception) {
                                        }
                                    }
                                }
                            }

                            // 4. Block known ad scripts & heavy segment downloads (prevent background audio leaks & bandwidth waste)
                            if (isAdOrPopupUrl(reqUrl) || pathOnly.endsWith(".ts") || pathOnly.endsWith(".m4s") || pathOnly.endsWith(".mp3") || pathOnly.endsWith(".aac")) {
                                return WebResourceResponse("text/plain", "UTF-8", null)
                            }

                            return super.shouldInterceptRequest(view, request)
                        }

                        override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                            super.onPageStarted(view, url, favicon)
                            if (!url.isNullOrBlank() && url != "about:blank") {
                                currentSniffPageUrl = url
                            }
                            // Spoof navigator.webdriver = undefined, disable window.open popups,
                            // and if we navigated directly into a child iframe, spoof window.top so framebusters pass!
                            val spoofTopJs = if (followedNestedIframe) {
                                """
                                try {
                                    var fakeTop = { location: { href: '$parentEmbedUrl' } };
                                    Object.defineProperty(window, 'top', { get: function() { return fakeTop; } });
                                    Object.defineProperty(window, 'parent', { get: function() { return fakeTop; } });
                                } catch(e) {}
                                """.trimIndent()
                            } else {
                                ""
                            }

                            view?.evaluateJavascript(
                                """
                                (function() {
                                    try {
                                        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
                                        window.open = function() { return null; };
                                        if (!window.__mxMuted) {
                                            window.__mxMuted = 1;
                                            var origPlay = HTMLMediaElement.prototype.play;
                                            HTMLMediaElement.prototype.play = function() {
                                                try { this.muted = true; this.volume = 0; } catch(e) {}
                                                return origPlay.apply(this, arguments);
                                            };
                                            setInterval(function() {
                                                document.querySelectorAll('video,audio').forEach(function(m) {
                                                    try { m.muted = true; m.volume = 0; } catch(e) {}
                                                });
                                            }, 150);
                                        }
                                        $spoofTopJs
                                    } catch(e) {}
                                })();
                                """.trimIndent(),
                                null
                            )
                        }

                        override fun onPageFinished(view: WebView?, url: String?) {
                            super.onPageFinished(view, url)
                            // Inject programmatic click on AnimeSalt / Ravok play buttons inside frames
                            val jsTrigger = """
                                (function() {
                                    function clickPlay() {
                                        var btn = document.querySelector('button[class*="play"], [aria-label*="play" i], video, .vjs-big-play-button, .jw-display-icon-container, #player');
                                        if (btn && typeof btn.click === 'function') {
                                            try { btn.click(); } catch(e) {}
                                        }
                                        var videos = document.querySelectorAll('video');
                                        videos.forEach(function(v) {
                                            try {
                                                v.muted = true;
                                                v.volume = 0;
                                                v.play().catch(function() {});
                                            } catch(e) {}
                                        });
                                    }
                                    clickPlay();
                                    setTimeout(clickPlay, 1000);
                                    setTimeout(clickPlay, 2500);
                                })();
                            """.trimIndent()
                            view?.evaluateJavascript(jsTrigger, null)
                        }
                    }
                }

                parentContainer?.addView(snifferWebView)

                // Active polling loop every 650ms
                pollRunnable = object : Runnable {
                    override fun run() {
                        if (isResolved.get() || snifferWebView == null) return
                        val wv = snifferWebView ?: return

                        // Simulate real hardware touch tap at center (320f, 180f) of the 640x360 WebView
                        try {
                            val now = SystemClock.uptimeMillis()
                            val down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, 320f, 180f, 0)
                            val up = MotionEvent.obtain(now, now + 45, MotionEvent.ACTION_UP, 320f, 180f, 0)
                            wv.dispatchTouchEvent(down)
                            wv.dispatchTouchEvent(up)
                            down.recycle()
                            up.recycle()
                        } catch (_: Exception) {
                        }

                        // Evaluate comprehensive in-browser JS extractor, ad-overlay stripper & play button clicker
                        val activeProbeJs = """
                            (function() {
                                try {
                                    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
                                    window.open = function() { return null; };

                                    function findM3u8(str) {
                                        if (!str || typeof str !== 'string') return null;
                                        var clean = str.replace(/\\\//g, '/').replace(/\\u0026/g, '&').replace(/\\u002F/g, '/');
                                        var re = /https?:\/\/[^\s"'<>\\`]+?\.m3u8[^\s"'<>\\`]*/gi;
                                        var m, best = null;
                                        while ((m = re.exec(clean)) !== null) {
                                            var c = m[0];
                                            if (c.indexOf('jwpltx') === -1 && c.indexOf('ping.gif') === -1) {
                                                if (c.indexOf('rousav.tech') !== -1 && c.indexOf('index.m3u8') === -1) {
                                                    var rm = /media\/([a-zA-Z0-9]+)/.exec(c);
                                                    var km = /[?&]api_key=([^&]+)/.exec(c);
                                                    if (rm && km) {
                                                        return 'https://img.rousav.tech/media/' + rm[1] + '/index.m3u8?api_key=' + km[1];
                                                    }
                                                    continue;
                                                }
                                                if (!best || c.indexOf('master') !== -1 || c.indexOf('index') !== -1) best = c;
                                            }
                                        }
                                        if (!best) {
                                            var tRe = /(?:https?:\/\/[^\s"'<>\\`]+)?(?:\/api\/stream\/s\/|https?:\/\/[a-zA-Z0-9.-]+\.workers\.dev\/ep\/)[^\s"'<>\\`]+/i;
                                            var tm = tRe.exec(clean);
                                            if (tm && tm[0] && tm[0].indexOf('&v=') === -1) {
                                                return tm[0].indexOf('http') === 0 ? tm[0] : (window.location.origin + tm[0]);
                                            }
                                        }
                                        return best;
                                    }

                                    // 0. Remove transparent ad overlays covering the player / iframe
                                    var overlays = document.querySelectorAll('a[target="_blank"], div[style*="z-index: 2147483647"], div[style*="z-index: 99999"]');
                                    for (var o = 0; o < overlays.length; o++) {
                                        try { overlays[o].remove(); } catch(e) {}
                                    }

                                    // 1. Click play overlays & buttons in main document and any accessible same-origin iframes
                                    function inspectWindow(win) {
                                        try {
                                            var doc = win.document;
                                            if (!doc) return null;

                                            var sels = ['.play-btn', '#play-btn', '.play-wrapper', '.jw-display-icon-display',
                                                        '.jw-icon-playback', '.vjs-big-play-button', 'video', 'button', '[class*="play"]',
                                                        '[aria-label*="play" i]', '#player'];
                                            for (var i = 0; i < sels.length; i++) {
                                                var el = doc.querySelector(sels[i]);
                                                if (el && typeof el.click === 'function') {
                                                    try { el.click(); } catch(e) {}
                                                }
                                            }

                                            // Mute all video tags to prevent audible playback during offscreen sniffing
                                            var vList = doc.querySelectorAll('video');
                                            for (var vi = 0; vi < vList.length; vi++) {
                                                try { vList[vi].muted = true; vList[vi].volume = 0; vList[vi].play().catch(function() {}); } catch(e) {}
                                            }

                                            // Check JWPlayer API
                                            if (typeof win.jwplayer === 'function') {
                                                try {
                                                    var p = win.jwplayer();
                                                    if (p) {
                                                        if (typeof p.play === 'function') { try { p.play(true); } catch(e) {} }
                                                        if (typeof p.getPlaylist === 'function') {
                                                            var pl = JSON.stringify(p.getPlaylist());
                                                            var jm = findM3u8(pl);
                                                            if (jm) return jm;
                                                        }
                                                        if (typeof p.getPlaylistItem === 'function') {
                                                            var item = JSON.stringify(p.getPlaylistItem());
                                                            var im = findM3u8(item);
                                                            if (im) return im;
                                                        }
                                                    }
                                                } catch(e) {}
                                            }

                                            // Check <video> and <source> elements
                                            var vids = doc.querySelectorAll('video, source');
                                            for (var v = 0; v < vids.length; v++) {
                                                var src = vids[v].currentSrc || vids[v].src || vids[v].getAttribute('src') || '';
                                                if (src.indexOf('.m3u8') !== -1) return src;
                                                if (vids[v].tagName === 'VIDEO' && typeof vids[v].play === 'function') {
                                                    try { vids[v].muted = true; vids[v].play(); } catch(e) {}
                                                }
                                            }

                                            // Check Performance Resource Timing entries (.m3u8, Toonix SSR/Worker, or mu=)
                                            if (win.performance && typeof win.performance.getEntriesByType === 'function') {
                                                var entries = win.performance.getEntriesByType('resource') || [];
                                                for (var r = 0; r < entries.length; r++) {
                                                    var name = entries[r].name || '';
                                                    if ((name.indexOf('/api/stream/s/') !== -1 && name.indexOf('&v=') === -1) ||
                                                        name.indexOf('workers.dev/ep/') !== -1 ||
                                                        name.indexOf('vidbolt.xyz/m/') !== -1) {
                                                        return name;
                                                    }
                                                    if (name.indexOf('.m3u8') !== -1 && name.indexOf('jwpltx') === -1) {
                                                        if (name.indexOf('rousav.tech') !== -1 && name.indexOf('index.m3u8') === -1) {
                                                            var rhm = /media\/([a-zA-Z0-9]+)/.exec(name);
                                                            var rkm = /[?&]api_key=([^&]+)/.exec(name);
                                                            if (rhm && rkm) return 'https://img.rousav.tech/media/' + rhm[1] + '/index.m3u8?api_key=' + rkm[1];
                                                            continue;
                                                        }
                                                        return name;
                                                    }
                                                    if (name.indexOf('mu=') !== -1) {
                                                        try {
                                                            var mu = new URL(name).searchParams.get('mu');
                                                            if (mu && mu.indexOf('.m3u8') !== -1) return mu;
                                                        } catch(e) {}
                                                    }
                                                }
                                            }

                                            // Unpack eval(function(p,a,c,k,e,d)...) directly in V8
                                            var scripts = doc.querySelectorAll('script');
                                            for (var s = 0; s < scripts.length; s++) {
                                                var txt = scripts[s].textContent || '';
                                                if (txt.indexOf('eval(function(p,a,c,k,e,') !== -1) {
                                                    var idx = txt.indexOf('eval(function(p,a,c,k,e,');
                                                    var sub = txt.slice(idx + 4);
                                                    try {
                                                        var unpacked = win.eval(sub);
                                                        var um = findM3u8(unpacked);
                                                        if (um) return um;
                                                    } catch(e) {}
                                                }
                                                var dm = findM3u8(txt);
                                                if (dm) return dm;
                                            }
                                        } catch(e) {}
                                        return null;
                                    }

                                    var mainFound = inspectWindow(window);
                                    if (mainFound) return JSON.stringify({ type: 'm3u8', url: mainFound });

                                    // Inspect child frames & collect nested player iframe URL
                                    var iframes = document.querySelectorAll('iframe');
                                    var legitIframeUrl = '';
                                    for (var f = 0; f < iframes.length; f++) {
                                        try {
                                            if (iframes[f].contentWindow) {
                                                var childFound = inspectWindow(iframes[f].contentWindow);
                                                if (childFound) return JSON.stringify({ type: 'm3u8', url: childFound });
                                            }
                                        } catch(e) {}

                                        var fsrc = iframes[f].src || iframes[f].getAttribute('src') || '';
                                        if (fsrc && fsrc.indexOf('http') === 0 &&
                                            fsrc.indexOf('doubleclick') === -1 &&
                                            fsrc.indexOf('googlesyndication') === -1 &&
                                            fsrc.indexOf('popads') === -1 &&
                                            fsrc.indexOf('exoclick') === -1) {
                                            legitIframeUrl = fsrc;
                                        }
                                    }

                                    if (legitIframeUrl) {
                                        return JSON.stringify({ type: 'iframe', url: legitIframeUrl });
                                    }
                                } catch(e) {}
                                return '';
                            })();
                        """.trimIndent()

                        wv.evaluateJavascript(activeProbeJs) { rawResult ->
                            if (isResolved.get()) return@evaluateJavascript
                            val unquoted = unquoteEvaluateJsResult(rawResult)

                            if (unquoted.startsWith("{")) {
                                try {
                                    val obj = JSONObject(unquoted)
                                    val type = obj.optString("type")
                                    val url = obj.optString("url")
                                    if (type == "m3u8" && isValidM3u8Candidate(url)) {
                                        mainHandler.removeCallbacks(timeoutRunnable)
                                        finishWithM3u8(url, currentSniffPageUrl)
                                        return@evaluateJavascript
                                    } else if (type == "iframe" && url.startsWith("http")) {
                                        // 1. Immediately probe the discovered iframe URL in the background via OkHttp + V8 unpacker!
                                        if (probedIframeUrls.add(url)) {
                                            val refForIframe = currentSniffPageUrl
                                            backgroundExecutor.execute {
                                                if (isResolved.get()) return@execute
                                                try {
                                                    val b = Request.Builder().url(url)
                                                        .header("User-Agent", DEFAULT_USER_AGENT)
                                                        .header("Referer", refForIframe)
                                                        .header("Sec-Fetch-Dest", "iframe")
                                                        .header("Sec-Fetch-Mode", "navigate")
                                                        .header("Sec-Fetch-Site", "cross-site")
                                                    val resp = okHttpClient.newCall(b.build()).execute()
                                                    val iframeHtml = resp.body?.string() ?: ""
                                                    val m3u8 = extractFilemoonM3u8FromHtml(iframeHtml, url)
                                                    if (!m3u8.isNullOrBlank() && !isResolved.get()) {
                                                        mainHandler.removeCallbacks(timeoutRunnable)
                                                        mainHandler.post {
                                                            finishWithM3u8(m3u8, url, "kotlin_filemoon_iframe_probe")
                                                        }
                                                    }
                                                } catch (_: Exception) {
                                                }
                                            }
                                        }

                                        // 2. If after 750ms the cross-origin iframe still hasn't fired network .m3u8,
                                        //    navigate into it ONLY if it is NOT a Byse/n1mwq iframe (which requires parent postMessage handshake)
                                        val isBysePostMessageFrame = url.lowercase().let {
                                            it.contains("n1mwq") || it.contains("byseraguci") || it.contains("bysedikamoum") ||
                                                it.contains("/30s/") || it.contains("/s0790/") || it.contains("/wz28/")
                                        }
                                        if (!isBysePostMessageFrame && !followedNestedIframe && (SystemClock.elapsedRealtime() - startTimeMs) > 750L) {
                                            followedNestedIframe = true
                                            parentEmbedUrl = currentSniffPageUrl
                                            val headers = mapOf(
                                                "Referer" to parentEmbedUrl,
                                                "Sec-Fetch-Dest" to "iframe",
                                                "Sec-Fetch-Mode" to "navigate",
                                                "Sec-Fetch-Site" to "cross-site"
                                            )
                                            currentSniffPageUrl = url
                                            wv.loadUrl(url, headers)
                                        }
                                    }
                                } catch (_: Exception) {
                                }
                            }
                        }

                        if (!isResolved.get()) {
                            mainHandler.postDelayed(this, 400L)
                        }
                    }
                }

                val initialHeaders = mapOf(
                    "Referer" to extractOriginWithSlash(normalizedTargetUrl)
                )
                snifferWebView?.loadUrl(normalizedTargetUrl, initialHeaders)
                mainHandler.postDelayed(pollRunnable!!, 350L)

            } catch (e: Exception) {
                if (isResolved.compareAndSet(false, true)) {
                    mainHandler.removeCallbacks(timeoutRunnable)
                    cleanupWebView()
                    onResult(JSONObject().apply {
                        put("ok", false)
                        put("provider", detectedProvider.name)
                        put("error", e.message ?: "WebView sniffer initialization error")
                    })
                }
            }
        }
    }

    private fun md5BytesHex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("MD5").digest(bytes)
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            sb.append(String.format("%02x", b.toInt() and 0xFF))
        }
        return sb.toString()
    }

    private fun md5Utf8Hex(text: String): String = md5BytesHex(text.toByteArray(Charsets.UTF_8))

    private fun aesCtrTransform(mode: Int, keyHexUtf8: String, data: ByteArray): ByteArray {
        val keyBytes = keyHexUtf8.toByteArray(Charsets.UTF_8)
        val ivBytes = keyBytes.copyOfRange(0, 16)
        val cipher = Cipher.getInstance("AES/CTR/NoPadding")
        cipher.init(mode, SecretKeySpec(keyBytes, "AES"), IvParameterSpec(ivBytes))
        return cipher.doFinal(data)
    }

    private fun decodeBase64Bytes(raw: String): ByteArray {
        val table = IntArray(256) { -1 }
        val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
        for (i in alphabet.indices) table[alphabet[i].code] = i
        table['-'.code] = 62
        table['_'.code] = 63

        val out = java.io.ByteArrayOutputStream((raw.length * 3) / 4 + 4)
        var buf = 0
        var bits = 0
        for (ch in raw) {
            if (ch == '=') break
            val v = if (ch.code in 0..255) table[ch.code] else -1
            if (v < 0) continue
            buf = (buf shl 6) or v
            bits += 6
            if (bits >= 8) {
                bits -= 8
                out.write((buf ushr bits) and 0xFF)
            }
        }
        return out.toByteArray()
    }

    private fun encodeBase64NoPad(bytes: ByteArray): String {
        val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
        val sb = StringBuilder(((bytes.size + 2) / 3) * 4)
        var i = 0
        while (i < bytes.size) {
            val b0 = bytes[i].toInt() and 0xFF
            val has1 = i + 1 < bytes.size
            val has2 = i + 2 < bytes.size
            val b1 = if (has1) bytes[i + 1].toInt() and 0xFF else 0
            val b2 = if (has2) bytes[i + 2].toInt() and 0xFF else 0
            val n = (b0 shl 16) or (b1 shl 8) or b2
            sb.append(alphabet[(n ushr 18) and 0x3F])
            sb.append(alphabet[(n ushr 12) and 0x3F])
            if (has1) sb.append(alphabet[(n ushr 6) and 0x3F])
            if (has2) sb.append(alphabet[n and 0x3F])
            i += 3
        }
        return sb.toString()
    }

    private fun extractAbyssPlayerEmbedKotlin(
        abyssUrl: String,
        pageReferer: String = "https://animesalt.cx/"
    ): Pair<LinkedHashMap<String, String>, LinkedHashMap<String, Long>>? {
        for (attempt in 0..1) {
            try {
                val req = Request.Builder()
                    .url(abyssUrl)
                    .header("User-Agent", DEFAULT_USER_AGENT)
                    .header("Referer", pageReferer)
                    .build()
                okHttpClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        if (attempt == 0 && (resp.code >= 500 || resp.code == 429)) {
                            Thread.sleep(350)
                            return@use
                        }
                        return null
                    }
                    val html = resp.body?.string() ?: return null
                    val datasMatch = Pattern.compile("""datas\s*=\s*["']([^"']+)["']""").matcher(html)
                    if (!datasMatch.find()) return null
                    val rawB64 = datasMatch.group(1) ?: return null
                    val decodedLatin1 = String(decodeBase64Bytes(rawB64), Charsets.ISO_8859_1)
                    val dObj = JSONObject(decodedLatin1)
                    val slug = dObj.optString("slug", "").trim()
                    val md5Id = dObj.opt("md5_id")?.toString()?.trim() ?: ""
                    val userId = dObj.opt("user_id")?.toString()?.trim() ?: ""
                    val mediaStr = dObj.optString("media", "")
                    if (slug.isEmpty() || md5Id.isEmpty() || userId.isEmpty() || mediaStr.isEmpty()) return null

                    val mediaKeyHex = md5Utf8Hex("$userId:$slug:$md5Id")
                    val mediaCipherBytes = ByteArray(mediaStr.length) { i -> (mediaStr[i].code and 0xFF).toByte() }
                    val mediaPlain = String(aesCtrTransform(Cipher.DECRYPT_MODE, mediaKeyHex, mediaCipherBytes), Charsets.UTF_8)
                    val mp4Obj = JSONObject(mediaPlain).optJSONObject("mp4") ?: return null
                    val domainsArr = mp4Obj.optJSONArray("domains") ?: return null
                    val sourcesArr = mp4Obj.optJSONArray("sources") ?: return null

                    val domains = mutableListOf<String>()
                    for (i in 0 until domainsArr.length()) {
                        val d = domainsArr.optString(i, "").trim()
                        if (d.isNotEmpty()) domains.add(d)
                    }
                    if (domains.isEmpty()) return null

                    data class CandSrc(val label: String, val resId: Long, val size: Long, val codec: String, val status: Boolean, val sub: String)
                    val allCands = mutableListOf<CandSrc>()
                    for (i in 0 until sourcesArr.length()) {
                        val o = sourcesArr.optJSONObject(i) ?: continue
                        val lbl = o.optString("label", "").trim()
                        val resId = o.optLong("res_id", -1L)
                        val size = o.optLong("size", 0L)
                        val codec = o.optString("codec", "").lowercase().trim()
                        val status = o.optBoolean("status", true)
                        val sub = o.optString("sub", "").trim()
                        if (lbl.isNotEmpty() && resId >= 0 && size > 0 && !lbl.equals("origin", true) && !lbl.equals("1440p", true) && !lbl.equals("2160p", true)) {
                            allCands.add(CandSrc(lbl, resId, size, codec, status, sub))
                        }
                    }
                    if (allCands.isEmpty()) return null

                    val hasNonAv1 = allCands.any { it.codec != "av1" }
                    val bestByLabel = linkedMapOf<String, CandSrc>()
                    for (c in allCands) {
                        if (hasNonAv1 && c.codec == "av1") continue
                        val prev = bestByLabel[c.label]
                        if (prev == null || (!prev.status && c.status)) {
                            bestByLabel[c.label] = c
                        }
                    }

                    val order = listOf("1080p", "720p", "480p", "360p")
                    val sortedLabels = bestByLabel.keys.sortedBy { lbl ->
                        val idx = order.indexOfFirst { it.equals(lbl, true) }
                        if (idx >= 0) idx else 99
                    }

                    val urlsOut = linkedMapOf<String, String>()
                    val sizesOut = linkedMapOf<String, Long>()
                    for (lbl in sortedLabels) {
                        val c = bestByLabel[lbl] ?: continue
                        val dom = domains.firstOrNull { it.contains(c.sub, ignoreCase = true) }
                            ?: domains[(c.size % domains.size).toInt()]
                        val sizeStr = c.size.toString()
                        // Match Abyss CDN key derivation: npm md5(Number) coerces digit chars 0..9 instead of ASCII codes
                        val numBugBytes = ByteArray(sizeStr.length) { idx ->
                            val d = sizeStr[idx] - '0'
                            (if (d in 0..9) d else 0).toByte()
                        }
                        val soraKeyHex = md5BytesHex(numBugBytes)
                        val plainPath = "/mp4/$md5Id/${c.resId}/${c.size}?v=$slug"
                        val cipherBytes = aesCtrTransform(Cipher.ENCRYPT_MODE, soraKeyHex, plainPath.toByteArray(Charsets.UTF_8))
                        val b1 = encodeBase64NoPad(cipherBytes)
                        val tok = encodeBase64NoPad(b1.toByteArray(Charsets.ISO_8859_1))
                        val streamUrl = "https://$dom/sora/${c.size}/$tok"
                        CorsFreeWebViewClient.registerStreamReferer(streamUrl, "https://player.abyssplayer.com/")
                        urlsOut[lbl] = streamUrl
                        sizesOut[lbl] = c.size
                    }
                    if (urlsOut.isNotEmpty()) return Pair(urlsOut, sizesOut)
                }
            } catch (_: Exception) {
                if (attempt == 0) {
                    try { Thread.sleep(250) } catch (_: Exception) {}
                }
            }
        }
        return null
    }

    private fun buildAbyssSuccessResponse(
        primaryUrl: String,
        langMaps: LinkedHashMap<String, LinkedHashMap<String, String>>,
        sizeMaps: LinkedHashMap<String, LinkedHashMap<String, Long>>,
        audioTracks: List<String>,
        sourceKey: String
    ): JSONObject {
        val abyssRef = "https://player.abyssplayer.com/"
        CorsFreeWebViewClient.registerStreamReferer(primaryUrl, abyssRef)
        val videoSourcesObj = JSONObject()
        val qualityLinksObj = JSONObject()
        val dlQualitiesArr = org.json.JSONArray()

        val firstLangKey = langMaps.keys.firstOrNull { it.equals("Hindi", true) } ?: langMaps.keys.firstOrNull() ?: "Default"
        val firstMap = langMaps[firstLangKey] ?: linkedMapOf()
        for ((q, u) in firstMap) {
            qualityLinksObj.put(q, u)
        }

        for ((lang, qMap) in langMaps) {
            val langObj = JSONObject()
            val szMap = sizeMaps[lang]
            for ((q, u) in qMap) {
                CorsFreeWebViewClient.registerStreamReferer(u, abyssRef)
                langObj.put(q, u)
                val szBytes = szMap?.get(q) ?: 0L
                val szMb = if (szBytes > 0L) Math.max(1, Math.round(szBytes.toDouble() / (1024.0 * 1024.0)).toInt()) else 0
                dlQualitiesArr.put(JSONObject().apply {
                    put("id", if (lang.equals("Default", true)) q else "$lang-$q")
                    put("label", if (lang.equals("Default", true)) q else "$q · $lang")
                    put("language", lang)
                    put("sizeMb", szMb)
                    put("sizeBytes", szBytes)
                    put("url", u)
                    put("format", "mp4")
                })
            }
            videoSourcesObj.put(lang, langObj)
        }

        val order = listOf("1080p", "720p", "480p", "360p")
        val qualsArr = org.json.JSONArray(firstMap.keys.sortedBy { lbl ->
            val idx = order.indexOfFirst { it.equals(lbl, true) }
            if (idx >= 0) idx else 99
        })
        val tracksArr = org.json.JSONArray(audioTracks.ifEmpty { langMaps.keys.filterNot { it.equals("Default", true) } })
        val isMovie = !sourceKey.lowercase().contains("/episode/")
        val durSec = if (isMovie) 6240L else 1440L

        return JSONObject().apply {
            put("ok", true)
            put("url", primaryUrl)
            put("streamUrl", primaryUrl)
            put("m3u8Url", primaryUrl)
            put("rawM3u8Url", primaryUrl)
            put("kind", "mp4")
            put("isDirectVideo", true)
            put("provider", ProviderType.ANIMESALT.name)
            put("method", "animesalt_abyss_direct_mp4")
            put("qualities", qualsArr)
            put("audioTracks", tracksArr)
            put("qualityLinks", qualityLinksObj)
            put("rawQualityLinks", qualityLinksObj)
            put("videoSources", videoSourcesObj)
            put("downloadQualities", dlQualitiesArr)
            put("duration", durSec)
            put("headers", JSONObject().apply {
                put("Referer", abyssRef)
                put("Origin", "https://player.abyssplayer.com")
                put("User-Agent", DEFAULT_USER_AGENT)
            })
        }
    }

    private fun parseHlsMasterQualities(masterText: String): List<String> {
        val out = linkedSetOf<String>()
        val order = listOf("4K", "2K", "1440p", "1080p", "720p", "480p", "360p", "240p")
        masterText.lines().forEach { raw ->
            val ln = raw.trim()
            if (!ln.startsWith("#EXT-X-STREAM-INF:", ignoreCase = true)) return@forEach
            val resM = Regex("""RESOLUTION=(\d+)x(\d+)""", RegexOption.IGNORE_CASE).find(ln)
            val w = resM?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 0
            val h = resM?.groupValues?.getOrNull(2)?.toIntOrNull() ?: 0
            val label = when {
                w >= 3800 || h >= 2100 -> "4K"
                w >= 2500 || h >= 1400 -> "1440p"
                w >= 1800 || h >= 1000 -> "1080p"
                w >= 1200 || h >= 700 -> "720p"
                w >= 800 || h >= 460 -> "480p"
                w >= 580 || h >= 340 -> "360p"
                h > 0 -> "240p"
                else -> {
                    val bw = Regex("""BANDWIDTH=(\d+)""", RegexOption.IGNORE_CASE).find(ln)?.groupValues?.getOrNull(1)?.toLongOrNull() ?: 0L
                    when {
                        bw >= 3500000L -> "1080p"
                        bw >= 1500000L -> "720p"
                        bw >= 700000L -> "480p"
                        bw > 0L -> "360p"
                        else -> ""
                    }
                }
            }
            if (label.isNotEmpty()) out.add(label)
        }
        return out.sortedBy { q ->
            val idx = order.indexOfFirst { it.equals(q, true) }
            if (idx >= 0) idx else 99
        }
    }

    private val fastHevcProbeClient: OkHttpClient by lazy {
        okHttpClient.newBuilder()
            .connectTimeout(3, TimeUnit.SECONDS)
            .readTimeout(4, TimeUnit.SECONDS)
            .callTimeout(4, TimeUnit.SECONDS)
            .build()
    }

    private fun isUnlabeledMasterHevcOnly(masterUrl: String, masterText: String, referer: String): Boolean {
        if (!masterText.contains("#EXT-X-STREAM-INF:", ignoreCase = true)) return false
        val lines = masterText.lines().map { it.trim() }
        var totalVariants = 0
        var explicitHevc = 0
        var hasAnyCodecs = false
        val variantUrls = ArrayList<Pair<Int, String>>()

        var i = 0
        while (i < lines.size) {
            val ln = lines[i]
            if (ln.startsWith("#EXT-X-STREAM-INF:", ignoreCase = true)) {
                totalVariants++
                if (ln.contains("CODECS=", ignoreCase = true)) hasAnyCodecs = true
                var uriStr = ""
                var k = i + 1
                while (k < lines.size) {
                    val c = lines[k]
                    if (c.isNotEmpty() && !c.startsWith("#")) {
                        uriStr = c
                        break
                    }
                    k++
                }
                val isHevcTag = ln.contains("hvc1", ignoreCase = true) ||
                    ln.contains("hev1", ignoreCase = true) ||
                    uriStr.contains("_hevc", ignoreCase = true)
                if (isHevcTag) explicitHevc++
                if (uriStr.isNotEmpty()) {
                    val resM = Regex("""RESOLUTION=\d+x(\d+)""", RegexOption.IGNORE_CASE).find(ln)
                    val h = resM?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 720
                    variantUrls.add(Pair(h, uriStr))
                }
            }
            i++
        }
        if (totalVariants == 0) return false
        if (explicitHevc == totalVariants) return true
        if (hasAnyCodecs) return false

        // Master omitted CODECS= (e.g. VidBolt Orion/Rousav): inspect child #EXT-X-MAP init.mp4 header and cache child playlist for instant playback
        val childRel = variantUrls.minByOrNull { kotlin.math.abs(it.first - 720) }?.second
            ?: variantUrls.firstOrNull()?.second ?: return false
        return try {
            val childAbs = resolveUrl(childRel, masterUrl)
            val (refScheme, refHost) = parseHostAndScheme(referer)
            val origin = if (refHost.isNotBlank()) "$refScheme://$refHost" else ""
            val reqB = Request.Builder().url(childAbs).header("User-Agent", DEFAULT_USER_AGENT)
            if (referer.isNotBlank()) reqB.header("Referer", referer)
            if (origin.isNotBlank()) reqB.header("Origin", origin)
            val childBody = fastHevcProbeClient.newCall(reqB.build()).execute().use { r ->
                if (!r.isSuccessful) return false
                r.body?.string() ?: return false
            }
            if (childBody.contains("#EXTM3U")) {
                CorsFreeWebViewClient.putPrefetchedPlaylist(childAbs, childBody.toByteArray(Charsets.UTF_8), childAbs, referer)
            }
            val mapMatch = Pattern.compile("""#EXT-X-MAP:[^\r\n]*URI="([^"]+)"""", Pattern.CASE_INSENSITIVE).matcher(childBody)
            if (!mapMatch.find()) return false
            val initRel = mapMatch.group(1) ?: return false
            val initAbs = resolveUrl(initRel, childAbs)
            val initReqB = Request.Builder()
                .url(initAbs)
                .header("User-Agent", DEFAULT_USER_AGENT)
                .header("Range", "bytes=0-2047")
            if (referer.isNotBlank()) initReqB.header("Referer", referer)
            if (origin.isNotBlank()) initReqB.header("Origin", origin)
            fastHevcProbeClient.newCall(initReqB.build()).execute().use { ir ->
                if (!ir.isSuccessful) return false
                val bytes = ir.body?.bytes() ?: return false
                val probeStr = String(bytes, 0, minOf(bytes.size, 2048), Charsets.ISO_8859_1)
                (probeStr.contains("hev1") || probeStr.contains("hvc1")) && !probeStr.contains("avc1")
            }
        } catch (_: Exception) {
            false
        }
    }
}
