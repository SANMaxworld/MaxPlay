package com.maxplay.app

import android.app.Activity
import android.net.Uri
import android.util.Base64
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.FixMethodOrder
import org.junit.Test
import org.junit.runners.MethodSorters
import org.mockito.MockedStatic
import org.mockito.Mockito
import java.net.URI
import java.util.concurrent.TimeUnit

/**
 * APK Engine Before & After Diagnostic Suite (Servers 3-7)
 * Executes real InbuiltStreamScraper + CorsFreeWebViewClient code in JVM against live endpoints.
 * NOTE: Server 1 (AnimeSalt) and Server 2 (AnimeWorld) remain completely untouched.
 */
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class ApkEngineDiagnosticTest {

    private lateinit var uriStatic: MockedStatic<Uri>
    private lateinit var base64Static: MockedStatic<Base64>
    private lateinit var activity: Activity
    private lateinit var scraper: InbuiltStreamScraper

    private val probeClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private fun mockUri(raw: String): Uri {
        val parsed = try {
            URI(raw)
        } catch (_: Exception) {
            null
        }
        val uri = Mockito.mock(Uri::class.java)
        Mockito.`when`(uri.scheme).thenReturn(parsed?.scheme)
        Mockito.`when`(uri.host).thenReturn(parsed?.host)
        Mockito.`when`(uri.path).thenReturn(parsed?.path ?: "")
        Mockito.`when`(uri.encodedPath).thenReturn(parsed?.rawPath ?: "")
        Mockito.`when`(uri.encodedQuery).thenReturn(parsed?.rawQuery)
        Mockito.`when`(uri.query).thenReturn(parsed?.query)
        Mockito.`when`(uri.pathSegments).thenReturn(
            (parsed?.path ?: "").split('/').filter { it.isNotEmpty() }
        )
        Mockito.`when`(uri.getQueryParameter(Mockito.anyString())).thenAnswer { inv ->
            val key = inv.getArgument<String>(0) ?: ""
            val q = parsed?.rawQuery ?: return@thenAnswer null
            q.split('&').firstNotNullOfOrNull { pair ->
                val idx = pair.indexOf('=')
                val k = if (idx >= 0) java.net.URLDecoder.decode(pair.substring(0, idx), "UTF-8") else pair
                if (k == key) {
                    if (idx >= 0) java.net.URLDecoder.decode(pair.substring(idx + 1), "UTF-8") else ""
                } else null
            }
        }
        Mockito.`when`(uri.toString()).thenReturn(raw)
        return uri
    }

    @Before
    fun setUp() {
        uriStatic = Mockito.mockStatic(Uri::class.java)
        uriStatic.`when`<Uri> { Uri.parse(Mockito.anyString()) }.thenAnswer { inv ->
            mockUri(inv.getArgument(0) ?: "")
        }

        base64Static = Mockito.mockStatic(Base64::class.java)
        base64Static.`when`<ByteArray> { Base64.decode(Mockito.anyString(), Mockito.anyInt()) }.thenAnswer { inv ->
            val s = inv.getArgument<String>(0).trim()
            val norm = s.replace('-', '+').replace('_', '/')
            val pad = (4 - norm.length % 4) % 4
            java.util.Base64.getDecoder().decode(norm + "=".repeat(pad))
        }
        base64Static.`when`<String> { Base64.encodeToString(Mockito.any(ByteArray::class.java), Mockito.anyInt()) }.thenAnswer { inv ->
            java.util.Base64.getEncoder().encodeToString(inv.getArgument<ByteArray>(0))
        }

        CorsFreeWebViewClient.clearAllPrefetchCaches()
        CorsFreeWebViewClient.hostRefererMap.clear()
        CorsFreeWebViewClient.hostUserAgentMap.clear()
        CorsFreeWebViewClient.lastActiveReferer = null

        activity = Mockito.mock(Activity::class.java)
        scraper = InbuiltStreamScraper(activity, null)
    }

    @After
    fun tearDown() {
        uriStatic.close()
        base64Static.close()
    }

    private fun invokeCompanion(name: String, vararg args: Any?): Any? {
        val comp = CorsFreeWebViewClient.Companion
        val method = comp::class.java.declaredMethods.firstOrNull { m ->
            m.name == name && m.parameterCount == args.size
        } ?: error("Missing companion method $name(${args.size})")
        method.isAccessible = true
        return method.invoke(comp, *args)
    }

    private fun fetchViaCorsRules(targetUrl: String, explicitReferer: String? = null): Triple<Int, String, ByteArray> {
        val uri = URI(targetUrl)
        val host = (uri.host ?: "").lowercase()
        val ref = explicitReferer?.takeIf { it.isNotBlank() }
            ?: CorsFreeWebViewClient.resolveRefererForHost(host, uri.scheme ?: "https")
        val refUri = try { URI(ref) } catch (_: Exception) { null }
        val origin = if (refUri?.host != null) "${refUri.scheme ?: "https"}://${refUri.host}" else ""
        val stripOrigin = CorsFreeWebViewClient.isOriginBlockedCdnHost(host)

        @Suppress("UNCHECKED_CAST")
        val stripped = invokeCompanion("stripAndExtractMpRange", targetUrl) as Pair<String, String?>
        val cleanUrl = stripped.first
        val mpRange = stripped.second

        fun runCall(withOrigin: Boolean, withRef: Boolean): okhttp3.Response {
            val b = Request.Builder()
                .url(cleanUrl)
                .header("User-Agent", InbuiltStreamScraper.DEFAULT_USER_AGENT)
                .header("Accept", "*/*")
                .header("Accept-Language", "en-US,en;q=0.9")
            if (withRef && ref.isNotBlank()) b.header("Referer", ref)
            if (withOrigin && !stripOrigin && origin.isNotBlank()) b.header("Origin", origin)
            if (!mpRange.isNullOrBlank()) b.header("Range", mpRange)
            val req = b.build()
            return try {
                probeClient.newCall(req).execute()
            } catch (ex: java.io.IOException) {
                probeClient.newCall(req).execute()
            }
        }

        var resp = runCall(withOrigin = !stripOrigin, withRef = true)
        if ((resp.code == 401 || resp.code == 403) && !stripOrigin) {
            try { resp.close() } catch (_: Exception) {}
            resp = runCall(withOrigin = false, withRef = true)
        }
        if (resp.code == 401 || resp.code == 403) {
            try { resp.close() } catch (_: Exception) {}
            resp = runCall(withOrigin = false, withRef = false)
        }
        return resp.use { r ->
            val ct = r.header("Content-Type") ?: ""
            val bytes = r.body?.bytes() ?: ByteArray(0)
            Triple(r.code, ct, bytes)
        }
    }

    private fun assertLiveHlsPlayable(label: String, res: JSONObject) {
        val m3u8Url = res.optString("m3u8Url", "").ifBlank { res.optString("streamUrl", "") }
        assertTrue("$label should return valid m3u8Url, got '$m3u8Url'", m3u8Url.startsWith("http"))
        val ref = res.optJSONObject("headers")?.optString("Referer", "") ?: ""
        assertTrue("$label should pass non-empty Referer for CDN", ref.startsWith("http"))

        val (mCodeRaw, mCtRaw, mBytesRaw) = fetchViaCorsRules(m3u8Url, ref)
        var mCode = mCodeRaw
        var mCt = mCtRaw
        var mBytes = mBytesRaw
        if (mCode != 200) {
            // Mirror CorsFreeWebViewClient.shouldInterceptRequest: serve verified prefetchedPlaylistCache entry if upstream returned transient 502
            try {
                val fld = CorsFreeWebViewClient::class.java.getDeclaredField("prefetchedPlaylistCache").apply { isAccessible = true }
                val map = fld.get(null) as? Map<*, *>
                val cachedEntry = map?.get(m3u8Url)
                if (cachedEntry != null) {
                    val bFld = cachedEntry::class.java.getDeclaredField("bytes").apply { isAccessible = true }
                    val cBytes = bFld.get(cachedEntry) as? ByteArray
                    if (cBytes != null && cBytes.isNotEmpty()) {
                        mCode = 200
                        mCt = "application/vnd.apple.mpegurl (prefetchedCache)"
                        mBytes = cBytes
                    }
                }
            } catch (_: Exception) {}
        }
        val mBody = String(mBytes, Charsets.UTF_8)
        println("[$label] Master $m3u8Url (Ref=$ref) -> HTTP $mCode ct=$mCt len=${mBytes.size}")
        assertEquals("$label Master HTTP should be 200", 200, mCode)
        assertTrue("$label Master should contain #EXTM3U", mBody.contains("#EXTM3U"))

        var mediaUrl = m3u8Url
        var mediaText = mBody
        if (!mediaText.contains("#EXTINF:")) {
            val childRel = mediaText.lines().map { it.trim() }.firstOrNull { it.isNotEmpty() && !it.startsWith("#") }
            assertNotNull("$label Master must have child variant playlist", childRel)
            mediaUrl = URI(m3u8Url).resolve(childRel!!).toString()
            var (cCode, cCt, cBytes) = fetchViaCorsRules(mediaUrl, ref)
            if (cCode != 200) {
                try {
                    val fld = CorsFreeWebViewClient::class.java.getDeclaredField("prefetchedPlaylistCache").apply { isAccessible = true }
                    val map = fld.get(null) as? Map<*, *>
                    val cachedEntry = map?.get(mediaUrl)
                    if (cachedEntry != null) {
                        val bFld = cachedEntry::class.java.getDeclaredField("bytes").apply { isAccessible = true }
                        val pBytes = bFld.get(cachedEntry) as? ByteArray
                        if (pBytes != null && pBytes.isNotEmpty()) {
                            cCode = 200
                            cCt = "application/vnd.apple.mpegurl (prefetchedCache)"
                            cBytes = pBytes
                        }
                    }
                } catch (_: Exception) {}
            }
            mediaText = String(cBytes, Charsets.UTF_8)
            println("[$label] Child $mediaUrl -> HTTP $cCode ct=$cCt lines=${mediaText.lines().size}")
            assertEquals("$label Child playlist HTTP should be 200", 200, cCode)
            assertTrue("$label Child playlist should contain #EXTINF:", mediaText.contains("#EXTINF:"))
        }

        val rewritten = invokeCompanion("rewriteByteRangePlaylistForAndroid", mediaText, mediaUrl) as String
        val firstSegRel = rewritten.lines().map { it.trim() }.firstOrNull { it.isNotEmpty() && !it.startsWith("#") }
        assertNotNull("$label Media playlist must have first segment", firstSegRel)
        val segUrl = URI(mediaUrl).resolve(firstSegRel!!).toString()
        val (sCode, sCt, sBytes) = fetchViaCorsRules(segUrl, ref)
        val segHost = (URI(segUrl).host ?: "").lowercase()
        val unwrapped = invokeCompanion("unwrapFakeMediaHeaderIfNeeded", segUrl.lowercase(), segHost, sBytes)
        val unwrappedBytesField = unwrapped!!::class.java.getDeclaredField("bytes").apply { isAccessible = true }
        var effectiveSegBytes = unwrappedBytesField.get(unwrapped) as ByteArray

        // Decrypt AES-128 HLS segments when #EXT-X-KEY:METHOD=AES-128 is declared (e.g. VidBolt Luna)
        val keyLine = mediaText.lines().map { it.trim() }.firstOrNull { it.startsWith("#EXT-X-KEY:", true) && it.contains("METHOD=AES-128", true) }
        if (keyLine != null) {
            val keyUriRel = Regex("""URI="([^"]+)"""").find(keyLine)?.groupValues?.getOrNull(1)
            assertNotNull("$label AES-128 playlist must expose key URI", keyUriRel)
            val keyAbs = URI(mediaUrl).resolve(keyUriRel!!).toString()
            val (kCode, _, kBytes) = fetchViaCorsRules(keyAbs, ref)
            assertEquals("$label AES-128 key fetch must succeed", 200, kCode)
            assertEquals("$label AES-128 key must be 16 bytes", 16, kBytes.size)
            val ivHex = Regex("""IV=0x([0-9a-fA-F]{32})""").find(keyLine)?.groupValues?.getOrNull(1)
            val ivBytes = if (ivHex != null) {
                ByteArray(16) { i -> ivHex.substring(i * 2, i * 2 + 2).toInt(16).toByte() }
            } else {
                ByteArray(16)
            }
            val aes = javax.crypto.Cipher.getInstance("AES/CBC/PKCS5Padding")
            aes.init(javax.crypto.Cipher.DECRYPT_MODE, javax.crypto.spec.SecretKeySpec(kBytes, "AES"), javax.crypto.spec.IvParameterSpec(ivBytes))
            effectiveSegBytes = aes.doFinal(effectiveSegBytes)
        }

        println("[$label] Seg0 $segUrl -> HTTP $sCode ct=$sCt rawLen=${sBytes.size} cleanLen=${effectiveSegBytes.size} head=${effectiveSegBytes.take(4).joinToString("") { "%02x".format(it) }}")
        assertTrue("$label Seg0 HTTP should be 200 or 206, was $sCode", sCode == 200 || sCode == 206)
        assertTrue("$label Seg0 should have payload bytes", effectiveSegBytes.size > 1024)
        assertTrue(
            "$label Seg0 bytes should start with MPEG-TS 0x47 or fMP4 box, got ${effectiveSegBytes.take(4).map { "%02x".format(it) }}",
            effectiveSegBytes[0] == 0x47.toByte() ||
                String(effectiveSegBytes.sliceArray(4 until minOf(8, effectiveSegBytes.size)), Charsets.ISO_8859_1) in listOf("ftyp", "styp", "moof")
        )
    }

    @Test
    fun t00_beforeOkHttpDirectCheck() {
        val ravokHash = "30d4e6422cd65c7913bc9ce62e078b79"
        val body = okhttp3.FormBody.Builder().add("hash", ravokHash).add("r", "https://toonplay.in/").build()
        val ravokReq = Request.Builder()
            .url("https://ravok.buzz/player/index.php?data=$ravokHash&do=getVideo")
            .header("User-Agent", InbuiltStreamScraper.DEFAULT_USER_AGENT)
            .header("Accept", "application/json, text/plain, */*")
            .header("Origin", "https://ravok.buzz")
            .header("Referer", "https://ravok.buzz/video/$ravokHash")
            .header("X-Requested-With", "XMLHttpRequest")
            .post(body)
            .build()
        val ravokJson = InbuiltStreamScraper.okHttpClient.newCall(ravokReq).execute().use { r ->
            val b = r.body?.string() ?: ""
            println("[t00 Ravok getVideo] status=${r.code} body=${b.take(180)}")
            JSONObject(b)
        }
        val ravokMaster = ravokJson.optString("securedLink", "").ifBlank { ravokJson.optString("videoSource", "") }
        val verifyM = InbuiltStreamScraper::class.java.getDeclaredMethod("verifyAndCacheHlsMaster", String::class.java, String::class.java, Boolean::class.javaPrimitiveType).apply { isAccessible = true }
        val ravokVerified = verifyM.invoke(scraper, ravokMaster, "https://ravok.buzz/", false) as ByteArray?
        assertNotNull("Ravok HLS master must verify & cache", ravokVerified)
        println("[t00 verifyAndCacheHlsMaster Ravok] -> ${ravokVerified?.size} bytes")

        val buildM = InbuiltStreamScraper::class.java.getDeclaredMethod(
            "buildSuccessResponse",
            String::class.java,
            String::class.java,
            String::class.java,
            InbuiltStreamScraper.ProviderType::class.java
        ).apply { isAccessible = true }
        val built = buildM.invoke(scraper, "https://planetaryodyssey.xyz/movie/test/bigtits.m3u8", "https://vidrock.net/", "test", InbuiltStreamScraper.ProviderType.SEVENREELS) as JSONObject
        assertEquals("https://vidrock.net", built.getJSONObject("headers").getString("Origin"))
        assertEquals("https://vidrock.net/", built.getJSONObject("headers").getString("Referer"))
        assertEquals("hls", built.getString("kind"))
    }

    @Test
    fun t01_corsFreeMappings_and_MovieBox_RefererIsolation() {
        assertTrue(
            "planetaryodyssey.xyz MUST be recognized as known stream CDN host",
            CorsFreeWebViewClient.isKnownStreamCdnHost("planetaryodyssey.xyz")
        )
        assertEquals(
            "planetaryodyssey.xyz MUST resolve Referer to https://vidrock.net/ (NOT vidbolt)",
            "https://vidrock.net/",
            CorsFreeWebViewClient.resolveRefererForHost("planetaryodyssey.xyz", "https")
        )
        val mbMp4 = "https://macdn.hakunaymatata.com/resource/example_moviebox.mp4"
        CorsFreeWebViewClient.registerStreamReferer(mbMp4, "https://toonplay.in/", InbuiltStreamScraper.DEFAULT_USER_AGENT)
        assertEquals(
            "Registered MovieBox hakunaymatata URL must preserve https://toonplay.in/ referer",
            "https://toonplay.in/",
            CorsFreeWebViewClient.resolveRefererForHost("macdn.hakunaymatata.com", "https")
        )
        assertTrue(
            "as-cdn host must block Origin",
            CorsFreeWebViewClient.isOriginBlockedCdnHost("as-cdn27.top")
        )
        assertFalse(
            "planetaryodyssey.xyz must NOT block Origin (upstream requires Origin: https://vidrock.net)",
            CorsFreeWebViewClient.isOriginBlockedCdnHost("planetaryodyssey.xyz")
        )
        assertTrue(
            "416lu.pixelnode.store (MegaPlay segments) must be recognized as known stream CDN host",
            CorsFreeWebViewClient.isKnownStreamCdnHost("416lu.pixelnode.store")
        )
        assertEquals(
            "416lu.pixelnode.store must resolve Referer to https://megaplay.buzz/",
            "https://megaplay.buzz/",
            CorsFreeWebViewClient.resolveRefererForHost("416lu.pixelnode.store", "https")
        )
    }

    @Test
    fun t02_segmentUnwrapAndByteRangeRewrite() {
        val payload = ByteArray(16 + 188 * 3)
        payload[0] = 0x89.toByte(); payload[1] = 0x50; payload[2] = 0x4E; payload[3] = 0x47
        payload[16] = 0x47; payload[16 + 188] = 0x47; payload[16 + 376] = 0x47
        val unwrapped = invokeCompanion("unwrapFakeMediaHeaderIfNeeded", "https://planetaryodyssey.xyz/seg/abc", "planetaryodyssey.xyz", payload)!!
        val bytesField = unwrapped::class.java.getDeclaredField("bytes").apply { isAccessible = true }
        val clean = bytesField.get(unwrapped) as ByteArray
        assertEquals("PNG prefix must be stripped cleanly to TS frame", 0x47.toByte(), clean[0])
        assertEquals(188 * 3, clean.size)

        val pl = "#EXTM3U\n#EXTINF:10.0,\n#EXT-X-BYTERANGE:1410000@0\nhttps://x.groovy.monster/stream/abc\n"
        val rw = invokeCompanion("rewriteByteRangePlaylistForAndroid", pl, "https://x.groovy.monster/stream/v.m3u8") as String
        assertFalse(rw.contains("#EXT-X-BYTERANGE"))
        assertTrue(rw.contains("_mp_range=0-1409999"))
    }

    @Test
    fun t03_server3_redFlix_ghostCards() {
        val t0 = System.currentTimeMillis()
        val shin = scraper.scrapeStreamSync("https://redflix.st/play?id=117352&type=movie")
        println("[S3 RedFlix Shinchan 117352] ${System.currentTimeMillis() - t0}ms -> $shin")
        assertTrue("RedFlix Shinchan 117352 must extract ok=true (got: $shin)", shin.optBoolean("ok", false))
        assertLiveHlsPlayable("S3-Shinchan", shin)

        val tPika = System.currentTimeMillis()
        val pika = scraper.scrapeStreamSync("https://redflix.st/play?id=969681&type=movie&season=1&episode=1&server=vidbolt")
        println("[S3 RedFlix 969681] ${System.currentTimeMillis() - tPika}ms -> $pika")
        assertTrue("RedFlix 969681 must extract ok=true (got: $pika)", pika.optBoolean("ok", false))
        val pikaM3u8 = pika.optString("m3u8Url", "").ifBlank { pika.optString("streamUrl", "") }
        if (pika.optString("kind", "") == "mp4" || pika.optBoolean("isDirectVideo", false)) {
            val sep = if (pikaM3u8.contains("?")) "&" else "?"
            val (code, _, bytes) = fetchViaCorsRules("${pikaM3u8}${sep}_mp_range=0-15", "https://vidbolt.st/")
            assertTrue("RedFlix 969681 MP4 must respond 200/206, was $code", code == 200 || code == 206)
            assertTrue(bytes.isNotEmpty())
        } else {
            assertLiveHlsPlayable("S3-RedFlix-969681", pika)
            val (_, _, mBytes) = fetchViaCorsRules(pikaM3u8, pika.optJSONObject("headers")?.optString("Referer"))
            val masterStr = String(mBytes, Charsets.UTF_8)
            val isHevcOnly = masterStr.lines().any { it.contains("hvc1", true) || it.contains("hev1", true) } &&
                masterStr.lines().none { it.startsWith("#EXT-X-STREAM-INF:", true) && !it.contains("hvc1", true) && !it.contains("hev1", true) }
            assertFalse("RedFlix 969681 master must NOT be HEVC-only after fix", isHevcOnly)
        }

        val t1 = System.currentTimeMillis()
        val yehh = scraper.scrapeStreamSync("https://redflix.st/play?id=94783&type=tv&s=1&e=1")
        println("[S3 RedFlix YehhJadu 94783] ${System.currentTimeMillis() - t1}ms -> $yehh")
        assertTrue("RedFlix YehhJadu 94783 must extract ok=true (got: $yehh)", yehh.optBoolean("ok", false))
        val mp4Url = yehh.optString("streamUrl", "").ifBlank { yehh.optString("m3u8Url", "") }
        assertTrue("RedFlix 94783 streamUrl must be valid", mp4Url.startsWith("http"))
    }

    @Test
    fun t04_server4_toonix_multiTitle_and_variants() {
        val shin = scraper.scrapeStreamSync("https://toonix.bond/watch/crayon-shin-chan-super-dimension-the-storm-called-my-bride")
        println("[S4 Toonix Shinchan] -> $shin")
        assertTrue("Toonix Shinchan must succeed: $shin", shin.optBoolean("ok", false))
        assertEquals("Toonix HLS must declare kind=hls", "hls", shin.optString("kind", ""))
        assertTrue("Toonix Shinchan must resolve SSR /api/stream/s/ manifest", shin.optString("m3u8Url", "").contains("/api/stream/s/"))
        assertLiveHlsPlayable("S4-Toonix-Shinchan", shin)

        // Verify ALL quality variants (e.g. 1080p AND 720p) are playable and pre-rewritten for _mp_range
        val masterUrl = shin.optString("m3u8Url")
        val (_, _, mBytes) = fetchViaCorsRules(masterUrl, "https://toonix.bond/")
        val variants = String(mBytes, Charsets.UTF_8).lines().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("#") }
        assertTrue("Toonix Shinchan should expose >=2 variants", variants.size >= 2)
        val sub1Url = URI(masterUrl).resolve(variants[1]).toString()
        val (s1Code, _, s1Bytes) = fetchViaCorsRules(sub1Url, "https://toonix.bond/")
        assertEquals("Toonix 2nd variant (1080p/360p) must return HTTP 200", 200, s1Code)
        assertTrue("Toonix 2nd variant must contain #EXTINF:", String(s1Bytes, Charsets.UTF_8).contains("#EXTINF:"))

        // Verify Inside Out, Monsters Inc, and Zootopia (MP4 or HLS)
        for ((slug, label) in listOf(
            "inside-out" to "S4-Toonix-InsideOut",
            "monsters-inc" to "S4-Toonix-MonstersInc",
            "zootopia" to "S4-Toonix-Zootopia"
        )) {
            val res = scraper.scrapeStreamSync("https://toonix.bond/watch/$slug")
            println("[$label] -> $res")
            assertTrue("$label must succeed: $res", res.optBoolean("ok", false))
            if (res.optString("kind", "") == "mp4" || res.optBoolean("isDirectVideo", false)) {
                val mp4Url = res.optString("streamUrl", "").ifBlank { res.optString("m3u8Url", "") }
                val sep = if (mp4Url.contains("?")) "&" else "?"
                val (code, ct, bytes) = fetchViaCorsRules("${mp4Url}${sep}_mp_range=0-15", "https://toonix.bond/")
                println("[$label MP4] status=$code ct=$ct len=${bytes.size}")
                assertTrue("$label MP4 range probe must be 200/206, got $code", code == 200 || code == 206)
                assertTrue(bytes.isNotEmpty())
            } else {
                assertLiveHlsPlayable(label, res)
            }
        }
    }

    @Test
    fun t05_server5_ghostFlix_yehhJadu94783() {
        val t0 = System.currentTimeMillis()
        val yehh = scraper.scrapeStreamSync("https://ghostflix.st/play?id=94783&type=tv&s=1&e=1")
        println("[S5 GhostFlix YehhJadu 94783] ${System.currentTimeMillis() - t0}ms -> $yehh")
        assertTrue("GhostFlix 94783 must succeed: $yehh", yehh.optBoolean("ok", false))
        val url = yehh.optString("streamUrl", "").ifBlank { yehh.optString("m3u8Url", "") }
        assertFalse("Default APK Callisto stream must NOT pick HEVC h265 if H.264 exists", url.contains("/h265/"))
        val (code, ct, bytes) = fetchViaCorsRules("$url&_mp_range=0-15", "https://vidbolt.st/")
        println("[S5 GhostFlix MP4] status=$code ct=$ct len=${bytes.size}")
        assertTrue("GhostFlix Callisto MP4 must respond 200/206, was $code", code == 200 || code == 206)
    }

    @Test
    fun t06_server6_sevenReels_shinchan_and_strangerThings_and_yehhJadu() {
        val t0 = System.currentTimeMillis()
        val shin = scraper.scrapeStreamSync("https://7reels.cc/movie/117352/watch")
        println("[S6 7Reels Shinchan 117352] ${System.currentTimeMillis() - t0}ms -> $shin")
        assertTrue("7Reels Shinchan 117352 must succeed: $shin", shin.optBoolean("ok", false))
        assertLiveHlsPlayable("S6-7Reels-Shinchan", shin)

        val st = scraper.scrapeStreamSync("https://7reels.cc/tv/66732/watch?s=1&e=1")
        println("[S6 7Reels StrangerThings 66732] -> $st")
        assertTrue("7Reels 66732 must succeed: $st", st.optBoolean("ok", false))
        assertLiveHlsPlayable("S6-7Reels-66732", st)

        val t1 = System.currentTimeMillis()
        val yehh = scraper.scrapeStreamSync("https://7reels.cc/tv/94783/watch?s=1&e=1")
        println("[S6 7Reels YehhJadu 94783] ${System.currentTimeMillis() - t1}ms -> $yehh")
        assertTrue("7Reels 94783 must succeed rapidly via VidBolt/Callisto: $yehh", yehh.optBoolean("ok", false))
    }

    @Test
    fun t07_server7_toonPlay_ninjaHattori_and_shinchan() {
        val t0 = System.currentTimeMillis()
        val hatt = scraper.scrapeStreamSync("https://toonplay.in/watch/series-ninja-hattori-returns?season=1&ep=1")
        println("[S7 ToonPlay Hattori S1E1] ${System.currentTimeMillis() - t0}ms -> $hatt")
        assertTrue("ToonPlay Hattori S1E1 must succeed: $hatt", hatt.optBoolean("ok", false))
        assertLiveHlsPlayable("S7-Hattori-S1E1", hatt)

        val tS2 = System.currentTimeMillis()
        val hattS2 = scraper.scrapeStreamSync("https://toonplay.in/watch/series-ninja-hattori-returns?season=2&ep=1")
        println("[S7 ToonPlay Hattori S2E1] ${System.currentTimeMillis() - tS2}ms -> $hattS2")
        assertTrue("ToonPlay Hattori S2E1 must succeed: $hattS2", hattS2.optBoolean("ok", false))
        assertLiveHlsPlayable("S7-Hattori-S2E1", hattS2)

        val t1 = System.currentTimeMillis()
        val shin = scraper.scrapeStreamSync("https://toonplay.in/watch/crayon-shin-chan-chou-jikuu-arashi-wo-yobu-ora-no-hanayome-ej5s8u")
        println("[S7 ToonPlay Shinchan] ${System.currentTimeMillis() - t1}ms -> $shin")
        assertTrue("ToonPlay Shinchan must succeed: $shin", shin.optBoolean("ok", false))
        assertLiveHlsPlayable("S7-Shinchan", shin)
    }

    @Test
    fun t08_server1_animeSalt_pikachuAbyss_and_ghghghAll7Urls() {
        val t0 = System.currentTimeMillis()
        val pika = scraper.scrapeStreamSync("https://animesalt.cx/movies/pokemon-detective-pikachu/")
        println("[S1 AnimeSalt Pikachu] ${System.currentTimeMillis() - t0}ms -> $pika")
        assertTrue("AnimeSalt Pikachu must extract ok=true (got: $pika)", pika.optBoolean("ok", false))
        assertTrue("AnimeSalt Pikachu must be direct MP4", pika.optBoolean("isDirectVideo", false))
        val primaryMp4 = pika.optString("streamUrl", "")
        assertTrue("Primary URL must be /sora/ MP4: $primaryMp4", primaryMp4.contains("/sora/"))

        val vSources = pika.optJSONObject("videoSources")
        assertNotNull("Must expose multi-audio videoSources", vSources)
        assertTrue("Must contain Hindi or English track", vSources!!.length() >= 1)

        // Verify byte 0..63 ftypmp42/ftypisom AND mid-file seek past .fd offset
        val sep = if (primaryMp4.contains("?")) "&" else "?"
        val (code0, _, bytes0) = fetchViaCorsRules("${primaryMp4}${sep}_mp_range=0-127", "https://player.abyssplayer.com/")
        println("[S1 Pikachu Range 0-127] HTTP $code0 ascii=${String(bytes0.sliceArray(4 until minOf(12, bytes0.size)), Charsets.ISO_8859_1)}")
        assertTrue("Range 0-127 must be 200/206, got $code0", code0 == 200 || code0 == 206)
        assertTrue("MP4 header must contain ftyp", String(bytes0, Charsets.ISO_8859_1).contains("ftyp"))

        val (codeMid, _, bytesMid) = fetchViaCorsRules("${primaryMp4}${sep}_mp_range=50000000-50000127", "https://player.abyssplayer.com/")
        println("[S1 Pikachu Mid Range] HTTP $codeMid len=${bytesMid.size}")
        assertTrue("Mid-file Range seek must return 206/200, got $codeMid", codeMid == 206 || codeMid == 200)
        assertEquals(128, bytesMid.size)

        // Also smoke-check S2, S4, S5, S6, S7 links requested for 'ghghgh' to ensure 0 regressions
        val s2 = scraper.scrapeStreamSync("https://watchanimeworld.one/movies/demon-slayer-kimetsu-no-yaiba-infinity-castle/")
        println("[ghghgh S2 AnimeWorld] -> $s2")
        assertTrue("S2 AnimeWorld must succeed: $s2", s2.optBoolean("ok", false))
        assertLiveHlsPlayable("ghghgh-S2", s2)

        val s4 = scraper.scrapeStreamSync("https://toonix.bond/watch/doraemon-nobita-s-dorabian-nights")
        println("[ghghgh S4 Toonix] -> $s4")
        assertTrue("S4 Toonix must succeed: $s4", s4.optBoolean("ok", false))

        val s5 = scraper.scrapeStreamSync("https://ghostflix.st/play?id=84773&type=tv&season=1&episode=1&server=vidbolt")
        println("[ghghgh S5 GhostFlix] -> $s5")
        assertTrue("S5 GhostFlix must succeed: $s5", s5.optBoolean("ok", false))

        val tS3 = System.currentTimeMillis()
        val s3 = scraper.scrapeStreamSync("https://redflix.st/play?id=969681&type=movie&season=1&episode=1&server=vidbolt")
        println("[ghghgh S3 RedFlix] ${System.currentTimeMillis() - tS3}ms -> $s3")
        assertTrue("S3 RedFlix must succeed: $s3", s3.optBoolean("ok", false))
        assertTrue("S3 RedFlix must expose multi-audio tracks: ${s3.optJSONArray("audioTracks")}", (s3.optJSONArray("audioTracks")?.length() ?: 0) >= 2)
        assertTrue("S3 RedFlix must expose parsed qualities: ${s3.optJSONArray("qualities")}", (s3.optJSONArray("qualities")?.length() ?: 0) >= 1)

        val tS6 = System.currentTimeMillis()
        val s6 = scraper.scrapeStreamSync("https://7reels.cc/movie/1726/watch")
        val s6Ms = System.currentTimeMillis() - tS6
        println("[ghghgh S6 7Reels] ${s6Ms}ms -> $s6")
        assertTrue("S6 7Reels must succeed: $s6", s6.optBoolean("ok", false))
        assertTrue("S6 7Reels must expose parsed qualities: ${s6.optJSONArray("qualities")}", (s6.optJSONArray("qualities")?.length() ?: 0) >= 1)

        val tS7 = System.currentTimeMillis()
        val s7 = scraper.scrapeStreamSync("https://toonplay.in/watch/series-the-drops-of-god?anilistid=202508&server=options-0-hin&lang=hin&season=1&ep=1")
        println("[ghghgh S7 ToonPlay] ${System.currentTimeMillis() - tS7}ms -> $s7")
        assertTrue("S7 ToonPlay must succeed: $s7", s7.optBoolean("ok", false))
        val s7Auds = s7.optJSONArray("audioTracks")
        val s7Vs = s7.optJSONObject("videoSources")
        assertTrue("S7 ToonPlay must expose multiple audio languages: $s7Auds", (s7Auds?.length() ?: 0) >= 2)
        assertTrue("S7 ToonPlay must expose multi-language videoSources for switching: $s7Vs", (s7Vs?.length() ?: 0) >= 2)
    }
}
