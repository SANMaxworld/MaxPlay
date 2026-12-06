import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import Hls from 'hls.js';
import { 
  Loader2, 
  AlertTriangle, 
  Play, 
  SkipForward, 
  FastForward,
  Sun,
  SunMedium,
  Volume2,
  Volume1,
  VolumeX,
  Zap,
  ArrowLeft,
  Flag,
  CheckCircle2
} from 'lucide-react';
import { PlayerControls } from './PlayerControls';
import { GestureHandler } from './GestureHandler';
import { SpeedDrawer } from './SpeedDrawer';
import { QualityDrawer } from './QualityDrawer';
import { AudioLangDrawer } from './AudioLangDrawer';
import { SpeedCapsuleHUD } from './SpeedCapsuleHUD';
import { CreativeBufferingLoader } from './CreativeBufferingLoader';
import { adManager } from '../../services/adService';
import { useAuth } from '../../context/AuthContext';
import { submitPlaybackIssueReport } from '../../services/feedbackStore';
import { SmartStreamService } from '../../services/smartStreamService';
import { NativeBridgeService } from '../../services/nativeBridgeService';
import { ClientHlsDownloader } from '../../services/clientHlsDownloader';
import { isDirectProgressiveStreamUrl } from '../../utils/streamHelpers';

const isQualityLabelKey = (val?: string): boolean => {
  if (!val || typeof val !== 'string') return false;
  return /^(\d{3,4}p|4k|2k|8k|hd|fhd|uhd|sd|auto)$/i.test(val.trim());
};

