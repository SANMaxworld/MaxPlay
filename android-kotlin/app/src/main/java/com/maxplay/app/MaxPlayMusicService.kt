package com.maxplay.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.ServiceCompat

/**
 * Dedicated Android Media Playback Foreground Service.
 * Keeps MaxPlay's WebView & audio pipeline forcefully alive in the background,
 * screen-off, and Doze mode with PARTIAL_WAKE_LOCK, WIFI_MODE_FULL_HIGH_PERF,
 * AudioFocus handling, headphone unplug detection, and lock-screen MediaStyle notification.
 */
class MaxPlayMusicService : Service() {

    companion object {
        const val NOTIFICATION_ID = 9105
        const val CHANNEL_ID = "maxplay_music_player"
        const val ACTION_UPDATE = "com.maxplay.app.ACTION_MUSIC_UPDATE"
        const val ACTION_STOP = "com.maxplay.app.ACTION_MUSIC_STOP"

        @Volatile
        var currentArtworkBitmap: Bitmap? = null

        fun startOrUpdate(
            context: Context,
            title: String,
            artist: String,
            album: String,
            isPlaying: Boolean,
            isFavorite: Boolean,
            repeatLabel: String,
            artworkBitmap: Bitmap?
        ) {
            if (artworkBitmap != null) {
                currentArtworkBitmap = artworkBitmap
            }
            val intent = Intent(context, MaxPlayMusicService::class.java).apply {
                action = ACTION_UPDATE
                putExtra("title", title)
                putExtra("artist", artist)
                putExtra("album", album)
                putExtra("isPlaying", isPlaying)
                putExtra("isFavorite", isFavorite)
                putExtra("repeatLabel", repeatLabel)
            }
            try {
                if (isPlaying && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Exception) {
                try {
                    context.startService(intent)
                } catch (_: Exception) {}
            }
        }

        fun stopServiceCleanly(context: Context) {
            try {
                val intent = Intent(context, MaxPlayMusicService::class.java).apply {
                    action = ACTION_STOP
                }
                context.stopService(intent)
            } catch (_: Exception) {}
            try {
                val nm = context.getSystemService(NOTIFICATION_SERVICE) as? NotificationManager
                nm?.cancel(NOTIFICATION_ID)
            } catch (_: Exception) {}
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var audioManager: AudioManager? = null
    private var focusRequest: AudioFocusRequest? = null
    private var pausedByAudioFocus = false
    private var noisyReceiverRegistered = false

    private val becomingNoisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                val ctrl = Intent("com.maxplay.app.MUSIC_CONTROL").apply {
                    setPackage(packageName)
                    putExtra("cmd", "pause")
                }
                try { sendBroadcast(ctrl) } catch (_: Exception) {}
            }
        }
    }