const findMatchingHlsLevelIndex = (levels: any[], qualStr?: string): number => {
  if (!levels || levels.length === 0 || !qualStr || qualStr.toLowerCase() === 'auto') return -1;
  const cleanQ = qualStr.toLowerCase().trim();
  const targetHeight = parseInt(cleanQ.replace(/\D/g, ''), 10);

  // 1. Exact classified label match (handles cinematic widescreen 1920x800 = 1080p, 1280x534 = 720p, 854x356 = 480p, 640x268 = 360p)
  const classifiedIdx = levels.findIndex((lvl: any) => {
    const label = ClientHlsDownloader.classifyResolutionLabel(
      lvl.width || 0,
      lvl.height || 0,
      lvl.bitrate || 0
    ).toLowerCase();
    return label === cleanQ;
  });
  if (classifiedIdx !== -1) return classifiedIdx;

  // 2. Exact height match
  if (!isNaN(targetHeight) && targetHeight > 0) {
    const exactHeightIdx = levels.findIndex((lvl: any) => lvl.height === targetHeight);
    if (exactHeightIdx !== -1) return exactHeightIdx;

    // 3. Closest nominal height match
    let bestIdx = 0;
    let bestDiff = Infinity;
    levels.forEach((lvl: any, idx: number) => {
      const label = ClientHlsDownloader.classifyResolutionLabel(
        lvl.width || 0,
        lvl.height || 0,
        lvl.bitrate || 0
      );
      const nomH = parseInt(label.replace(/\D/g, ''), 10) || lvl.height || 720;
      const diff = Math.abs(nomH - targetHeight);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }
  return -1;
};

// Comprehensive ISO 639 & friendly language label mapper
export const formatLanguageLabel = (name?: string, lang?: string, index?: number): string => {
  const code = (lang || '').toLowerCase().trim();
  const rawName = (name || '').trim();

  const ISO_MAP: Record<string, string> = {
    hin: 'Hindi',
    hi: 'Hindi',
    eng: 'English',
    en: 'English',
    jpn: 'Japanese',
    ja: 'Japanese',
    tam: 'Tamil',
    ta: 'Tamil',
    tel: 'Telugu',
    te: 'Telugu',
    mal: 'Malayalam',
    ml: 'Malayalam',
    kan: 'Kannada',
    kn: 'Kannada',
    kor: 'Korean',
    ko: 'Korean',
    spa: 'Spanish',
    es: 'Spanish',
    fra: 'French',
    fr: 'French',
    deu: 'German',
    de: 'German',
    ita: 'Italian',
    it: 'Italian',
    rus: 'Russian',
    ru: 'Russian',
    por: 'Portuguese',
    pt: 'Portuguese',
    ara: 'Arabic',
    ar: 'Arabic',
    zho: 'Chinese',
    zh: 'Chinese',
  };

  if (ISO_MAP[code]) return ISO_MAP[code];

  if (rawName) {
    const lower = rawName.toLowerCase();
    for (const [key, val] of Object.entries(ISO_MAP)) {
      if (lower === key || lower.includes(val.toLowerCase()) || lower.includes(key)) {
        return val;
      }
    }
    return rawName;
  }

  return code.toUpperCase() || `Audio Track ${(index ?? 0) + 1}`;
};

interface InlinePlayerProps {
  contentId?: string;
  videoUrl?: string;
  qualityLinks?: Record<string, string>;
  videoSources?: Record<string, any>;
  availableLanguages?: string[];
  chunks?: any[];
  posterUrl?: string;
  title?: string;
  streamKey?: string;
  initialTime?: number;
  autoPlay?: boolean;
  activeLanguage?: string;
  activeQuality?: string;
  onLanguageChange?: (lang: string) => void;
  onQualityChange?: (qual: string) => void;
  onProgress?: (time: number, isFinished?: boolean, totalDuration?: number) => void;
  onPause?: (time: number, totalDuration?: number) => void;
  onDuration?: (duration: number) => void;
  onComplete?: () => void;
  onNext?: () => void;
  onBack?: () => void;
  timeOffset?: number;
  globalDuration?: number;
  onGlobalSeek?: (targetTime: number) => void;
  skipMarkers?: any;
  isSmartHls?: boolean;
  selectedServer?: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7';
  crossServerQualities?: string[];
  onDiscoveredAudioTracks?: (tracks: string[]) => void;
  onDiscoveredQualities?: (qualities: string[]) => void;
  onRequestCrossServerLanguageSwitch?: (lang: string) => void;
  userInitiatedPlayTrigger?: number;
  onPlaybackErrorFallback?: (failedServer: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7', reason: string) => void;
}

export const InlinePlayer: React.FC<InlinePlayerProps> = ({
  contentId,
  videoUrl,
  qualityLinks,
  videoSources,
  availableLanguages: propAvailableLanguages,
  posterUrl,
  title,
  streamKey,
  initialTime = 0,
  autoPlay = false,
  activeLanguage,
  activeQuality = 'auto',
  onLanguageChange,
  onQualityChange,
  onProgress,
  onPause,
  onDuration,
  onComplete,
  onNext,
  onBack,
  timeOffset = 0,
  globalDuration,
  onGlobalSeek,
  skipMarkers,
  isSmartHls,
  selectedServer = 'server1',
  crossServerQualities = [],
  onDiscoveredAudioTracks,
  onDiscoveredQualities,
  onRequestCrossServerLanguageSwitch,
  userInitiatedPlayTrigger,
  onPlaybackErrorFallback,
}) => {
  const { user } = useAuth();
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const dashRef = useRef<any>(null);
  const prevStreamKeyRef = useRef<string | undefined>(streamKey);
  const prevServerRef = useRef<'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7'>(selectedServer);
  const userPausedRef = useRef<boolean>(false);
  const hasTriggeredInitialAutoPlayRef = useRef<boolean>(false);

  const waitingWatchdogTimerRef = useRef<NodeJS.Timeout | null>(null);
  const errCode4RetryCountRef = useRef<number>(0);
  const lastUserSeekTimeRef = useRef<number | null>(null);
  const lastUserSeekTimestampRef = useRef<number>(0);

  // Robust auto-play executor with unmuted -> muted fallback to bypass browser autoplay restrictions
  const executeAutoPlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || userPausedRef.current) return;
    setHasStarted(true);
    setIsPlaying(true);
    const p = video.play();
    if (p !== undefined) {
      p.catch((err) => {
        if (err?.name === 'NotAllowedError') {
          console.warn('[InlinePlayer] Autoplay restricted by browser; playing muted with tap-to-unmute listener...');
          video.muted = true;
          video.play().then(() => {
            setIsPlaying(true);
            setHasStarted(true);
            const restoreAudio = () => {
              if (videoRef.current) {
                videoRef.current.muted = false;
              }
              window.removeEventListener('pointerdown', restoreAudio);
              window.removeEventListener('keydown', restoreAudio);
            };
            window.addEventListener('pointerdown', restoreAudio, { once: true });
            window.addEventListener('keydown', restoreAudio, { once: true });
          }).catch(() => {});
        } else if (err?.name !== 'AbortError') {
          console.warn('[InlinePlayer] Autoplay error:', err);
        }
      });
    }
  }, []);

  // Auto-play immediately whenever user explicitly taps an episode card, changes season, or switches server
  useEffect(() => {
    if (!userInitiatedPlayTrigger) return;
    userPausedRef.current = false;
    wasPlayingBeforeSwitchRef.current = true;
    hasTriggeredInitialAutoPlayRef.current = false;
    errCode4RetryCountRef.current = 0;
    setHasStarted(true);
    setIsPlaying(true);
    executeAutoPlay();
  }, [userInitiatedPlayTrigger, executeAutoPlay]);

  const prevAutoPlayServerRef = useRef(selectedServer);
  useEffect(() => {
    if (selectedServer !== prevAutoPlayServerRef.current) {
      prevAutoPlayServerRef.current = selectedServer;
      userPausedRef.current = false;
      wasPlayingBeforeSwitchRef.current = true;
      hasTriggeredInitialAutoPlayRef.current = false;
      errCode4RetryCountRef.current = 0;
      setHasStarted(true);
      setIsPlaying(true);
      executeAutoPlay();
    }
  }, [selectedServer, executeAutoPlay]);
  
  // Gesture and volume states (synced with real Android hardware inside APK)
  const [brightness, setBrightness] = useState<number>(() => {
    const nativeB = NativeBridgeService.getNativeBrightness();
    return nativeB !== null && nativeB > 0 ? nativeB : 100;
  });
  const [volume, setVolume] = useState<number>(() => {
    const nativeV = NativeBridgeService.getNativeVolume();
    return nativeV !== null && nativeV >= 0 ? nativeV : 100;
  });
  const [showBrightnessIndicator, setShowBrightnessIndicator] = useState(false);
  const [showVolumeIndicator, setShowVolumeIndicator] = useState(false);
  const indicatorTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [isFastForwarding, setIsFastForwarding] = useState(false);
  const [capsuleSpeed, setCapsuleSpeed] = useState<number>(2.0);
  const [capsuleProgress, setCapsuleProgress] = useState<number>(66.66);
  const prevSpeedRef = useRef<number>(1);

  // Basic states: When autoPlay is enabled, default hasStarted and isPlaying to true so no blocking play banner ever renders!
  const [isPlaying, setIsPlaying] = useState<boolean>(() => Boolean(autoPlay));
  const [hasStarted, setHasStarted] = useState<boolean>(() => Boolean(autoPlay));
  const [isLoading, setIsLoading] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [isLocked, setIsLocked] = useState(false);
  const [currentTime, setCurrentTime] = useState(initialTime);
  const [duration, setDuration] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [videoStretchMode, setVideoStretchMode] = useState<'contain' | 'fill' | 'cover'>('contain');
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [reportStatus, setReportStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [manualRetrySeq, setManualRetrySeq] = useState<number>(0);
  const manualRetryingRef = useRef<boolean>(false);

  useEffect(() => {
    setReportStatus('idle');
  }, [playbackError, selectedServer]);

  const formatPlaybackErrorReason = useCallback((rawErr: any): string => {
    const msg = String(rawErr?.message || rawErr || '').trim();
    const lower = msg.toLowerCase();
    if (!msg) return 'Stream temporarily unavailable. Tap Retry to reload.';
    if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('aborted')) {
      return `Connection timed out while loading stream (${msg}). Tap Retry.`;
    }
    if (lower.includes('429')) {
      return 'Server is busy (HTTP 429 rate limit). Please wait a moment and tap Retry.';
    }
    if (lower.includes('403') || lower.includes('401') || lower.includes('expired')) {
      return `Stream session expired or rejected (${msg}). Tap Retry to refresh a fresh link.`;
    }
    if (lower.includes('404')) {
      return 'Stream link not found (HTTP 404). Try switching server or tap Retry.';
    }
    if (lower.includes('network') || lower.includes('failed to fetch') || lower.includes('load failed')) {
      return `Network error (${msg}). Check your internet connection and tap Retry.`;
    }
    return msg;
  }, []);

  // Advanced features states
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [currentLanguage, setCurrentLanguage] = useState<string>(activeLanguage || '');
  const [currentQuality, setCurrentQuality] = useState<string>(activeQuality || 'auto');

  // Smart Stream & Dynamic HLS states
  const [resolvedStreamUrl, setResolvedStreamUrl] = useState<string>('');
  const [isResolvingStream, setIsResolvingStream] = useState<boolean>(false);
  const [hlsQualities, setHlsQualities] = useState<string[]>([]);
  const [hlsAudioTracks, setHlsAudioTracks] = useState<{ id: number; name: string; lang: string }[]>([]);
  const extractorAudioTracksRef = useRef<string[]>([]);
  const [runtimeDirectQualityLinks, setRuntimeDirectQualityLinks] = useState<Record<string, string>>({});
  const [runtimeDirectVideoSources, setRuntimeDirectVideoSources] = useState<Record<string, Record<string, string>>>({});
  const [resolvedSubtitles, setResolvedSubtitles] = useState<Array<{ url: string; language?: string; label?: string; lang?: string }>>([]);
  const [actualQuality, setActualQuality] = useState<string>('');
  const isHlsStreamRef = useRef<boolean>(false);
  const streamRetryAttemptedRef = useRef<boolean>(false);
  const [networkRefreshSeq, setNetworkRefreshSeq] = useState<number>(0);
  const isNetworkSwitchRefreshRef = useRef<boolean>(false);
  const lastNetworkRecoveryTsRef = useRef<number>(0);
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const latestPlaybackStateRef = useRef({
    activeVideoUrl: '',
    resolvedStreamUrl: '',
    isIframe: false,
    isSmartHls: false,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
  });
  
  // Menu drawers state
  const [activeMenu, setActiveMenu] = useState<'language' | 'quality' | 'speed' | null>(null);
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastProgressEmitRef = useRef<number>(0);
  const lastTimeStateUpdateRef = useRef<number>(0);
  const recoverDecodingErrorDateRef = useRef<number>(0);

  // Normalize skipMarkers from any structure or format (numbers, strings, mm:ss)
  const normalizedSkipMarkers = useMemo(() => {
    let parsedMarkers = skipMarkers;
    
    if (typeof parsedMarkers === 'string') {
      try {
        parsedMarkers = JSON.parse(parsedMarkers);
      } catch (e) {
        console.warn('Failed to parse skipMarkers string:', e);
        return undefined;
      }
    }

    if (!parsedMarkers || typeof parsedMarkers !== 'object') return undefined;

    const parseSec = (val: any) => {
      if (typeof val === 'number') return isNaN(val) ? 0 : val;
      if (typeof val === 'string') {
        if (val.includes(':')) {
          const parts = val.split(':').map(p => Number(p.trim()));
          if (parts.some(isNaN)) return 0;
          if (parts.length === 2) return (parts[0] * 60) + parts[1];
          if (parts.length === 3) return (parts[0] * 3600) + (parts[1] * 60) + parts[2];
        }
        const n = Number(val.trim());
        return isNaN(n) ? 0 : n;
      }
      return 0;
    };

    const res: { intro?: { start: number; end: number }; outro?: { start: number; end: number }; credits?: { start: number; end: number } } = {};

    if (Array.isArray(parsedMarkers)) {
      parsedMarkers.forEach((m: any) => {
        if (!m || !m.type) return;
        const s = parseSec(m.start ?? m.startTime);
        const e = parseSec(m.end ?? m.endTime);
        if (e > s && e > 0) {
          const t = m.type.toLowerCase();
          if (t.includes('intro')) res.intro = { start: s, end: e };
          if (t.includes('outro')) res.outro = { start: s, end: e };
          if (t.includes('credit')) res.credits = { start: s, end: e };
        }
      });
    } else {
      const introStart = parseSec(parsedMarkers.intro?.start ?? (parsedMarkers as any).introStart ?? (parsedMarkers as any).intro_start);
      const introEnd = parseSec(parsedMarkers.intro?.end ?? (parsedMarkers as any).introEnd ?? (parsedMarkers as any).intro_end);
      const outroStart = parseSec(parsedMarkers.outro?.start ?? (parsedMarkers as any).outroStart ?? (parsedMarkers as any).outro_start);
      const outroEnd = parseSec(parsedMarkers.outro?.end ?? (parsedMarkers as any).outroEnd ?? (parsedMarkers as any).outro_end);
      const creditsStart = parseSec(parsedMarkers.credits?.start ?? (parsedMarkers as any).creditsStart ?? (parsedMarkers as any).credits_start);
      const creditsEnd = parseSec(parsedMarkers.credits?.end ?? (parsedMarkers as any).creditsEnd ?? (parsedMarkers as any).credits_end);

      if (introEnd > introStart && introEnd > 0) res.intro = { start: introStart, end: introEnd };
      if (outroEnd > outroStart && outroEnd > 0) res.outro = { start: outroStart, end: outroEnd };
      if (creditsEnd > creditsStart && creditsEnd > 0) res.credits = { start: creditsStart, end: creditsEnd };
    }

    return Object.keys(res).length > 0 ? res : undefined;
  }, [skipMarkers]);

  // Active Skip Marker based on current global playback time
  const activeSkipMarker = useMemo(() => {
    if (!normalizedSkipMarkers) return null;
    const currentGlobal = timeOffset + currentTime;
    const { intro, outro, credits } = normalizedSkipMarkers;

    if (intro && currentGlobal >= intro.start && currentGlobal < intro.end) {
      return { type: 'intro', label: 'Skip Intro', end: intro.end };
    }
    if (outro && currentGlobal >= outro.start && currentGlobal < outro.end) {
      return { type: 'outro', label: 'Skip Outro', end: outro.end };
    }
    if (credits && currentGlobal >= credits.start && currentGlobal < credits.end) {
      return { type: 'credits', label: 'Skip Credits', end: credits.end };
    }
    return null;
  }, [normalizedSkipMarkers, timeOffset, currentTime]);

  // Crunchyroll / Netflix style 5-second auto-popup on entering Intro / Outro marker
  const [autoShowSkip, setAutoShowSkip] = useState(false);
  const autoHideSkipTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastActiveMarkerKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeSkipMarker || isLocked) {
      if (lastActiveMarkerKeyRef.current !== null) {
        lastActiveMarkerKeyRef.current = null;
        setAutoShowSkip(false);
        if (autoHideSkipTimeoutRef.current) {
          clearTimeout(autoHideSkipTimeoutRef.current);
          autoHideSkipTimeoutRef.current = null;
        }
      }
      return;
    }

    const markerKey = `${activeSkipMarker.type}_${activeSkipMarker.end}`;
    if (lastActiveMarkerKeyRef.current !== markerKey) {
      lastActiveMarkerKeyRef.current = markerKey;
      setAutoShowSkip(true);

      if (autoHideSkipTimeoutRef.current) {
        clearTimeout(autoHideSkipTimeoutRef.current);
      }
      // Stay visible for 5 seconds automatically, then gracefully hide if user didn't open controls
      autoHideSkipTimeoutRef.current = setTimeout(() => {
        setAutoShowSkip(false);
      }, 5000);
    }
  }, [activeSkipMarker, isLocked]);

  useEffect(() => {
    return () => {
      if (autoHideSkipTimeoutRef.current) {
        clearTimeout(autoHideSkipTimeoutRef.current);
      }
    };
  }, []);

  const resetControlsTimeout = useCallback(() => {
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
      controlsTimeoutRef.current = null;
    }
    if (isPlaying && !activeMenu && !isLocked) {
      controlsTimeoutRef.current = setTimeout(() => {
        setShowControls(false);
      }, 4000);
    }
  }, [isPlaying, activeMenu, isLocked]);

  // Handle gestures
  const showIndicator = (type: 'brightness' | 'volume') => {
    if (type === 'brightness') {
      setShowBrightnessIndicator(true);
      setShowVolumeIndicator(false);
    } else {
      setShowVolumeIndicator(true);
      setShowBrightnessIndicator(false);
    }
    
    if (indicatorTimeoutRef.current) clearTimeout(indicatorTimeoutRef.current);
    indicatorTimeoutRef.current = setTimeout(() => {
      setShowBrightnessIndicator(false);
      setShowVolumeIndicator(false);
    }, 1500);
  };

  const handleBrightnessChange = useCallback((delta: number) => {
    setBrightness((prev) => {
      const newVal = Math.round(Math.max(10, Math.min(200, prev + delta)));
      // Control real Android phone screen brightness inside APK (0-100%)
      if (NativeBridgeService.isRunningInKotlinApp()) {
        NativeBridgeService.setNativeBrightness(Math.min(100, Math.max(5, newVal)));
      }
      return newVal;
    });
    showIndicator('brightness');
  }, []);

  const handleVolumeChange = useCallback((delta: number) => {
    setVolume((prev) => {
      const newVal = Math.round(Math.max(0, Math.min(200, prev + delta)));
      // Control real Android phone hardware media volume inside APK (0-100%)
      if (NativeBridgeService.isRunningInKotlinApp()) {
        // Map 0-200% UI slider smoothly so 0->0, 100-200%->max hardware volume without muting
        const hwVol = newVal <= 100 ? newVal : 100;
        NativeBridgeService.setNativeVolume(Math.min(100, Math.max(0, hwVol)));
      }
      return newVal;
    });
    showIndicator('volume');
  }, []);

  const [hasRenderedFirstFrame, setHasRenderedFirstFrame] = useState(false);

  // Reset first-frame flag only when switching to a brand new content title (not during mid-stream quality switch)
  useEffect(() => {
    if (!isSwitchingSourceRef.current) {
      setHasRenderedFirstFrame(false);
    }
  }, [title, posterUrl]);

  // Apply volume changes directly to native HTML5 video element without WebAudio CORS-tainting
  // (Calling createMediaElementSource on cross-origin or maxplay.local offline/device videos causes Chromium WebView to permanently mute audio at >100%)
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (volume <= 0) {
      video.volume = 0;
      video.muted = true;
    } else {
      video.muted = false;
      // Keep HTML5 video volume at 1.0 when volume >= 100% (up to 200%) so audio never cuts out
      video.volume = NativeBridgeService.isRunningInKotlinApp()
        ? 1
        : Math.min(1, Math.max(0.05, volume / 100));
    }

    // Real hardware volume boost beyond 100% (up to 200%) via native LoudnessEnhancer
    if (NativeBridgeService.isRunningInKotlinApp()) {
      NativeBridgeService.applyNativeAudioEffects({
        enabled: volume > 100,
        bands: [0, 0, 0, 0, 0],
        bassLevel: 0,
        immersiveLevel: 0,
        volumeBoostPct: volume
      });
    }
  }, [volume]);

  const [isCapsuleMinimized, setIsCapsuleMinimized] = useState(false);
  const capsuleMinimizeTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastDiscreteSpeedRef = useRef<number>(2.0);

  const scheduleCapsuleMinimize = useCallback(() => {
    if (capsuleMinimizeTimerRef.current) {
      clearTimeout(capsuleMinimizeTimerRef.current);
    }
    capsuleMinimizeTimerRef.current = setTimeout(() => {
      setIsCapsuleMinimized(true);
    }, 550);
  }, []);

  const handleLongPressStart = useCallback(() => {
    if (videoRef.current && !isFastForwarding) {
      prevSpeedRef.current = videoRef.current.playbackRate || 1;
      videoRef.current.playbackRate = 2.0;
      setPlaybackRate(2.0);
      setCapsuleSpeed(2.0);
      setCapsuleProgress(66.66);
      lastDiscreteSpeedRef.current = 2.0;
      setIsCapsuleMinimized(false);
      setIsFastForwarding(true);
      scheduleCapsuleMinimize();
    }
  }, [isFastForwarding, scheduleCapsuleMinimize]);

  const handleLongPressMove = useCallback((deltaX: number) => {
    // Anchor is index 2 (2.0x Fast) in discrete points [0.5, 1.0, 2.0, 3.0]
    // Sliding left/right snaps strictly to one of the 4 discrete points (every ~42px)
    const discretePoints = [0.5, 1.0, 2.0, 3.0];
    const stepOffset = Math.round(deltaX / 42);
    const snappedIdx = Math.max(0, Math.min(discretePoints.length - 1, 2 + stepOffset));
    const finalSpeed = discretePoints[snappedIdx];
    const snappedProgress = (snappedIdx / (discretePoints.length - 1)) * 100;

    if (finalSpeed !== lastDiscreteSpeedRef.current) {
      lastDiscreteSpeedRef.current = finalSpeed;
      setIsCapsuleMinimized(false);
      scheduleCapsuleMinimize();
    }

    setCapsuleProgress(snappedProgress);
    setCapsuleSpeed(finalSpeed);

    if (videoRef.current) {
      videoRef.current.playbackRate = finalSpeed;
    }
    setPlaybackRate(finalSpeed);
  }, [scheduleCapsuleMinimize]);

  const handleLongPressEnd = useCallback(() => {
    if (capsuleMinimizeTimerRef.current) {
      clearTimeout(capsuleMinimizeTimerRef.current);
      capsuleMinimizeTimerRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.playbackRate = 1.0;
    }
    setPlaybackRate(1.0);
    setIsFastForwarding(false);
    setIsCapsuleMinimized(false);
    setCapsuleSpeed(2.0);
    setCapsuleProgress(66.66);
    lastDiscreteSpeedRef.current = 2.0;
  }, []);

  // Keep controls timer in sync with playback state and menus
  useEffect(() => {
    if (showControls && isPlaying && !activeMenu && !isLocked) {
      resetControlsTimeout();
    } else if (!isPlaying || activeMenu || isLocked) {
      if (controlsTimeoutRef.current) {
        clearTimeout(controlsTimeoutRef.current);
        controlsTimeoutRef.current = null;
      }
    }
    return () => {
      if (controlsTimeoutRef.current) {
        clearTimeout(controlsTimeoutRef.current);
        controlsTimeoutRef.current = null;
      }
    };
  }, [showControls, isPlaying, activeMenu, isLocked, resetControlsTimeout]);

  // Prevent default browser context menu (Back, Forward, Reload, Print, Share, etc.) during player interactions
  useEffect(() => {
    const handlePreventContextMenu = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const container = playerContainerRef.current;
    if (container) {
      container.addEventListener('contextmenu', handlePreventContextMenu, { passive: false });
    }

    return () => {
      if (container) {
        container.removeEventListener('contextmenu', handlePreventContextMenu);
      }
    };
  }, []);

  const handleControlInteraction = useCallback(() => {
    if (showControls && !isLocked) {
      resetControlsTimeout();
    }
  }, [showControls, isLocked, resetControlsTimeout]);

  const toggleControls = useCallback(() => {
    if (isLocked) {
      return;
    }
    if (activeMenu) {
      setActiveMenu(null);
      return;
    }
    setShowControls((prev) => {
      const next = !prev;
      if (next && videoRef.current) {
        setCurrentTime(videoRef.current.currentTime);
      }
      return next;
    });
  }, [activeMenu, isLocked]);

  // Derive available languages ONLY from live HLS audio tracks, genuinely distinct multi-URL videoSources, or discovered server tracks
  const availableLanguages = useMemo(() => {
    const list: string[] = [];
    const addLang = (raw?: string) => {
      if (!raw || typeof raw !== 'string') return;
      const clean = raw.trim();
      const lowerClean = clean.toLowerCase();
      if (
        !clean ||
        lowerClean === 'default' ||
        lowerClean === 'default audio' ||
        lowerClean === 'original' ||
        isQualityLabelKey(clean)
      ) {
        return;
      }
      const normalized = ClientHlsDownloader.normalizeLanguageLabel(clean, clean) || clean;
      if (!normalized || isQualityLabelKey(normalized) || normalized.toLowerCase() === 'original') return;
      if (!list.some((existing) => existing.toLowerCase() === normalized.toLowerCase())) {
        list.push(normalized);
      }
    };

    // 1. Dynamic HLS audio tracks from master playlist
    if (hlsAudioTracks.length > 0) {
      hlsAudioTracks.forEach((t) => addLang(t.name));
    }

    // 2. Multi-language videoSources & runtime Callisto MP4 matrix (ONLY when distinct URLs > 1; never surface admin metadata pointing to the same URL)
    const collectDistinctLangKeys = (srcObj?: Record<string, any> | null) => {
      if (!srcObj || typeof srcObj !== 'object') return;
      const langEntries: { key: string }[] = [];
      const distinctSourceUrls = new Set<string>();
      Object.keys(srcObj).forEach((k) => {
        if (isQualityLabelKey(k)) return;
        const val = srcObj[k];
        let hasUrl = false;
        if (typeof val === 'string' && val.trim().length > 0) {
          distinctSourceUrls.add(SmartStreamService.sanitizeStreamUrl(val.trim()));
          hasUrl = true;
        } else if (val && typeof val === 'object') {
          Object.values(val).forEach((u) => {
            if (typeof u === 'string' && u.trim().length > 0) {
              distinctSourceUrls.add(SmartStreamService.sanitizeStreamUrl(u.trim()));
              hasUrl = true;
            }
          });
        }
        if (hasUrl) {
          langEntries.push({ key: k });
        }
      });
      if (distinctSourceUrls.size > 1) {
        langEntries.forEach((entry) => addLang(entry.key));
      }
    };
    collectDistinctLangKeys(videoSources);
    collectDistinctLangKeys(runtimeDirectVideoSources);

    // 3. Discovered/manual tracks passed cleanly from ContentDetailScreen
    if (propAvailableLanguages && Array.isArray(propAvailableLanguages) && propAvailableLanguages.length > 0) {
      propAvailableLanguages.forEach((l) => addLang(l));
    }

    return list.length > 0 ? list : ['Original'];
  }, [videoSources, runtimeDirectVideoSources, hlsAudioTracks, propAvailableLanguages]);

  // Keep currentLanguage in sync with activeLanguage prop and immediately switch live HLS audio track when changed from Details Screen!
  useEffect(() => {
    let targetLang = currentLanguage;
    const cleanActiveLang = (activeLanguage || '').replace(/\s*\[(S1|S2|S3|S4|S5)\]/i, '').trim();
    if (cleanActiveLang) {
      const matched =
        availableLanguages.find((l) => l.toLowerCase() === cleanActiveLang.toLowerCase()) ||
        availableLanguages.find((l) =>
          ClientHlsDownloader.matchesTargetLanguage({ name: l, language: l, friendly: l }, cleanActiveLang)
        ) ||
        cleanActiveLang;
      setCurrentLanguage(matched);
      targetLang = matched;
    } else if (availableLanguages.length > 0) {
      const fallback = availableLanguages[0];
      setCurrentLanguage(fallback);
      targetLang = fallback;
      if (onLanguageChange && !activeLanguage) {
        onLanguageChange(fallback);
      }
    }

    const hls = hlsRef.current;
    if (hls && isHlsStreamRef.current && hlsAudioTracks.length > 0 && targetLang) {
      let matchIdx = hlsAudioTracks.findIndex((t) =>
        ClientHlsDownloader.matchesTargetLanguage(
          { name: (t as any).rawName || t.name, language: t.lang || '', friendly: t.name },
          targetLang
        )
      );
      // Only fall back to positional index if HLS tracks have generic/unlabeled names (e.g. Track 1, Audio 1, und)
      if (matchIdx === -1 && availableLanguages.length > 0) {
        const allGeneric = hlsAudioTracks.every((t) => {
          const n = (t.name || '').toLowerCase().trim();
          return !n || n.startsWith('audio') || n.startsWith('track') || n === 'default' || n === 'und' || n === 'unknown';
        });
        if (allGeneric) {
          const orderIdx = availableLanguages.findIndex(
            (l) => l.toLowerCase().trim() === targetLang.toLowerCase().trim()
          );
          if (orderIdx !== -1 && orderIdx < hlsAudioTracks.length) {
            matchIdx = orderIdx;
          }
        }
      }
      if (matchIdx !== -1) {
        if (
          hls.audioTrack !== matchIdx ||
          lastAppliedAudioTrackRef.current.hls !== hls ||
          lastAppliedAudioTrackRef.current.trackIdx !== matchIdx
        ) {
          performInstantHlsAudioSwitch(hls, matchIdx, targetLang, false);
        }
      }
    }
  }, [activeLanguage, availableLanguages, hlsAudioTracks]);

  const [switchingQualityLabel, setSwitchingQualityLabel] = useState<string | null>(null);
  const [qualitySwitchDoneBadge, setQualitySwitchDoneBadge] = useState<string | null>(null);
  const [isInNativePip, setIsInNativePip] = useState<boolean>(false);
  const prevActiveQualityPropRef = useRef<string | undefined>(activeQuality);
  const switchFeedbackTimerRef = useRef<NodeJS.Timeout | null>(null);
  const doneBadgeTimerRef = useRef<NodeJS.Timeout | null>(null);
  const audioFlushTimerRef = useRef<NodeJS.Timeout | null>(null);
  const pendingAudioFlushRef = useRef<boolean>(false);
  const lastAppliedAudioTrackRef = useRef<{ hls: Hls | null; trackIdx: number }>({ hls: null, trackIdx: -1 });
  const lastCrossServerLangReqRef = useRef<string>('');

  const performInstantHlsAudioSwitch = useCallback(
    (hls: Hls, matchIdx: number, langLabel?: string, showBadge: boolean = true) => {
      if (!hls || matchIdx < 0) return;
      lastAppliedAudioTrackRef.current = { hls, trackIdx: matchIdx };
      pendingAudioFlushRef.current = true;

      const video = videoRef.current;
      const wasPaused = video ? video.paused : true;

      if (showBadge && langLabel) {
        setQualitySwitchDoneBadge(`Audio switched to ${langLabel}`);
        if (doneBadgeTimerRef.current) clearTimeout(doneBadgeTimerRef.current);
        doneBadgeTimerRef.current = setTimeout(() => {
          setQualitySwitchDoneBadge(null);
        }, 2000);
      }

      // 1. Switch the active audio track index on hls.js (never call stopLoad() here so the new audio playlist fetch is never aborted!)
      hls.audioTrack = matchIdx;

      // 2. Fallback micro-seek if track playlist was already cached and AUDIO_TRACK_SWITCHED fired synchronously
      if (audioFlushTimerRef.current) clearTimeout(audioFlushTimerRef.current);
      audioFlushTimerRef.current = setTimeout(() => {
        if (!pendingAudioFlushRef.current) return;
        pendingAudioFlushRef.current = false;
        try {
          if (hlsRef.current !== hls) return;
          const v = videoRef.current;
          if (!v || v.readyState < 1) return;
          if (v.currentTime > 0.2) {
            try {
              v.currentTime = v.currentTime + 0.05;
            } catch {}
          }
          if (!wasPaused && v.paused) {
            v.play().catch(() => {});
          }
        } catch {}
      }, 220);
    },
    []
  );

  const triggerQualitySwitchBanner = useCallback((targetQual: string) => {
    const cleanQ = (targetQual || 'Auto').toUpperCase();
    setSwitchingQualityLabel(cleanQ);
    if (switchFeedbackTimerRef.current) clearTimeout(switchFeedbackTimerRef.current);
    switchFeedbackTimerRef.current = setTimeout(() => {
      setSwitchingQualityLabel(null);
      setQualitySwitchDoneBadge(`Quality switched to ${cleanQ}`);
      if (doneBadgeTimerRef.current) clearTimeout(doneBadgeTimerRef.current);
      doneBadgeTimerRef.current = setTimeout(() => {
        setQualitySwitchDoneBadge(null);
      }, 2200);
    }, 950);
  }, []);

  // Listen for Native Android PiP mode changes so ONLY the video player fills 100% of the PiP window!
  useEffect(() => {
    const handleNativePipChange = (inPip: boolean) => {
      setIsInNativePip(Boolean(inPip));
      if (inPip) {
        setShowControls(false);
        setActiveMenu(null);
      }
    };
    window.__onMaxPlayPipModeChanged = handleNativePipChange;

    const handleResizeCheck = () => {
      // Android PiP floating window is typically <= 300px wide and <= 220px tall
      if (window.innerWidth <= 300 && window.innerHeight <= 220) {
        setIsInNativePip(true);
        setShowControls(false);
      } else if (window.innerWidth > 320 && window.innerHeight > 400) {
        setIsInNativePip(false);
      }
    };
    window.addEventListener('resize', handleResizeCheck);
    return () => {
      window.removeEventListener('resize', handleResizeCheck);
      if (window.__onMaxPlayPipModeChanged === handleNativePipChange) {
        delete window.__onMaxPlayPipModeChanged;
      }
    };
  }, []);

  // Keep currentQuality in sync with activeQuality prop AND immediately switch live HLS level when changed from Details Screen!
  useEffect(() => {
    if (!activeQuality) return;
    const isExternalQualitySwitch =
      prevActiveQualityPropRef.current !== undefined &&
      prevActiveQualityPropRef.current.toLowerCase() !== activeQuality.toLowerCase();
    prevActiveQualityPropRef.current = activeQuality;

    const hls = hlsRef.current;
    const hasInPlaceHlsLevels = Boolean(
      hls && isHlsStreamRef.current && hls.levels && hls.levels.length > 1 && !/\[(S1|S2|S3|S4)\]/i.test(activeQuality)
    );

    if (isExternalQualitySwitch && hasStarted) {
      if (videoRef.current && videoRef.current.currentTime > 0.5) {
        savedSwitchTimeRef.current = videoRef.current.currentTime;
      }
      if (!userPausedRef.current && ((videoRef.current && !videoRef.current.paused) || isPlaying || hasStarted || wasPlayingBeforeSwitchRef.current)) {
        wasPlayingBeforeSwitchRef.current = true;
      }
      if (!hasInPlaceHlsLevels) {
        setHasRenderedFirstFrame(false);
        setIsLoading(true);
      }
      triggerQualitySwitchBanner(activeQuality);
    }

    setCurrentQuality(activeQuality);

    if (hls && isHlsStreamRef.current && hls.levels && hls.levels.length > 0) {
      if (activeQuality.toLowerCase() === 'auto') {
        hls.currentLevel = -1;
        hls.loadLevel = -1;
        hls.nextLevel = -1;
      } else {
        const levelIdx = findMatchingHlsLevelIndex(hls.levels, activeQuality);
        if (levelIdx !== -1 && (hls.currentLevel !== levelIdx || hls.loadLevel !== levelIdx)) {
          hls.currentLevel = levelIdx;
          hls.loadLevel = levelIdx;
          hls.nextLevel = levelIdx;
        }
      }
    }
  }, [activeQuality, hasStarted, isPlaying, triggerQualitySwitchBanner]);

  const countDistinctQualityUrls = useCallback((map?: Record<string, string> | null): number => {
    if (!map || typeof map !== 'object') return 0;
    const distinct = new Set<string>();
    Object.entries(map).forEach(([k, v]) => {
      const cleanK = k.trim();
      if (
        cleanK.toLowerCase() !== 'default' &&
        cleanK.toLowerCase() !== 'auto' &&
        isQualityLabelKey(cleanK) &&
        typeof v === 'string' &&
        v.trim().length > 0
      ) {
        distinct.add(SmartStreamService.sanitizeStreamUrl(v.trim()));
      }
    });
    return distinct.size;
  }, []);

  const pickLangMapFromSources = useCallback(
    (srcObj?: Record<string, any> | null, prefLang?: string): Record<string, string> | null => {
      if (!srcObj || typeof srcObj !== 'object' || Object.keys(srcObj).length === 0) return null;
      const target = (prefLang || currentLanguage || availableLanguages[0] || '').toLowerCase().trim();
      const matchedKey =
        (target && Object.keys(srcObj).find((k) => k.toLowerCase().trim() === target)) ||
        (target &&
          Object.keys(srcObj).find((k) =>
            ClientHlsDownloader.matchesTargetLanguage({ name: k, language: k, friendly: k }, target)
          )) ||
        Object.keys(srcObj)[0];
      const val = matchedKey ? srcObj[matchedKey] : null;
      if (!val || typeof val !== 'object') return null;
      const clean: Record<string, string> = {};
      Object.entries(val).forEach(([k, v]) => {
        if (typeof v === 'string' && v.trim().length > 0) {
          clean[k.trim()] = v.trim();
        }
      });
      return Object.keys(clean).length > 0 ? clean : null;
    },
    [currentLanguage, availableLanguages]
  );

  // Derive available qualities strictly from live HLS levels or genuinely distinct multi-URL links
  // Never surface admin-verified single-URL metadata or invent hardcoded qualities!
  const availableQualities = useMemo(() => {
    let links: Record<string, string> | null = null;
    const matchedManualMap = pickLangMapFromSources(videoSources);
    if (matchedManualMap) {
      links = {
        ...(qualityLinks && typeof qualityLinks === 'object' ? qualityLinks : {}),
        ...matchedManualMap,
      };
    } else if (qualityLinks && typeof qualityLinks === 'object' && Object.keys(qualityLinks).length > 0) {
      links = qualityLinks;
    }

    const runtimeLangMap = pickLangMapFromSources(runtimeDirectVideoSources);

    const combinedSet = new Set<string>();
    const addDistinctMapQualities = (map?: Record<string, string> | null) => {
      if (countDistinctQualityUrls(map) <= 1 || !map) return;
      Object.keys(map).forEach((q) => {
        const cleanQ = q.trim();
        if (
          cleanQ.toLowerCase() !== 'default' &&
          cleanQ.toLowerCase() !== 'auto' &&
          isQualityLabelKey(cleanQ) &&
          map[q] &&
          String(map[q]).trim().length > 0
        ) {
          combinedSet.add(cleanQ);
        }
      });
    };

    addDistinctMapQualities(links);
    addDistinctMapQualities(runtimeDirectQualityLinks);
    addDistinctMapQualities(runtimeLangMap);

    if (hlsQualities.length > 0) {
      hlsQualities.forEach((q) => {
        const cleanQ = q.trim();
        if (cleanQ.toLowerCase() !== 'auto' && isQualityLabelKey(cleanQ)) {
          combinedSet.add(cleanQ);
        }
      });
    }

    if (combinedSet.size > 0 || (crossServerQualities && crossServerQualities.length > 0)) {
      const sortedCurrent = Array.from(combinedSet).sort((a, b) => (parseInt(b) || 0) - (parseInt(a) || 0));
      const crossList = (crossServerQualities || []).filter(
        (cq) => cq && /\[(S1|S2|S3|S4|S5)\]/i.test(cq)
      );
      return ['auto', ...sortedCurrent, ...crossList];
    }

    return ['auto'];
  }, [
    videoSources,
    qualityLinks,
    runtimeDirectQualityLinks,
    runtimeDirectVideoSources,
    pickLangMapFromSources,
    currentLanguage,
    availableLanguages,
    hlsQualities,
    crossServerQualities,
    selectedServer,
    countDistinctQualityUrls,
  ]);

  // Pick the optimal video URL based on active server qualityLinks, language, and quality
  const activeVideoUrl = useMemo(() => {
    let links: Record<string, string> | null = null;
    let langStringUrl = '';

    if (videoSources && typeof videoSources === 'object' && Object.keys(videoSources).length > 0) {
      const matchedKey =
        (currentLanguage &&
          Object.keys(videoSources).find((k) => k.toLowerCase().trim() === currentLanguage.toLowerCase().trim())) ||
        (availableLanguages.length > 0 &&
          Object.keys(videoSources).find((k) => k.toLowerCase().trim() === availableLanguages[0].toLowerCase().trim())) ||
        Object.keys(videoSources)[0];
      const langVal = matchedKey ? videoSources[matchedKey] : null;
      if (langVal && typeof langVal === 'object') {
        const cleanLangLinks: Record<string, string> = {};
        Object.entries(langVal).forEach(([k, v]) => {
          if (typeof v === 'string' && v.trim().length > 0) {
            cleanLangLinks[k.trim()] = v.trim();
          }
        });
        links = {
          ...(qualityLinks && typeof qualityLinks === 'object' ? qualityLinks : {}),
          ...cleanLangLinks,
        };
      } else if (typeof langVal === 'string' && langVal.trim().length > 0) {
        langStringUrl = SmartStreamService.sanitizeStreamUrl(langVal);
      }
    }

    if (!links && qualityLinks && typeof qualityLinks === 'object' && Object.keys(qualityLinks).length > 0) {
      links = qualityLinks;
    }

    if (links && typeof links === 'object' && Object.keys(links).length > 0) {
      const smartSelected = SmartStreamService.selectSourceUrlForQuality(
        langStringUrl || videoUrl,
        links,
        currentQuality
      );
      const candidate = smartSelected.chosenUrl || smartSelected.url;

      // Override candidate with videoUrl if candidate is an expired temporary HLS token AND videoUrl is a permanent extractable source
      if (
        videoUrl &&
        SmartStreamService.isExtractableSource(videoUrl, isSmartHls) &&
        candidate &&
        (!SmartStreamService.isExtractableSource(candidate, isSmartHls) ||
          SmartStreamService.isTemporaryHlsUrl(candidate))
      ) {
        return SmartStreamService.sanitizeStreamUrl(videoUrl);
      }

      if (candidate) return SmartStreamService.sanitizeStreamUrl(candidate);
    }

    if (langStringUrl) return langStringUrl;
    if (videoUrl) return SmartStreamService.sanitizeStreamUrl(videoUrl);
    return '';
  }, [qualityLinks, videoSources, videoUrl, currentLanguage, currentQuality, availableLanguages, isSmartHls, selectedServer]);


  const [embedFallbackUrl, setEmbedFallbackUrl] = useState<string>('');

  // Reset embed fallback when active source URL changes
  useEffect(() => {
    setEmbedFallbackUrl('');
  }, [activeVideoUrl]);

  const { isIframe, iframeUrl } = useMemo(() => {
    const isExtractable = SmartStreamService.isExtractableSource(activeVideoUrl, isSmartHls);
    if (embedFallbackUrl && !isExtractable) {
      return { isIframe: true, iframeUrl: embedFallbackUrl };
    }
    if (!activeVideoUrl || isExtractable) return { isIframe: false, iframeUrl: '' };
    try {
      const urlStr = activeVideoUrl;
      const lower = urlStr.toLowerCase();
      
      if (lower.includes('youtube.com/watch?v=')) {
        const v = new URL(urlStr).searchParams.get('v');
        return { isIframe: true, iframeUrl: `https://www.youtube.com/embed/${v}?autoplay=1&rel=0` };
      }
      if (lower.includes('youtu.be/')) {
        const v = urlStr.split('youtu.be/')[1].split('?')[0];
        return { isIframe: true, iframeUrl: `https://www.youtube.com/embed/${v}?autoplay=1&rel=0` };
      }
      if (lower.includes('drive.google.com/file/d/')) {
        return { isIframe: true, iframeUrl: urlStr.replace('/view', '/preview') };
      }
      if (lower.includes('vimeo.com/')) {
        const v = urlStr.split('vimeo.com/')[1].split('?')[0];
        if (!isNaN(Number(v))) {
          return { isIframe: true, iframeUrl: `https://player.vimeo.com/video/${v}?autoplay=1` };
        }
      }
      if (lower.includes('dailymotion.com/video/')) {
        const v = urlStr.split('video/')[1].split('?')[0];
        return { isIframe: true, iframeUrl: `https://www.dailymotion.com/embed/video/${v}?autoplay=1` };
      }
      if (lower.includes('/embed/') || lower.includes('/iframe/')) {
        return { isIframe: true, iframeUrl: urlStr };
      }
    } catch (e) {
      console.warn("Error parsing iframe url", e);
    }
    return { isIframe: false, iframeUrl: '' };
  }, [activeVideoUrl, embedFallbackUrl, isSmartHls]);

  // Sync active video playing state with Native Android PiP Bridge and In-App Miniplayer state
  useEffect(() => {
    const autoPipEnabled = localStorage.getItem('maxplay_auto_miniplayer') !== 'false';
    NativeBridgeService.setAutoPipEnabled(autoPipEnabled);
    NativeBridgeService.setVideoPlayingState(Boolean(isPlaying && resolvedStreamUrl));
  }, [isPlaying, resolvedStreamUrl]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as any).__maxplayActivePlaybackState = {
        streamUrl: resolvedStreamUrl,
        currentTime: videoRef.current?.currentTime || currentTime || 0,
        isPlaying: Boolean(isPlaying || (videoRef.current && !videoRef.current.paused)),
        isIframe: Boolean(isIframe),
      };
    }
  }, [resolvedStreamUrl, currentTime, isPlaying, isIframe]);

  useEffect(() => {
    return () => {
      NativeBridgeService.setVideoPlayingState(false);
    };
  }, []);

  const lastActiveUrlRef = useRef<string>('');
  const isSwitchingSourceRef = useRef<boolean>(false);
  const targetSeekTimeRef = useRef<number>(initialTime);
  const savedSwitchTimeRef = useRef<number>(0);
  const wasPlayingBeforeSwitchRef = useRef<boolean>(false);
  const networkStruggleCountRef = useRef<number>(0);
  const decodeErrorRetryCountRef = useRef<number>(0);
  const isInitialSeekDoneRef = useRef<boolean>(initialTime <= 0);

  useEffect(() => {
    decodeErrorRetryCountRef.current = 0;
  }, [resolvedStreamUrl, streamKey]);

  // Expose helper to enter Native Android PiP or Web PiP when pressing Back on Details Screen
  useEffect(() => {
    const enterPipOnBack = (): boolean => {
      try {
        const video = videoRef.current;
        const activelyPlaying = Boolean(
          resolvedStreamUrl && (isPlaying || hasStarted || (video && !video.paused && video.currentTime > 0))
        );
        if (!activelyPlaying) return false;

        if (typeof NativeBridgeService.isNativeAndroid === 'function' && NativeBridgeService.isNativeAndroid()) {
          const entered = NativeBridgeService.enterNativePipMode();
          if (entered) {
            setIsInNativePip(true);
            setShowControls(false);
            setActiveMenu(null);
            return true;
          }
        }

        if (video && typeof (video as any).requestPictureInPicture === 'function' && !(document as any).pictureInPictureElement) {
          (video as any).requestPictureInPicture().catch(() => {});
          return true;
        }
      } catch {}
      return false;
    };
    (window as any).__enterMaxPlayPipOnBack = enterPipOnBack;
    return () => {
      if ((window as any).__enterMaxPlayPipOnBack === enterPipOnBack) {
        delete (window as any).__enterMaxPlayPipOnBack;
      }
    };
  }, [resolvedStreamUrl, isPlaying, hasStarted]);

  // Smart Network Auto-Downgrade helper: ONLY steps down when user has selected 'auto' (Auto Smart).
  // When user manually selects a specific quality (e.g. 1080p, 720p, 480p), NEVER auto-switch quality!
  const tryStepDownToWeakerQuality = useCallback((): boolean => {
    if (currentQuality.toLowerCase() !== 'auto') {
      return false;
    }

    // If HLS stream with internal levels is active in Auto mode, let HLS ABR drop to lowest/next level smoothly
    if (hlsRef.current && hlsRef.current.levels && hlsRef.current.levels.length > 1) {
      const curLvl = hlsRef.current.currentLevel;
      if (curLvl > 0) {
        hlsRef.current.nextLoadLevel = Math.max(0, curLvl - 1);
      }
      hlsRef.current.loadLevel = -1;
      hlsRef.current.nextLevel = -1;
      return true;
    }

    const ladder = ['1080p', '720p', '480p', '360p'];
    const currQ = actualQuality || '1080p';
    const currIdx = ladder.findIndex((q) => currQ.toLowerCase().includes(q.replace('p', '')));
    const startIdx = currIdx !== -1 ? currIdx + 1 : 1;

    for (let i = startIdx; i < ladder.length; i++) {
      const candidateQ = ladder[i];
      if (availableQualities.some((q) => q.toLowerCase() === candidateQ.toLowerCase())) {
        console.warn(`[SmartPlayer] Auto (Smart) detected weak network on ${currQ}. Stepping down to ${candidateQ}...`);
        setActualQuality(candidateQ.toUpperCase());
        return true;
      }
    }
    return false;
  }, [currentQuality, actualQuality, availableQualities]);

  // When selectedServer switches (Server 1 <-> Server 2), preserve timestamp & quality while showing poster until new stream's first frame loads
  useEffect(() => {
    if (prevServerRef.current !== selectedServer) {
      prevServerRef.current = selectedServer;
      const liveVideoTime = videoRef.current?.currentTime || 0;
      const bestTime = Math.max(liveVideoTime, currentTime, savedSwitchTimeRef.current);
      if (bestTime > 0.5) {
        savedSwitchTimeRef.current = bestTime;
      }
      if (!userPausedRef.current && ((videoRef.current && !videoRef.current.paused) || isPlaying || hasStarted || wasPlayingBeforeSwitchRef.current)) {
        wasPlayingBeforeSwitchRef.current = true;
      }
      setHasRenderedFirstFrame(false);
      setIsLoading(true);
      setHlsQualities([]);
      setHlsAudioTracks([]);
      extractorAudioTracksRef.current = [];
      setRuntimeDirectQualityLinks({});
      setRuntimeDirectVideoSources({});
      setResolvedSubtitles([]);
      onDiscoveredQualities?.([]);
      onDiscoveredAudioTracks?.([]);
      setEmbedFallbackUrl('');
      setPlaybackError(null);
    }
  }, [selectedServer, currentTime, isPlaying, hasStarted, onDiscoveredQualities, onDiscoveredAudioTracks]);

  // Support language & quality switching on direct MP4 matrices AND multi-URL HLS per-language streams (e.g. Server 7 MegaPlay Sub/Dub)
  useEffect(() => {
    const isHls = isHlsStreamRef.current;
    const hasMultiAudioInHls = isHls && hlsAudioTracks.length > 1;
    const runtimeLangMap = pickLangMapFromSources(runtimeDirectVideoSources, currentLanguage || activeLanguage);
    if (isHls && (hasMultiAudioInHls || Object.keys(runtimeDirectVideoSources).length <= 1)) {
      return;
    }
    const activeMap =
      runtimeLangMap && Object.keys(runtimeLangMap).length > 0
        ? runtimeLangMap
        : (!isHls && countDistinctQualityUrls(runtimeDirectQualityLinks) > 1)
        ? runtimeDirectQualityLinks
        : null;
    if (!activeMap) return;
    const chosen = SmartStreamService.selectSourceUrlForQuality(
      resolvedStreamUrl,
      activeMap,
      currentQuality || activeQuality || 'auto'
    );
    const nextUrl = chosen.chosenUrl ? SmartStreamService.sanitizeStreamUrl(chosen.chosenUrl) : '';
    if (nextUrl && nextUrl !== resolvedStreamUrl) {
      setResolvedStreamUrl(nextUrl);
    }
  }, [
    activeQuality,
    currentQuality,
    activeLanguage,
    currentLanguage,
    runtimeDirectQualityLinks,
    runtimeDirectVideoSources,
    hlsAudioTracks.length,
    pickLangMapFromSources,
    resolvedStreamUrl,
    countDistinctQualityUrls,
  ]);

  // Resolve Smart Stream URL (VOE / external hosters via backend proxy with 3-hour cache)
  useEffect(() => {
    if (!activeVideoUrl) {
      setResolvedStreamUrl('');
      setIsResolvingStream(false);
      return;
    }

    // Show poster while resolving or switching active stream URL until the first frame of the new source loads
    setHasRenderedFirstFrame(false);

    // Preserve current playback position BEFORE resolving new quality/server link
    if (prevStreamKeyRef.current === streamKey) {
      const liveVideoTime = videoRef.current?.currentTime || 0;
      const bestTime = Math.max(liveVideoTime, currentTime, savedSwitchTimeRef.current);
      if (bestTime > 0.5) {
        savedSwitchTimeRef.current = bestTime;
      }
      if (!userPausedRef.current && ((videoRef.current && !videoRef.current.paused) || isPlaying || hasStarted || wasPlayingBeforeSwitchRef.current)) {
        wasPlayingBeforeSwitchRef.current = true;
      }
    }

    streamRetryAttemptedRef.current = false;

    if (isIframe) {
      setResolvedStreamUrl(activeVideoUrl);
      setIsResolvingStream(false);
      return;
    }

    if (!SmartStreamService.isExtractableSource(activeVideoUrl, isSmartHls)) {
      setResolvedStreamUrl(activeVideoUrl);
      setIsResolvingStream(false);
      return;
    }

    const isManualRetry = manualRetryingRef.current;
    manualRetryingRef.current = false;
    let isMounted = true;
    setIsResolvingStream(true);
    setIsLoading(true);
    setRuntimeDirectQualityLinks({});
    setRuntimeDirectVideoSources({});

    if (isManualRetry) {
      SmartStreamService.clearClientCache(activeVideoUrl);
    }

    SmartStreamService.resolveStream(activeVideoUrl, { forceRefresh: isManualRetry })
      .then(async (res) => {
        if (!isMounted) return;
        const isExtractable = SmartStreamService.isExtractableSource(activeVideoUrl, isSmartHls);
        // If first extraction returned an embed fallback for an extractable stream, retry once cleanly without switching servers
        let finalRes = res;
        if (res.isEmbed && isExtractable) {
          try {
            SmartStreamService.clearClientCache(activeVideoUrl);
            const retryRes = await SmartStreamService.resolveStream(activeVideoUrl, { forceRefresh: true });
            if (!isMounted) return;
            if (retryRes && retryRes.streamUrl && !retryRes.isEmbed) {
              finalRes = retryRes;
            }
          } catch {}
        }
        if (finalRes.isEmbed && !isExtractable) {
          setEmbedFallbackUrl(finalRes.streamUrl);
          setResolvedStreamUrl('');
        } else if (finalRes.isEmbed && isExtractable) {
          // Keep user on their selected server and show clear reason + working Retry prompt instead of auto-switching servers
          setEmbedFallbackUrl('');
          setIsLoading(false);
          setPlaybackError('Extractor returned an embed fallback on this server (stream host may be temporarily busy or rate-limited). Tap Retry to re-extract.');
        } else {
          const resolvedUrl = finalRes.streamUrl;
          let targetPlayableUrl = resolvedUrl;
          const lowerRes = resolvedUrl.toLowerCase();
          const decodedLowerRes = (() => {
            try { return decodeURIComponent(lowerRes); } catch { return lowerRes; }
          })();
          const resolvedMeta = SmartStreamService.getCachedStreamMeta(activeVideoUrl);
          const isDirectMp4Res =
            resolvedMeta?.kind === 'mp4'
              ? /\.(mp4|mkv|webm)(\?|$)/i.test(decodedLowerRes) || Boolean(resolvedMeta?.isDirectVideo)
              : (lowerRes.includes('/proxy/segment?') ||
                decodedLowerRes.includes('/hx?d=') ||
                decodedLowerRes.includes('workers.dev/hx') ||
                isDirectProgressiveStreamUrl(resolvedUrl) ||
                /\.(mp4|mkv|webm)(\?|$)/i.test(decodedLowerRes));
          const isHlsRes =
            !isDirectMp4Res &&
            (resolvedMeta?.kind === 'hls' ||
              decodedLowerRes.includes('.m3u8') ||
              decodedLowerRes.includes('m3u8') ||
              decodedLowerRes.includes('master.txt') ||
              decodedLowerRes.includes('urlset') ||
              decodedLowerRes.includes('/api/stream/s/') ||
              decodedLowerRes.includes('workers.dev/ep/') ||
              decodedLowerRes.includes('vidbolt.xyz/m/') ||
              decodedLowerRes.includes('stream.vidbolt.xyz/v/') ||
              decodedLowerRes.includes('planetaryodyssey.xyz/movie/') ||
              decodedLowerRes.includes('planetaryodyssey.xyz/tv/') ||
              decodedLowerRes.includes('vercetti.org/p/'));
          if (Array.isArray(resolvedMeta?.subtitles) && resolvedMeta!.subtitles!.length > 0) {
            setResolvedSubtitles(resolvedMeta!.subtitles!);
          } else {
            setResolvedSubtitles([]);
          }
          const qScore = (q: string): number => (/4k/i.test(q) ? 2160 : /2k|1440/i.test(q) ? 1440 : parseInt(q, 10) || 0);
          const cachedMeta = resolvedMeta;
          const vSources = cachedMeta?.videoSources;
          const qLinks = cachedMeta?.qualityLinks;
          const metaAudios = Array.isArray(cachedMeta?.audioTracks)
            ? cachedMeta!.audioTracks
                .map((a) => String(a || '').trim())
                .filter((a) => a && !['default', 'original', 'und', 'unknown'].includes(a.toLowerCase()) && !isQualityLabelKey(a))
            : [];

          let resolvedLangNames: string[] = [];
          const resolvedQualSet = new Set<string>();
          if (Array.isArray(cachedMeta?.qualities)) {
            cachedMeta!.qualities.forEach((q) => {
              const cq = String(q || '').trim();
              if (cq && cq.toLowerCase() !== 'auto' && isQualityLabelKey(cq)) resolvedQualSet.add(cq);
            });
          }

          if (vSources && typeof vSources === 'object' && Object.keys(vSources).length > 0) {
            const allMatrixUrls = new Set<string>();
            const langNames: string[] = [];
            Object.entries(vSources).forEach(([lang, map]) => {
              if (!lang || isQualityLabelKey(lang) || !map || typeof map !== 'object') return;
              const qEntries = Object.entries(map).filter(([, u]) => typeof u === 'string' && u.trim().length > 0);
              if (qEntries.length === 0) return;
              if (!['default', 'original'].includes(lang.toLowerCase().trim())) {
                langNames.push(lang.trim());
              }
              qEntries.forEach(([q, u]) => {
                allMatrixUrls.add(SmartStreamService.sanitizeStreamUrl(String(u)));
                if (q && isQualityLabelKey(q) && q.toLowerCase() !== 'auto') resolvedQualSet.add(q.trim());
              });
            });
            resolvedLangNames = langNames;
            if (allMatrixUrls.size > 1 || langNames.length > 1) {
              setRuntimeDirectVideoSources(vSources);
              const matchedLangMap = pickLangMapFromSources(vSources, currentLanguage || activeLanguage);
              if (matchedLangMap) {
                const matchedDirect = SmartStreamService.selectSourceUrlForQuality(
                  resolvedUrl,
                  matchedLangMap,
                  currentQuality || activeQuality || 'auto'
                );
                if (matchedDirect.chosenUrl) {
                  targetPlayableUrl = SmartStreamService.sanitizeStreamUrl(matchedDirect.chosenUrl);
                }
              }
            }
          }

          const finalMetaLangs = Array.from(new Set([...resolvedLangNames, ...metaAudios]));
          if (finalMetaLangs.length > 0) {
            extractorAudioTracksRef.current = finalMetaLangs;
            onDiscoveredAudioTracks?.(finalMetaLangs);
          }

          if (qLinks && typeof qLinks === 'object') {
            Object.keys(qLinks).forEach((q) => {
              const cq = q.trim();
              if (cq && cq.toLowerCase() !== 'auto' && isQualityLabelKey(cq) && qLinks[q]) {
                resolvedQualSet.add(cq);
              }
            });
            if (!isHlsRes && countDistinctQualityUrls(qLinks) > 1) {
              setRuntimeDirectQualityLinks(qLinks);
              const matchedDirect = SmartStreamService.selectSourceUrlForQuality(
                resolvedUrl,
                qLinks,
                currentQuality || activeQuality || 'auto'
              );
              if (matchedDirect.chosenUrl) {
                targetPlayableUrl = SmartStreamService.sanitizeStreamUrl(matchedDirect.chosenUrl);
              }
            }
          }

          const sortedMetaQuals = Array.from(resolvedQualSet).sort((a, b) => qScore(b) - qScore(a));
          if (sortedMetaQuals.length > 0) {
            if (isHlsRes) setHlsQualities(sortedMetaQuals);
            onDiscoveredQualities?.(sortedMetaQuals);
          }
          setResolvedStreamUrl(targetPlayableUrl);
          setEmbedFallbackUrl('');
        }
        setIsResolvingStream(false);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.warn('Smart stream extraction error:', err);
        // If targeted quality link failed to extract, try stepping down to a weaker quality link on the SAME server
        if (tryStepDownToWeakerQuality()) {
          return;
        }
        setIsResolvingStream(false);
        setIsLoading(false);
        setPlaybackError(formatPlaybackErrorReason(err));
      });

    return () => {
      isMounted = false;
    };
  }, [activeVideoUrl, isIframe, isSmartHls, manualRetrySeq]);

  // Keep latest playback refs fresh for async network-switch recovery
  latestPlaybackStateRef.current = {
    activeVideoUrl: activeVideoUrl || '',
    resolvedStreamUrl: resolvedStreamUrl || '',
    isIframe: Boolean(isIframe),
    isSmartHls: Boolean(isSmartHls),
    isPlaying: Boolean(isPlaying),
    currentTime: Number(currentTime || 0),
    duration: Number(duration || 0),
  };

  // Seamless Wi-Fi <-> Mobile Data IP Switch Recovery:
  // Saves current timestamp silently, clears stale IP-bound CDN tokens, runs a fresh scrape, and resumes cleanly.
  useEffect(() => {
    const triggerSilentNetworkRecovery = async () => {
      const now = Date.now();
      if (now - lastNetworkRecoveryTsRef.current < 1200) return;

      const state = latestPlaybackStateRef.current;
      if (!state.activeVideoUrl || state.isIframe) return;
      if (!state.resolvedStreamUrl && !videoRef.current?.src) return;

      const uLower = (state.resolvedStreamUrl || state.activeVideoUrl).toLowerCase();
      const isOfflineOrLocal =
        uLower.startsWith('blob:') ||
        uLower.startsWith('data:') ||
        uLower.includes('maxplay.local') ||
        uLower.includes('/device-video/') ||
        uLower.includes('/vault-video/') ||
        uLower.includes('local-vault://');
      if (isOfflineOrLocal) return;

      lastNetworkRecoveryTsRef.current = now;

      const liveTime =
        videoRef.current?.currentTime && isFinite(videoRef.current.currentTime)
          ? videoRef.current.currentTime
          : 0;
      const resumeAt = Math.max(liveTime, state.currentTime || 0, savedSwitchTimeRef.current || 0);
      const currentlyPlaying =
        Boolean(videoRef.current && !videoRef.current.paused) ||
        (state.isPlaying && !userPausedRef.current);

      if (resumeAt > 0) {
        try {
          onProgressRef.current?.(resumeAt, false, state.duration || 0);
        } catch {}
      }

      savedSwitchTimeRef.current = resumeAt;
      targetSeekTimeRef.current = resumeAt;
      isInitialSeekDoneRef.current = resumeAt <= 0;
      isSwitchingSourceRef.current = resumeAt > 0.5;
      isNetworkSwitchRefreshRef.current = true;
      wasPlayingBeforeSwitchRef.current = !userPausedRef.current && currentlyPlaying;
      streamRetryAttemptedRef.current = false;
      networkStruggleCountRef.current = 0;
      setPlaybackError(null);

      const targetSource = state.activeVideoUrl;
      SmartStreamService.clearAllStreamCache();
      SmartStreamService.clearClientCache(targetSource);
      NativeBridgeService.clearStreamCachesOnNetworkSwitch();

      const isExtractable = SmartStreamService.isExtractableSource(targetSource, state.isSmartHls);
      if (isExtractable) {
        try {
          const fresh = await SmartStreamService.resolveStream(targetSource, { forceRefresh: true });
          if (latestPlaybackStateRef.current.activeVideoUrl !== targetSource) return;
          if (fresh && fresh.streamUrl && !fresh.isEmbed) {
            setEmbedFallbackUrl('');
            setResolvedStreamUrl(fresh.streamUrl);
            setNetworkRefreshSeq((seq) => seq + 1);
            return;
          }
        } catch (err) {
          console.warn('[InlinePlayer] Silent network-switch re-scrape fallback:', err);
        }
      }

      if (latestPlaybackStateRef.current.activeVideoUrl === targetSource) {
        setNetworkRefreshSeq((seq) => seq + 1);
      }
    };

    const handleNativeSwitch = () => {
      void triggerSilentNetworkRecovery();
    };
    const handleOnline = () => {
      void triggerSilentNetworkRecovery();
    };

    const conn = (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection;
    let lastConnSig = conn ? `${conn.type || ''}:${conn.effectiveType || ''}:${conn.downlink || ''}` : '';
    const handleConnChange = () => {
      if (!conn) return;
      const nextSig = `${conn.type || ''}:${conn.effectiveType || ''}:${conn.downlink || ''}`;
      if (nextSig !== lastConnSig) {
        lastConnSig = nextSig;
        void triggerSilentNetworkRecovery();
      }
    };

    window.addEventListener('MAXPLAY_NETWORK_SWITCH', handleNativeSwitch);
    window.addEventListener('online', handleOnline);
    if (conn && typeof conn.addEventListener === 'function') {
      conn.addEventListener('change', handleConnChange);
    }

    return () => {
      window.removeEventListener('MAXPLAY_NETWORK_SWITCH', handleNativeSwitch);
      window.removeEventListener('online', handleOnline);
      if (conn && typeof conn.removeEventListener === 'function') {
        conn.removeEventListener('change', handleConnChange);
      }
    };
  }, []);

  // Handle streamKey changes: When switching between Episode Parts or Episodes,
  // do NOT retain previous part timestamp; start from initialTime, and immediately auto-play the new episode!
  useEffect(() => {
    if (streamKey !== prevStreamKeyRef.current) {
      prevStreamKeyRef.current = streamKey;
      lastActiveUrlRef.current = '';
      savedSwitchTimeRef.current = 0;
      // An episode or part change is an explicit navigation:
      // Always reset user pause so the newly selected episode auto-plays without requiring an extra click on Play!
      userPausedRef.current = false;
      wasPlayingBeforeSwitchRef.current = true;
      hasTriggeredInitialAutoPlayRef.current = false;
      errCode4RetryCountRef.current = 0;
      if (autoPlay) {
        setHasStarted(true);
        setIsPlaying(true);
      }
      isSwitchingSourceRef.current = false;
      setHlsQualities([]);
      setHlsAudioTracks([]);
      setRuntimeDirectQualityLinks({});
      setRuntimeDirectVideoSources({});
      setResolvedSubtitles([]);
      onDiscoveredQualities?.([]);
      onDiscoveredAudioTracks?.([]);
      setPlaybackError(null);
      networkStruggleCountRef.current = 0;
      setCurrentTime(initialTime);
      targetSeekTimeRef.current = initialTime;
      isInitialSeekDoneRef.current = initialTime <= 0;
      setAutoShowSkip(false);
      if (lastActiveMarkerKeyRef.current !== null) {
        lastActiveMarkerKeyRef.current = null;
      }
      if (videoRef.current) {
        try {
          videoRef.current.currentTime = initialTime;
        } catch (e) {
          console.warn('streamKey change seek error:', e);
        }
      }
    }
  }, [streamKey, initialTime]);

  // Setup HLS or Native Video
  useEffect(() => {
    if (isIframe) {
      setIsLoading(false);
      setHasStarted(true);
      setIsPlaying(true);
      return;
    }
    const video = videoRef.current;
    if (!video || !resolvedStreamUrl) return;

    // Check if this is a quality/language/server switch (or network IP switch) on the same streamKey
    const isSameStreamSwitch =
      prevStreamKeyRef.current === streamKey &&
      (isNetworkSwitchRefreshRef.current || Boolean(lastActiveUrlRef.current && lastActiveUrlRef.current !== resolvedStreamUrl));
    isNetworkSwitchRefreshRef.current = false;
    lastActiveUrlRef.current = resolvedStreamUrl;

    let targetStartTime = initialTime;
    const bestSavedTime = Math.max(video.currentTime || 0, savedSwitchTimeRef.current || 0);
    if (isSameStreamSwitch && bestSavedTime > 0.5) {
      targetStartTime = bestSavedTime;
      isSwitchingSourceRef.current = true;
    } else {
      targetStartTime = initialTime;
      isInitialSeekDoneRef.current = initialTime <= 0;
    }
    targetSeekTimeRef.current = targetStartTime;

    setHasRenderedFirstFrame(false);
    setIsLoading(true);
    setPlaybackError(null);

    // Destroy old HLS / DASH instances
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (dashRef.current) {
      try { dashRef.current.reset(); } catch {}
      dashRef.current = null;
    }

    const resolvedMetaForPlayer = SmartStreamService.getCachedStreamMeta(activeVideoUrl) || SmartStreamService.getCachedStreamMeta(resolvedStreamUrl);
    const lowerResolved = resolvedStreamUrl.toLowerCase();
    const decodedLowerResolved = (() => {
      try { return decodeURIComponent(lowerResolved); } catch { return lowerResolved; }
    })();
    const isDashStream = resolvedMetaForPlayer?.kind === 'dash' || decodedLowerResolved.includes('.mpd');
    const isDirectMp4Stream =
      !isDashStream &&
      (resolvedMetaForPlayer?.kind === 'mp4'
        ? Boolean(resolvedMetaForPlayer?.isDirectVideo) || /\.(mp4|mkv|webm)(\?|$)/i.test(decodedLowerResolved) || decodedLowerResolved.includes('/hx?d=') || decodedLowerResolved.includes('workers.dev/hx')
        : (lowerResolved.includes('/proxy/segment?') ||
          decodedLowerResolved.includes('/api/stream-proxy') ||
          decodedLowerResolved.includes('/hx?d=') ||
          decodedLowerResolved.includes('workers.dev/hx') ||
          isDirectProgressiveStreamUrl(resolvedStreamUrl) ||
          /\.(mp4|mkv|webm)(\?|$)/i.test(decodedLowerResolved)));
    const isHls =
      !isDashStream &&
      !isDirectMp4Stream &&
      (resolvedMetaForPlayer?.kind === 'hls' ||
        decodedLowerResolved.includes('.m3u8') ||
        decodedLowerResolved.includes('m3u8') ||
        decodedLowerResolved.includes('master.txt') ||
        decodedLowerResolved.includes('urlset') ||
        decodedLowerResolved.includes('/api/stream/s/') ||
        decodedLowerResolved.includes('workers.dev/ep/') ||
        decodedLowerResolved.includes('vidbolt.xyz/m/') ||
        decodedLowerResolved.includes('stream.vidbolt.xyz/v/') ||
        decodedLowerResolved.includes('planetaryodyssey.xyz/movie/') ||
        decodedLowerResolved.includes('planetaryodyssey.xyz/tv/') ||
        decodedLowerResolved.includes('vercetti.org/p/'));
    isHlsStreamRef.current = isHls;

    if (isDashStream) {
      setHlsQualities([]);
      setHlsAudioTracks([]);
      let dashDisposed = false;
      (async () => {
        try {
          const dashMod = await import('dashjs');
          if (dashDisposed) return;
          const dashNs: any = (dashMod as any).default || dashMod;
          const player = dashNs.MediaPlayer().create();
          dashRef.current = player;
          player.initialize(video, resolvedStreamUrl, autoPlay && !userPausedRef.current);
          player.on(dashNs.MediaPlayer.events.STREAM_INITIALIZED, () => {
            setIsLoading(false);
            if (targetStartTime > 0 && videoRef.current) {
              try { videoRef.current.currentTime = targetStartTime; } catch {}
            }
            isInitialSeekDoneRef.current = true;
            isSwitchingSourceRef.current = false;
          });
          player.on(dashNs.MediaPlayer.events.ERROR, (ev: any) => {
            setIsLoading(false);
            isSwitchingSourceRef.current = false;
            const msg = ev?.error?.message || ev?.event?.message || '';
            const isCodecErr = /codec|hevc|h265|mediasource|not supported/i.test(String(msg));
            setPlaybackError(
              isCodecErr
                ? 'This DASH/HEVC stream is not supported by your browser decoder. Try a hardware-HEVC browser or switch server.'
                : `DASH playback error: ${msg || 'Stream unavailable'}`
            );
          });
        } catch (dashErr: any) {
          if (dashDisposed) return;
          setIsLoading(false);
          setPlaybackError(dashErr?.message || 'DASH/HEVC stream unsupported on this browser.');
        }
      })();
      return () => {
        dashDisposed = true;
        if (dashRef.current) {
          try { dashRef.current.reset(); } catch {}
          dashRef.current = null;
        }
      };
    }

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        startPosition: targetStartTime > 0 ? targetStartTime : -1,
        // Keep XHRs on WebView's main pipeline inside Android APK so CorsFreeWebViewClient.shouldInterceptRequest never misses OEM Worker requests
        enableWorker: !NativeBridgeService.isRunningInKotlinApp(),
        lowLatencyMode: false,
        startFragPrefetch: true,
        progressive: true,
        backBufferLength: 30,
        maxBufferLength: 35,
        maxMaxBufferLength: 75,
        maxBufferSize: 60 * 1024 * 1024,
        maxBufferHole: 0.5,
        highBufferWatchdogPeriod: 2,
        nudgeOffset: 0.1,
        nudgeMaxRetry: 8,
        abrEwmaDefaultEstimate: 1600000,
        abrBandWidthFactor: 0.9,
        abrBandWidthUpFactor: 0.7,
        fragLoadingTimeOut: 45000,
        fragLoadingMaxRetry: 8,
        fragLoadingRetryDelay: 300,
        manifestLoadingTimeOut: 25000,
        manifestLoadingMaxRetry: 6,
        manifestLoadingRetryDelay: 300,
        levelLoadingTimeOut: 25000,
        levelLoadingMaxRetry: 6,
        levelLoadingRetryDelay: 300,
        fragLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 15000,
            maxLoadTimeMs: 60000,
            timeoutRetry: {
              maxNumRetry: 6,
              retryDelayMs: 300,
              maxRetryDelayMs: 3000,
            },
            errorRetry: {
              maxNumRetry: 6,
              retryDelayMs: 400,
              maxRetryDelayMs: 3500,
            },
          },
        },
      });
      hlsRef.current = hls;
      hls.loadSource(resolvedStreamUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        setIsLoading(false);
        video.playbackRate = playbackRate;

        // 1. Auto-detect available qualities from HLS master manifest using widescreen-aware classifier
        if (data && data.levels && data.levels.length > 0) {
          const classifiedLabels = data.levels.map((lvl: any) =>
            ClientHlsDownloader.classifyResolutionLabel(lvl.width || 0, lvl.height || 0, lvl.bitrate || 0)
          );
          const qScore = (q: string): number => (/4k/i.test(q) ? 2160 : /2k/i.test(q) ? 1440 : parseInt(q, 10) || 0);
          const uniqueQualities = Array.from(new Set(classifiedLabels)).sort(
            (a, b) => qScore(b) - qScore(a)
          );
          if (uniqueQualities.length > 0) {
            setHlsQualities(uniqueQualities);
            if (onDiscoveredQualities) {
              onDiscoveredQualities(uniqueQualities);
            }
          } else {
            setHlsQualities([]);
            onDiscoveredQualities?.([]);
          }

          // Immediately lock onto the user's targeted/selected quality level!
          const desiredQ = currentQuality || activeQuality || 'auto';
          if (desiredQ && desiredQ.toLowerCase() !== 'auto') {
            const targetLevelIdx = findMatchingHlsLevelIndex(data.levels, desiredQ);
            if (targetLevelIdx !== -1) {
              hls.currentLevel = targetLevelIdx;
              hls.loadLevel = targetLevelIdx;
              hls.startLevel = targetLevelIdx;
            }
          }
        } else {
          setHlsQualities([]);
          onDiscoveredQualities?.([]);
        }

        // 2. Auto-detect audio tracks from HLS while preserving multi-URL extractor languages (e.g. Server 7 MegaPlay Sub/Dub)
        if (hls.audioTracks && hls.audioTracks.length > 0) {
          const parsedAudio = hls.audioTracks.map((t, idx) => ({
            id: idx,
            name: formatLanguageLabel(t.name, t.lang, idx),
            rawName: t.name || '',
            lang: t.lang || '',
          }));
          setHlsAudioTracks(parsedAudio);
          if (onDiscoveredAudioTracks) {
            const parsedNames = parsedAudio.map((a) => a.name).filter(Boolean);
            const fallbackTracks = extractorAudioTracksRef.current || [];
            const hasOnlyGeneric = parsedNames.every((n) => n.toLowerCase().startsWith('audio track') || n.toLowerCase() === 'und');
            const combinedNames =
              fallbackTracks.length > 1 && (parsedNames.length <= 1 || hasOnlyGeneric)
                ? Array.from(new Set(fallbackTracks))
                : Array.from(new Set(parsedNames));
            onDiscoveredAudioTracks(combinedNames);
          }

          const req = (activeLanguage || currentLanguage || '').trim();
          if (req) {
            const matchIdx = parsedAudio.findIndex((a) =>
              ClientHlsDownloader.matchesTargetLanguage(
                { name: a.rawName, language: a.lang, friendly: a.name },
                req
              )
            );
            if (matchIdx !== -1) {
              lastAppliedAudioTrackRef.current = { hls, trackIdx: matchIdx };
              if (hls.audioTrack !== matchIdx) {
                hls.audioTrack = matchIdx;
              }
            }
          }
        } else {
          setHlsAudioTracks([]);
          if (onDiscoveredAudioTracks && extractorAudioTracksRef.current.length > 0) {
            onDiscoveredAudioTracks(Array.from(new Set(extractorAudioTracksRef.current)));
          }
        }

        if (targetSeekTimeRef.current > 0.5 && Math.abs((video.currentTime || 0) - targetSeekTimeRef.current) > 1.5) {
          try {
            video.currentTime = targetSeekTimeRef.current;
          } catch {}
        }

        setTimeout(() => {
          isInitialSeekDoneRef.current = true;
          isSwitchingSourceRef.current = false;
          targetSeekTimeRef.current = 0;
          savedSwitchTimeRef.current = 0;
        }, 450);

        if (!userPausedRef.current && (wasPlayingBeforeSwitchRef.current || (!hasTriggeredInitialAutoPlayRef.current && autoPlay))) {
          hasTriggeredInitialAutoPlayRef.current = true;
          setHasStarted(true);
          executeAutoPlay();
        }
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
        if (data.audioTracks && data.audioTracks.length > 0) {
          const parsedAudio = data.audioTracks.map((t: any, idx: number) => ({
            id: idx,
            name: formatLanguageLabel(t.name, t.lang, idx),
            rawName: t.name || '',
            lang: t.lang || '',
          }));
          setHlsAudioTracks(parsedAudio);
          if (onDiscoveredAudioTracks) {
            onDiscoveredAudioTracks(
              Array.from(new Set(parsedAudio.map((a: any) => a.name).filter(Boolean)))
            );
          }

          const req = (activeLanguage || currentLanguage || '').trim();
          if (req) {
            const matchIdx = parsedAudio.findIndex((a: any) =>
              ClientHlsDownloader.matchesTargetLanguage(
                { name: a.rawName, language: a.lang, friendly: a.name },
                req
              )
            );
            if (matchIdx !== -1) {
              lastAppliedAudioTrackRef.current = { hls, trackIdx: matchIdx };
              if (hls.audioTrack !== matchIdx) {
                hls.audioTrack = matchIdx;
              }
            }
          }
        }
      });

      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_event, data) => {
        // When a user-initiated audio switch completes loading the new track playlist, flush old buffered audio via a 50ms micro-seek
        if (pendingAudioFlushRef.current) {
          pendingAudioFlushRef.current = false;
          if (audioFlushTimerRef.current) {
            clearTimeout(audioFlushTimerRef.current);
            audioFlushTimerRef.current = null;
          }
          if (video.readyState >= 1 && video.currentTime > 0.2) {
            const wasPausedNow = video.paused;
            try {
              video.currentTime = video.currentTime + 0.05;
            } catch {}
            if (!wasPausedNow && video.paused) {
              video.play().catch(() => {});
            }
          }
        }

        if (hls.audioTracks && hls.audioTracks.length > 1 && hls.audioTracks[data.id]) {
          const trk = hls.audioTracks[data.id];
          const friendly = formatLanguageLabel(trk.name, trk.lang, data.id);
          // Only update currentLanguage from AUDIO_TRACK_SWITCHED if no explicit activeLanguage is set,
          // or if the switched track actually matches the user's requested language.
          // This prevents initial default track 0 from overwriting the user's selected language!
          const requestedLang = (activeLanguage || '').trim();
          const matchesRequested =
            !requestedLang ||
            ClientHlsDownloader.matchesTargetLanguage(
              { name: trk.name || '', language: trk.lang || '', friendly },
              requestedLang
            );
          if (
            matchesRequested &&
            friendly &&
            !friendly.toLowerCase().startsWith('audio track') &&
            friendly.toLowerCase() !== 'default' &&
            friendly.toLowerCase() !== 'und' &&
            friendly.toLowerCase() !== 'unknown'
          ) {
            setCurrentLanguage(friendly);
          }
        }
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        if (hls.levels && hls.levels[data.level]) {
          const lvl = hls.levels[data.level];
          const label = ClientHlsDownloader.classifyResolutionLabel(
            lvl.width || 0,
            lvl.height || 0,
            lvl.bitrate || 0
          );
          setActualQuality(label);
          if (video.readyState >= 2 && !video.paused) {
            setHasRenderedFirstFrame(true);
            setIsLoading(false);
          }
          setSwitchingQualityLabel((prev) => {
            if (prev) {
              if (switchFeedbackTimerRef.current) clearTimeout(switchFeedbackTimerRef.current);
              setQualitySwitchDoneBadge(`Quality switched to ${label.toUpperCase()}`);
              if (doneBadgeTimerRef.current) clearTimeout(doneBadgeTimerRef.current);
              doneBadgeTimerRef.current = setTimeout(() => setQualitySwitchDoneBadge(null), 2200);
            }
            return null;
          });
        }
      });

      hls.on(Hls.Events.FRAG_LOADED, (_event, data) => {
        if (data?.frag?.type === 'audio' && hls.audioTracks && hls.audioTracks.length > 1) {
          const fragBytes = Number(data.frag.stats?.total || data.frag.stats?.loaded || 0);
          // Detect corrupt 376-byte empty MPEG-TS audio segments (0 audio frames) on SprintCDN/Byse
          if (fragBytes > 0 && fragBytes < 1500) {
            const nextValidTrack = hls.audioTracks.findIndex((_, idx) => idx !== hls.audioTrack);
            if (nextValidTrack !== -1) {
              console.warn(`[SmartPlayer] Empty audio segment (${fragBytes}B) on track ${hls.audioTrack}; switching to valid audio track ${nextValidTrack}`);
              hls.audioTrack = nextValidTrack;
            }
          }
        }
      });

      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        if (video.readyState >= 2) {
          setHasRenderedFirstFrame(true);
          setIsLoading(false);
          if (video.paused && !userPausedRef.current && (wasPlayingBeforeSwitchRef.current || (!hasTriggeredInitialAutoPlayRef.current && autoPlay))) {
            hasTriggeredInitialAutoPlayRef.current = true;
            setHasStarted(true);
            executeAutoPlay();
          }
        }
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        // Active PTS buffer hole bridge — ONLY bridge verified micro-gaps (< 0.65s); never blind-seek forward!
        if (
          !data.fatal &&
          (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
            data.details === Hls.ErrorDetails.BUFFER_SEEK_OVER_HOLE ||
            data.details === Hls.ErrorDetails.BUFFER_NUDGE_ON_STALL)
        ) {
          const v = videoRef.current;
          if (v && !userPausedRef.current) {
            const cur = v.currentTime;
            const buf = v.buffered;
            for (let i = 0; i < buf.length; i++) {
              const bStart = buf.start(i);
              const bEnd = buf.end(i);
              if (cur < bStart && bStart - cur <= 0.65 && bEnd - bStart > 0.35) {
                console.log(`[InlinePlayer] Bridging micro PTS gap: ${cur.toFixed(2)}s -> ${(bStart + 0.03).toFixed(2)}s`);
                v.currentTime = bStart + 0.03;
                v.play().catch(() => {});
                break;
              }
            }
          }
        }

        // Non-fatal fragment timeout detection -> Smart Auto-Downgrade to weaker quality!
        if (
          !data.fatal &&
          (data.details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT ||
            data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR)
        ) {
          networkStruggleCountRef.current += 1;
          if (networkStruggleCountRef.current >= 2) {
            networkStruggleCountRef.current = 0;
            tryStepDownToWeakerQuality();
          }
        }

        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR: {
              // 1. Only unwrap /proxy/m3u8?url=... inside the native Kotlin APK where WebView injects Referer directly.
              // In web browsers, SprintCDN/Byse streams MUST stay routed through /proxy/m3u8 (unwrapping causes 403/CORS).
              if (
                NativeBridgeService.isRunningInKotlinApp() &&
                resolvedStreamUrl.includes('/proxy/m3u8?url=')
              ) {
                try {
                  const u = new URL(resolvedStreamUrl, window.location.origin);
                  const rawTarget = u.searchParams.get('url');
                  if (rawTarget) {
                    const decodedRaw = decodeURIComponent(rawTarget).trim();
                    if (decodedRaw && decodedRaw !== resolvedStreamUrl) {
                      console.warn('[SmartPlayer] Proxy manifest failed in APK; switching to direct CDN stream...');
                      setResolvedStreamUrl(decodedRaw);
                      return;
                    }
                  }
                } catch {}
              }

              // 2. First attempt seamless recovery via hls.startLoad() on transient segment/playlist timeouts
              if (networkStruggleCountRef.current < 2) {
                networkStruggleCountRef.current += 1;
                console.warn('[SmartPlayer] Transient network error, recovering via hls.startLoad()...');
                hls.startLoad();
                return;
              }

              // 3. Try stepping down to a weaker quality if user's connection can't sustain high bitrate
              if (tryStepDownToWeakerQuality()) {
                networkStruggleCountRef.current = 0;
                hls.startLoad();
                return;
              }

              // 4. Smart retry if 3-hour stream token expired (only once, and NEVER fallback to iframe!)
              if (
                SmartStreamService.isExtractableSource(activeVideoUrl, isSmartHls) &&
                !streamRetryAttemptedRef.current
              ) {
                streamRetryAttemptedRef.current = true;
                console.warn('HLS token expired or network rejected. Auto-renewing stream link...');
                setIsLoading(true);
                SmartStreamService.clearClientCache(activeVideoUrl);
                SmartStreamService.resolveStream(activeVideoUrl, { forceRefresh: true })
                  .then((res) => {
                    if (!res.isEmbed && res.streamUrl && res.streamUrl !== resolvedStreamUrl) {
                      setResolvedStreamUrl(res.streamUrl);
                      setEmbedFallbackUrl('');
                    } else {
                      setIsLoading(false);
                      hls.startLoad();
                    }
                  })
                  .catch(() => {
                    setIsLoading(false);
                    hls.startLoad();
                  });
                return;
              }

              console.warn('fatal network error encountered, checking retry limit');
              if (networkStruggleCountRef.current < 4) {
                networkStruggleCountRef.current += 1;
                hls.startLoad();
              } else {
                setIsLoading(false);
                const httpCode = data?.response?.code ? `HTTP ${data.response.code}` : '';
                const exactMsg = `HLS Network Failure (${data.details || data.type}${httpCode ? ` • ${httpCode}` : ''}${data?.reason ? ` • ${data.reason}` : ''})`;
                setPlaybackError(exactMsg);
                onPlaybackErrorFallback?.(selectedServer || 'server1', exactMsg);
              }
              break;
            }
            case Hls.ErrorTypes.MEDIA_ERROR:
              console.warn('fatal media error encountered, try to recover');
              const now = performance.now();
              if (now - recoverDecodingErrorDateRef.current > 3000) {
                recoverDecodingErrorDateRef.current = now;
                hls.recoverMediaError();
              } else {
                console.warn('media error recurring, swapping audio codec to prevent decode crash');
                hls.swapAudioCodec();
                hls.recoverMediaError();
              }
              break;
            default: {
              if (tryStepDownToWeakerQuality()) return;
              setIsLoading(false);
              isSwitchingSourceRef.current = false;
              const httpCode = data?.response?.code ? `HTTP ${data.response.code}` : '';
              const exactMsg = `HLS Fatal Error: ${data.type}${data.details ? ` • ${data.details}` : ''}${httpCode ? ` (${httpCode})` : ''}${data?.err?.message ? ` • ${data.err.message}` : ''}`;
              setPlaybackError(exactMsg);
              onPlaybackErrorFallback?.(selectedServer || 'server1', exactMsg);
              break;
            }
          }
        }
      });
    } else {
      // Native HTML5 playback (used for Server 3 Streamtape progressive MP4 & direct MP4/MKV streams)
      setHlsQualities([]);
      setHlsAudioTracks([]);
      onDiscoveredAudioTracks?.([]);
      let cancelled = false;
      let stallTimer: ReturnType<typeof setTimeout> | null = null;
      let nativeStallRetried = false;

      video.preload = 'auto';
      video.src = resolvedStreamUrl;
      video.playbackRate = playbackRate;

      const performNativeSeek = () => {
        if (cancelled) return;
        if (targetSeekTimeRef.current > 0 && videoRef.current) {
          try {
            videoRef.current.currentTime = targetSeekTimeRef.current;
          } catch (e) {
            console.warn('Native seek error:', e);
          }
        }
        setTimeout(() => {
          if (cancelled) return;
          isInitialSeekDoneRef.current = true;
          isSwitchingSourceRef.current = false;
          targetSeekTimeRef.current = 0;
          savedSwitchTimeRef.current = 0;
        }, 400);
      };

      const onCanPlay = () => {
        if (cancelled) return;
        if (stallTimer) {
          clearTimeout(stallTimer);
          stallTimer = null;
        }
        setIsLoading(false);
        const shouldResume = !userPausedRef.current && (wasPlayingBeforeSwitchRef.current || (!hasTriggeredInitialAutoPlayRef.current && autoPlay));
        performNativeSeek();

        if (shouldResume) {
          hasTriggeredInitialAutoPlayRef.current = true;
          setHasStarted(true);
          executeAutoPlay();
        }
      };

      const onCanPlayThrough = () => {
        if (cancelled) return;
        if (stallTimer) {
          clearTimeout(stallTimer);
          stallTimer = null;
        }
        setIsLoading(false);
      };

      const onStalled = () => {
        if (cancelled || nativeStallRetried || video.paused) return;
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          if (cancelled || nativeStallRetried || video.paused || video.readyState >= 3) return;
          nativeStallRetried = true;
          const resumeAt = video.currentTime || 0;
          if (resumeAt > 0.5) {
            targetSeekTimeRef.current = resumeAt;
            savedSwitchTimeRef.current = resumeAt;
            isInitialSeekDoneRef.current = false;
          }
          wasPlayingBeforeSwitchRef.current = true;
          try {
            video.load();
          } catch {}
        }, 12000);
      };

      video.addEventListener('loadedmetadata', performNativeSeek);
      video.addEventListener('loadeddata', onCanPlay);
      video.addEventListener('canplay', onCanPlay);
      video.addEventListener('canplaythrough', onCanPlayThrough);
      video.addEventListener('stalled', onStalled);
      video.load();

      return () => {
        cancelled = true;
        if (stallTimer) clearTimeout(stallTimer);
        video.removeEventListener('loadedmetadata', performNativeSeek);
        video.removeEventListener('loadeddata', onCanPlay);
        video.removeEventListener('canplay', onCanPlay);
        video.removeEventListener('canplaythrough', onCanPlayThrough);
        video.removeEventListener('stalled', onStalled);
        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }
      };
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [resolvedStreamUrl, streamKey, networkRefreshSeq]); 

  // Fullscreen listener with cross-browser / mobile vendor support
  useEffect(() => {
    const handleFsChange = () => {
      const isFs = !!(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement
      );
      (window as any).__isMaxPlayPlayerFullscreen = isFs;
      setIsFullscreen(isFs);
    };

    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    document.addEventListener('mozfullscreenchange', handleFsChange);
    document.addEventListener('MSFullscreenChange', handleFsChange);

    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
      document.removeEventListener('mozfullscreenchange', handleFsChange);
      document.removeEventListener('MSFullscreenChange', handleFsChange);
    };
  }, []);

  // Picture in Picture listeners to keep exact playback state synchronized without resetting
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handleEnterPip = () => {
      setCurrentTime(video.currentTime);
      setIsPlaying(!video.paused);
      targetSeekTimeRef.current = 0;
      isInitialSeekDoneRef.current = true;
    };

    const handleLeavePip = () => {
      const curTime = video.currentTime;
      setCurrentTime(curTime);
      setIsPlaying(!video.paused);
      targetSeekTimeRef.current = 0;
      isInitialSeekDoneRef.current = true;
      if (!video.paused) {
        video.play().catch(console.warn);
      }
    };

    video.addEventListener('enterpictureinpicture', handleEnterPip);
    video.addEventListener('leavepictureinpicture', handleLeavePip);

    return () => {
      video.removeEventListener('enterpictureinpicture', handleEnterPip);
      video.removeEventListener('leavepictureinpicture', handleLeavePip);
    };
  }, []);

  // Direct, instant Play / Pause handler
  const handlePlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    hasTriggeredInitialAutoPlayRef.current = true;
    if (video.paused) {
      userPausedRef.current = false;
      setHasStarted(true);
      setIsPlaying(true);
      video.play().catch((err) => {
        console.warn('Video play error:', err);
        setIsPlaying(false);
      });
    } else {
      userPausedRef.current = true;
      wasPlayingBeforeSwitchRef.current = false;
      video.pause();
      setIsPlaying(false);
    }
  }, []);

  // Register global PiP play/pause callback invoked by Android Native PiP BroadcastReceiver
  // and register MediaSession API action handlers for Web / Mobile PiP!
  useEffect(() => {
    (window as any).__maxplayPipTogglePlayPause = () => {
      handlePlayPause();
    };

    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', () => {
          const video = videoRef.current;
          if (!video || !video.paused) return;
          userPausedRef.current = false;
          hasTriggeredInitialAutoPlayRef.current = true;
          setHasStarted(true);
          setIsPlaying(true);
          video.play().catch(() => setIsPlaying(false));
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          const video = videoRef.current;
          if (!video || video.paused) return;
          userPausedRef.current = true;
          wasPlayingBeforeSwitchRef.current = false;
          video.pause();
          setIsPlaying(false);
        });
      } catch {}
    }

    return () => {
      delete (window as any).__maxplayPipTogglePlayPause;
      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.setActionHandler('play', null);
          navigator.mediaSession.setActionHandler('pause', null);
        } catch {}
      }
    };
  }, [handlePlayPause]);

  // Sync playback state with MediaSession and Android PiP button icons
  useEffect(() => {
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      } catch {}
    }
    if (NativeBridgeService.isRunningInKotlinApp()) {
      NativeBridgeService.setVideoPlayingState(isPlaying);
    }
  }, [isPlaying]);

  // Component unmount cleanup
  useEffect(() => {
    return () => {
      // Force destroy hls instance
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      // Force kill video element and release resources
      if (videoRef.current) {
        videoRef.current.pause();
        videoRef.current.removeAttribute('src');
        videoRef.current.load();
      }
      if (NativeBridgeService.isRunningInKotlinApp()) {
        try {
          NativeBridgeService.applyNativeAudioEffects({
            enabled: false,
            bands: [0, 0, 0, 0, 0],
            bassLevel: 0,
            immersiveLevel: 0,
            volumeBoostPct: 100
          });
        } catch {}
      }
    };
  }, []);

  const handleSeek = (time: number) => {
    const isGlobal = (globalDuration !== undefined && globalDuration > 0) || timeOffset > 0;
    const globalTarget = Math.max(0, time);
    const currentPartDur = duration || 0;

    // Check if seek target crosses into a previous or next episode part
    const isOutsideCurrentPart = isGlobal && Boolean(onGlobalSeek) && (
      globalTarget < timeOffset || (currentPartDur > 0 && globalTarget >= timeOffset + currentPartDur)
    );

    if (isOutsideCurrentPart && onGlobalSeek) {
      lastUserSeekTimeRef.current = globalTarget;
      lastUserSeekTimestampRef.current = Date.now();
      onGlobalSeek(globalTarget);
      return;
    }

    const localTarget = Math.max(0, isGlobal ? globalTarget - timeOffset : globalTarget);

    lastUserSeekTimeRef.current = localTarget;
    lastUserSeekTimestampRef.current = Date.now();
    setCurrentTime(localTarget);

    if (videoRef.current) {
      try {
        videoRef.current.currentTime = localTarget;
      } catch (e) {
        console.warn('Seek error:', e);
      }
      targetSeekTimeRef.current = 0;
      isInitialSeekDoneRef.current = true;
    }

    if (onGlobalSeek) {
      onGlobalSeek(globalTarget);
    }
  };

  const handleFullscreen = async () => {
    const container = playerContainerRef.current;
    if (!container) return;

    const isCurrentlyFs = !!(
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement ||
      (document as any).mozFullScreenElement ||
      (document as any).msFullscreenElement
    );

    if (!isCurrentlyFs) {
      try {
        if (container.requestFullscreen) {
          await container.requestFullscreen();
        } else if ((container as any).webkitRequestFullscreen) {
          await (container as any).webkitRequestFullscreen();
        } else if ((container as any).mozRequestFullScreen) {
          await (container as any).mozRequestFullScreen();
        } else if ((container as any).msRequestFullscreen) {
          await (container as any).msRequestFullscreen();
        } else {
          // Fallback to CSS fullscreen overlay keeping custom controls
          setIsFullscreen(true);
        }

        NativeBridgeService.setNativeLandscapeOrientation(true);
        if (screen.orientation && (screen.orientation as any).lock) {
          ((screen.orientation as any).lock as any)('landscape').catch(() => {});
        } else if ((screen as any).lockOrientation) {
          (screen as any).lockOrientation('landscape');
        } else if ((screen as any).mozLockOrientation) {
          (screen as any).mozLockOrientation('landscape');
        } else if ((screen as any).msLockOrientation) {
          (screen as any).msLockOrientation('landscape');
        }
      } catch (err) {
        console.error("Fullscreen error", err);
      }
    } else {
      try {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if ((document as any).webkitExitFullscreen) {
          await (document as any).webkitExitFullscreen();
        } else if ((document as any).mozCancelFullScreen) {
          await (document as any).mozCancelFullScreen();
        } else if ((document as any).msExitFullscreen) {
          await (document as any).msExitFullscreen();
        }

        NativeBridgeService.setNativeLandscapeOrientation(false);
        if (screen.orientation && screen.orientation.unlock) {
          ((screen.orientation as any).unlock as any)();
        } else if ((screen as any).unlockOrientation) {
          (screen as any).unlockOrientation();
        }
      } catch (err) {
        console.error("Exit fullscreen error", err);
      }
    }
  };
  
  // Expose fullscreen exit helper for Android hardware back button
  useEffect(() => {
    (window as any).__isMaxPlayPlayerFullscreen = isFullscreen;
    (window as any).__exitMaxPlayPlayerFullscreen = () => {
      if (isFullscreen) {
        handleFullscreen();
        return true;
      }
      return false;
    };
    return () => {
      (window as any).__isMaxPlayPlayerFullscreen = false;
    };
  }, [isFullscreen]);

  const handlePipToggle = async () => {
    // Expand ONLY the video player to 100% of the screen BEFORE entering native Android PiP
    // so the floating PiP window shows ONLY the video player and never the entire Details Screen!
    if (NativeBridgeService.isRunningInKotlinApp()) {
      setIsInNativePip(true);
      setShowControls(false);
      setActiveMenu(null);
      requestAnimationFrame(() => {
        NativeBridgeService.enterNativePipMode();
      });
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (videoRef.current && document.pictureInPictureEnabled) {
        await videoRef.current.requestPictureInPicture();
      }
    } catch (e) {
      console.error("PiP error", e);
    }
  };

  const changePlaybackRate = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
    setActiveMenu(null);
    handleControlInteraction();
  };
  
  const changeLanguage = (lang: string) => {
    if (videoRef.current && videoRef.current.currentTime > 0.5) {
      savedSwitchTimeRef.current = videoRef.current.currentTime;
    }
    if (!userPausedRef.current && ((videoRef.current && !videoRef.current.paused) || isPlaying)) {
      wasPlayingBeforeSwitchRef.current = true;
    }

    setCurrentLanguage(lang);
    if (onLanguageChange) onLanguageChange(lang);

    // 1. If HLS stream has internal audio tracks, switch audio track immediately with buffer flush
    if (hlsRef.current && isHlsStreamRef.current && hlsAudioTracks.length > 0) {
      let trackIdx = hlsAudioTracks.findIndex((t) =>
        ClientHlsDownloader.matchesTargetLanguage(
          { name: (t as any).rawName || t.name, language: t.lang || '', friendly: t.name },
          lang
        )
      );

      if (trackIdx === -1) {
        const matchNum = lang.match(/(\d+)/);
        if (matchNum) {
          const idx = parseInt(matchNum[1], 10) - 1;
          if (idx >= 0 && idx < hlsAudioTracks.length) {
            trackIdx = idx;
          }
        }
      }

      if (trackIdx !== -1) {
        performInstantHlsAudioSwitch(hlsRef.current, trackIdx, lang, true);
      } else {
        const directLangMap =
          pickLangMapFromSources(runtimeDirectVideoSources, lang) ||
          pickLangMapFromSources(videoSources, lang);
        if (directLangMap) {
          const chosen = SmartStreamService.selectSourceUrlForQuality(
            resolvedStreamUrl,
            directLangMap,
            currentQuality || activeQuality || 'auto'
          );
          const nextUrl = chosen.chosenUrl ? SmartStreamService.sanitizeStreamUrl(chosen.chosenUrl) : '';
          if (nextUrl && nextUrl !== resolvedStreamUrl) {
            setQualitySwitchDoneBadge(`Audio switched to ${lang}`);
            if (doneBadgeTimerRef.current) clearTimeout(doneBadgeTimerRef.current);
            doneBadgeTimerRef.current = setTimeout(() => setQualitySwitchDoneBadge(null), 2000);
            if (savedSwitchTimeRef.current > 0.5) {
              targetSeekTimeRef.current = savedSwitchTimeRef.current;
              isInitialSeekDoneRef.current = false;
            }
            setIsLoading(true);
            setResolvedStreamUrl(nextUrl);
          }
        } else if (onRequestCrossServerLanguageSwitch) {
          lastCrossServerLangReqRef.current = `${selectedServer}:${lang.toLowerCase().trim()}`;
          onRequestCrossServerLanguageSwitch(lang);
        }
      }
    } else if (isHlsStreamRef.current) {
      // HLS stream with separate per-language master URLs (e.g. Server 7 MegaPlay Sub/Dub)
      const directLangMap =
        pickLangMapFromSources(runtimeDirectVideoSources, lang) ||
        pickLangMapFromSources(videoSources, lang);
      if (directLangMap) {
        const chosen = SmartStreamService.selectSourceUrlForQuality(
          resolvedStreamUrl,
          directLangMap,
          currentQuality || activeQuality || 'auto'
        );
        const nextUrl = chosen.chosenUrl ? SmartStreamService.sanitizeStreamUrl(chosen.chosenUrl) : '';
        if (nextUrl && nextUrl !== resolvedStreamUrl) {
          setQualitySwitchDoneBadge(`Audio switched to ${lang}`);
          if (doneBadgeTimerRef.current) clearTimeout(doneBadgeTimerRef.current);
          doneBadgeTimerRef.current = setTimeout(() => setQualitySwitchDoneBadge(null), 2000);
          if (savedSwitchTimeRef.current > 0.5) {
            targetSeekTimeRef.current = savedSwitchTimeRef.current;
            isInitialSeekDoneRef.current = false;
          }
          setIsLoading(true);
          setResolvedStreamUrl(nextUrl);
        }
      }
    }

    // 2. If HTML5 Video has native audioTracks
    if (videoRef.current && (videoRef.current as any).audioTracks) {
      const nativeTracks = (videoRef.current as any).audioTracks;
      for (let i = 0; i < nativeTracks.length; i++) {
        const track = nativeTracks[i];
        const isMatch = ClientHlsDownloader.matchesTargetLanguage(
          { name: track.label || '', language: track.language || '' },
          lang
        );
        track.enabled = isMatch;
      }
    }

    setActiveMenu(null);
    handleControlInteraction();
  };
  
  const changeQuality = (qual: string) => {
    // Capture current playback position before switching quality link/level
    if (videoRef.current && videoRef.current.currentTime > 0.5) {
      savedSwitchTimeRef.current = videoRef.current.currentTime;
    }
    if (!userPausedRef.current && ((videoRef.current && !videoRef.current.paused) || isPlaying)) {
      wasPlayingBeforeSwitchRef.current = true;
    }

    const cleanQual = qual.replace(/\s*\[(S1|S2|S3)\]/i, '').trim() || 'auto';
    const hasInPlaceHlsLevels = Boolean(
      hlsRef.current &&
      isHlsStreamRef.current &&
      hlsRef.current.levels &&
      hlsRef.current.levels.length > 1 &&
      !/\[(S1|S2|S3)\]/i.test(qual)
    );
    if (!hasInPlaceHlsLevels) {
      setHasRenderedFirstFrame(false);
      setIsLoading(true);
    }
    triggerQualitySwitchBanner(cleanQual);
    setCurrentQuality(cleanQual);
    prevActiveQualityPropRef.current = cleanQual;
    try {
      localStorage.setItem('maxplay_preferred_quality', cleanQual);
    } catch {}
    if (onQualityChange) onQualityChange(qual);

    // If HLS stream has internal multi-quality levels, switch level seamlessly via currentLevel + loadLevel + nextLevel
    if (hlsRef.current && isHlsStreamRef.current && hlsRef.current.levels && hlsRef.current.levels.length > 0) {
      if (cleanQual.toLowerCase() === 'auto') {
        hlsRef.current.currentLevel = -1;
        hlsRef.current.loadLevel = -1;
        hlsRef.current.nextLevel = -1;
        if (videoRef.current && videoRef.current.readyState >= 2 && !videoRef.current.paused) {
          setHasRenderedFirstFrame(true);
          setIsLoading(false);
        }
      } else {
        const levelIdx = findMatchingHlsLevelIndex(hlsRef.current.levels, cleanQual);
        if (levelIdx !== -1) {
          hlsRef.current.currentLevel = levelIdx;
          hlsRef.current.loadLevel = levelIdx;
          hlsRef.current.nextLevel = levelIdx;
        }
      }
    }

    setActiveMenu(null);
    handleControlInteraction();
  };

  const isSkipButtonVisible = Boolean(
    hasStarted &&
    activeSkipMarker &&
    !isLocked &&
    (showControls || autoShowSkip)
  );

  const handleSkipIntroOutro = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!activeSkipMarker) return;
    handleSeek(activeSkipMarker.end);
    setAutoShowSkip(false);
    if (autoHideSkipTimeoutRef.current) {
      clearTimeout(autoHideSkipTimeoutRef.current);
      autoHideSkipTimeoutRef.current = null;
    }
    handleControlInteraction();
  };

  return (
    <div 
      ref={playerContainerRef}
      className={
        isInNativePip
          ? "fixed inset-0 z-[99999] w-screen h-screen bg-black overflow-hidden flex items-center justify-center select-none no-callout"
          : "relative w-full h-full bg-black group overflow-hidden flex items-center justify-center select-none no-callout"
      }
      style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClickCapture={() => {
        adManager.handlePlayerAction(!!user?.isPremium);
      }}
      onMouseMove={handleControlInteraction}
      onTouchMove={handleControlInteraction}
    >
      <GestureHandler
        isLocked={isLocked}
        onToggleControls={toggleControls}
        onChangeBrightness={handleBrightnessChange}
        onChangeVolume={handleVolumeChange}
        onLongPressStart={handleLongPressStart}
        onLongPressMove={handleLongPressMove}
        onLongPressEnd={handleLongPressEnd}
        onDoubleTapCenter={() => {
          setShowControls(false);
          handlePlayPause();
        }}
        onDoubleTapRewind={() => {
          const now = Date.now();
          const effectiveLocalTime = (lastUserSeekTimeRef.current !== null && (now - lastUserSeekTimestampRef.current < 1500))
            ? lastUserSeekTimeRef.current
            : (videoRef.current?.currentTime ?? currentTime);
          const currentGlobal = timeOffset + effectiveLocalTime;
          const targetGlobal = Math.max(0, currentGlobal - 10);
          handleSeek(targetGlobal);
          handleControlInteraction();
        }}
        onDoubleTapForward={() => {
          const now = Date.now();
          const effectiveLocalTime = (lastUserSeekTimeRef.current !== null && (now - lastUserSeekTimestampRef.current < 1500))
            ? lastUserSeekTimeRef.current
            : (videoRef.current?.currentTime ?? currentTime);
          const currentGlobal = timeOffset + effectiveLocalTime;
          const maxDur = (globalDuration !== undefined && globalDuration > 0) ? globalDuration : (duration || 999999);
          const targetGlobal = Math.min(maxDur, currentGlobal + 10);
          handleSeek(targetGlobal);
          handleControlInteraction();
        }}
      >
        
        {isIframe ? (
          <iframe 
            src={iframeUrl} 
            className="absolute inset-0 w-full h-full border-0 pointer-events-auto"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        ) : (
          <video 
            referrerPolicy="no-referrer"
            crossOrigin={resolvedSubtitles.length > 0 ? 'anonymous' : undefined}
            ref={videoRef}
            playsInline
            autoPlay={autoPlay}
            preload="auto"
            className={`absolute inset-0 w-full h-full pointer-events-none will-change-transform ${
              isFullscreen && videoStretchMode === 'fill'
                ? 'object-fill'
                : isFullscreen && videoStretchMode === 'cover'
                ? 'object-cover'
                : 'object-contain'
            }`}
            style={{
              filter: brightness === 100 ? undefined : `brightness(${brightness}%)`,
              transform: 'translateZ(0)',
              willChange: 'transform',
              WebkitBackfaceVisibility: 'hidden',
              backfaceVisibility: 'hidden',
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          onPlay={() => { 
            // Pause any other video elements in the DOM AND notify Music Player so video & music never play simultaneously
            try {
              window.dispatchEvent(new CustomEvent('MAXPLAY_VIDEO_PLAYING'));
              document.querySelectorAll('video').forEach((v) => {
                if (v !== videoRef.current && !v.paused) {
                  v.pause();
                }
              });
            } catch {}
            userPausedRef.current = false;
            wasPlayingBeforeSwitchRef.current = false;
            hasTriggeredInitialAutoPlayRef.current = true;
            setIsPlaying(true); 
            setHasStarted(true); 
            setIsLoading(false);
            if (!isInitialSeekDoneRef.current && targetSeekTimeRef.current > 0 && videoRef.current) {
              if (Math.abs(videoRef.current.currentTime - targetSeekTimeRef.current) > 2) {
                try {
                  videoRef.current.currentTime = targetSeekTimeRef.current;
                } catch (e) {
                  console.warn('Seek on play error:', e);
                }
              }
            }
            isInitialSeekDoneRef.current = true;
            targetSeekTimeRef.current = 0;
          }}
          onPause={() => {
            setIsPlaying(false);
            const t = videoRef.current?.currentTime ?? currentTime;
            const d = videoRef.current?.duration || duration || 0;
            if (targetSeekTimeRef.current > 2 && t < 1 && !isInitialSeekDoneRef.current) {
              return;
            }
            if (!isSwitchingSourceRef.current) {
              onPause?.(t, d);
            }
          }}
          onSeeked={() => {
            lastUserSeekTimeRef.current = null;
          }}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            const d = e.currentTarget.duration || duration || 0;
            if (t > 0.05 && !hasRenderedFirstFrame) {
              setHasRenderedFirstFrame(true);
            }
            if (waitingWatchdogTimerRef.current) {
              clearTimeout(waitingWatchdogTimerRef.current);
              waitingWatchdogTimerRef.current = null;
            }
            const now = Date.now();

            // Prevent stale pre-seek frame from snapping currentTime back while seek buffer is catching up
            if (lastUserSeekTimeRef.current !== null && (now - lastUserSeekTimestampRef.current < 1200)) {
              if (Math.abs(t - lastUserSeekTimeRef.current) > 1.2) {
                return;
              } else {
                lastUserSeekTimeRef.current = null;
              }
            }
            // Zero-Lag Stutter-Free Optimization:
            // When player controls are visible, update at 250ms for smooth seekbar motion.
            // When controls are hidden, throttle to 1000ms if skip markers exist, avoiding continuous React re-renders!
            const shouldUpdateState = showControls
              ? (now - lastTimeStateUpdateRef.current >= 250)
              : (normalizedSkipMarkers ? (now - lastTimeStateUpdateRef.current >= 1000) : false);

            if (shouldUpdateState) {
              lastTimeStateUpdateRef.current = now;
              setCurrentTime(t);
            }
            // Reset decode error counter once video is playing smoothly
            if (decodeErrorRetryCountRef.current > 0 && !e.currentTarget.paused && t > 0.5) {
              decodeErrorRetryCountRef.current = 0;
            }
            // If a local video reaches within 0.45s of the very end and stalls/pauses due to trailing audio frame truncation, complete cleanly
            if (
              d > 5 &&
              t >= d - 0.45 &&
              (activeVideoUrl.includes('/device-video/') || activeVideoUrl.includes('/vault-video/') || activeVideoUrl.startsWith('blob:'))
            ) {
              setIsLoading(false);
            }
            // Ignore time updates during initial seek phase if time is near 0 but target was > 2
            if (targetSeekTimeRef.current > 2 && t < 1 && !isInitialSeekDoneRef.current) {
              return;
            }
            if (!isSwitchingSourceRef.current && (now - lastProgressEmitRef.current >= 1500)) {
              lastProgressEmitRef.current = now;
              onProgress?.(t, false, d);
            }
          }}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration || 0;
            setDuration(d);
            onDuration?.(d);
          }}
          onWaiting={() => {
            setIsLoading(true);
            if (waitingWatchdogTimerRef.current) clearTimeout(waitingWatchdogTimerRef.current);
            waitingWatchdogTimerRef.current = setTimeout(() => {
              const v = videoRef.current;
              if (!v || v.paused || userPausedRef.current) return;
              const cur = v.currentTime;
              const buf = v.buffered;
              for (let i = 0; i < buf.length; i++) {
                const bStart = buf.start(i);
                const bEnd = buf.end(i);
                if (cur < bStart && bStart - cur <= 0.75 && bEnd - bStart > 0.35) {
                  console.warn(`[InlinePlayer] onWaiting stall bridge: jumping micro gap to ${(bStart + 0.03).toFixed(2)}s`);
                  v.currentTime = bStart + 0.03;
                  v.play().catch(() => {});
                  return;
                }
              }
              if (hlsRef.current) {
                try { hlsRef.current.startLoad(); } catch {}
              }
            }, 4500);
          }}
          onPlaying={() => {
            if (waitingWatchdogTimerRef.current) {
              clearTimeout(waitingWatchdogTimerRef.current);
              waitingWatchdogTimerRef.current = null;
            }
            errCode4RetryCountRef.current = 0;
            setIsLoading(false);
            setHasRenderedFirstFrame(true);
            setIsPlaying(true);
            setHasStarted(true);
          }}
          onEnded={() => {
            setIsPlaying(false);
            setIsLoading(false);
            setShowControls(true);
            const d = videoRef.current?.duration || duration || 0;
            onProgress?.(currentTime, true, d);
            onPause?.(currentTime, d);
            onComplete?.();
          }}
          onError={(e: any) => {
            const videoEl = e.currentTarget as HTMLVideoElement | null;
            const err = videoEl?.error;
            const errMsg = err?.message || '';
            const isDecodeError = Boolean(
              err && (err.code === 3 || errMsg.includes('PIPELINE_ERROR_DECODE'))
            );
            const isAudioPacketError = errMsg.toLowerCase().includes('audio packet');

            if (isDecodeError && videoEl) {
              const tsMatch = errMsg.match(/timestamp=(\d+)/);
              const packetSec = tsMatch ? parseInt(tsMatch[1], 10) / 1_000_000 : 0;
              const vidDur = videoEl.duration || duration || 0;
              const actualPos =
                targetSeekTimeRef.current > 0
                  ? targetSeekTimeRef.current
                  : packetSec > 0
                  ? packetSec
                  : videoEl.currentTime || currentTime || 0;

              // 1. If decode error happens at the very end of the video (trailing truncated audio/video packet),
              // finish the video cleanly instead of throwing an error or looping!
              if (vidDur > 4 && (actualPos >= vidDur - 3.2 || packetSec >= vidDur - 3.2)) {
                console.warn('[InlinePlayer] Trailing packet decode glitch near EOF; completing playback cleanly.');
                setPlaybackError(null);
                setIsLoading(false);
                setIsPlaying(false);
                setShowControls(true);
                onProgress?.(vidDur, true, vidDur);
                onPause?.(vidDur, vidDur);
                onComplete?.();
                return;
              }

              // 2. Auto-recover from seek/drag audio or video packet decode errors (up to 6 retries)
              if (decodeErrorRetryCountRef.current < 6) {
                decodeErrorRetryCountRef.current += 1;
                const retryNum = decodeErrorRetryCountRef.current;
                // Advance past the damaged GOP/packet (1.2s per retry) so demuxer lands on the next clean keyframe
                const rawSkipSec = actualPos + 1.2 * retryNum;
                const safeSkipSec =
                  vidDur > 3 ? Math.min(vidDur - 1.0, Math.max(0.2, rawSkipSec)) : Math.max(0.2, rawSkipSec);

                console.warn(
                  `[InlinePlayer] Auto-recovering from Decode Error (#${retryNum}, audio=${isAudioPacketError}) at ${actualPos.toFixed(2)}s -> ${safeSkipSec.toFixed(2)}s`
                );

                setPlaybackError(null);
                setIsLoading(true);
                targetSeekTimeRef.current = safeSkipSec;
                isInitialSeekDoneRef.current = false;

                try {
                  document.querySelectorAll('video').forEach((v) => {
                    if (v !== videoEl) {
                      try {
                        v.pause();
                        v.removeAttribute('src');
                        v.load();
                      } catch {}
                    }
                  });
                } catch {}

                setTimeout(() => {
                  const v = videoRef.current;
                  if (!v) return;
                  try {
                    // If audio packet decoding repeatedly fails on a corrupt local audio track (retry >= 3),
                    // disable broken audio tracks or mute to prevent FFmpegAudioDecoder from aborting video pipeline
                    if (isAudioPacketError && retryNum >= 3) {
                      try {
                        const aTracks = (v as any).audioTracks;
                        if (aTracks && aTracks.length > 0) {
                          for (let i = 0; i < aTracks.length; i++) {
                            aTracks[i].enabled = false;
                          }
                        }
                      } catch {}
                    }

                    const cleanBase = (resolvedStreamUrl || activeVideoUrl)
                      .split('&_dec_retry=')[0]
                      .split('?_dec_retry=')[0];
                    const sep = cleanBase.includes('?') ? '&' : '?';
                    v.src = cleanBase.startsWith('blob:')
                      ? cleanBase
                      : `${cleanBase}${sep}_dec_retry=${retryNum}_${Date.now()}`;
                    v.load();

                    const onLoadedMeta = () => {
                      v.removeEventListener('loadedmetadata', onLoadedMeta);
                      try {
                        if (safeSkipSec > 0 && (!v.duration || safeSkipSec < v.duration - 0.4)) {
                          v.currentTime = safeSkipSec;
                        }
                      } catch {}
                      v.play()
                        .then(() => {
                          setIsPlaying(true);
                          setHasStarted(true);
                          setIsLoading(false);
                          targetSeekTimeRef.current = 0;
                        })
                        .catch(() => {
                          setIsLoading(false);
                        });
                    };
                    v.addEventListener('loadedmetadata', onLoadedMeta);
                  } catch {}
                }, 80);
                return;
              }
            }

            // Auto-refresh expired IP-bound / temporary direct stream links (e.g. Server 3 Streamtape 403/410)
            if (
              !isDecodeError &&
              err &&
              (err.code === 2 || err.code === 4) &&
              activeVideoUrl &&
              SmartStreamService.isExtractableSource(activeVideoUrl, isSmartHls) &&
              !streamRetryAttemptedRef.current
            ) {
              streamRetryAttemptedRef.current = true;
              const resumeAt = Math.max(
                videoEl?.currentTime || 0,
                currentTime || 0,
                targetSeekTimeRef.current || 0,
                savedSwitchTimeRef.current || 0
              );
              if (resumeAt > 0.5) {
                savedSwitchTimeRef.current = resumeAt;
                targetSeekTimeRef.current = resumeAt;
                isInitialSeekDoneRef.current = false;
              }
              wasPlayingBeforeSwitchRef.current = true;
              setPlaybackError(null);
              setIsLoading(true);
              setIsResolvingStream(true);
              SmartStreamService.clearClientCache(activeVideoUrl);
              SmartStreamService.resolveStream(activeVideoUrl, { forceRefresh: true })
                .then((fresh) => {
                  if (fresh && fresh.streamUrl && !fresh.isEmbed) {
                    setEmbedFallbackUrl('');
                    if (fresh.streamUrl === resolvedStreamUrl && videoRef.current) {
                      videoRef.current.load();
                    } else {
                      setResolvedStreamUrl(fresh.streamUrl);
                    }
                  } else if (fresh && fresh.isEmbed && fresh.streamUrl) {
                    setEmbedFallbackUrl(fresh.streamUrl);
                    setResolvedStreamUrl('');
                  } else {
                    setPlaybackError('Stream link expired. Please tap Retry.');
                  }
                })
                .catch((refreshErr) => {
                  console.warn('[InlinePlayer] Stream auto-refresh failed:', refreshErr);
                  setPlaybackError('Failed to refresh expired stream. Please tap Retry.');
                })
                .finally(() => {
                  setIsResolvingStream(false);
                  setIsLoading(false);
                });
              return;
            }

            // Silent Auto-Retry for transient network or token-rejection errors (code 4 MEDIA_ERR_SRC_NOT_SUPPORTED or code 2 MEDIA_ERR_NETWORK)
            if (activeVideoUrl && (err?.code === 4 || err?.code === 2) && errCode4RetryCountRef.current < 2) {
              errCode4RetryCountRef.current += 1;
              const retryIndex = errCode4RetryCountRef.current;
              console.warn(`[InlinePlayer] Transient stream error (code ${err.code}), running silent auto-retry #${retryIndex}...`);
              setIsLoading(true);
              setPlaybackError(null);
              SmartStreamService.clearClientCache(activeVideoUrl);
              SmartStreamService.resolveStream(activeVideoUrl, { forceRefresh: true })
                .then((fresh) => {
                  if (fresh && fresh.streamUrl && !fresh.isEmbed) {
                    setEmbedFallbackUrl('');
                    if (fresh.streamUrl === resolvedStreamUrl && videoRef.current) {
                      videoRef.current.load();
                    } else {
                      setResolvedStreamUrl(fresh.streamUrl);
                    }
                    setTimeout(() => executeAutoPlay(), 200);
                  } else if (fresh && fresh.isEmbed && fresh.streamUrl) {
                    setEmbedFallbackUrl(fresh.streamUrl);
                    setResolvedStreamUrl('');
                    setIsLoading(false);
                  } else {
                    setIsLoading(false);
                    setPlaybackError('Stream host temporarily unavailable. Please tap Retry.');
                  }
                })
                .catch((retryErr) => {
                  console.warn('[InlinePlayer] Silent auto-retry error:', retryErr);
                  setIsLoading(false);
                  setPlaybackError(formatPlaybackErrorReason(retryErr));
                });
              return;
            }

            // If activeVideoUrl failed with error code 4 or 2, attempt automatic fallback to verified backup stream
            if (activeVideoUrl && (err?.code === 4 || err?.code === 2)) {
              console.warn('[InlinePlayer] Video load error code', err.code, 'on URL:', activeVideoUrl, 'Attempting fallback...');
              const fallbackCandidates = [
                ...Object.values(runtimeDirectQualityLinks || {}),
                ...(qualityLinks ? Object.values(qualityLinks) : []),
                ...(videoSources ? Object.values(videoSources).flatMap(v => typeof v === 'object' ? Object.values(v) : [v]) : [])
              ]
                .filter(
                  (u): u is string =>
                    typeof u === 'string' &&
                    u.trim().length > 0 &&
                    u !== activeVideoUrl &&
                    u !== resolvedStreamUrl &&
                    !SmartStreamService.isExtractableSource(u, isSmartHls)
                )
                .filter((u, idx, arr) => arr.indexOf(u) === idx);

              if (fallbackCandidates.length > 0) {
                const nextUrl = fallbackCandidates[0];
                console.log('[InlinePlayer] Automatically falling back to backup stream:', nextUrl);
                setResolvedStreamUrl(nextUrl);
                setIsLoading(true);
                return;
              }
            }

            setIsLoading(false);
            let msg = `Stream source rejected (MEDIA_ERR_SRC_NOT_SUPPORTED${err?.message ? `: ${err.message}` : ''}).`;
            if (err) {
              const rawDetail = err.message ? ` • ${err.message}` : '';
              switch (err.code) {
                case 1: msg = `Playback aborted (MEDIA_ERR_ABORTED, code 1${rawDetail}).`; break;
                case 2: msg = `Network connection interrupted (MEDIA_ERR_NETWORK, code 2${rawDetail}).`; break;
                case 3: msg = `Video/Audio decode glitch (MEDIA_ERR_DECODE, code 3${rawDetail}).`; break;
                case 4: msg = `Stream format or host unreachable (MEDIA_ERR_SRC_NOT_SUPPORTED, code 4${rawDetail}).`; break;
                default: msg = `Video playback failure (code ${err.code}${rawDetail}).`;
              }
            }
            console.error("Video Error Details:", err ? err.code : "null", err?.message || "", "URL:", activeVideoUrl);
            setPlaybackError(msg);
            onPlaybackErrorFallback?.(selectedServer || 'server1', msg);
          }}
        >
          {resolvedSubtitles.map((sub, idx) => (
            <track
              key={`${sub.url}_${idx}`}
              kind="subtitles"
              src={sub.url}
              srcLang={sub.lang || 'en'}
              label={sub.language || sub.label || `Subtitle ${idx + 1}`}
              default={idx === 0}
            />
          ))}
        </video>
        )}

        {/* Horizontal Poster Backdrop: Remains visible while stream resolves/loads until the first video frame renders */}
        {!isIframe && !hasRenderedFirstFrame && posterUrl && (
          <div
            className="absolute inset-0 z-10 bg-black bg-cover bg-center pointer-events-none transition-opacity duration-300"
            style={{ backgroundImage: `url(${posterUrl})` }}
          >
            <div className="absolute inset-0 bg-black/35" />
          </div>
        )}

        {!isIframe && !autoPlay && !hasStarted && !isPlaying && activeVideoUrl && (
          <div 
            onClick={(e) => {
              e.stopPropagation();
              handlePlayPause();
              handleControlInteraction();
            }}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onMouseUp={(e) => e.stopPropagation()}
            className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 bg-cover bg-center cursor-pointer transition-all duration-300 pointer-events-auto"
            style={{ backgroundImage: posterUrl ? `url(${posterUrl})` : undefined }}
          >
            <div className="absolute inset-0 bg-black/40" />
            <div className="relative z-30 flex items-center justify-center w-18 h-18 sm:w-20 sm:h-20 bg-[#8B5CF6] rounded-full hover:scale-110 active:scale-95 transition-transform shadow-lg shadow-purple-600/30">
              <Play className="w-9 h-9 sm:w-10 sm:h-10 fill-white translate-x-0.5" />
            </div>
          </div>
        )}

        {!isIframe && (isLoading || isResolvingStream || Boolean(switchingQualityLabel)) && !isInNativePip && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/50 pointer-events-none">
            <CreativeBufferingLoader
              variant="minimal"
              label={
                switchingQualityLabel
                  ? `Switching quality to ${switchingQualityLabel}...`
                  : isResolvingStream
                  ? `Connecting to ${selectedServer?.toUpperCase().replace('SERVER', 'Server ') || 'Server'}...`
                  : null
              }
              subLabel={!switchingQualityLabel && !isResolvingStream ? 'Buffering stream...' : null}
            />
          </div>
        )}

        {qualitySwitchDoneBadge && !switchingQualityLabel && !isInNativePip && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 pointer-events-none animate-in fade-in zoom-in-95 duration-200">
            <div className="bg-emerald-600/95 text-white text-[11px] font-bold px-3.5 py-1 rounded-full border border-emerald-300/40 shadow-lg">
              ✓ {qualitySwitchDoneBadge}
            </div>
          </div>
        )}

        {!isIframe && (playbackError || !activeVideoUrl) && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/92 p-5 sm:p-6 text-center text-white pointer-events-auto overflow-y-auto">
            <AlertTriangle className="w-9 h-9 sm:w-10 sm:h-10 text-amber-500 mb-2.5 shrink-0" />
            <p className="font-bold text-base sm:text-lg mb-1.5 max-w-md">
              {playbackError ? 'Playback Glitch Detected' : 'No Video Stream Available'}
            </p>
            <div className="text-left w-full max-w-md mb-4 rounded-xl bg-white/5 border border-red-500/30 px-3.5 py-2.5 shadow-inner">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-amber-400 mb-1">
                <span>Exact Glitch Reason</span>
                <span>{selectedServer ? selectedServer.toUpperCase().replace('SERVER', 'Server ') : 'Stream'}</span>
              </div>
              <p className="text-xs sm:text-sm text-zinc-200 leading-relaxed break-words font-mono">
                {playbackError || 'No stream URL is configured for this server yet.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setPlaybackError(null);
                  setReportStatus('idle');
                  manualRetryingRef.current = true;
                  userPausedRef.current = false;
                  wasPlayingBeforeSwitchRef.current = true;
                  if (activeVideoUrl) {
                    SmartStreamService.clearClientCache(activeVideoUrl);
                  }
                  setIsLoading(true);
                  if (activeVideoUrl && SmartStreamService.isExtractableSource(activeVideoUrl, isSmartHls)) {
                    setIsResolvingStream(true);
                    setManualRetrySeq((s) => s + 1);
                  } else {
                    setNetworkRefreshSeq((s) => s + 1);
                    handlePlayPause();
                  }
                  handleControlInteraction();
                }}
                className="px-4 py-2 bg-[#8B5CF6] hover:bg-[#7C3AED] rounded-lg text-xs sm:text-sm font-semibold transition active:scale-95 cursor-pointer shadow-lg shadow-purple-700/30"
              >
                Retry Stream
              </button>
              {playbackError && (
                <button
                  type="button"
                  disabled={reportStatus === 'sending' || reportStatus === 'sent'}
                  onClick={async () => {
                    if (reportStatus === 'sending' || reportStatus === 'sent') return;
                    setReportStatus('sending');
                    const res = await submitPlaybackIssueReport({
                      title: title || 'Unknown Video',
                      contentId,
                      server: selectedServer || 'server1',
                      quality: currentQuality || activeQuality || 'auto',
                      language: currentLanguage || activeLanguage || 'Original',
                      streamUrl: resolvedStreamUrl || activeVideoUrl,
                      exactError: playbackError,
                      user,
                    });
                    setReportStatus(res.ok ? 'sent' : 'error');
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition active:scale-95 cursor-pointer flex items-center gap-1.5 shadow-lg ${
                    reportStatus === 'sent'
                      ? 'bg-emerald-600/90 text-white cursor-default'
                      : reportStatus === 'error'
                      ? 'bg-red-600 hover:bg-red-500 text-white'
                      : 'bg-amber-600 hover:bg-amber-500 text-white shadow-amber-900/30'
                  }`}
                >
                  {reportStatus === 'sent' ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      Reported to Admin
                    </>
                  ) : reportStatus === 'sending' ? (
                    'Reporting...'
                  ) : reportStatus === 'error' ? (
                    <>
                      <Flag className="w-3.5 h-3.5" />
                      Retry Report
                    </>
                  ) : (
                    <>
                      <Flag className="w-3.5 h-3.5" />
                      Report to Admin
                    </>
                  )}
                </button>
              )}
              {activeVideoUrl && (
                <button
                  type="button"
                  onClick={() => {
                    const fallback = SmartStreamService.getEmbedUrl(activeVideoUrl) || activeVideoUrl;
                    setEmbedFallbackUrl(fallback);
                    setResolvedStreamUrl('');
                    setPlaybackError(null);
                  }}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-xs sm:text-sm font-medium transition active:scale-95 cursor-pointer text-center flex items-center shadow-lg shadow-emerald-900/30"
                >
                  Play in Web Player
                </button>
              )}
              {activeVideoUrl && (
                <a href={activeVideoUrl} target="_blank" rel="noopener noreferrer" className="px-3.5 py-2 bg-white/10 hover:bg-white/20 rounded-lg text-xs sm:text-sm font-medium transition active:scale-95 cursor-pointer text-center flex items-center">
                  Open Externally
                </a>
              )}
            </div>
          </div>
        )}

        {/* Dedicated Top-Left Exit Button when PlayerControls are not visible (unstarted, controls hidden in portrait, error, or iframe) */}
        {onBack && !isInNativePip && !isLocked && (!hasStarted || (!showControls && !isFullscreen) || playbackError || isIframe) && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onBack();
            }}
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            onTouchStart={(e) => {
              e.stopPropagation();
            }}
            onTouchEnd={(e) => {
              e.stopPropagation();
            }}
            className="absolute top-3 left-3 sm:top-4 sm:left-4 z-40 flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full bg-black/85 hover:bg-black text-white border border-white/35 hover:border-white/70 shadow-2xl cursor-pointer pointer-events-auto transition-transform hover:scale-105 active:scale-90"
            title="Exit details screen"
            aria-label="Go Back"
          >
            <ArrowLeft className="h-5 w-5 sm:h-6 sm:w-6 stroke-[2.5]" />
          </button>
        )}

        {/* CRUNCHYROLL / NETFLIX SINGLE UNIFIED SKIP INTRO / OUTRO BUTTON */}
        {isSkipButtonVisible && activeSkipMarker && (
          <div className="absolute right-4 sm:right-8 bottom-16 sm:bottom-20 z-40 pointer-events-auto select-none animate-in fade-in zoom-in-95 duration-200">
            <button
              type="button"
              onClick={handleSkipIntroOutro}
              className="bg-black/90 hover:bg-[#8B5CF6] text-white px-4 py-2 sm:px-5 sm:py-2.5 rounded-xl font-bold text-xs sm:text-sm border border-white/30 hover:border-purple-300 shadow-2xl hover:scale-105 active:scale-95 transition-all flex items-center gap-2 cursor-pointer group shadow-purple-950/40"
            >
              <SkipForward className="h-4 w-4 text-[#8B5CF6] group-hover:text-white transition-colors" />
              <span className="tracking-wide">{activeSkipMarker.label}</span>
            </button>
          </div>
        )}

        {/* PlayIt-Style Long-Press Speed Capsule HUD */}
        <SpeedCapsuleHUD 
          visible={isFastForwarding} 
          speed={capsuleSpeed} 
          progress={capsuleProgress}
          minimized={isCapsuleMinimized}
        />

        {/* Brightness Indicator HUD */}
        <div 
          className={`absolute left-4 sm:left-6 top-1/2 -translate-y-1/2 z-40 transition-all duration-200 pointer-events-none ${
            showBrightnessIndicator 
              ? 'opacity-100 scale-100 translate-x-0' 
              : 'opacity-0 scale-95 -translate-x-2'
          }`}
        >
          <div className="bg-black/90 border border-white/20 rounded-2xl px-3 py-4 flex flex-col items-center gap-2.5 shadow-[0_8px_32px_rgba(0,0,0,0.6)] min-w-[56px]">
            <div className="p-1.5 rounded-full bg-amber-500/20 text-amber-300">
              {brightness > 100 ? (
                <Sun className="w-5 h-5 animate-pulse text-amber-300" />
              ) : (
                <SunMedium className="w-5 h-5 text-amber-300" />
              )}
            </div>
            <div className="w-2 sm:w-2.5 h-28 bg-white/15 rounded-full overflow-hidden flex flex-col-reverse p-0.5 shadow-inner">
              <div 
                className="w-full bg-gradient-to-t from-amber-400 via-amber-300 to-yellow-100 rounded-full transition-all duration-75 shadow-[0_0_10px_rgba(251,191,36,0.7)]" 
                style={{ height: `${Math.min(100, Math.max(5, (brightness - 10) / 190 * 100))}%` }}
              />
            </div>
            <span className="font-mono text-xs font-bold text-white tracking-wider tabular-nums">
              {brightness}%
            </span>
            <span className="text-[9px] uppercase font-semibold tracking-widest text-white/50 -mt-1">
              Light
            </span>
          </div>
        </div>

        {/* Volume Indicator HUD */}
        <div 
          className={`absolute right-4 sm:right-6 top-1/2 -translate-y-1/2 z-40 transition-all duration-200 pointer-events-none ${
            showVolumeIndicator 
              ? 'opacity-100 scale-100 translate-x-0' 
              : 'opacity-0 scale-95 translate-x-2'
          }`}
        >
          <div className={`border rounded-2xl px-3 py-4 flex flex-col items-center gap-2.5 shadow-[0_8px_32px_rgba(0,0,0,0.6)] min-w-[56px] transition-colors duration-200 ${
            volume > 100 
              ? 'bg-black/95 border-orange-500/60 shadow-[0_0_25px_rgba(249,115,22,0.35)]' 
              : 'bg-black/90 border-white/20'
          }`}>
            <div className={`p-1.5 rounded-full transition-colors duration-200 ${
              volume > 100 
                ? 'bg-orange-500/25 text-orange-400' 
                : volume === 0 
                  ? 'bg-red-500/20 text-red-400' 
                  : 'bg-cyan-500/20 text-cyan-300'
            }`}>
              {volume === 0 ? (
                <VolumeX className="w-5 h-5" />
              ) : volume > 100 ? (
                <Zap className="w-5 h-5 animate-pulse text-orange-400" />
              ) : volume > 50 ? (
                <Volume2 className="w-5 h-5 text-cyan-300" />
              ) : (
                <Volume1 className="w-5 h-5 text-cyan-300" />
              )}
            </div>
            <div className="w-2 sm:w-2.5 h-28 bg-white/15 rounded-full overflow-hidden flex flex-col-reverse p-0.5 shadow-inner">
              <div 
                className={`w-full rounded-full transition-all duration-75 ${
                  volume > 100 
                    ? 'bg-gradient-to-t from-amber-500 via-orange-500 to-rose-500 shadow-[0_0_12px_rgba(249,115,22,0.9)]' 
                    : 'bg-gradient-to-t from-cyan-500 via-blue-400 to-teal-200 shadow-[0_0_10px_rgba(6,182,212,0.6)]'
                }`} 
                style={{ height: `${Math.min(100, Math.max(volume === 0 ? 0 : 5, volume / 2))}%` }}
              />
            </div>
            <span className={`font-mono text-xs font-bold tracking-wider tabular-nums ${
              volume > 100 ? 'text-orange-400 drop-shadow-[0_0_6px_rgba(249,115,22,0.8)]' : 'text-white'
            }`}>
              {volume}%
            </span>
            {volume > 100 ? (
              <span className="text-[8px] uppercase font-black tracking-widest text-orange-400 bg-orange-500/20 border border-orange-500/40 px-1.5 py-0.5 rounded-full -mt-1 animate-pulse">
                BOOST
              </span>
            ) : (
              <span className="text-[9px] uppercase font-semibold tracking-widest text-white/50 -mt-1">
                Vol
              </span>
            )}
          </div>
        </div>

        {!isIframe && hasStarted && !isInNativePip && (
          <PlayerControls
            isVisible={showControls && !activeMenu}
            isPlaying={isPlaying}
            currentTime={timeOffset + currentTime}
            duration={globalDuration !== undefined ? globalDuration : duration}
            title={title}
            skipMarkers={normalizedSkipMarkers}
            isFullscreen={isFullscreen}
            isLocked={isLocked}
            onLockChange={setIsLocked}
            videoStretchMode={videoStretchMode}
            onToggleStretchMode={() => {
              setVideoStretchMode((prev) =>
                prev === 'contain' ? 'fill' : prev === 'fill' ? 'cover' : 'contain'
              );
              handleControlInteraction();
            }}
            videoElement={videoRef.current}
            previewStreamUrl={resolvedStreamUrl}
            posterUrl={posterUrl}
            timeOffset={timeOffset}
            currentLanguage={currentLanguage}
            currentQuality={currentQuality}
            playbackRate={playbackRate}
            onPlayPause={() => {
              handlePlayPause();
              handleControlInteraction();
            }}
            onSeek={(t) => {
              handleSeek(t);
              handleControlInteraction();
            }}
            onRewind10={() => {
              const now = Date.now();
              const effectiveLocalTime = (lastUserSeekTimeRef.current !== null && (now - lastUserSeekTimestampRef.current < 1500))
                ? lastUserSeekTimeRef.current
                : (videoRef.current?.currentTime ?? currentTime);
              const currentGlobal = timeOffset + effectiveLocalTime;
              handleSeek(Math.max(0, currentGlobal - 10));
              handleControlInteraction();
            }}
            onForward10={() => {
              const now = Date.now();
              const effectiveLocalTime = (lastUserSeekTimeRef.current !== null && (now - lastUserSeekTimestampRef.current < 1500))
                ? lastUserSeekTimeRef.current
                : (videoRef.current?.currentTime ?? currentTime);
              const currentGlobal = timeOffset + effectiveLocalTime;
              const maxDur = (globalDuration !== undefined && globalDuration > 0) ? globalDuration : (duration || 999999);
              handleSeek(Math.min(maxDur, currentGlobal + 10));
              handleControlInteraction();
            }}
            onNext={onNext ? () => {
              onNext();
              handleControlInteraction();
            } : undefined}
            onFullscreenToggle={() => {
              handleFullscreen();
              handleControlInteraction();
            }}
            onPipToggle={() => {
              handlePipToggle();
              handleControlInteraction();
            }}
            onSpeedPress={() => {
              setActiveMenu(prev => prev === 'speed' ? null : 'speed');
            }}
            onLanguagePress={availableLanguages.length > 0 ? () => {
              setActiveMenu(prev => prev === 'language' ? null : 'language');
            } : undefined}
            onQualityPress={availableQualities.length > 0 ? () => {
              setActiveMenu(prev => prev === 'quality' ? null : 'quality');
            } : undefined}
            onBack={isFullscreen ? () => {
              handleFullscreen();
              handleControlInteraction();
            } : onBack}
            onScrubStart={() => {
              if (controlsTimeoutRef.current) {
                clearTimeout(controlsTimeoutRef.current);
                controlsTimeoutRef.current = null;
              }
            }}
            onScrubEnd={() => {
              handleControlInteraction();
            }}
          />
        )}

        {/* SLEEK RIGHT-SIDE SLIDE-OVER DRAWERS */}
        <SpeedDrawer
          visible={activeMenu === 'speed'}
          currentSpeed={playbackRate}
          onSelectSpeed={changePlaybackRate}
          onClose={() => setActiveMenu(null)}
        />

        <QualityDrawer
          visible={activeMenu === 'quality'}
          currentQuality={currentQuality}
          availableQualities={availableQualities.filter(q => q !== 'auto')}
          isAutoMode={currentQuality === 'auto'}
          actualQuality={actualQuality}
          onSelectQuality={changeQuality}
          onClose={() => setActiveMenu(null)}
        />

        <AudioLangDrawer
          visible={activeMenu === 'language'}
          currentLanguage={currentLanguage}
          availableLanguages={availableLanguages}
          onSelectLanguage={changeLanguage}
          onClose={() => setActiveMenu(null)}
        />
      </GestureHandler>
    </div>
  );
};