    private val audioFocusListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
        when (focusChange) {
            AudioManager.AUDIOFOCUS_LOSS -> {
                pausedByAudioFocus = false
                val ctrl = Intent("com.maxplay.app.MUSIC_CONTROL").apply {
                    setPackage(packageName)
                    putExtra("cmd", "pause")
                }
                try { sendBroadcast(ctrl) } catch (_: Exception) {}
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                pausedByAudioFocus = true
                val ctrl = Intent("com.maxplay.app.MUSIC_CONTROL").apply {
                    setPackage(packageName)
                    putExtra("cmd", "pause")
                }
                try { sendBroadcast(ctrl) } catch (_: Exception) {}
            }
            AudioManager.AUDIOFOCUS_GAIN -> {
                if (pausedByAudioFocus) {
                    pausedByAudioFocus = false
                    val ctrl = Intent("com.maxplay.app.MUSIC_CONTROL").apply {
                        setPackage(packageName)
                        putExtra("cmd", "play")
                    }
                    try { sendBroadcast(ctrl) } catch (_: Exception) {}
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        audioManager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        ensureChannel()
        if (!noisyReceiverRegistered) {
            try {
                val f = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
                if (Build.VERSION.SDK_INT >= 33) {
                    registerReceiver(becomingNoisyReceiver, f, Context.RECEIVER_NOT_EXPORTED)
                } else {
                    registerReceiver(becomingNoisyReceiver, f)
                }
                noisyReceiverRegistered = true
            } catch (_: Exception) {}
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            releaseLocksAndFocus()
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val title = intent?.getStringExtra("title") ?: "MaxPlay Music"
        val artist = intent?.getStringExtra("artist") ?: "Unknown artist"
        val album = intent?.getStringExtra("album") ?: "MaxPlay"
        val isPlaying = intent?.getBooleanExtra("isPlaying", false) ?: false
        val isFavorite = intent?.getBooleanExtra("isFavorite", false) ?: false
        val repeatLabel = intent?.getStringExtra("repeatLabel") ?: "Repeat All"

        if (isPlaying) {
            acquireLocksAndFocus()
        } else {
            releaseLocksOnly()
        }

        val notification = buildMusicNotification(
            title = title,
            artist = artist,
            album = album,
            isPlaying = isPlaying,
            isFavorite = isFavorite,
            repeatLabel = repeatLabel
        )

        if (isPlaying) {
            try {
                val fgType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                } else {
                    0
                }
                ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgType)
            } catch (_: Exception) {
                try { startForeground(NOTIFICATION_ID, notification) } catch (_: Exception) {}
            }
        } else {
            try {
                val nm = getSystemService(NOTIFICATION_SERVICE) as? NotificationManager
                nm?.notify(NOTIFICATION_ID, notification)
            } catch (_: Exception) {}
        }

        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // If music is active, keep service running; if stopped, tear down cleanly
        if (wakeLock?.isHeld != true) {
            stopSelf()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        releaseLocksAndFocus()
        if (noisyReceiverRegistered) {
            try { unregisterReceiver(becomingNoisyReceiver) } catch (_: Exception) {}
            noisyReceiverRegistered = false
        }
        super.onDestroy()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val nm = getSystemService(NOTIFICATION_SERVICE) as? NotificationManager ?: return
                if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                    val ch = NotificationChannel(
                        CHANNEL_ID,
                        "MaxPlay Music Player",
                        NotificationManager.IMPORTANCE_LOW
                    ).apply {
                        description = "Notification shade and lock-screen playback controls"
                        setShowBadge(false)
                        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    }
                    nm.createNotificationChannel(ch)
                }
            } catch (_: Exception) {}
        }
    }

    private fun acquireLocksAndFocus() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(POWER_SERVICE) as? PowerManager
                wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MaxPlay::MusicForegroundWakeLock")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire(6 * 60 * 60 * 1000L)
            }
        } catch (_: Exception) {}

        try {
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(WIFI_SERVICE) as? WifiManager
                @Suppress("DEPRECATION")
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm?.createWifiLock(mode, "MaxPlay::MusicWifiLock")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (wifiLock?.isHeld == false) {
                wifiLock?.acquire()
            }
        } catch (_: Exception) {}

        try {
            val am = audioManager ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (focusRequest == null) {
                    focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(
                            AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_MEDIA)
                                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                                .build()
                        )
                        .setAcceptsDelayedFocusGain(true)
                        .setOnAudioFocusChangeListener(audioFocusListener)
                        .build()
                }
                focusRequest?.let { am.requestAudioFocus(it) }
            } else {
                @Suppress("DEPRECATION")
                am.requestAudioFocus(audioFocusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
            }
        } catch (_: Exception) {}
    }

    private fun releaseLocksOnly() {
        try { if (wakeLock?.isHeld == true) wakeLock?.release() } catch (_: Exception) {}
        try { if (wifiLock?.isHeld == true) wifiLock?.release() } catch (_: Exception) {}
    }

    private fun releaseLocksAndFocus() {
        releaseLocksOnly()
        try {
            val am = audioManager ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                focusRequest?.let { am.abandonAudioFocusRequest(it) }
            } else {
                @Suppress("DEPRECATION")
                am.abandonAudioFocus(audioFocusListener)
            }
        } catch (_: Exception) {}
    }

    private fun buildMusicNotification(
        title: String,
        artist: String,
        album: String,
        isPlaying: Boolean,
        isFavorite: Boolean,
        repeatLabel: String
    ): Notification {
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }

        fun buildCmdPendingIntent(reqCode: Int, cmd: String): PendingIntent {
            val intent = Intent("com.maxplay.app.MUSIC_CONTROL").apply {
                setPackage(packageName)
                putExtra("cmd", cmd)
            }
            return PendingIntent.getBroadcast(this, reqCode, intent, flags)
        }

        val openIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val contentPi = PendingIntent.getActivity(this, 9200, openIntent, flags)

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        val art = currentArtworkBitmap ?: try {
            BitmapFactory.decodeResource(resources, R.mipmap.ic_launcher)
        } catch (_: Exception) { null }

        builder.setSmallIcon(R.drawable.ic_stat_maxplay)
            .setContentTitle(title.ifBlank { "MaxPlay Music" })
            .setContentText(artist.ifBlank { "Unknown artist" })
            .setSubText(album.ifBlank { "MaxPlay" })
            .setContentIntent(contentPi)
            .setOngoing(isPlaying)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)

        if (art != null) {
            builder.setLargeIcon(art)
        }

        val favIconRes = if (isFavorite) R.drawable.ic_music_heart_filled else R.drawable.ic_music_heart
        val repeatAction = Notification.Action.Builder(
            R.drawable.ic_music_repeat,
            repeatLabel,
            buildCmdPendingIntent(9200, "repeat_cycle")
        ).build()
        val prevAction = Notification.Action.Builder(
            android.R.drawable.ic_media_previous,
            "Previous",
            buildCmdPendingIntent(9201, "prev")
        ).build()
        val playPauseAction = Notification.Action.Builder(
            if (isPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
            if (isPlaying) "Pause" else "Play",
            buildCmdPendingIntent(9202, "toggle")
        ).build()
        val nextAction = Notification.Action.Builder(
            android.R.drawable.ic_media_next,
            "Next",
            buildCmdPendingIntent(9203, "next")
        ).build()
        val favAction = Notification.Action.Builder(
            favIconRes,
            if (isFavorite) "Favourited" else "Favourite",
            buildCmdPendingIntent(9204, "fav_toggle")
        ).build()

        builder.addAction(repeatAction)
        builder.addAction(prevAction)
        builder.addAction(playPauseAction)
        builder.addAction(nextAction)
        builder.addAction(favAction)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            val mediaStyle = Notification.MediaStyle()
                .setShowActionsInCompactView(1, 2, 3)
            MainActivity.activeMusicSessionToken?.let { token ->
                mediaStyle.setMediaSession(token)
            }
            builder.style = mediaStyle
        }

        return builder.build()
    }
}
