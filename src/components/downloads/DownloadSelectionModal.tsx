import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  X,
  Download,
  Check,
  Sparkles,
  Film,
  Tv,
  HardDrive,
  CheckSquare,
  Square,
  AlertCircle,
  AlertTriangle,
  Trash2,
  ChevronDown,
  Crown,
  HelpCircle,
} from 'lucide-react';
import { AnimatePresence, motion, useDragControls } from 'motion/react';
import { ContentItem } from '../../types';
import { downloadManager } from '../../services/DownloadManager';
import { SmartStreamService } from '../../services/smartStreamService';
import { NativeBridgeService } from '../../services/nativeBridgeService';
import { ClientHlsDownloader } from '../../services/clientHlsDownloader';

interface DownloadSelectionModalProps {
  visible: boolean;
  content: ContentItem;
  initialSeasonIndex?: number;
  initialEpisodeIndex?: number;
  selectedServer?: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7';
  activePrimaryUrl?: string;
  activeSecondaryUrl?: string;
  activeTertiaryUrl?: string;
  activeQuaternaryUrl?: string;
  activeQuinaryUrl?: string;
  activeSenaryUrl?: string;
  activeSeptenaryUrl?: string;
  activeStreamDuration?: number;
  onClose: () => void;
  onSuccessToast?: (msg: string) => void;
}

interface QualityOptionItem {
  id: string;
  label: string;
  badge: string;
  movieSizeMb: number;
  epSizeMb: number;
  bandwidth: number;
  url: string;
  isLive: boolean;
  serverSource: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7';
}

interface EpisodeResolvedPlan {
  epIndex: number;
  epNumber: number;
  epTitle: string;
  epId: string;
  requestedQuality: string;
  resolvedQuality: string;
  resolvedServer: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7';
  language: string;
  targetUrl: string;
  backupUrl?: string;
  thirdBackupUrl?: string;
  quaternaryBackupUrl?: string;
  quinaryBackupUrl?: string;
  senaryBackupUrl?: string;
  septenaryBackupUrl?: string;
  sizeMb: number;
  status: 'exact' | 'cross_server_exact' | 'fallback_quality' | 'unavailable';
  isFallbackQuality: boolean;
  isCrossServerAuto: boolean;
}

function parseModalDurationSec(val: any): number {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) return Math.round(val);
  if (typeof val === 'string') {
    const s = val.trim();
    if (!s) return 0;
    if (s.includes(':')) {
      const parts = s.split(':').map(Number);
      if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
        return Math.round(parts[0] * 60 + parts[1]);
      }
      if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
        return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
      }
    }
    const num = parseFloat(s);
    if (!isNaN(num) && num > 0) return Math.round(num);
  }
  return 0;
}

function mergeVerifiedAndProbedQualities(verifiedArr: any[] | undefined, probedArr: any[] | undefined): any[] {
  const result: any[] = [];
  const seen = new Set<string>();
  if (Array.isArray(verifiedArr)) {
    for (const item of verifiedArr) {
      const qId = String(item?.id || '').trim();
      if (!qId) continue;
      seen.add(qId.toLowerCase());
      result.push(item);
    }
  }
  if (Array.isArray(probedArr)) {
    for (const item of probedArr) {
      const qId = String(item?.id || '').trim();
      if (!qId || seen.has(qId.toLowerCase())) continue;
      seen.add(qId.toLowerCase());
      result.push(item);
    }
  }
  return result.sort((a, b) => (parseInt(String(b?.id || '0'), 10) || 0) - (parseInt(String(a?.id || '0'), 10) || 0));
}

export const DownloadSelectionModal: React.FC<DownloadSelectionModalProps> = (props) => {
  return (
    <AnimatePresence>
      {props.visible && props.content && <DownloadSelectionModalInner {...props} />}
    </AnimatePresence>
  );
};

const DownloadSelectionModalInner: React.FC<DownloadSelectionModalProps> = ({
  visible = true,
  content,
  initialSeasonIndex = 0,
  initialEpisodeIndex = 0,
  selectedServer = 'server1',
  activePrimaryUrl = '',
  activeSecondaryUrl = '',
  activeTertiaryUrl = '',
  activeQuaternaryUrl = '',
  activeQuinaryUrl = '',
  activeSenaryUrl = '',
  activeSeptenaryUrl = '',
  activeStreamDuration = 0,
  onClose,
  onSuccessToast,
}) => {
  const dragControls = useDragControls();
  const [showHelpConfirmTooltip, setShowHelpConfirmTooltip] = useState(false);

  // Content type evaluation - Precise Movie vs Series / Anime
  const isMovie = useMemo(() => {
    if (!content) return true;
    const cType = (
      content.type ||
      (content as any).media_type ||
      (content as any).uploadMode ||
      (content as any).category ||
      ''
    )
      .toString()
      .toLowerCase();

    const uMode = String((content as any).uploadMode || '').toLowerCase();
    if (cType === 'movie' || cType === 'film' || cType === 'feature' || uMode === 'movie') {
      return true;
    }

    const seasons = content.seasonsData;
    const hasEpisodesInSeasons =
      Array.isArray(seasons) &&
      seasons.some((s) => Array.isArray(s?.episodes) && s.episodes.length > 0);
    const hasEpisodesList =
      Array.isArray(content.episodesList) && content.episodesList.length > 0;

    if (hasEpisodesInSeasons || hasEpisodesList) {
      return false;
    }

    const hasSingleVideoSource = Boolean(
      content.videoUrl ||
        content.qualityLinks ||
        (Array.isArray(content.videoLinks) && content.videoLinks.length > 0) ||
        (Array.isArray((content as any).movieParts) && (content as any).movieParts.length > 0)
    );
    if (hasSingleVideoSource && (typeof content.episodes !== 'number' || content.episodes <= 1)) {
      return true;
    }

    if (cType === 'series' || cType === 'tv' || cType === 'anime' || cType === 'show') {
      return false;
    }

    if (typeof content.episodes === 'number' && content.episodes > 1) {
      return false;
    }

    return true;
  }, [content]);

  const isSeries = !isMovie;

  // 1. Series Season and Episode selection state
  const seasonsData = content.seasonsData || [];
  const [selectedSeasonIdx, setSelectedSeasonIdx] = useState<number>(
    initialSeasonIndex < seasonsData.length ? initialSeasonIndex : 0
  );

  const cleanEpisodeTitle = useCallback(
    (title: string | undefined, epNum: number, seriesTitle?: string): string => {
      if (!title) return `Episode ${epNum}`;
      let t = String(title).trim();
      if (seriesTitle) {
        const esc = seriesTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        t = t.replace(new RegExp(`^${esc}\\s*[-:]?\\s*`, 'i'), '').trim();
      }
      t = t.replace(/^(?:s\d+\s*e\d+|\d+x\d+)\s*[-:]?\s*/i, '').trim();
      t = t.replace(/\s*[-:]?\s*(?:s\d+\s*e\d+|\d+x\d+)$/i, '').trim();
      if (
        !t ||
        t.toLowerCase() === 'null' ||
        t.toLowerCase() === 'undefined' ||
        t.match(/^episode\s*\d+$/i)
      ) {
        return `Episode ${epNum}`;
      }
      return t;
    },
    []
  );

  const currentEpisodes = useMemo(() => {
    if (!isSeries) return [];
    let rawList: any[] = [];
    if (seasonsData.length > 0 && seasonsData[selectedSeasonIdx]?.episodes) {
      rawList = seasonsData[selectedSeasonIdx].episodes;
    } else if (content.episodesList && content.episodesList.length > 0) {
      rawList = content.episodesList;
    } else if (content.type === 'series' && content.episodes && content.episodes > 0) {
      const count = content.episodes;
      return Array.from({ length: count }, (_, i) => ({
        id: `ep-${i + 1}`,
        episodeNumber: i + 1,
        title: `Episode ${i + 1}`,
        duration: content.duration || 1440,
        videoUrl: i === 0 ? content.videoUrl || '' : '',
      }));
    }

    // Auto-detect corrupt/duplicated episodeNumber (e.g. database has episodeNumber === 1 for all episodes)
    const hasDuplicateOnes =
      rawList.length > 1 && rawList.filter((e) => Number(e?.episodeNumber) === 1).length > 1;

    return rawList.map((ep, idx) => {
      let realNum = idx + 1;
      if (!hasDuplicateOnes && ep?.episodeNumber && !isNaN(Number(ep.episodeNumber))) {
        realNum = Number(ep.episodeNumber);
      } else if (typeof ep?.title === 'string') {
        const m = ep.title.match(/(?:episode|\bep|\be|x)\s*(\d+)/i);
        if (m) realNum = parseInt(m[1], 10);
      } else if (typeof ep?.id === 'string') {
        const m = ep.id.match(/-e(\d+)$/i) || ep.id.match(/_(\d+)$/i);
        if (m) realNum = parseInt(m[1], 10);
      } else if (typeof ep?.videoUrl === 'string') {
        const m = ep.videoUrl.match(/(?:-episode-|-(\d+)x)(\d+)/i) || ep.videoUrl.match(/-(\d+)\/?$/);
        if (m) realNum = parseInt(m[2] || m[1], 10);
      }

      let epTitle = ep?.title ? String(ep.title).trim() : '';
      if (!epTitle || epTitle.match(/^(?:season\s*\d+\s*)?episode\s*1$/i)) {
        epTitle = `Episode ${realNum}`;
      } else if (epTitle.match(/\b\d+x\d+\b/i)) {
        epTitle = cleanEpisodeTitle(epTitle, realNum, content.title);
      }

      return {
        ...ep,
        episodeNumber: realNum,
        title: epTitle,
      };
    });
  }, [isSeries, seasonsData, selectedSeasonIdx, content, cleanEpisodeTitle]);

  // Active reference episode for initial probe only (does NOT change on every checkbox tap so UI stays 0ms instant)
  const [focusedEpisodeIdx] = useState<number>(() => {
    return initialEpisodeIndex < currentEpisodes.length ? initialEpisodeIndex : 0;
  });

  // Selected episodes set for batch downloading
  const [selectedEpIndices, setSelectedEpIndices] = useState<Set<number>>(() => {
    const set = new Set<number>();
    const startIdx = initialEpisodeIndex < currentEpisodes.length ? initialEpisodeIndex : 0;
    set.add(startIdx);
    return set;
  });

  // Reset selected episodes when switching seasons
  const handleSelectSeason = (sIdx: number) => {
    setSelectedSeasonIdx(sIdx);
    setSelectedEpIndices(new Set([0]));
    setShowSummaryReview(false);
  };

  // Pre-download summary confirmation step state
  const [showSummaryReview, setShowSummaryReview] = useState<boolean>(false);

  // In-modal server selector
  const [modalServer, setModalServer] = useState<'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7'>(selectedServer || 'server1');

  useEffect(() => {
    setModalServer(selectedServer || 'server1');
  }, [visible, selectedServer]);

  useEffect(() => {
    if (visible) {
      setShowSummaryReview(false);
    }
  }, [visible, content]);

  // Real Device Storage Stats (Android StatFs via NativeBridge or Web StorageManager)
  const [freeStorageGb, setFreeStorageGb] = useState<number | null>(null);

  useEffect(() => {
    if (!visible) return;
    const nativeStats = NativeBridgeService.getDeviceStorageStats();
    if (nativeStats && nativeStats.ok && typeof nativeStats.freeGb === 'number') {
      setFreeStorageGb(nativeStats.freeGb);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
      navigator.storage
        .estimate()
        .then((est) => {
          if (est && typeof est.quota === 'number' && typeof est.usage === 'number') {
            const freeBytes = Math.max(0, est.quota - est.usage);
            setFreeStorageGb(Math.round((freeBytes / (1024 * 1024 * 1024)) * 10) / 10);
          }
        })
        .catch(() => {});
    }
  }, [visible]);

  type ExtractedServerMeta = {
    audioTracks?: string[];
    qualities?: string[];
    downloadQualities?: Array<{ id: string; label: string; sizeMb: number; url?: string; language?: string; format?: string; hevc?: boolean; bandwidth?: number }>;
    videoSources?: Record<string, Record<string, string>>;
    duration?: number;
    isLiveProbed?: boolean;
  };

  const [server1Meta, setServer1Meta] = useState<ExtractedServerMeta | null>(null);
  const [server2Meta, setServer2Meta] = useState<ExtractedServerMeta | null>(null);
  const [server3Meta, setServer3Meta] = useState<ExtractedServerMeta | null>(null);
  const [server4Meta, setServer4Meta] = useState<ExtractedServerMeta | null>(null);
  const [server5Meta, setServer5Meta] = useState<ExtractedServerMeta | null>(null);
  const [server6Meta, setServer6Meta] = useState<ExtractedServerMeta | null>(null);
  const [server7Meta, setServer7Meta] = useState<ExtractedServerMeta | null>(null);
  const [isProbing, setIsProbing] = useState<boolean>(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probeRetryTick, setProbeRetryTick] = useState<number>(0);

  const isQualityKey = (val: string): boolean => {
    if (!val || typeof val !== 'string') return false;
    return /^(\d{3,4}p|4k|2k|8k|hd|fhd|uhd|sd|auto)$/i.test(val.trim());
  };

  const extractCleanQualityId = (rawId?: string, rawLabel?: string): string => {
    const cleanId = String(rawId || '').trim();
    if (isQualityKey(cleanId) && cleanId.toLowerCase() !== 'auto') return cleanId;
    const text = `${cleanId} ${String(rawLabel || '')}`;
    const m = text.match(/\b(2160p|1440p|1080p|720p|480p|360p|240p|4k|2k|8k)\b/i);
    if (m && m[1]) return m[1].toLowerCase() === '2160p' ? '4K' : m[1].toLowerCase();
    return '';
  };

  // Sanitize a qualityLinks dictionary
  const sanitizeQualityDict = (
    rawDict: Record<string, string> | undefined | null,
    _savedArr: any[] | undefined | null
  ): Record<string, string> => {
    if (!rawDict || typeof rawDict !== 'object') return {};
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawDict)) {
      const cleanK = k.trim();
      const cleanV = SmartStreamService.sanitizeStreamUrl(v);
      if (cleanK && cleanV && isQualityKey(cleanK) && cleanK.toLowerCase() !== 'auto') {
        cleaned[cleanK] = cleanV;
      }
    }
    return cleaned;
  };

  /**
   * STRICT URL EXTRACTOR:
   * - When `ep` is provided (Series Episode), NEVER falls back to root `content.videoUrl` / `content.qualityLinks`
   *   (because root `content` links belong to Episode 1 and would cause cross-episode audio/video contamination!).
   * - When `ep` is null (Movie), extracts from `content`.
   */
  const extractUrlsFromItem = (
    ep: any | null,
    useActivePlayerFallback: boolean
  ): { primaryUrl: string; secondaryUrl: string; tertiaryUrl: string; quaternaryUrl: string; quinaryUrl: string; senaryUrl: string; septenaryUrl: string } => {
    const firstFromDict = (dict: any): string => {
      if (!dict || typeof dict !== 'object') return '';
      for (const k of ['1080p', '720p', '480p', '360p', ...Object.keys(dict)]) {
        const val = dict[k];
        if (typeof val === 'string' && val.trim().length > 0) return val.trim();
      }
      return '';
    };

    const firstFromSources = (sources: any): string => {
      if (!sources || typeof sources !== 'object') return '';
      for (const k of Object.keys(sources)) {
        const entry = sources[k];
        if (typeof entry === 'string' && entry.trim().length > 0) return entry.trim();
        if (entry && typeof entry === 'object') {
          const nested = firstFromDict(entry);
          if (nested) return nested;
        }
      }
      return '';
    };

    let pUrl = '';
    let sUrl = '';
    let tUrl = '';
    let qUrl = '';
    let qiUrl = '';

    if (ep) {
      // Strictly inspect THIS episode only — never fall back to root content!
      const epPart0 =
        Array.isArray(ep?.videoLinks) && ep.videoLinks.length > 0 && typeof ep.videoLinks[0] === 'object'
          ? ep.videoLinks[0]
          : null;

      pUrl =
        firstFromDict(ep.qualityLinks) ||
        ep.videoUrl ||
        ep.streamUrl ||
        ep.url ||
        firstFromSources(ep.videoSources) ||
        firstFromDict(epPart0?.qualityLinks) ||
        epPart0?.videoUrl ||
        firstFromSources(epPart0?.videoSources) ||
        (typeof ep?.videoLinks?.[0] === 'string' ? ep.videoLinks[0] : '') ||
        '';

      sUrl =
        firstFromDict(ep.secondaryServerQualityLinks) ||
        firstFromDict(ep.secondaryQualityLinks) ||
        ep.secondaryServerUrl ||
        ep.secondaryVideoUrl ||
        ep.secondaryUrl ||
        firstFromDict(epPart0?.secondaryServerQualityLinks) ||
        firstFromDict(epPart0?.secondaryQualityLinks) ||
        epPart0?.secondaryServerUrl ||
        epPart0?.secondaryVideoUrl ||
        epPart0?.secondaryUrl ||
        '';

      tUrl =
        firstFromDict(ep.tertiaryServerQualityLinks) ||
        firstFromDict(ep.tertiaryQualityLinks) ||
        firstFromDict(ep.redflixQualityLinks) ||
        ep.tertiaryServerUrl ||
        ep.tertiaryVideoUrl ||
        ep.tertiaryUrl ||
        ep.redflixUrl ||
        firstFromDict(epPart0?.tertiaryServerQualityLinks) ||
        firstFromDict(epPart0?.tertiaryQualityLinks) ||
        firstFromDict(epPart0?.redflixQualityLinks) ||
        epPart0?.tertiaryServerUrl ||
        epPart0?.tertiaryVideoUrl ||
        epPart0?.tertiaryUrl ||
        epPart0?.redflixUrl ||
        '';

      qUrl =
        firstFromDict(ep.quaternaryServerQualityLinks) ||
        firstFromDict(ep.quaternaryQualityLinks) ||
        firstFromDict(ep.toonixQualityLinks) ||
        ep.quaternaryServerUrl ||
        ep.quaternaryVideoUrl ||
        ep.quaternaryUrl ||
        ep.toonixUrl ||
        firstFromDict(epPart0?.quaternaryServerQualityLinks) ||
        firstFromDict(epPart0?.quaternaryQualityLinks) ||
        firstFromDict(epPart0?.toonixQualityLinks) ||
        epPart0?.quaternaryServerUrl ||
        epPart0?.quaternaryVideoUrl ||
        epPart0?.quaternaryUrl ||
        epPart0?.toonixUrl ||
        '';

      qiUrl =
        firstFromDict(ep.quinaryServerQualityLinks) ||
        firstFromDict(ep.quinaryQualityLinks) ||
        firstFromDict(ep.ghostflixQualityLinks) ||
        ep.quinaryServerUrl ||
        ep.quinaryVideoUrl ||
        ep.quinaryUrl ||
        ep.ghostflixUrl ||
        firstFromSources(ep.quinaryVideoSources) ||
        firstFromSources(ep.ghostflixVideoSources) ||
        firstFromDict(epPart0?.quinaryServerQualityLinks) ||
        firstFromDict(epPart0?.quinaryQualityLinks) ||
        firstFromDict(epPart0?.ghostflixQualityLinks) ||
        epPart0?.quinaryServerUrl ||
        epPart0?.quinaryVideoUrl ||
        epPart0?.quinaryUrl ||
        epPart0?.ghostflixUrl ||
        firstFromSources(epPart0?.quinaryVideoSources) ||
        firstFromSources(epPart0?.ghostflixVideoSources) ||
        '';
    } else {
      // Movie: inspect content-level fields
      const contentPart0 =
        Array.isArray((content as any)?.videoLinks) &&
        (content as any).videoLinks.length > 0 &&
        typeof (content as any).videoLinks[0] === 'object'
          ? (content as any).videoLinks[0]
          : null;
      const moviePart0 =
        Array.isArray((content as any)?.movieParts) &&
        (content as any).movieParts.length > 0 &&
        typeof (content as any).movieParts[0] === 'object'
          ? (content as any).movieParts[0]
          : null;

      pUrl =
        firstFromDict(content.qualityLinks) ||
        firstFromDict(contentPart0?.qualityLinks) ||
        firstFromDict(moviePart0?.qualityLinks) ||
        contentPart0?.videoUrl ||
        moviePart0?.videoUrl ||
        content.videoUrl ||
        (content as any).streamUrl ||
        firstFromSources(content.videoSources) ||
        firstFromSources(contentPart0?.videoSources) ||
        firstFromSources(moviePart0?.videoSources) ||
        (typeof (content as any)?.videoLinks?.[0] === 'string' ? (content as any).videoLinks[0] : '') ||
        '';

      sUrl =
        firstFromDict((content as any).secondaryServerQualityLinks) ||
        firstFromDict(content.secondaryQualityLinks) ||
        firstFromDict(contentPart0?.secondaryServerQualityLinks) ||
        firstFromDict(contentPart0?.secondaryQualityLinks) ||
        firstFromDict(moviePart0?.secondaryServerQualityLinks) ||
        firstFromDict(moviePart0?.secondaryQualityLinks) ||
        contentPart0?.secondaryServerUrl ||
        contentPart0?.secondaryVideoUrl ||
        contentPart0?.secondaryUrl ||
        moviePart0?.secondaryServerUrl ||
        moviePart0?.secondaryVideoUrl ||
        moviePart0?.secondaryUrl ||
        (content as any).secondaryServerUrl ||
        content.secondaryVideoUrl ||
        (content as any).secondaryUrl ||
        '';

      tUrl =
        firstFromDict((content as any).tertiaryServerQualityLinks) ||
        firstFromDict(content.tertiaryQualityLinks) ||
        firstFromDict((content as any).redflixQualityLinks) ||
        firstFromDict(contentPart0?.tertiaryServerQualityLinks) ||
        firstFromDict(contentPart0?.tertiaryQualityLinks) ||
        firstFromDict(contentPart0?.redflixQualityLinks) ||
        firstFromDict(moviePart0?.tertiaryServerQualityLinks) ||
        firstFromDict(moviePart0?.tertiaryQualityLinks) ||
        firstFromDict(moviePart0?.redflixQualityLinks) ||
        contentPart0?.tertiaryServerUrl ||
        contentPart0?.tertiaryVideoUrl ||
        contentPart0?.tertiaryUrl ||
        contentPart0?.redflixUrl ||
        moviePart0?.tertiaryServerUrl ||
        moviePart0?.tertiaryVideoUrl ||
        moviePart0?.tertiaryUrl ||
        moviePart0?.redflixUrl ||
        (content as any).tertiaryServerUrl ||
        content.tertiaryVideoUrl ||
        (content as any).tertiaryUrl ||
        (content as any).redflixUrl ||
        '';

      qUrl =
        firstFromDict((content as any).quaternaryServerQualityLinks) ||
        firstFromDict((content as any).quaternaryQualityLinks) ||
        firstFromDict((content as any).toonixQualityLinks) ||
        firstFromDict(contentPart0?.quaternaryServerQualityLinks) ||
        firstFromDict(contentPart0?.quaternaryQualityLinks) ||
        firstFromDict(contentPart0?.toonixQualityLinks) ||
        firstFromDict(moviePart0?.quaternaryServerQualityLinks) ||
        firstFromDict(moviePart0?.quaternaryQualityLinks) ||
        firstFromDict(moviePart0?.toonixQualityLinks) ||
        contentPart0?.quaternaryServerUrl ||
        contentPart0?.quaternaryVideoUrl ||
        contentPart0?.quaternaryUrl ||
        contentPart0?.toonixUrl ||
        moviePart0?.quaternaryServerUrl ||
        moviePart0?.quaternaryVideoUrl ||
        moviePart0?.quaternaryUrl ||
        moviePart0?.toonixUrl ||
        (content as any).quaternaryServerUrl ||
        (content as any).quaternaryVideoUrl ||
        (content as any).quaternaryUrl ||
        (content as any).toonixUrl ||
        '';

      qiUrl =
        firstFromDict((content as any).quinaryServerQualityLinks) ||
        firstFromDict((content as any).quinaryQualityLinks) ||
        firstFromDict((content as any).ghostflixQualityLinks) ||
        firstFromDict(contentPart0?.quinaryServerQualityLinks) ||
        firstFromDict(contentPart0?.quinaryQualityLinks) ||
        firstFromDict(contentPart0?.ghostflixQualityLinks) ||
        firstFromDict(moviePart0?.quinaryServerQualityLinks) ||
        firstFromDict(moviePart0?.quinaryQualityLinks) ||
        firstFromDict(moviePart0?.ghostflixQualityLinks) ||
        contentPart0?.quinaryServerUrl ||
        contentPart0?.quinaryVideoUrl ||
        contentPart0?.quinaryUrl ||
        contentPart0?.ghostflixUrl ||
        moviePart0?.quinaryServerUrl ||
        moviePart0?.quinaryVideoUrl ||
        moviePart0?.quinaryUrl ||
        moviePart0?.ghostflixUrl ||
        (content as any).quinaryServerUrl ||
        (content as any).quinaryVideoUrl ||
        (content as any).quinaryUrl ||
        (content as any).ghostflixUrl ||
        firstFromSources((content as any).quinaryVideoSources) ||
        firstFromSources((content as any).ghostflixVideoSources) ||
        firstFromSources(contentPart0?.quinaryVideoSources) ||
        firstFromSources(moviePart0?.quinaryVideoSources) ||
        '';

      if (useActivePlayerFallback) {
        if (!pUrl && activePrimaryUrl) pUrl = activePrimaryUrl;
        if (!sUrl && activeSecondaryUrl) sUrl = activeSecondaryUrl;
        if (!tUrl && activeTertiaryUrl) tUrl = activeTertiaryUrl;
        if (!qUrl && activeQuaternaryUrl) qUrl = activeQuaternaryUrl;
        if (!qiUrl && activeQuinaryUrl) qiUrl = activeQuinaryUrl;
      }
    }

    let s6Url = '';
    let s7Url = '';
    const sSources: any[] = ep ? [ep, Array.isArray(ep?.videoLinks) ? ep.videoLinks[0] : null] : [
      Array.isArray(content?.videoLinks) ? content.videoLinks[0] : null,
      Array.isArray((content as any)?.movieParts) ? (content as any).movieParts[0] : null,
      content,
    ];
    for (const src of sSources) {
      if (!src || typeof src !== 'object') continue;
      if (!s6Url) {
        s6Url =
          firstFromDict(src.senaryServerQualityLinks) ||
          firstFromDict(src.senaryQualityLinks) ||
          firstFromDict(src.sevenReelsQualityLinks) ||
          src.senaryServerUrl ||
          src.senaryVideoUrl ||
          src.sevenReelsUrl ||
          src.senaryUrl ||
          firstFromSources(src.senaryVideoSources) ||
          firstFromSources(src.sevenReelsVideoSources) ||
          '';
      }
      if (!s7Url) {
        s7Url =
          firstFromDict(src.septenaryServerQualityLinks) ||
          firstFromDict(src.septenaryQualityLinks) ||
          firstFromDict(src.toonPlayQualityLinks) ||
          src.septenaryServerUrl ||
          src.septenaryVideoUrl ||
          src.toonPlayUrl ||
          src.septenaryUrl ||
          firstFromSources(src.septenaryVideoSources) ||
          firstFromSources(src.toonPlayVideoSources) ||
          '';
      }
    }
    if (useActivePlayerFallback) {
      if (!s6Url && activeSenaryUrl) s6Url = activeSenaryUrl;
      if (!s7Url && activeSeptenaryUrl) s7Url = activeSeptenaryUrl;
    }

    return {
      primaryUrl: SmartStreamService.sanitizeStreamUrl(pUrl),
      secondaryUrl: SmartStreamService.sanitizeStreamUrl(sUrl),
      tertiaryUrl: SmartStreamService.sanitizeStreamUrl(tUrl),
      quaternaryUrl: SmartStreamService.sanitizeStreamUrl(qUrl),
      quinaryUrl: SmartStreamService.sanitizeStreamUrl(qiUrl),
      senaryUrl: SmartStreamService.sanitizeStreamUrl(s6Url),
      septenaryUrl: SmartStreamService.sanitizeStreamUrl(s7Url),
    };
  };

  // Determine available server URLs across Movie or Season Episodes
  const { primaryUrl, secondaryUrl, tertiaryUrl, quaternaryUrl, quinaryUrl, senaryUrl, septenaryUrl, hasServer1, hasServer2, hasServer3, hasServer4, hasServer5, hasServer6, hasServer7 } = useMemo(() => {
    if (isMovie) {
      const { primaryUrl: pUrl, secondaryUrl: sUrl, tertiaryUrl: tUrl, quaternaryUrl: qUrl, quinaryUrl: qiUrl, senaryUrl: s6Url, septenaryUrl: s7Url } = extractUrlsFromItem(null, true);
      return {
        primaryUrl: pUrl,
        secondaryUrl: sUrl,
        tertiaryUrl: tUrl,
        quaternaryUrl: qUrl,
        quinaryUrl: qiUrl,
        senaryUrl: s6Url,
        septenaryUrl: s7Url,
        hasServer1: Boolean(pUrl && pUrl.length > 0),
        hasServer2: Boolean(sUrl && sUrl.length > 0),
        hasServer3: Boolean(tUrl && tUrl.length > 0),
        hasServer4: Boolean(qUrl && qUrl.length > 0),
        hasServer5: Boolean(qiUrl && qiUrl.length > 0),
        hasServer6: Boolean(s6Url && s6Url.length > 0),
        hasServer7: Boolean(s7Url && s7Url.length > 0),
      };
    }

    const activeEp = currentEpisodes[focusedEpisodeIdx] || currentEpisodes[0] || null;
    const { primaryUrl: fPUrl, secondaryUrl: fSUrl, tertiaryUrl: fTUrl, quaternaryUrl: fQUrl, quinaryUrl: fQiUrl, senaryUrl: fS6Url, septenaryUrl: fS7Url } = extractUrlsFromItem(activeEp, false);

    let anyS1 = Boolean(fPUrl);
    let anyS2 = Boolean(fSUrl);
    let anyS3 = Boolean(fTUrl);
    let anyS4 = Boolean(fQUrl);
    let anyS5 = Boolean(fQiUrl);
    let anyS6 = Boolean(fS6Url);
    let anyS7 = Boolean(fS7Url);
    for (const ep of currentEpisodes) {
      if (anyS1 && anyS2 && anyS3 && anyS4 && anyS5 && anyS6 && anyS7) break;
      const u = extractUrlsFromItem(ep, false);
      if (u.primaryUrl) anyS1 = true;
      if (u.secondaryUrl) anyS2 = true;
      if (u.tertiaryUrl) anyS3 = true;
      if (u.quaternaryUrl) anyS4 = true;
      if (u.quinaryUrl) anyS5 = true;
      if (u.senaryUrl) anyS6 = true;
      if (u.septenaryUrl) anyS7 = true;
    }

    return {
      primaryUrl: fPUrl,
      secondaryUrl: fSUrl,
      tertiaryUrl: fTUrl,
      quaternaryUrl: fQUrl,
      quinaryUrl: fQiUrl,
      senaryUrl: fS6Url,
      septenaryUrl: fS7Url,
      hasServer1: anyS1,
      hasServer2: anyS2,
      hasServer3: anyS3,
      hasServer4: anyS4,
      hasServer5: anyS5,
      hasServer6: anyS6,
      hasServer7: anyS7,
    };
  }, [isMovie, currentEpisodes, focusedEpisodeIdx, content, activePrimaryUrl, activeSecondaryUrl, activeTertiaryUrl, activeQuaternaryUrl, activeQuinaryUrl, activeSenaryUrl, activeSeptenaryUrl]);

  // Helper to probe a single server URL (0ms if cached in SmartStreamService)
  const probeSingleServerUrl = async (
    targetUrl: string,
    requestedDur: number
  ): Promise<ExtractedServerMeta | null> => {
    if (!targetUrl) return null;
    const scopedMetaKey = `${content.id}_s${selectedSeasonIdx}_e${focusedEpisodeIdx}_${targetUrl}`;
    try {
      const cachedMeta = SmartStreamService.getCachedStreamMeta(scopedMetaKey);
      if (
        cachedMeta &&
        Array.isArray(cachedMeta.downloadQualities) &&
        cachedMeta.downloadQualities.length > 0
      ) {
        return {
          audioTracks: cachedMeta.audioTracks,
          qualities: cachedMeta.qualities,
          downloadQualities: cachedMeta.downloadQualities,
          duration: cachedMeta.duration || requestedDur,
          isLiveProbed: true,
        };
      }

      const cachedM3u8 =
        SmartStreamService.getCachedStreamUrl(targetUrl) ||
        (targetUrl.toLowerCase().includes('.m3u8') ||
          targetUrl.toLowerCase().includes('/api/stream/s/') ||
          targetUrl.toLowerCase().includes('workers.dev/ep/') ||
          targetUrl.toLowerCase().includes('vidbolt.xyz/m/') ||
          targetUrl.toLowerCase().includes('stream.vidbolt.xyz/v/')
          ? targetUrl
          : null);

      if (cachedM3u8) {
        const directParsed = await ClientHlsDownloader.probeMasterPlaylist(cachedM3u8, requestedDur);
        if (directParsed && directParsed.downloadQualities.length > 0) {
          SmartStreamService.setCachedStreamMeta(scopedMetaKey, directParsed);
          SmartStreamService.setCachedStreamMeta(targetUrl, directParsed);
          return {
            audioTracks: directParsed.audioTracks,
            qualities: directParsed.qualities,
            downloadQualities: directParsed.downloadQualities,
            duration: directParsed.duration,
            isLiveProbed: true,
          };
        }
      }

      if (NativeBridgeService.isRunningInKotlinApp()) {
        const nativeMeta = await NativeBridgeService.extractStreamNative(targetUrl, requestedDur);
        if (nativeMeta && nativeMeta.ok) {
          const metaObj = {
            audioTracks: nativeMeta.audioTracks,
            qualities: nativeMeta.qualities,
            downloadQualities: nativeMeta.downloadQualities,
            duration: nativeMeta.duration,
          };
          SmartStreamService.setCachedStreamMeta(scopedMetaKey, metaObj);
          SmartStreamService.setCachedStreamMeta(targetUrl, metaObj);
          return {
            ...metaObj,
            isLiveProbed: true,
          };
        }
      }

      const resolved = await SmartStreamService.resolveStream(targetUrl, { forceRefresh: false });
      if (resolved && resolved.streamUrl && !resolved.isEmbed) {
        const lowerResUrl = resolved.streamUrl.toLowerCase();
        const isResolvedHls =
          lowerResUrl.includes('.m3u8') ||
          lowerResUrl.includes('/api/stream/s/') ||
          lowerResUrl.includes('workers.dev/ep/') ||
          lowerResUrl.includes('vidbolt.xyz/m/') ||
          lowerResUrl.includes('stream.vidbolt.xyz/v/');
        if (isResolvedHls) {
          const parsedAfterResolve = await ClientHlsDownloader.probeMasterPlaylist(
            resolved.streamUrl,
            requestedDur
          );
          if (parsedAfterResolve && parsedAfterResolve.downloadQualities.length > 0) {
            SmartStreamService.setCachedStreamMeta(scopedMetaKey, parsedAfterResolve);
            SmartStreamService.setCachedStreamMeta(targetUrl, parsedAfterResolve);
            return {
              audioTracks: parsedAfterResolve.audioTracks,
              qualities: parsedAfterResolve.qualities,
              downloadQualities: parsedAfterResolve.downloadQualities,
              duration: parsedAfterResolve.duration,
              isLiveProbed: true,
            };
          }
        } else {
          // Direct MP4 / MKV / Streamtape stream: read cached meta populated during extraction
          const directMeta = SmartStreamService.getCachedStreamMeta(targetUrl);
          if (directMeta) {
            return {
              audioTracks: directMeta.audioTracks,
              qualities: directMeta.qualities,
              downloadQualities: directMeta.downloadQualities,
              videoSources: directMeta.videoSources,
              duration: directMeta.duration || requestedDur,
              isLiveProbed: true,
            };
          }
        }
      }
    } catch (err) {
      console.warn('[DownloadModal] Server probe warning:', err);
    }
    return null;
  };

  // Probe ONLY when no Admin-verified downloadQualities exist (instant 0ms when verified!)
  useEffect(() => {
    let isCancelled = false;
    const activeEp = isSeries ? currentEpisodes[focusedEpisodeIdx] : null;
    const parsedVerifiedDur = parseModalDurationSec(
      isSeries ? (activeEp as any)?.verifiedDuration : (content as any)?.verifiedDuration
    );
    const rawDurNum = Number((isSeries ? activeEp?.duration : content.duration) || 0);
    const requestedDur =
      parsedVerifiedDur ||
      (rawDurNum > 0 && rawDurNum !== 1400 ? rawDurNum : Math.round(activeStreamDuration || 0)) ||
      rawDurNum ||
      0;

    setServer1Meta(null);
    setServer2Meta(null);
    setServer3Meta(null);
    setServer4Meta(null);
    setServer5Meta(null);
    setServer6Meta(null);
    setServer7Meta(null);
    setProbeError(null);

    const contentPart0 =
      Array.isArray((content as any)?.videoLinks) &&
      (content as any).videoLinks.length > 0 &&
      typeof (content as any).videoLinks[0] === 'object'
        ? (content as any).videoLinks[0]
        : null;
    const moviePart0 =
      Array.isArray((content as any)?.movieParts) &&
      (content as any).movieParts.length > 0 &&
      typeof (content as any).movieParts[0] === 'object'
        ? (content as any).movieParts[0]
        : null;
    const epPart0 =
      Array.isArray(activeEp?.videoLinks) &&
      activeEp.videoLinks.length > 0 &&
      typeof activeEp.videoLinks[0] === 'object'
        ? activeEp.videoLinks[0]
        : null;

    const existingS1Dl = isSeries
      ? (activeEp as any)?.downloadQualities || (activeEp as any)?.verifiedDownloadQualities || epPart0?.downloadQualities
      : (content as any)?.downloadQualities ||
        (content as any)?.verifiedDownloadQualities ||
        contentPart0?.downloadQualities ||
        moviePart0?.downloadQualities;
    const existingS2Dl = isSeries
      ? (activeEp as any)?.secondaryDownloadQualities || epPart0?.secondaryDownloadQualities
      : (content as any)?.secondaryDownloadQualities ||
        contentPart0?.secondaryDownloadQualities ||
        moviePart0?.secondaryDownloadQualities;
    const existingS3Dl = isSeries
      ? (activeEp as any)?.tertiaryDownloadQualities || epPart0?.tertiaryDownloadQualities
      : (content as any)?.tertiaryDownloadQualities ||
        contentPart0?.tertiaryDownloadQualities ||
        moviePart0?.tertiaryDownloadQualities;
    const existingS4Dl = isSeries
      ? (activeEp as any)?.quaternaryDownloadQualities ||
        (activeEp as any)?.toonixDownloadQualities ||
        epPart0?.quaternaryDownloadQualities ||
        epPart0?.toonixDownloadQualities
      : (content as any)?.quaternaryDownloadQualities ||
        (content as any)?.toonixDownloadQualities ||
        contentPart0?.quaternaryDownloadQualities ||
        contentPart0?.toonixDownloadQualities ||
        moviePart0?.quaternaryDownloadQualities ||
        moviePart0?.toonixDownloadQualities;
    const existingS5Dl = isSeries
      ? (activeEp as any)?.quinaryDownloadQualities ||
        (activeEp as any)?.ghostflixDownloadQualities ||
        epPart0?.quinaryDownloadQualities ||
        epPart0?.ghostflixDownloadQualities
      : (content as any)?.quinaryDownloadQualities ||
        (content as any)?.ghostflixDownloadQualities ||
        contentPart0?.quinaryDownloadQualities ||
        contentPart0?.ghostflixDownloadQualities ||
        moviePart0?.quinaryDownloadQualities ||
        moviePart0?.ghostflixDownloadQualities;
    const existingS6Dl = isSeries
      ? (activeEp as any)?.senaryDownloadQualities || (activeEp as any)?.sevenReelsDownloadQualities || epPart0?.senaryDownloadQualities || epPart0?.sevenReelsDownloadQualities
      : (content as any)?.senaryDownloadQualities || (content as any)?.sevenReelsDownloadQualities || contentPart0?.senaryDownloadQualities || moviePart0?.senaryDownloadQualities;
    const existingS7Dl = isSeries
      ? (activeEp as any)?.septenaryDownloadQualities || (activeEp as any)?.toonPlayDownloadQualities || epPart0?.septenaryDownloadQualities || epPart0?.toonPlayDownloadQualities
      : (content as any)?.septenaryDownloadQualities || (content as any)?.toonPlayDownloadQualities || contentPart0?.septenaryDownloadQualities || moviePart0?.septenaryDownloadQualities;

    const existingS1Audios = isSeries
      ? (activeEp as any)?.verifiedDownloadLanguages ||
        (activeEp as any)?.downloadAudioTracks ||
        (activeEp as any)?.audioTracks ||
        epPart0?.verifiedDownloadLanguages ||
        epPart0?.audioTracks
      : (content as any)?.verifiedDownloadLanguages ||
        (content as any)?.downloadAudioTracks ||
        (content as any)?.audioTracks ||
        contentPart0?.verifiedDownloadLanguages ||
        contentPart0?.audioTracks ||
        moviePart0?.verifiedDownloadLanguages;
    const existingS2Audios = isSeries
      ? (activeEp as any)?.secondaryAudioTracks || epPart0?.secondaryAudioTracks
      : (content as any)?.secondaryAudioTracks ||
        contentPart0?.secondaryAudioTracks ||
        moviePart0?.secondaryAudioTracks;
    const existingS3Audios = isSeries
      ? (activeEp as any)?.tertiaryAudioTracks || epPart0?.tertiaryAudioTracks
      : (content as any)?.tertiaryAudioTracks ||
        contentPart0?.tertiaryAudioTracks ||
        moviePart0?.tertiaryAudioTracks;
    const existingS4Audios = isSeries
      ? (activeEp as any)?.quaternaryAudioTracks ||
        (activeEp as any)?.toonixAudioTracks ||
        epPart0?.quaternaryAudioTracks ||
        epPart0?.toonixAudioTracks
      : (content as any)?.quaternaryAudioTracks ||
        (content as any)?.toonixAudioTracks ||
        contentPart0?.quaternaryAudioTracks ||
        contentPart0?.toonixAudioTracks ||
        moviePart0?.quaternaryAudioTracks ||
        moviePart0?.toonixAudioTracks;
    const existingS5Audios = isSeries
      ? (activeEp as any)?.quinaryAudioTracks ||
        (activeEp as any)?.ghostflixAudioTracks ||
        epPart0?.quinaryAudioTracks ||
        epPart0?.ghostflixAudioTracks
      : (content as any)?.quinaryAudioTracks ||
        (content as any)?.ghostflixAudioTracks ||
        contentPart0?.quinaryAudioTracks ||
        contentPart0?.ghostflixAudioTracks ||
        moviePart0?.quinaryAudioTracks ||
        moviePart0?.ghostflixAudioTracks;
    const existingS6Audios = isSeries
      ? (activeEp as any)?.senaryAudioTracks || (activeEp as any)?.sevenReelsAudioTracks || epPart0?.senaryAudioTracks || epPart0?.sevenReelsAudioTracks
      : (content as any)?.senaryAudioTracks || (content as any)?.sevenReelsAudioTracks || contentPart0?.senaryAudioTracks || moviePart0?.senaryAudioTracks;
    const existingS7Audios = isSeries
      ? (activeEp as any)?.septenaryAudioTracks || (activeEp as any)?.toonPlayAudioTracks || epPart0?.septenaryAudioTracks || epPart0?.toonPlayAudioTracks
      : (content as any)?.septenaryAudioTracks || (content as any)?.toonPlayAudioTracks || contentPart0?.septenaryAudioTracks || moviePart0?.septenaryAudioTracks;

    const hasVerifiedS1 = Array.isArray(existingS1Dl) && existingS1Dl.length > 0;
    const hasVerifiedS2 = Array.isArray(existingS2Dl) && existingS2Dl.length > 0;
    const hasVerifiedS3 = Array.isArray(existingS3Dl) && existingS3Dl.length > 0;
    const hasVerifiedS4 = Array.isArray(existingS4Dl) && existingS4Dl.length > 0;
    const hasVerifiedS5 = Array.isArray(existingS5Dl) && existingS5Dl.length > 0;
    const hasVerifiedS6 = Array.isArray(existingS6Dl) && existingS6Dl.length > 0;
    const hasVerifiedS7 = Array.isArray(existingS7Dl) && existingS7Dl.length > 0;

    if (hasVerifiedS1) {
      setServer1Meta({
        downloadQualities: existingS1Dl,
        audioTracks: Array.isArray(existingS1Audios) ? existingS1Audios : undefined,
        duration: requestedDur,
        isLiveProbed: true,
      });
    }
    if (hasVerifiedS2) {
      setServer2Meta({
        downloadQualities: existingS2Dl,
        audioTracks: Array.isArray(existingS2Audios) ? existingS2Audios : undefined,
        duration: requestedDur,
        isLiveProbed: true,
      });
    }
    if (hasVerifiedS3) {
      setServer3Meta({
        downloadQualities: existingS3Dl,
        audioTracks: Array.isArray(existingS3Audios) ? existingS3Audios : undefined,
        duration: requestedDur,
        isLiveProbed: true,
      });
    }
    if (hasVerifiedS4) {
      setServer4Meta({
        downloadQualities: existingS4Dl,
        audioTracks: Array.isArray(existingS4Audios) ? existingS4Audios : undefined,
        duration: requestedDur,
        isLiveProbed: true,
      });
    }
    if (hasVerifiedS5) {
      setServer5Meta({
        downloadQualities: existingS5Dl,
        audioTracks: Array.isArray(existingS5Audios) ? existingS5Audios : undefined,
        duration: requestedDur,
        isLiveProbed: true,
      });
    }
    if (hasVerifiedS6) {
      setServer6Meta({
        downloadQualities: existingS6Dl,
        audioTracks: Array.isArray(existingS6Audios) ? existingS6Audios : undefined,
        duration: requestedDur,
        isLiveProbed: true,
      });
    }
    if (hasVerifiedS7) {
      setServer7Meta({
        downloadQualities: existingS7Dl,
        audioTracks: Array.isArray(existingS7Audios) ? existingS7Audios : undefined,
        duration: requestedDur,
        isLiveProbed: true,
      });
    }

    const needS1Probe = Boolean(
      primaryUrl &&
        (!hasVerifiedS1 ||
          existingS1Dl.length <= 1 ||
          !Array.isArray(existingS1Audios) ||
          existingS1Audios.length === 0)
    );
    const needS2Probe = Boolean(
      secondaryUrl &&
        (!hasVerifiedS2 ||
          existingS2Dl.length <= 1 ||
          !Array.isArray(existingS2Audios) ||
          existingS2Audios.length === 0)
    );
    const needS3Probe = Boolean(tertiaryUrl && (!hasVerifiedS3 || existingS3Dl.length <= 1));
    const needS4Probe = Boolean(quaternaryUrl && (!hasVerifiedS4 || existingS4Dl.length <= 1));
    const needS5Probe = Boolean(quinaryUrl && (!hasVerifiedS5 || existingS5Dl.length <= 1) && modalServer === 'server5');
    const needS6Probe = Boolean(senaryUrl && (!hasVerifiedS6 || existingS6Dl.length <= 1) && modalServer === 'server6');
    const needS7Probe = Boolean(septenaryUrl && (!hasVerifiedS7 || existingS7Dl.length <= 1) && modalServer === 'server7');

    if (!needS1Probe && !needS2Probe && !needS3Probe && !needS4Probe && !needS5Probe && !needS6Probe && !needS7Probe) {
      setIsProbing(false);
      return;
    }

    const deferTimer = setTimeout(async () => {
      if (isCancelled) return;
      if (
        (modalServer === 'server1' && !hasVerifiedS1) ||
        (modalServer === 'server2' && !hasVerifiedS2) ||
        (modalServer === 'server3' && !hasVerifiedS3) ||
        (modalServer === 'server4' && !hasVerifiedS4) ||
        (modalServer === 'server5' && !hasVerifiedS5) ||
        (modalServer === 'server6' && !hasVerifiedS6) ||
        (modalServer === 'server7' && !hasVerifiedS7)
      ) {
        setIsProbing(true);
      }
      try {
        const [s1, s2, s3, s4, s5, s6, s7] = await Promise.all([
          needS1Probe
            ? probeSingleServerUrl(primaryUrl, requestedDur).then((res) => {
                if (!isCancelled && res) {
                  setServer1Meta((prev) => ({
                    downloadQualities: mergeVerifiedAndProbedQualities(
                      prev?.downloadQualities,
                      res.downloadQualities
                    ),
                    audioTracks:
                      Array.isArray(prev?.audioTracks) && prev!.audioTracks!.length > 0
                        ? prev!.audioTracks
                        : res.audioTracks,
                    duration: res.duration || prev?.duration || requestedDur,
                    isLiveProbed: true,
                  }));
                }
                return res;
              })
            : Promise.resolve(null),
          needS2Probe
            ? probeSingleServerUrl(secondaryUrl, requestedDur).then((res) => {
                if (!isCancelled && res) {
                  setServer2Meta((prev) => ({
                    downloadQualities: mergeVerifiedAndProbedQualities(
                      prev?.downloadQualities,
                      res.downloadQualities
                    ),
                    audioTracks:
                      Array.isArray(prev?.audioTracks) && prev!.audioTracks!.length > 0
                        ? prev!.audioTracks
                        : res.audioTracks,
                    duration: res.duration || prev?.duration || requestedDur,
                    isLiveProbed: true,
                  }));
                }
                return res;
              })
            : Promise.resolve(null),
          needS3Probe
            ? probeSingleServerUrl(tertiaryUrl, requestedDur).then((res) => {
                if (!isCancelled && res) {
                  setServer3Meta((prev) => ({
                    downloadQualities: mergeVerifiedAndProbedQualities(
                      prev?.downloadQualities,
                      res.downloadQualities
                    ),
                    audioTracks:
                      Array.isArray(prev?.audioTracks) && prev!.audioTracks!.length > 0
                        ? prev!.audioTracks
                        : res.audioTracks,
                    videoSources: res.videoSources || prev?.videoSources,
                    duration: res.duration || prev?.duration || requestedDur,
                    isLiveProbed: true,
                  }));
                }
                return res;
              })
            : Promise.resolve(null),
          needS4Probe
            ? probeSingleServerUrl(quaternaryUrl, requestedDur).then((res) => {
                if (!isCancelled && res) {
                  setServer4Meta((prev) => ({
                    downloadQualities: mergeVerifiedAndProbedQualities(
                      prev?.downloadQualities,
                      res.downloadQualities
                    ),
                    audioTracks:
                      Array.isArray(prev?.audioTracks) && prev!.audioTracks!.length > 0
                        ? prev!.audioTracks
                        : res.audioTracks,
                    duration: res.duration || prev?.duration || requestedDur,
                    isLiveProbed: true,
                  }));
                }
                return res;
              })
            : Promise.resolve(null),
          needS5Probe
            ? probeSingleServerUrl(quinaryUrl, requestedDur).then((res) => {
                if (!isCancelled && res) {
                  setServer5Meta((prev) => ({
                    downloadQualities: mergeVerifiedAndProbedQualities(
                      prev?.downloadQualities,
                      res.downloadQualities
                    ),
                    audioTracks:
                      Array.isArray(prev?.audioTracks) && prev!.audioTracks!.length > 0
                        ? prev!.audioTracks
                        : res.audioTracks,
                    videoSources: res.videoSources || prev?.videoSources,
                    duration: res.duration || prev?.duration || requestedDur,
                    isLiveProbed: true,
                  }));
                }
                return res;
              })
            : Promise.resolve(null),
          needS6Probe
            ? probeSingleServerUrl(senaryUrl, requestedDur).then((res) => {
                if (!isCancelled && res) {
                  setServer6Meta((prev) => ({
                    downloadQualities: mergeVerifiedAndProbedQualities(prev?.downloadQualities, res.downloadQualities),
                    audioTracks: Array.isArray(prev?.audioTracks) && prev!.audioTracks!.length > 0 ? prev!.audioTracks : res.audioTracks,
                    videoSources: res.videoSources || prev?.videoSources,
                    duration: res.duration || prev?.duration || requestedDur,
                    isLiveProbed: true,
                  }));
                }
                return res;
              })
            : Promise.resolve(null),
          needS7Probe
            ? probeSingleServerUrl(septenaryUrl, requestedDur).then((res) => {
                if (!isCancelled && res) {
                  setServer7Meta((prev) => ({
                    downloadQualities: mergeVerifiedAndProbedQualities(prev?.downloadQualities, res.downloadQualities),
                    audioTracks: Array.isArray(prev?.audioTracks) && prev!.audioTracks!.length > 0 ? prev!.audioTracks : res.audioTracks,
                    videoSources: res.videoSources || prev?.videoSources,
                    duration: res.duration || prev?.duration || requestedDur,
                    isLiveProbed: true,
                  }));
                }
                return res;
              })
            : Promise.resolve(null),
        ]);
        if (!isCancelled) {
          const activeNeededUnverified =
            (modalServer === 'server1' && !hasVerifiedS1 && needS1Probe && !s1) ||
            (modalServer === 'server2' && !hasVerifiedS2 && needS2Probe && !s2) ||
            (modalServer === 'server3' && !hasVerifiedS3 && needS3Probe && !s3) ||
            (modalServer === 'server4' && !hasVerifiedS4 && needS4Probe && !s4) ||
            (modalServer === 'server5' && !hasVerifiedS5 && needS5Probe && !s5) ||
            (modalServer === 'server6' && !hasVerifiedS6 && needS6Probe && !s6) ||
            (modalServer === 'server7' && !hasVerifiedS7 && needS7Probe && !s7);
          if (activeNeededUnverified) {
            setProbeError('Could not fetch live stream sizes/qualities (upstream server timed out or returned fallback). Using estimated sizes.');
          }
        }
      } finally {
        if (!isCancelled) setIsProbing(false);
      }
    }, 50);

    return () => {
      isCancelled = true;
      clearTimeout(deferTimer);
    };
  }, [content, isSeries, focusedEpisodeIdx, currentEpisodes, primaryUrl, secondaryUrl, tertiaryUrl, quaternaryUrl, quinaryUrl, senaryUrl, septenaryUrl, modalServer, probeRetryTick]);

  // 2. Unified Available Languages Filter (Applies smoothly to BOTH Server 1 and Server 2 without forcing server jumps!)
  const availableLanguages = useMemo(() => {
    const list: string[] = [];

    const addLang = (rawLang: string) => {
      if (!rawLang || typeof rawLang !== 'string') return;
      // Split comma/slash separated language strings e.g. "Hindi, English"
      const parts = rawLang.split(/[,/|•+]+/).map((s) => s.trim()).filter(Boolean);
      for (const part of parts) {
        if (isQualityKey(part)) continue;
        const stripped = part.replace(/\[.*?\]|\(.*?\)/g, '').trim();
        if (!stripped) continue;
        const cleaned = ClientHlsDownloader.normalizeLanguageLabel(stripped, stripped) || stripped;
        if (
          !cleaned ||
          cleaned === 'Default' ||
          cleaned === 'Default Audio' ||
          cleaned === 'Original Audio' ||
          cleaned.toLowerCase() === 'unknown' ||
          isQualityKey(cleaned)
        ) {
          continue;
        }
        if (!list.some((l) => l.toLowerCase() === cleaned.toLowerCase())) {
          list.push(cleaned);
        }
      }
    };

    // Collect from live/verified server meta
    if (Array.isArray(server1Meta?.audioTracks)) {
      server1Meta!.audioTracks!.forEach(addLang);
    }
    if (Array.isArray(server2Meta?.audioTracks)) {
      server2Meta!.audioTracks!.forEach(addLang);
    }
    if (Array.isArray(server3Meta?.audioTracks)) {
      server3Meta!.audioTracks!.forEach(addLang);
    }
    if (Array.isArray(server4Meta?.audioTracks)) {
      server4Meta!.audioTracks!.forEach(addLang);
    }
    if (Array.isArray(server5Meta?.audioTracks)) {
      server5Meta!.audioTracks!.forEach(addLang);
    }
    if (server5Meta?.videoSources && typeof server5Meta.videoSources === 'object') {
      Object.keys(server5Meta.videoSources).forEach(addLang);
    }

    // Collect across episodes in the active season (Admin verified download languages prioritized!)
    if (isSeries) {
      for (const ep of currentEpisodes) {
        if (Array.isArray((ep as any)?.verifiedDownloadLanguages)) (ep as any).verifiedDownloadLanguages.forEach(addLang);
        if (Array.isArray((ep as any)?.downloadAudioTracks)) (ep as any).downloadAudioTracks.forEach(addLang);
        if (Array.isArray((ep as any)?.audioTracks)) (ep as any).audioTracks.forEach(addLang);
        if (Array.isArray((ep as any)?.secondaryAudioTracks)) (ep as any).secondaryAudioTracks.forEach(addLang);
        if (Array.isArray((ep as any)?.tertiaryAudioTracks)) (ep as any).tertiaryAudioTracks.forEach(addLang);
        if (Array.isArray((ep as any)?.redflixAudioTracks)) (ep as any).redflixAudioTracks.forEach(addLang);
        if ((ep as any)?.tertiaryVideoSources && typeof (ep as any).tertiaryVideoSources === 'object') {
          Object.keys((ep as any).tertiaryVideoSources).forEach(addLang);
        }
        if ((ep as any)?.redflixVideoSources && typeof (ep as any).redflixVideoSources === 'object') {
          Object.keys((ep as any).redflixVideoSources).forEach(addLang);
        }
        if (Array.isArray((ep as any)?.quaternaryAudioTracks)) (ep as any).quaternaryAudioTracks.forEach(addLang);
        if (Array.isArray((ep as any)?.toonixAudioTracks)) (ep as any).toonixAudioTracks.forEach(addLang);
        if (Array.isArray((ep as any)?.quinaryAudioTracks)) (ep as any).quinaryAudioTracks.forEach(addLang);
        if (Array.isArray((ep as any)?.ghostflixAudioTracks)) (ep as any).ghostflixAudioTracks.forEach(addLang);
        if ((ep as any)?.quinaryVideoSources && typeof (ep as any).quinaryVideoSources === 'object') {
          Object.keys((ep as any).quinaryVideoSources).forEach(addLang);
        }
        if ((ep as any)?.ghostflixVideoSources && typeof (ep as any).ghostflixVideoSources === 'object') {
          Object.keys((ep as any).ghostflixVideoSources).forEach(addLang);
        }
        if (Array.isArray((ep as any)?.languages)) (ep as any).languages.forEach(addLang);
        if (typeof (ep as any)?.language === 'string') addLang((ep as any).language);
        if (ep?.videoSources && typeof ep.videoSources === 'object') {
          Object.keys(ep.videoSources).forEach(addLang);
        }
      }
    }

    // Collect from content-level metadata
    if (Array.isArray((content as any).verifiedDownloadLanguages)) {
      (content as any).verifiedDownloadLanguages.forEach(addLang);
    }
    if (Array.isArray((content as any).downloadAudioTracks)) {
      (content as any).downloadAudioTracks.forEach(addLang);
    }
    if (Array.isArray((content as any).audioTracks)) {
      (content as any).audioTracks.forEach(addLang);
    }
    if (Array.isArray((content as any).secondaryAudioTracks)) {
      (content as any).secondaryAudioTracks.forEach(addLang);
    }
    if (Array.isArray((content as any).tertiaryAudioTracks)) {
      (content as any).tertiaryAudioTracks.forEach(addLang);
    }
    if (Array.isArray((content as any).redflixAudioTracks)) {
      (content as any).redflixAudioTracks.forEach(addLang);
    }
    if ((content as any).tertiaryVideoSources && typeof (content as any).tertiaryVideoSources === 'object') {
      Object.keys((content as any).tertiaryVideoSources).forEach(addLang);
    }
    if ((content as any).redflixVideoSources && typeof (content as any).redflixVideoSources === 'object') {
      Object.keys((content as any).redflixVideoSources).forEach(addLang);
    }
    if (Array.isArray((content as any).quaternaryAudioTracks)) {
      (content as any).quaternaryAudioTracks.forEach(addLang);
    }
    if (Array.isArray((content as any).toonixAudioTracks)) {
      (content as any).toonixAudioTracks.forEach(addLang);
    }
    if (Array.isArray((content as any).quinaryAudioTracks)) {
      (content as any).quinaryAudioTracks.forEach(addLang);
    }
    if (Array.isArray((content as any).ghostflixAudioTracks)) {
      (content as any).ghostflixAudioTracks.forEach(addLang);
    }
    if ((content as any).quinaryVideoSources && typeof (content as any).quinaryVideoSources === 'object') {
      Object.keys((content as any).quinaryVideoSources).forEach(addLang);
    }
    if ((content as any).ghostflixVideoSources && typeof (content as any).ghostflixVideoSources === 'object') {
      Object.keys((content as any).ghostflixVideoSources).forEach(addLang);
    }
    if (content.videoSources && typeof content.videoSources === 'object') {
      Object.keys(content.videoSources).forEach(addLang);
    }
    if (Array.isArray(content.languages) && content.languages.length > 0) {
      content.languages.forEach(addLang);
    }
    if (Array.isArray(content.availableLanguages)) {
      content.availableLanguages.forEach(addLang);
    }
    if (typeof (content as any).language === 'string') {
      addLang((content as any).language);
    }

    if (list.length === 0) {
      list.push('Hindi');
    }
    return list;
  }, [content, isSeries, currentEpisodes, server1Meta, server2Meta, server3Meta, server4Meta, server5Meta]);

  const [selectedLanguage, setSelectedLanguage] = useState<string>(availableLanguages[0] || 'Hindi');

  useEffect(() => {
    if (
      availableLanguages.length > 0 &&
      !availableLanguages.some((l) => l.toLowerCase() === selectedLanguage.toLowerCase())
    ) {
      setSelectedLanguage(availableLanguages[0]);
    }
  }, [availableLanguages, selectedLanguage]);

  /**
   * Helper: Builds the exact map of available qualities `{ [qId]: { id, url, sizeMb, bandwidth } }`
   * for a single item (`ep` for Series, or `null` for Movie) on a specific server (`server1` or `server2`).
   * STRICTLY isolated per episode so Episode N never inherits Episode 1's qualities or URLs!
   */
  const getItemServerQualityMap = (
    ep: any | null,
    serverId: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7',
    liveMetaForItem: ExtractedServerMeta | null = null
  ): Map<string, { id: string; url: string; sizeMb: number; bandwidth: number; label: string; badge: string }> => {
    const map = new Map<
      string,
      { id: string; url: string; sizeMb: number; bandwidth: number; label: string; badge: string }
    >();

    const isS2 = serverId === 'server2';
    const isS3 = serverId === 'server3';
    const isS4 = serverId === 'server4';
    const isS5 = serverId === 'server5';
    const isS6 = serverId === 'server6';
    const isS7 = serverId === 'server7';

    let linksDict: Record<string, string> | undefined;
    let savedDlArr: any[] | undefined;
    let vSourcesDict: Record<string, Record<string, string>> | undefined;
    let singleFallbackUrl = '';

    if (ep) {
      const epPart0 =
        Array.isArray(ep?.videoLinks) && ep.videoLinks.length > 0 && typeof ep.videoLinks[0] === 'object'
          ? ep.videoLinks[0]
          : null;

      linksDict = isS7
        ? (ep as any)?.septenaryServerQualityLinks || (ep as any)?.septenaryQualityLinks || (ep as any)?.toonPlayQualityLinks || epPart0?.septenaryServerQualityLinks || epPart0?.septenaryQualityLinks
        : isS6
        ? (ep as any)?.senaryServerQualityLinks || (ep as any)?.senaryQualityLinks || (ep as any)?.sevenReelsQualityLinks || epPart0?.senaryServerQualityLinks || epPart0?.senaryQualityLinks
        : isS5
        ? (ep as any)?.quinaryServerQualityLinks ||
          (ep as any)?.quinaryQualityLinks ||
          (ep as any)?.ghostflixQualityLinks ||
          epPart0?.quinaryServerQualityLinks ||
          epPart0?.quinaryQualityLinks ||
          epPart0?.ghostflixQualityLinks
        : isS4
        ? (ep as any)?.quaternaryServerQualityLinks ||
          (ep as any)?.quaternaryQualityLinks ||
          (ep as any)?.toonixQualityLinks ||
          epPart0?.quaternaryServerQualityLinks ||
          epPart0?.quaternaryQualityLinks ||
          epPart0?.toonixQualityLinks
        : isS3
        ? (ep as any)?.tertiaryServerQualityLinks ||
          (ep as any)?.tertiaryQualityLinks ||
          (ep as any)?.redflixQualityLinks ||
          epPart0?.tertiaryServerQualityLinks ||
          epPart0?.tertiaryQualityLinks ||
          epPart0?.redflixQualityLinks
        : isS2
        ? (ep as any)?.secondaryServerQualityLinks ||
          (ep as any)?.secondaryQualityLinks ||
          epPart0?.secondaryServerQualityLinks ||
          epPart0?.secondaryQualityLinks
        : ep?.qualityLinks || epPart0?.qualityLinks;

      savedDlArr = isS7
        ? (ep as any)?.septenaryDownloadQualities || (ep as any)?.toonPlayDownloadQualities || epPart0?.septenaryDownloadQualities
        : isS6
        ? (ep as any)?.senaryDownloadQualities || (ep as any)?.sevenReelsDownloadQualities || epPart0?.senaryDownloadQualities
        : isS5
        ? (ep as any)?.quinaryDownloadQualities ||
          (ep as any)?.ghostflixDownloadQualities ||
          epPart0?.quinaryDownloadQualities ||
          epPart0?.ghostflixDownloadQualities
        : isS4
        ? (ep as any)?.quaternaryDownloadQualities ||
          (ep as any)?.toonixDownloadQualities ||
          epPart0?.quaternaryDownloadQualities ||
          epPart0?.toonixDownloadQualities
        : isS3
        ? (ep as any)?.tertiaryDownloadQualities ||
          (ep as any)?.redflixDownloadQualities ||
          epPart0?.tertiaryDownloadQualities ||
          epPart0?.redflixDownloadQualities
        : isS2
        ? (ep as any)?.secondaryDownloadQualities || epPart0?.secondaryDownloadQualities
        : (ep as any)?.downloadQualities || epPart0?.downloadQualities;

      if (isS7) {
        vSourcesDict = (ep as any)?.septenaryVideoSources || (ep as any)?.toonPlayVideoSources || liveMetaForItem?.videoSources;
      } else if (isS6) {
        vSourcesDict = (ep as any)?.senaryVideoSources || (ep as any)?.sevenReelsVideoSources || liveMetaForItem?.videoSources;
      } else if (isS5) {
        vSourcesDict =
          (ep as any)?.quinaryVideoSources ||
          (ep as any)?.ghostflixVideoSources ||
          liveMetaForItem?.videoSources;
      } else if (isS3) {
        vSourcesDict =
          (ep as any)?.tertiaryVideoSources ||
          (ep as any)?.redflixVideoSources ||
          liveMetaForItem?.videoSources;
      }

      const urls = extractUrlsFromItem(ep, false);
      singleFallbackUrl = isS7 ? urls.septenaryUrl : isS6 ? urls.senaryUrl : isS5 ? urls.quinaryUrl : isS4 ? urls.quaternaryUrl : isS3 ? urls.tertiaryUrl : isS2 ? urls.secondaryUrl : urls.primaryUrl;
    } else {
      const contentPart0 =
        Array.isArray((content as any)?.videoLinks) &&
        (content as any).videoLinks.length > 0 &&
        typeof (content as any).videoLinks[0] === 'object'
          ? (content as any).videoLinks[0]
          : null;
      const moviePart0 =
        Array.isArray((content as any)?.movieParts) &&
        (content as any).movieParts.length > 0 &&
        typeof (content as any).movieParts[0] === 'object'
          ? (content as any).movieParts[0]
          : null;

      linksDict = isS7
        ? (content as any).septenaryServerQualityLinks || (content as any).septenaryQualityLinks || (content as any).toonPlayQualityLinks || contentPart0?.septenaryServerQualityLinks || moviePart0?.septenaryServerQualityLinks
        : isS6
        ? (content as any).senaryServerQualityLinks || (content as any).senaryQualityLinks || (content as any).sevenReelsQualityLinks || contentPart0?.senaryServerQualityLinks || moviePart0?.senaryServerQualityLinks
        : isS5
        ? (content as any).quinaryServerQualityLinks ||
          (content as any).quinaryQualityLinks ||
          (content as any).ghostflixQualityLinks ||
          contentPart0?.quinaryServerQualityLinks ||
          contentPart0?.quinaryQualityLinks ||
          contentPart0?.ghostflixQualityLinks ||
          moviePart0?.quinaryServerQualityLinks ||
          moviePart0?.quinaryQualityLinks ||
          moviePart0?.ghostflixQualityLinks
        : isS4
        ? (content as any).quaternaryServerQualityLinks ||
          (content as any).quaternaryQualityLinks ||
          (content as any).toonixQualityLinks ||
          contentPart0?.quaternaryServerQualityLinks ||
          contentPart0?.quaternaryQualityLinks ||
          contentPart0?.toonixQualityLinks ||
          moviePart0?.quaternaryServerQualityLinks ||
          moviePart0?.quaternaryQualityLinks ||
          moviePart0?.toonixQualityLinks
        : isS3
        ? (content as any).tertiaryServerQualityLinks ||
          content.tertiaryQualityLinks ||
          (content as any).redflixQualityLinks ||
          contentPart0?.tertiaryServerQualityLinks ||
          contentPart0?.tertiaryQualityLinks ||
          contentPart0?.redflixQualityLinks ||
          moviePart0?.tertiaryServerQualityLinks ||
          moviePart0?.tertiaryQualityLinks ||
          moviePart0?.redflixQualityLinks
        : isS2
        ? (content as any).secondaryServerQualityLinks ||
          content.secondaryQualityLinks ||
          contentPart0?.secondaryServerQualityLinks ||
          contentPart0?.secondaryQualityLinks ||
          moviePart0?.secondaryServerQualityLinks ||
          moviePart0?.secondaryQualityLinks
        : content.qualityLinks || contentPart0?.qualityLinks || moviePart0?.qualityLinks;

      savedDlArr = isS7
        ? (content as any)?.septenaryDownloadQualities || (content as any)?.toonPlayDownloadQualities || contentPart0?.septenaryDownloadQualities || moviePart0?.septenaryDownloadQualities
        : isS6
        ? (content as any)?.senaryDownloadQualities || (content as any)?.sevenReelsDownloadQualities || contentPart0?.senaryDownloadQualities || moviePart0?.senaryDownloadQualities
        : isS5
        ? (content as any)?.quinaryDownloadQualities ||
          (content as any)?.ghostflixDownloadQualities ||
          contentPart0?.quinaryDownloadQualities ||
          contentPart0?.ghostflixDownloadQualities ||
          moviePart0?.quinaryDownloadQualities ||
          moviePart0?.ghostflixDownloadQualities
        : isS4
        ? (content as any)?.quaternaryDownloadQualities ||
          (content as any)?.toonixDownloadQualities ||
          contentPart0?.quaternaryDownloadQualities ||
          contentPart0?.toonixDownloadQualities ||
          moviePart0?.quaternaryDownloadQualities ||
          moviePart0?.toonixDownloadQualities
        : isS3
        ? (content as any)?.tertiaryDownloadQualities ||
          (content as any)?.redflixDownloadQualities ||
          contentPart0?.tertiaryDownloadQualities ||
          contentPart0?.redflixDownloadQualities ||
          moviePart0?.tertiaryDownloadQualities ||
          moviePart0?.redflixDownloadQualities
        : isS2
        ? (content as any)?.secondaryDownloadQualities || contentPart0?.secondaryDownloadQualities || moviePart0?.secondaryDownloadQualities
        : (content as any)?.downloadQualities ||
          (content as any)?.verifiedDownloadQualities ||
          contentPart0?.downloadQualities ||
          moviePart0?.downloadQualities;

      if (isS7) {
        vSourcesDict = (content as any)?.septenaryVideoSources || (content as any)?.toonPlayVideoSources || liveMetaForItem?.videoSources;
      } else if (isS6) {
        vSourcesDict = (content as any)?.senaryVideoSources || (content as any)?.sevenReelsVideoSources || liveMetaForItem?.videoSources;
      } else if (isS5) {
        vSourcesDict =
          (content as any)?.quinaryVideoSources ||
          (content as any)?.ghostflixVideoSources ||
          liveMetaForItem?.videoSources;
      } else if (isS3) {
        vSourcesDict =
          (content as any)?.tertiaryVideoSources ||
          (content as any)?.redflixVideoSources ||
          liveMetaForItem?.videoSources;
      }

      const urls = extractUrlsFromItem(null, true);
      singleFallbackUrl = isS7 ? urls.septenaryUrl : isS6 ? urls.senaryUrl : isS5 ? urls.quinaryUrl : isS4 ? urls.quaternaryUrl : isS3 ? urls.tertiaryUrl : isS2 ? urls.secondaryUrl : urls.primaryUrl;
    }

    // Populate language-matched Callisto direct MP4 matrix entries before fallback links
    if ((isS3 || isS5 || isS6 || isS7) && vSourcesDict && typeof vSourcesDict === 'object') {
      const langKeys = Object.keys(vSourcesDict);
      const matchedLang =
        (selectedLanguage &&
          langKeys.find((l) => l.toLowerCase().trim() === selectedLanguage.toLowerCase().trim())) ||
        (selectedLanguage &&
          langKeys.find((l) =>
            ClientHlsDownloader.matchesTargetLanguage({ name: l, language: l, friendly: l }, selectedLanguage)
          )) ||
        langKeys[0];
      const langQualMap = matchedLang ? vSourcesDict[matchedLang] : null;
      if (langQualMap && typeof langQualMap === 'object') {
        for (const [qK, qV] of Object.entries(langQualMap)) {
          const cleanQ = extractCleanQualityId(qK, qK);
          const cleanV = SmartStreamService.sanitizeStreamUrl(qV);
          if (cleanQ && cleanV) {
            linksDict = { ...(linksDict || {}), [cleanQ]: cleanV };
          }
        }
      }
    }

    const cleanedLinks = sanitizeQualityDict(linksDict, savedDlArr);
    const hasExplicitBoxes = Object.keys(cleanedLinks).length > 0;

    // 1. Add Admin-configured explicit quality links (1080p, 720p, 480p, 360p)
    if (hasExplicitBoxes) {
      for (const [cleanKey, cleanLink] of Object.entries(cleanedLinks)) {
        map.set(cleanKey, {
          id: cleanKey,
          url: cleanLink,
          sizeMb: 0,
          bandwidth: 0,
          label: `${cleanKey} ${
            cleanKey.includes('1080')
              ? 'Full HD'
              : cleanKey.includes('720')
              ? 'HD'
              : cleanKey.includes('480')
              ? 'Standard'
              : 'Data Saver'
          }`,
          badge: cleanKey.includes('1080')
            ? 'Full HD'
            : cleanKey.includes('720')
            ? 'HD'
            : cleanKey.includes('480')
            ? 'Standard'
            : 'Data Saver',
        });
      }
    }

    // 2. Merge Admin-verified downloadQualities (real MB size saved from Admin Verify button)
    const distinctBoxUrls = new Set(Object.values(cleanedLinks)).size;
    const isMultiDistinctManualBoxes = hasExplicitBoxes && distinctBoxUrls > 1;
    const isPermFallback = Boolean(singleFallbackUrl && !SmartStreamService.isTemporaryHlsUrl(singleFallbackUrl));

    if (Array.isArray(savedDlArr)) {
      for (const q of savedDlArr) {
        if (
          isS5 &&
          q?.language &&
          selectedLanguage &&
          !ClientHlsDownloader.matchesTargetLanguage(
            { name: String(q.language), language: String(q.language), friendly: String(q.language) },
            selectedLanguage
          ) &&
          savedDlArr.some(
            (other) =>
              other?.language &&
              ClientHlsDownloader.matchesTargetLanguage(
                { name: String(other.language), language: String(other.language), friendly: String(other.language) },
                selectedLanguage
              )
          )
        ) {
          continue;
        }
        const qId = extractCleanQualityId(q?.id, q?.label);
        if (!qId) continue;
        const existing = map.get(qId);
        // Only filter out stale downloadQualities entries when Admin explicitly configured MULTIPLE different per-quality URLs in distinct boxes
        if (isMultiDistinctManualBoxes && !existing && q?.url && !Object.values(cleanedLinks).includes(q.url)) continue;
        const realMb = Number(q?.sizeMb) > 0 ? Math.round(Number(q.sizeMb)) : existing?.sizeMb || 0;
        const rawCandidateUrl = SmartStreamService.sanitizeStreamUrl(existing?.url || q?.url || singleFallbackUrl || '');
        const cleanUrl = isPermFallback && SmartStreamService.isTemporaryHlsUrl(rawCandidateUrl)
          ? singleFallbackUrl
          : (rawCandidateUrl || singleFallbackUrl);
        if (!cleanUrl) continue;
        map.set(qId, {
          id: qId,
          url: cleanUrl,
          sizeMb: realMb,
          bandwidth: Number(q?.bandwidth || existing?.bandwidth || 0),
          label:
            q?.label ||
            existing?.label ||
            `${qId} ${qId.includes('1080') ? 'Full HD' : qId.includes('720') ? 'HD' : 'Standard'}`,
          badge: realMb > 0 ? 'Verified Stream • Real Size' : existing?.badge || 'Verified Stream',
        });
      }
    }

    // 3. Merge live probed manifest/direct variants (only when applicable to this item)
    if (liveMetaForItem && Array.isArray(liveMetaForItem.downloadQualities)) {
      for (const q of liveMetaForItem.downloadQualities) {
        if (
          isS5 &&
          q?.language &&
          selectedLanguage &&
          !ClientHlsDownloader.matchesTargetLanguage(
            { name: String(q.language), language: String(q.language), friendly: String(q.language) },
            selectedLanguage
          ) &&
          liveMetaForItem.downloadQualities.some(
            (other) =>
              other?.language &&
              ClientHlsDownloader.matchesTargetLanguage(
                { name: String(other.language), language: String(other.language), friendly: String(other.language) },
                selectedLanguage
              )
          )
        ) {
          continue;
        }
        const qId = extractCleanQualityId(q?.id, q?.label);
        if (!qId) continue;
        const existing = map.get(qId);
        const realMb =
          existing?.sizeMb && existing.sizeMb > 0
            ? existing.sizeMb
            : Number(q?.sizeMb) > 0
            ? Math.round(Number(q.sizeMb))
            : 0;
        const cleanUrl = SmartStreamService.sanitizeStreamUrl(existing?.url || q?.url || singleFallbackUrl || '');
        if (!cleanUrl) continue;
        map.set(qId, {
          id: qId,
          url: cleanUrl,
          sizeMb: realMb,
          bandwidth: Number(q?.bandwidth || existing?.bandwidth || 0),
          label:
            q?.label ||
            existing?.label ||
            `${qId} ${qId.includes('1080') ? 'Full HD' : qId.includes('720') ? 'HD' : 'Standard'}`,
          badge:
            realMb > 0
              ? qId.includes('1080')
                ? 'Verified • Full HD'
                : qId.includes('720')
                ? 'Verified • HD'
                : 'Verified • Data Saver'
              : existing?.badge || 'Live Stream',
        });
      }
    }

    // 4. Merge any cached stream meta (even if Admin saved only 1 quality like 1080p, discover 720p/480p/360p from cached manifest!)
    if (singleFallbackUrl) {
      const cachedMeta = SmartStreamService.getCachedStreamMeta(singleFallbackUrl);
      if (cachedMeta && Array.isArray(cachedMeta.downloadQualities) && cachedMeta.downloadQualities.length > 0) {
        for (const q of cachedMeta.downloadQualities) {
          if (
            isS5 &&
            q?.language &&
            selectedLanguage &&
            !ClientHlsDownloader.matchesTargetLanguage(
              { name: String(q.language), language: String(q.language), friendly: String(q.language) },
              selectedLanguage
            ) &&
            cachedMeta.downloadQualities.some(
              (other) =>
                other?.language &&
                ClientHlsDownloader.matchesTargetLanguage(
                  { name: String(other.language), language: String(other.language), friendly: String(other.language) },
                  selectedLanguage
                )
            )
          ) {
            continue;
          }
          const qId = extractCleanQualityId(q?.id, q?.label);
          if (!qId) continue;
          const existing = map.get(qId);
          const realMb =
            existing?.sizeMb && existing.sizeMb > 0
              ? existing.sizeMb
              : Number(q?.sizeMb) > 0
              ? Math.round(Number(q.sizeMb))
              : 0;
          const cleanUrl = existing?.url || SmartStreamService.sanitizeStreamUrl(q?.url || singleFallbackUrl);
          if (!cleanUrl) continue;
          map.set(qId, {
            id: qId,
            url: cleanUrl,
            sizeMb: realMb,
            bandwidth: Number(existing?.bandwidth || q?.bandwidth || 0),
            label: existing?.label || `${qId} Stream`,
            badge: realMb > 0 ? (existing?.badge || 'Verified • Live Size') : isS5 ? 'Server 5 Stream' : isS4 ? 'Server 4 Stream' : isS3 ? 'Server 3 Stream' : 'HLS Stream',
          });
        }
      } else if (map.size === 0 && (isS3 || isS4 || isS5)) {
        const inferredQ = singleFallbackUrl.includes('1080')
          ? '1080p'
          : singleFallbackUrl.includes('480')
          ? '480p'
          : '720p';
        map.set(inferredQ, {
          id: inferredQ,
          url: singleFallbackUrl,
          sizeMb: 0,
          bandwidth: 0,
          label: `${inferredQ} ${isS5 ? 'Hybrid Stream' : isS4 ? 'Direct MP4' : 'Direct File'}`,
          badge: isS5 ? 'Server 5 Direct' : isS4 ? 'Server 4 Direct' : 'Server 3 Direct',
        });
      }
    }

    // 5. Ensure ALL verified/listed qualities on the episode or content appear (not only 1080p!)
    const rawQuals = (ep ? (ep as any)?.qualities : null) || (content as any)?.qualities || (content as any)?.quality || '';
    const qualsStr = Array.isArray(rawQuals) ? rawQuals.join(' ') : String(rawQuals);
    const bestUrlForFallback = singleFallbackUrl || (map.size > 0 ? Array.from(map.values())[0].url : '');
    if (bestUrlForFallback && qualsStr) {
      for (const qToken of ['1440p', '1080p', '720p', '480p', '360p', '240p']) {
        const numPart = qToken.replace('p', '');
        if (new RegExp(numPart, 'i').test(qualsStr) && !map.has(qToken)) {
          map.set(qToken, {
            id: qToken,
            url: bestUrlForFallback,
            sizeMb: 0,
            bandwidth: 0,
            label: `${qToken} ${qToken === '1080p' ? 'Full HD' : qToken === '720p' ? 'HD' : qToken === '480p' ? 'Standard' : 'Data Saver'}`,
            badge: 'Verified Stream',
          });
        }
      }
    }

    return map;
  };

  // 3. Movie Quality Options & Series Global Quality Pill Filter Options
  const { qualityOptions, crossServerQualityOptions, seriesGlobalQualities } = useMemo(() => {
    const isServer7 = modalServer === 'server7';
    const isServer6 = modalServer === 'server6';
    const isServer5 = modalServer === 'server5';
    const isServer4 = modalServer === 'server4';
    const isServer3 = modalServer === 'server3';
    const isServer2 = modalServer === 'server2';

    if (isMovie) {
      const s1Map = hasServer1 ? getItemServerQualityMap(null, 'server1', server1Meta) : new Map();
      const s2Map = hasServer2 ? getItemServerQualityMap(null, 'server2', server2Meta) : new Map();
      const s3Map = hasServer3 ? getItemServerQualityMap(null, 'server3', server3Meta) : new Map();
      const s4Map = hasServer4 ? getItemServerQualityMap(null, 'server4', server4Meta) : new Map();
      const s5Map = hasServer5 ? getItemServerQualityMap(null, 'server5', server5Meta) : new Map();
      const s6Map = hasServer6 ? getItemServerQualityMap(null, 'server6', server6Meta) : new Map();
      const s7Map = hasServer7 ? getItemServerQualityMap(null, 'server7', server7Meta) : new Map();

      const toOptions = (
        m: Map<string, { id: string; url: string; sizeMb: number; bandwidth: number; label: string; badge: string }>,
        srv: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7'
      ): QualityOptionItem[] =>
        Array.from(m.values())
          .map((v) => ({
            id: v.id,
            label: v.label,
            badge: v.badge,
            movieSizeMb: v.sizeMb,
            epSizeMb: v.sizeMb,
            bandwidth: v.bandwidth,
            url: v.url,
            isLive: true,
            serverSource: srv,
          }))
          .sort((a, b) => (parseInt(b.id, 10) || 0) - (parseInt(a.id, 10) || 0));

      const s1Opts = toOptions(s1Map, 'server1');
      const s2Opts = toOptions(s2Map, 'server2');
      const s3Opts = toOptions(s3Map, 'server3');
      const s4Opts = toOptions(s4Map, 'server4');
      const s5Opts = toOptions(s5Map, 'server5');
      const s6Opts = toOptions(s6Map, 'server6');
      const s7Opts = toOptions(s7Map, 'server7');

      const optsBySrv: Record<string, QualityOptionItem[]> = { server1: s1Opts, server2: s2Opts, server3: s3Opts, server4: s4Opts, server5: s5Opts, server6: s6Opts, server7: s7Opts };
      const primaryOpts = optsBySrv[modalServer] || s1Opts;
      const otherOpts = Object.entries(optsBySrv)
        .filter(([k]) => k !== modalServer)
        .flatMap(([, list]) => list);
      const mergedMovieOpts = [...primaryOpts];
      for (const o of otherOpts) {
        if (!mergedMovieOpts.some((p) => p.id.toLowerCase() === o.id.toLowerCase())) {
          mergedMovieOpts.push(o);
        }
      }
      mergedMovieOpts.sort((a, b) => (parseInt(b.id, 10) || 0) - (parseInt(a.id, 10) || 0));

      return {
        qualityOptions: mergedMovieOpts,
        crossServerQualityOptions: otherOpts,
        seriesGlobalQualities: [] as string[],
      };
    }

    const allQualitiesSet = new Set<string>();
    const activeServerMap = new Map<string, QualityOptionItem>();
    const otherServerMap = new Map<string, QualityOptionItem>();

    currentEpisodes.forEach((ep, idx) => {
      const isFocused = idx === focusedEpisodeIdx;
      const s1Map = getItemServerQualityMap(ep, 'server1', isFocused ? server1Meta : null);
      const s2Map = getItemServerQualityMap(ep, 'server2', isFocused ? server2Meta : null);
      const s3Map = getItemServerQualityMap(ep, 'server3', isFocused ? server3Meta : null);
      const s4Map = getItemServerQualityMap(ep, 'server4', isFocused ? server4Meta : null);
      const s5Map = getItemServerQualityMap(ep, 'server5', isFocused ? server5Meta : null);
      const s6Map = getItemServerQualityMap(ep, 'server6', isFocused ? server6Meta : null);
      const s7Map = getItemServerQualityMap(ep, 'server7', isFocused ? server7Meta : null);

      const ingest = (
        srcMap: Map<string, { id: string; url: string; sizeMb: number; bandwidth: number; label: string; badge: string }>,
        srv: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7',
        isActiveSrv: boolean
      ) => {
        for (const [qId, val] of srcMap.entries()) {
          allQualitiesSet.add(qId);
          const targetMap = isActiveSrv ? activeServerMap : otherServerMap;
          const existing = targetMap.get(qId);
          if (!existing || (val.sizeMb > 0 && existing.epSizeMb === 0)) {
            targetMap.set(qId, {
              id: qId,
              label: val.label,
              badge: val.badge,
              movieSizeMb: val.sizeMb,
              epSizeMb: val.sizeMb,
              bandwidth: val.bandwidth,
              url: val.url,
              isLive: true,
              serverSource: srv,
            });
          }
        }
      };

      ingest(s1Map, 'server1', modalServer === 'server1');
      ingest(s2Map, 'server2', modalServer === 'server2');
      ingest(s3Map, 'server3', modalServer === 'server3');
      ingest(s4Map, 'server4', modalServer === 'server4');
      ingest(s5Map, 'server5', modalServer === 'server5');
      ingest(s6Map, 'server6', modalServer === 'server6');
      ingest(s7Map, 'server7', modalServer === 'server7');
    });

    if (allQualitiesSet.size === 0) {
      ['1080p', '720p', '480p', '360p'].forEach((q) => allQualitiesSet.add(q));
    }

    const sortedGlobalQualities = Array.from(allQualitiesSet).sort(
      (a, b) => (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0)
    );

    const activeOpts = Array.from(activeServerMap.values()).sort(
      (a, b) => (parseInt(b.id, 10) || 0) - (parseInt(a.id, 10) || 0)
    );
    const otherOpts = Array.from(otherServerMap.values()).sort(
      (a, b) => (parseInt(b.id, 10) || 0) - (parseInt(a.id, 10) || 0)
    );

    return {
      qualityOptions: activeOpts,
      crossServerQualityOptions: otherOpts,
      seriesGlobalQualities: sortedGlobalQualities,
    };
  }, [
    content,
    isSeries,
    isMovie,
    currentEpisodes,
    focusedEpisodeIdx,
    server1Meta,
    server2Meta,
    server3Meta,
    server4Meta,
    server5Meta,
    modalServer,
    selectedLanguage,
    hasServer1,
    hasServer2,
    hasServer3,
    hasServer4,
    hasServer5,
  ]);

  const [selectedQuality, setSelectedQuality] = useState<string>(() => {
    try {
      const savedDlQ = localStorage.getItem('maxplay_download_quality');
      if (savedDlQ && savedDlQ !== 'auto') return savedDlQ;
      const savedVidQ = localStorage.getItem('maxplay_video_quality');
      if (savedVidQ && savedVidQ !== 'auto') return savedVidQ;
    } catch {}
    if (isSeries && seriesGlobalQualities.length > 0) {
      return seriesGlobalQualities[0];
    }
    return qualityOptions[0]?.id || crossServerQualityOptions[0]?.id || '720p';
  });

  // Active quality ID (for Series, matches seriesGlobalQualities; for Movies, matches qualityOptions)
  const activeQualityId = useMemo(() => {
    if (isSeries) {
      const match = seriesGlobalQualities.find(
        (q) => q.toLowerCase() === selectedQuality.toLowerCase()
      );
      return match || seriesGlobalQualities[0] || '720p';
    }
    const match = qualityOptions.find((q) => q.id.toLowerCase() === selectedQuality.toLowerCase());
    return match?.id || qualityOptions[0]?.id || crossServerQualityOptions[0]?.id || '720p';
  }, [isSeries, seriesGlobalQualities, qualityOptions, crossServerQualityOptions, selectedQuality]);

  /**
   * 4. SMART PER-EPISODE RESOLUTION ENGINE (Scenarios A, B, and C):
   * Evaluates every episode in `currentEpisodes` against the user's global filter:
   * - `modalServer` ('server1' | 'server2')
   * - `activeQualityId` (e.g. '1080p')
   * - `selectedLanguage` (e.g. 'Hindi')
   *
   * Rules:
   * - Scenario A (Exact Match on Selected Server):
   *   Episode has `activeQualityId` on `modalServer` -> Downloads from `modalServer` at `activeQualityId`.
   * - Scenario B (Cross-Server Same-Quality Auto-Switch):
   *   Episode does NOT have `activeQualityId` on `modalServer`, BUT has `activeQualityId` on `otherServer` ->
   *   Automatically switches that episode to `otherServer` at `activeQualityId` (with `selectedLanguage`).
   * - Scenario C (Lower Quality Fallback + Red Confirmation Alert):
   *   Neither `Server 1` nor `Server 2` has `activeQualityId` for this episode ->
   *   Automatically selects the best available fallback quality (e.g. `720p` or `480p`), marks `isFallbackQuality = true`
   *   so the Confirmation Screen highlights it in RED with an inline "Unselect" button!
   */
  /**
   * Helper: Determines whether a given server (`server1` or `server2`) supports `targetLang` for `ep` (or Movie if `ep` is null).
   * Used so that if the user has Server 1 selected (which only has Hindi, English, Japanese) and chooses Tamil (which is on Server 2),
   * the download engine automatically switches to Server 2's quality link to download Tamil!
   */
  const getServerLanguageSupport = (
    ep: any | null,
    targetLang: string
  ): { s1HasLang: boolean; s2HasLang: boolean; s3HasLang: boolean; s4HasLang: boolean; s5HasLang: boolean; shouldPreferOtherServer: (primarySrv: 'server1' | 'server2' | 'server3' | 'server4' | 'server5') => boolean } => {
    const cleanTarget = (targetLang || '').trim();
    const s1Langs: string[] = [];
    const s2Langs: string[] = [];
    const s3Langs: string[] = [];
    const s4Langs: string[] = [];
    const s5Langs: string[] = [];

    const addNorm = (arr: string[], raw?: any) => {
      if (!raw) return;
      const str = typeof raw === 'string' ? raw : raw?.name || raw?.label || raw?.lang || '';
      if (!str || typeof str !== 'string') return;
      for (const part of str.split(/[,/|•+]+/).map((s) => s.trim()).filter(Boolean)) {
        if (isQualityKey(part)) continue;
        const norm = ClientHlsDownloader.normalizeLanguageLabel(part, part) || part;
        if (!norm || norm === 'Default' || norm === 'Default Audio' || norm.toLowerCase() === 'unknown' || isQualityKey(norm)) continue;
        if (!arr.some((x) => x.toLowerCase() === norm.toLowerCase())) {
          arr.push(norm);
        }
      }
    };

    const urls = extractUrlsFromItem(ep, !ep);
    const epPart0 =
      ep && Array.isArray(ep?.videoLinks) && ep.videoLinks.length > 0 && typeof ep.videoLinks[0] === 'object'
        ? ep.videoLinks[0]
        : null;
    const contentPart0 =
      Array.isArray((content as any)?.videoLinks) && (content as any).videoLinks.length > 0 && typeof (content as any).videoLinks[0] === 'object'
        ? (content as any).videoLinks[0]
        : null;

    // 1. Server 1 known audio tracks
    if (Array.isArray(server1Meta?.audioTracks)) {
      server1Meta!.audioTracks!.forEach((l) => addNorm(s1Langs, l));
    }
    if (urls.primaryUrl) {
      const c1 = SmartStreamService.getCachedStreamMeta(urls.primaryUrl);
      if (c1 && Array.isArray(c1.audioTracks)) c1.audioTracks.forEach((l) => addNorm(s1Langs, l));
    }
    if (s1Langs.length === 0) {
      const savedS1 = ep
        ? (ep as any)?.audioTracks || epPart0?.audioTracks
        : (content as any)?.audioTracks || contentPart0?.audioTracks;
      if (Array.isArray(savedS1)) savedS1.forEach((l: any) => addNorm(s1Langs, l));
    }
    const vSources1 = ep ? ep?.videoSources : content?.videoSources;
    if (vSources1 && typeof vSources1 === 'object') {
      Object.keys(vSources1).forEach((k) => addNorm(s1Langs, k));
    }

    // 2. Server 2 known audio tracks
    if (Array.isArray(server2Meta?.audioTracks)) {
      server2Meta!.audioTracks!.forEach((l) => addNorm(s2Langs, l));
    }
    if (urls.secondaryUrl) {
      const c2 = SmartStreamService.getCachedStreamMeta(urls.secondaryUrl);
      if (c2 && Array.isArray(c2.audioTracks)) c2.audioTracks.forEach((l) => addNorm(s2Langs, l));
    }
    if (s2Langs.length === 0) {
      const savedS2 = ep
        ? (ep as any)?.secondaryAudioTracks || epPart0?.secondaryAudioTracks
        : (content as any)?.secondaryAudioTracks || contentPart0?.secondaryAudioTracks;
      if (Array.isArray(savedS2)) savedS2.forEach((l: any) => addNorm(s2Langs, l));
    }
    const vSources2 = ep ? (ep as any)?.secondaryVideoSources : (content as any)?.secondaryVideoSources;
    if (vSources2 && typeof vSources2 === 'object') {
      Object.keys(vSources2).forEach((k) => addNorm(s2Langs, k));
    }

    // 3. Server 3 known audio tracks
    if (Array.isArray(server3Meta?.audioTracks)) {
      server3Meta!.audioTracks!.forEach((l) => addNorm(s3Langs, l));
    }
    if (urls.tertiaryUrl) {
      const c3 = SmartStreamService.getCachedStreamMeta(urls.tertiaryUrl);
      if (c3 && Array.isArray(c3.audioTracks)) c3.audioTracks.forEach((l) => addNorm(s3Langs, l));
    }
    if (s3Langs.length === 0) {
      const savedS3 = ep
        ? (ep as any)?.tertiaryAudioTracks || (ep as any)?.redflixAudioTracks || epPart0?.tertiaryAudioTracks || epPart0?.redflixAudioTracks
        : (content as any)?.tertiaryAudioTracks || (content as any)?.redflixAudioTracks || contentPart0?.tertiaryAudioTracks;
      if (Array.isArray(savedS3)) savedS3.forEach((l: any) => addNorm(s3Langs, l));
    }
    const vSources3 = ep
      ? ((ep as any)?.tertiaryVideoSources || (ep as any)?.redflixVideoSources)
      : ((content as any)?.tertiaryVideoSources || (content as any)?.redflixVideoSources);
    if (vSources3 && typeof vSources3 === 'object') {
      Object.keys(vSources3).forEach((k) => addNorm(s3Langs, k));
    }

    // 4. Server 4 known audio tracks
    if (Array.isArray(server4Meta?.audioTracks)) {
      server4Meta!.audioTracks!.forEach((l) => addNorm(s4Langs, l));
    }
    if (urls.quaternaryUrl) {
      const c4 = SmartStreamService.getCachedStreamMeta(urls.quaternaryUrl);
      if (c4 && Array.isArray(c4.audioTracks)) c4.audioTracks.forEach((l) => addNorm(s4Langs, l));
    }
    if (s4Langs.length === 0) {
      const savedS4 = ep
        ? (ep as any)?.quaternaryAudioTracks || (ep as any)?.toonixAudioTracks || epPart0?.quaternaryAudioTracks || epPart0?.toonixAudioTracks
        : (content as any)?.quaternaryAudioTracks || (content as any)?.toonixAudioTracks || contentPart0?.quaternaryAudioTracks;
      if (Array.isArray(savedS4)) savedS4.forEach((l: any) => addNorm(s4Langs, l));
    }

    // 5. Server 5 known audio tracks
    if (Array.isArray(server5Meta?.audioTracks)) {
      server5Meta!.audioTracks!.forEach((l) => addNorm(s5Langs, l));
    }
    if (urls.quinaryUrl) {
      const c5 = SmartStreamService.getCachedStreamMeta(urls.quinaryUrl);
      if (c5 && Array.isArray(c5.audioTracks)) c5.audioTracks.forEach((l) => addNorm(s5Langs, l));
    }
    if (s5Langs.length === 0) {
      const savedS5 = ep
        ? (ep as any)?.quinaryAudioTracks || (ep as any)?.ghostflixAudioTracks || epPart0?.quinaryAudioTracks || epPart0?.ghostflixAudioTracks
        : (content as any)?.quinaryAudioTracks || (content as any)?.ghostflixAudioTracks || contentPart0?.quinaryAudioTracks;
      if (Array.isArray(savedS5)) savedS5.forEach((l: any) => addNorm(s5Langs, l));
    }
    const vSources5 = ep ? ((ep as any)?.quinaryVideoSources || (ep as any)?.ghostflixVideoSources) : ((content as any)?.quinaryVideoSources || (content as any)?.ghostflixVideoSources);
    if (vSources5 && typeof vSources5 === 'object') {
      Object.keys(vSources5).forEach((k) => addNorm(s5Langs, k));
    }

    // Cross-server attribution when one server's tracks are known and extra languages exist in availableLanguages
    if (s1Langs.length > 0 && s2Langs.length === 0) {
      availableLanguages.forEach((al) => {
        if (!s1Langs.some((s1) => s1.toLowerCase() === al.toLowerCase())) {
          addNorm(s2Langs, al);
        }
      });
    } else if (s2Langs.length > 0 && s1Langs.length === 0) {
      availableLanguages.forEach((al) => {
        if (!s2Langs.some((s2) => s2.toLowerCase() === al.toLowerCase())) {
          addNorm(s1Langs, al);
        }
      });
    }

    const matchesList = (list: string[]) =>
      list.some(
        (item) =>
          item.toLowerCase() === cleanTarget.toLowerCase() ||
          ClientHlsDownloader.matchesTargetLanguage({ name: item, language: item, friendly: item }, cleanTarget)
      );

    const inS1 = matchesList(s1Langs);
    const inS2 = matchesList(s2Langs);
    const inS3 = matchesList(s3Langs);
    const inS4 = matchesList(s4Langs);
    const inS5 = matchesList(s5Langs);

    return {
      s1HasLang: inS1 || s1Langs.length === 0,
      s2HasLang: inS2 || s2Langs.length === 0,
      s3HasLang: inS3 || s3Langs.length === 0,
      s4HasLang: inS4 || s4Langs.length === 0,
      s5HasLang: inS5 || s5Langs.length === 0,
      shouldPreferOtherServer: (primarySrv: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7') => {
        if (!cleanTarget) return false;
        if (primarySrv === 'server1') {
          return (!inS1 && s1Langs.length > 0 && (inS2 || inS3 || inS4 || inS5));
        } else if (primarySrv === 'server2') {
          return (!inS2 && s2Langs.length > 0 && (inS1 || inS3 || inS4 || inS5));
        } else if (primarySrv === 'server3') {
          return (!inS3 && s3Langs.length > 0 && (inS1 || inS2 || inS4 || inS5));
        } else if (primarySrv === 'server4') {
          return (!inS4 && s4Langs.length > 0 && (inS1 || inS2 || inS3 || inS5));
        } else {
          return (!inS5 && s5Langs.length > 0 && (inS1 || inS2 || inS3 || inS4));
        }
      },
    };
  };

  /**
   * 4. SMART PER-EPISODE RESOLUTION ENGINE (Scenarios A, B, and C + Cross-Server Language Auto-Switch):
   */
  const episodeResolutionPlans = useMemo<EpisodeResolvedPlan[]>(() => {
    if (!isSeries) return [];
    const primarySrv: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7' = modalServer;
    const otherSrv: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7' = modalServer === 'server1' ? 'server2' : 'server1';
    const targetQ = activeQualityId;
    const targetQNum = parseInt(targetQ, 10) || 720;

    return currentEpisodes.map((ep, idx) => {
      const epNum = ep?.episodeNumber || idx + 1;
      const epTitle = cleanEpisodeTitle(ep?.title, epNum, content.title);
      const epId = ep?.id || `ep-${epNum}`;
      const isFocused = idx === focusedEpisodeIdx;

      const s1Map = getItemServerQualityMap(ep, 'server1', isFocused ? server1Meta : null);
      const s2Map = getItemServerQualityMap(ep, 'server2', isFocused ? server2Meta : null);
      const s3Map = getItemServerQualityMap(ep, 'server3', isFocused ? server3Meta : null);
      const s4Map = getItemServerQualityMap(ep, 'server4', isFocused ? server4Meta : null);
      const s5Map = getItemServerQualityMap(ep, 'server5', isFocused ? server5Meta : null);
      const s6Map = getItemServerQualityMap(ep, 'server6', isFocused ? server6Meta : null);
      const s7Map = getItemServerQualityMap(ep, 'server7', isFocused ? server7Meta : null);
      const epUrls = extractUrlsFromItem(ep, false);

      const getMapFor = (srv: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7') =>
        srv === 'server7' ? s7Map : srv === 'server6' ? s6Map : srv === 'server5' ? s5Map : srv === 'server4' ? s4Map : srv === 'server3' ? s3Map : srv === 'server2' ? s2Map : s1Map;
      const getSingleFor = (srv: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7') =>
        srv === 'server7'
          ? epUrls.septenaryUrl
          : srv === 'server6'
          ? epUrls.senaryUrl
          : srv === 'server5'
          ? epUrls.quinaryUrl
          : srv === 'server4'
          ? epUrls.quaternaryUrl
          : srv === 'server3'
          ? epUrls.tertiaryUrl
          : srv === 'server2'
          ? epUrls.secondaryUrl
          : epUrls.primaryUrl;

      let effectiveOrder: Array<'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7'>;
      const allSrv: Array<'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7'> = ['server1', 'server2', 'server3', 'server4', 'server5', 'server6', 'server7'];
      if (primarySrv === 'server7' || primarySrv === 'server6' || primarySrv === 'server5' || primarySrv === 'server4' || primarySrv === 'server3') {
        effectiveOrder = [primarySrv, ...allSrv.filter((s) => s !== primarySrv)];
      } else {
        const langSupport = getServerLanguageSupport(ep, selectedLanguage);
        const forceOtherForLang = langSupport.shouldPreferOtherServer(primarySrv);
        effectiveOrder = forceOtherForLang
          ? [otherSrv, primarySrv, 'server3', 'server4', 'server5', 'server6', 'server7']
          : [primarySrv, otherSrv, 'server3', 'server4', 'server5', 'server6', 'server7'];
      }

      const findExactInMap = (
        m: Map<string, { id: string; url: string; sizeMb: number; bandwidth: number; label: string; badge: string }>,
        qKey: string
      ) => {
        if (m.has(qKey)) return m.get(qKey)!;
        for (const [k, v] of m.entries()) {
          if (k.toLowerCase() === qKey.toLowerCase()) return v;
        }
        return null;
      };

      const pickBestFallbackFromMap = (
        m: Map<string, { id: string; url: string; sizeMb: number; bandwidth: number; label: string; badge: string }>
      ) => {
        const list = Array.from(m.values()).sort(
          (a, b) => (parseInt(b.id, 10) || 0) - (parseInt(a.id, 10) || 0)
        );
        if (list.length === 0) return null;
        const lowerList = list.filter((item) => (parseInt(item.id, 10) || 0) < targetQNum);
        return lowerList[0] || list[0];
      };

      // Case 1: Exact quality match in ordered server priority
      for (let sIdx = 0; sIdx < effectiveOrder.length; sIdx++) {
        const srv = effectiveOrder[sIdx];
        const m = getMapFor(srv);
        const exact = findExactInMap(m, targetQ);
        if (exact) {
          const remainingUrls = effectiveOrder
            .filter((o) => o !== srv)
            .map((o) => {
              const obj = findExactInMap(getMapFor(o), targetQ) || pickBestFallbackFromMap(getMapFor(o));
              return obj?.url || getSingleFor(o);
            })
            .filter((u): u is string => Boolean(u && u !== exact.url));
          const uniqueRemaining = Array.from(new Set(remainingUrls));
          const isAutoSwitched = srv !== primarySrv;
          return {
            epIndex: idx,
            epNumber: epNum,
            epTitle,
            epId,
            requestedQuality: targetQ,
            resolvedQuality: exact.id,
            resolvedServer: srv,
            language: selectedLanguage,
            targetUrl: exact.url,
            backupUrl: uniqueRemaining[0],
            thirdBackupUrl: uniqueRemaining[1],
            quaternaryBackupUrl: uniqueRemaining[2],
            quinaryBackupUrl: uniqueRemaining[3],
            senaryBackupUrl: uniqueRemaining[4],
            septenaryBackupUrl: uniqueRemaining[5],
            sizeMb: exact.sizeMb,
            status: isAutoSwitched ? 'cross_server_exact' : 'exact',
            isFallbackQuality: false,
            isCrossServerAuto: isAutoSwitched,
          };
        }
      }

      // Case 2: Best fallback quality across ordered servers
      const fallbackCandidates = effectiveOrder
        .map((srv) => ({ srv, item: pickBestFallbackFromMap(getMapFor(srv)) }))
        .filter((x): x is { srv: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7'; item: NonNullable<ReturnType<typeof pickBestFallbackFromMap>> } => Boolean(x.item));

      if (fallbackCandidates.length > 0) {
        const chosen = fallbackCandidates[0];
        const remainingFallbackUrls = Array.from(
          new Set(
            [
              ...fallbackCandidates.slice(1).map((c) => c.item.url),
              ...effectiveOrder.filter((o) => o !== chosen.srv).map((o) => getSingleFor(o)),
            ].filter((u): u is string => Boolean(u && u !== chosen.item.url))
          )
        );
        return {
          epIndex: idx,
          epNumber: epNum,
          epTitle,
          epId,
          requestedQuality: targetQ,
          resolvedQuality: chosen.item.id,
          resolvedServer: chosen.srv,
          language: selectedLanguage,
          targetUrl: chosen.item.url,
          backupUrl: remainingFallbackUrls[0],
          thirdBackupUrl: remainingFallbackUrls[1],
          quaternaryBackupUrl: remainingFallbackUrls[2],
          quinaryBackupUrl: remainingFallbackUrls[3],
          senaryBackupUrl: remainingFallbackUrls[4],
          septenaryBackupUrl: remainingFallbackUrls[5],
          sizeMb: chosen.item.sizeMb,
          status: 'fallback_quality',
          isFallbackQuality: chosen.item.id.toLowerCase() !== targetQ.toLowerCase(),
          isCrossServerAuto: chosen.srv !== primarySrv,
        };
      }

      // Case 3: Legacy single-URL episode
      const singlePairs: Array<{ srv: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7'; url: string }> = effectiveOrder
        .map((srv) => ({ srv, url: getSingleFor(srv) }))
        .filter((p) => Boolean(p.url));

      if (singlePairs.length > 0) {
        const primaryPair = singlePairs[0];
        const backupPair = singlePairs[1];
        const thirdPair = singlePairs[2];
        const fourthPair = singlePairs[3];
        const fifthPair = singlePairs[4];
        const isAutoSwitched = primaryPair.srv !== primarySrv;
        return {
          epIndex: idx,
          epNumber: epNum,
          epTitle,
          epId,
          requestedQuality: targetQ,
          resolvedQuality: targetQ,
          resolvedServer: primaryPair.srv,
          language: selectedLanguage,
          targetUrl: primaryPair.url,
          backupUrl: backupPair && backupPair.url !== primaryPair.url ? backupPair.url : undefined,
          thirdBackupUrl:
            thirdPair && thirdPair.url !== primaryPair.url && thirdPair.url !== backupPair?.url
              ? thirdPair.url
              : undefined,
          quaternaryBackupUrl:
            fourthPair &&
            fourthPair.url !== primaryPair.url &&
            fourthPair.url !== backupPair?.url &&
            fourthPair.url !== thirdPair?.url
              ? fourthPair.url
              : undefined,
          quinaryBackupUrl:
            fifthPair &&
            fifthPair.url !== primaryPair.url &&
            fifthPair.url !== backupPair?.url &&
            fifthPair.url !== thirdPair?.url &&
            fifthPair.url !== fourthPair?.url
              ? fifthPair.url
              : undefined,
          sizeMb: (() => {
            const epDur = Number(ep?.duration || content.duration || 1440);
            const qLower = targetQ.toLowerCase();
            const estBps = qLower.includes('1080') ? 2600000 : qLower.includes('720') ? 1350000 : qLower.includes('480') ? 650000 : qLower.includes('360') ? 280000 : 150000;
            return Math.max(15, Math.round((estBps * epDur) / (8 * 1024 * 1024)));
          })(),
          status: isAutoSwitched ? 'cross_server_exact' : 'exact',
          isFallbackQuality: false,
          isCrossServerAuto: isAutoSwitched,
        };
      }

      return {
        epIndex: idx,
        epNumber: epNum,
        epTitle,
        epId,
        requestedQuality: targetQ,
        resolvedQuality: targetQ,
        resolvedServer: primarySrv,
        language: selectedLanguage,
        targetUrl: '',
        sizeMb: 0,
        status: 'unavailable',
        isFallbackQuality: false,
        isCrossServerAuto: false,
      };
    });
  }, [
    isSeries,
    currentEpisodes,
    modalServer,
    activeQualityId,
    selectedLanguage,
    focusedEpisodeIdx,
    server1Meta,
    server2Meta,
    server3Meta,
    server4Meta,
    server5Meta,
    availableLanguages,
  ]);

  // Toggle an episode in the vertical list (0ms instant, no network re-probing!)
  const toggleEpisode = (idx: number) => {
    setSelectedEpIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) {
        if (next.size > 1) next.delete(idx);
      } else {
        next.add(idx);
      }
      return next;
    });
  };

  // Unselect an episode directly from the Confirmation Screen (e.g. when user sees Red fallback warning)
  const unselectEpisodeFromConfirmation = (idx: number) => {
    setSelectedEpIndices((prev) => {
      const next = new Set(prev);
      next.delete(idx);
      if (next.size === 0) {
        setShowSummaryReview(false);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedEpIndices.size === currentEpisodes.length) {
      setSelectedEpIndices(new Set([0]));
    } else {
      setSelectedEpIndices(new Set(currentEpisodes.map((_, i) => i)));
    }
  };

  // Check if content or episodes support HLS / Server 3 / Server 4 / Server 5 downloading
  const isHlsMode = useMemo(() => {
    if (content.isSmartHls || (content as any).isToonix || (content as any).isQuaternary || (content as any).isGhostFlix || (content as any).isQuinary || (content as any).isDirectVideo) return true;
    const isDownloadableLink = (u?: string) =>
      Boolean(
        u &&
          (u.includes('.m3u8') ||
            u.includes('m3u8') ||
            u.includes('.mp4') ||
            u.includes('.mkv') ||
            u.includes('/hx?d=') ||
            SmartStreamService.isExtractableSource(u, true))
      );
    if (
      isDownloadableLink(primaryUrl) ||
      isDownloadableLink(secondaryUrl) ||
      isDownloadableLink(tertiaryUrl) ||
      isDownloadableLink(quaternaryUrl) ||
      isDownloadableLink(quinaryUrl) ||
      isDownloadableLink(senaryUrl) ||
      isDownloadableLink(septenaryUrl)
    )
      return true;
    if (
      isDownloadableLink(content.videoUrl) ||
      isDownloadableLink(content.secondaryVideoUrl) ||
      isDownloadableLink(content.tertiaryVideoUrl) ||
      isDownloadableLink(content.tertiaryServerUrl) ||
      isDownloadableLink((content as any).quaternaryVideoUrl) ||
      isDownloadableLink((content as any).quaternaryServerUrl) ||
      isDownloadableLink((content as any).toonixUrl) ||
      isDownloadableLink((content as any).quinaryVideoUrl) ||
      isDownloadableLink((content as any).quinaryServerUrl) ||
      isDownloadableLink((content as any).ghostflixUrl) ||
      isDownloadableLink((content as any).senaryVideoUrl) ||
      isDownloadableLink((content as any).senaryServerUrl) ||
      isDownloadableLink((content as any).sevenReelsUrl) ||
      isDownloadableLink((content as any).septenaryVideoUrl) ||
      isDownloadableLink((content as any).septenaryServerUrl) ||
      isDownloadableLink((content as any).toonPlayUrl)
    )
      return true;
    if (
      currentEpisodes.some((ep) => {
        const urls = extractUrlsFromItem(ep, false);
        return (
          ep.isSmartHls ||
          (ep as any).isToonix ||
          (ep as any).isGhostFlix ||
          (ep as any).isSevenReels ||
          (ep as any).isToonPlay ||
          (ep as any).isDirectVideo ||
          isDownloadableLink(urls.primaryUrl) ||
          isDownloadableLink(urls.secondaryUrl) ||
          isDownloadableLink(urls.tertiaryUrl) ||
          isDownloadableLink(urls.quaternaryUrl) ||
          isDownloadableLink(urls.quinaryUrl) ||
          isDownloadableLink(urls.senaryUrl) ||
          isDownloadableLink(urls.septenaryUrl)
        );
      })
    ) {
      return true;
    }
    return false;
  }, [content, currentEpisodes, primaryUrl, secondaryUrl, tertiaryUrl, quaternaryUrl, quinaryUrl, senaryUrl, septenaryUrl]);

  // Movie download URL resolver (with automatic cross-server quality & language routing!)
  const resolveMoviePlan = (
    activeQuality: string,
    userServer: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7',
    targetLang: string
  ): {
    targetVideoUrl: string;
    backupVideoUrl?: string;
    thirdBackupUrl?: string;
    quaternaryBackupUrl?: string;
    quinaryBackupUrl?: string;
    senaryBackupUrl?: string;
    septenaryBackupUrl?: string;
    resolvedServer: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7';
  } => {
    const urls = extractUrlsFromItem(null, true);
    let orderedServers: Array<'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7'>;
    const allMovieSrv: Array<'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7'> = ['server1', 'server2', 'server3', 'server4', 'server5', 'server6', 'server7'];
    if (userServer === 'server7' || userServer === 'server6' || userServer === 'server5' || userServer === 'server4' || userServer === 'server3') {
      orderedServers = [userServer, ...allMovieSrv.filter((s) => s !== userServer)];
    } else {
      const otherServer: 'server1' | 'server2' = userServer === 'server1' ? 'server2' : 'server1';
      const langSupport = getServerLanguageSupport(null, targetLang);
      const preferOtherForLang = langSupport.shouldPreferOtherServer(userServer);
      orderedServers = preferOtherForLang
        ? [otherServer, userServer, 'server3', 'server4', 'server5', 'server6', 'server7']
        : [userServer, otherServer, 'server3', 'server4', 'server5', 'server6', 'server7'];
    }

    const getMap = (s: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7') =>
      getItemServerQualityMap(
        null,
        s,
        s === 'server7'
          ? server7Meta
          : s === 'server6'
          ? server6Meta
          : s === 'server5'
          ? server5Meta
          : s === 'server4'
          ? server4Meta
          : s === 'server3'
          ? server3Meta
          : s === 'server2'
          ? server2Meta
          : server1Meta
      );
    const getSingle = (s: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7') =>
      s === 'server7'
        ? urls.septenaryUrl
        : s === 'server6'
        ? urls.senaryUrl
        : s === 'server5'
        ? urls.quinaryUrl
        : s === 'server4'
        ? urls.quaternaryUrl
        : s === 'server3'
        ? urls.tertiaryUrl
        : s === 'server2'
        ? urls.secondaryUrl
        : urls.primaryUrl;

    const findExact = (m: Map<string, { url: string }>, q: string) => {
      for (const [k, v] of m.entries()) {
        if (k.toLowerCase() === q.toLowerCase() && v.url) return v.url;
      }
      return '';
    };

    for (const srv of orderedServers) {
      const exact = findExact(getMap(srv), activeQuality);
      if (exact) {
        const backups = Array.from(
          new Set(
            orderedServers
              .filter((o) => o !== srv)
              .map((o) => findExact(getMap(o), activeQuality) || Array.from(getMap(o).values())[0]?.url || getSingle(o))
              .filter((u): u is string => Boolean(u && u !== exact))
          )
        );
        return {
          targetVideoUrl: exact,
          backupVideoUrl: backups[0],
          thirdBackupUrl: backups[1],
          quaternaryBackupUrl: backups[2],
          quinaryBackupUrl: backups[3],
          senaryBackupUrl: backups[4],
          septenaryBackupUrl: backups[5],
          resolvedServer: srv,
        };
      }
    }

    for (const srv of orderedServers) {
      const fallback = Array.from(getMap(srv).values())[0]?.url || getSingle(srv);
      if (fallback) {
        const backups = Array.from(
          new Set(
            orderedServers
              .filter((o) => o !== srv)
              .map((o) => Array.from(getMap(o).values())[0]?.url || getSingle(o))
              .filter((u): u is string => Boolean(u && u !== fallback))
          )
        );
        return {
          targetVideoUrl: fallback,
          backupVideoUrl: backups[0],
          thirdBackupUrl: backups[1],
          quaternaryBackupUrl: backups[2],
          quinaryBackupUrl: backups[3],
          senaryBackupUrl: backups[4],
          septenaryBackupUrl: backups[5],
          resolvedServer: srv,
        };
      }
    }

    return {
      targetVideoUrl: '',
      backupVideoUrl: undefined,
      thirdBackupUrl: undefined,
      quaternaryBackupUrl: undefined,
      resolvedServer: userServer,
    };
  };

  const activeQualityObj =
    qualityOptions.find((q) => q.id.toLowerCase() === activeQualityId.toLowerCase()) ||
    qualityOptions[0] || {
      id: activeQualityId,
      label: `${activeQualityId}`,
      badge: 'HLS Stream',
      movieSizeMb: 0,
      epSizeMb: 0,
      bandwidth: 0,
      isLive: false,
    };

  const totalEstimatedMb = useMemo(() => {
    if (isMovie) {
      return Math.max(0, Number(activeQualityObj.movieSizeMb || 0));
    }
    let sum = 0;
    selectedEpIndices.forEach((idx) => {
      const plan = episodeResolutionPlans[idx];
      if (plan && plan.sizeMb > 0) {
        sum += plan.sizeMb;
      }
    });
    return Math.max(0, sum);
  }, [isMovie, activeQualityObj, selectedEpIndices, episodeResolutionPlans]);

  // Count how many selected episodes had to fall back to a lower quality or auto-switch servers
  const selectedPlansSummary = useMemo(() => {
    const sorted = Array.from(selectedEpIndices)
      .map(Number)
      .sort((a, b) => a - b)
      .map((idx) => episodeResolutionPlans[idx])
      .filter(Boolean);

    const fallbackCount = sorted.filter((p) => p.isFallbackQuality).length;
    const crossServerCount = sorted.filter((p) => p.isCrossServerAuto && !p.isFallbackQuality).length;
    return { sorted, fallbackCount, crossServerCount };
  }, [selectedEpIndices, episodeResolutionPlans]);

  const handleStartDownload = () => {
    if (!isHlsMode) {
      if (onSuccessToast) onSuccessToast('Download is only available for HLS Mode content.');
      return;
    }

    if (isMovie) {
      const moviePlan = resolveMoviePlan(activeQualityId, modalServer, selectedLanguage);
      const targetVideoUrl = moviePlan.targetVideoUrl;
      const backupVideoUrl = moviePlan.backupVideoUrl;
      if (!targetVideoUrl) {
        if (onSuccessToast) onSuccessToast('Offline download is only available for HLS Mode streams.');
        return;
      }
      const estBytes = totalEstimatedMb * 1024 * 1024;

      try {
        localStorage.setItem('maxplay_download_quality', activeQualityId);
      } catch {}

      downloadManager.addTask({
        contentId: content.id,
        title: content.title,
        posterUrl: content.posterUrl || content.backdropUrl || '',
        quality: activeQualityId,
        language: selectedLanguage,
        videoUrl: targetVideoUrl,
        secondaryVideoUrl:
          backupVideoUrl && backupVideoUrl !== targetVideoUrl ? backupVideoUrl : undefined,
        tertiaryVideoUrl:
          moviePlan.thirdBackupUrl &&
          moviePlan.thirdBackupUrl !== targetVideoUrl &&
          moviePlan.thirdBackupUrl !== backupVideoUrl
            ? moviePlan.thirdBackupUrl
            : undefined,
        quaternaryVideoUrl:
          moviePlan.quaternaryBackupUrl &&
          moviePlan.quaternaryBackupUrl !== targetVideoUrl &&
          moviePlan.quaternaryBackupUrl !== backupVideoUrl &&
          moviePlan.quaternaryBackupUrl !== moviePlan.thirdBackupUrl
            ? moviePlan.quaternaryBackupUrl
            : undefined,
          quinaryVideoUrl:
            moviePlan.quinaryBackupUrl &&
            moviePlan.quinaryBackupUrl !== targetVideoUrl &&
            moviePlan.quinaryBackupUrl !== backupVideoUrl &&
            moviePlan.quinaryBackupUrl !== moviePlan.thirdBackupUrl &&
            moviePlan.quinaryBackupUrl !== moviePlan.quaternaryBackupUrl
              ? moviePlan.quinaryBackupUrl
              : undefined,
          senaryVideoUrl:
            moviePlan.senaryBackupUrl &&
            moviePlan.senaryBackupUrl !== targetVideoUrl &&
            moviePlan.senaryBackupUrl !== backupVideoUrl
              ? moviePlan.senaryBackupUrl
              : undefined,
          septenaryVideoUrl:
            moviePlan.septenaryBackupUrl &&
            moviePlan.septenaryBackupUrl !== targetVideoUrl &&
            moviePlan.septenaryBackupUrl !== backupVideoUrl
              ? moviePlan.septenaryBackupUrl
              : undefined,
          selectedServer: moviePlan.resolvedServer,
        estimatedBytes: estBytes,
      });

      if (onSuccessToast) {
        onSuccessToast(
          `Added "${content.title}" (${selectedLanguage} • ${activeQualityId.toUpperCase()}) to Downloads!`
        );
      }
    } else {
      // Queue each selected episode using its exact resolved plan (strictly isolated per episode!)
      let queuedCount = 0;
      try {
        localStorage.setItem('maxplay_download_quality', activeQualityId);
      } catch {}

      selectedPlansSummary.sorted.forEach((plan) => {
        if (!plan || !plan.targetUrl) return;
        const estBytes = (plan.sizeMb > 0 ? plan.sizeMb : 180) * 1024 * 1024;

        downloadManager.addTask({
          contentId: content.id,
          episodeId: plan.epId,
          seasonIndex: selectedSeasonIdx,
          episodeIndex: plan.epIndex,
          title: content.title,
          episodeTitle: cleanEpisodeTitle(plan.epTitle, plan.epNumber, content.title),
          posterUrl: content.posterUrl || content.backdropUrl || '',
          quality: plan.resolvedQuality,
          language: plan.language,
          videoUrl: plan.targetUrl,
          secondaryVideoUrl:
            plan.backupUrl && plan.backupUrl !== plan.targetUrl ? plan.backupUrl : undefined,
          tertiaryVideoUrl:
            plan.thirdBackupUrl &&
            plan.thirdBackupUrl !== plan.targetUrl &&
            plan.thirdBackupUrl !== plan.backupUrl
              ? plan.thirdBackupUrl
              : undefined,
          quaternaryVideoUrl:
            plan.quaternaryBackupUrl &&
            plan.quaternaryBackupUrl !== plan.targetUrl &&
            plan.quaternaryBackupUrl !== plan.backupUrl &&
            plan.quaternaryBackupUrl !== plan.thirdBackupUrl
              ? plan.quaternaryBackupUrl
              : undefined,
          quinaryVideoUrl:
            plan.quinaryBackupUrl &&
            plan.quinaryBackupUrl !== plan.targetUrl &&
            plan.quinaryBackupUrl !== plan.backupUrl &&
            plan.quinaryBackupUrl !== plan.thirdBackupUrl &&
            plan.quinaryBackupUrl !== plan.quaternaryBackupUrl
              ? plan.quinaryBackupUrl
              : undefined,
          senaryVideoUrl:
            plan.senaryBackupUrl && plan.senaryBackupUrl !== plan.targetUrl && plan.senaryBackupUrl !== plan.backupUrl
              ? plan.senaryBackupUrl
              : undefined,
          septenaryVideoUrl:
            plan.septenaryBackupUrl && plan.septenaryBackupUrl !== plan.targetUrl && plan.septenaryBackupUrl !== plan.backupUrl
              ? plan.septenaryBackupUrl
              : undefined,
          selectedServer: plan.resolvedServer,
          estimatedBytes: estBytes,
        });
        queuedCount++;
      });

      if (queuedCount === 0) {
        if (onSuccessToast) onSuccessToast('No valid HLS streams found for selected episodes.');
        return;
      }

      if (onSuccessToast) {
        onSuccessToast(
          queuedCount === 1
            ? `Started downloading Episode (${selectedLanguage} • ${selectedPlansSummary.sorted[0].resolvedQuality.toUpperCase()})!`
            : `Queued ${queuedCount} episodes in ${selectedLanguage} (1-by-1 Smart Queue)!`
        );
      }
    }

    setShowSummaryReview(false);
    onClose();
  };

  const [openResourceDropdown, setOpenResourceDropdown] = useState<'language' | 'season' | null>(null);

  const formatEpDuration = (rawVal?: any, epIdx?: number) => {
    // 1. If already a formatted string like "24:15" or "1:45:20", return or parse it
    if (typeof rawVal === 'string' && rawVal.trim().includes(':')) {
      return rawVal.trim();
    }
    let parsedSec = Number(rawVal) || 0;
    if (typeof rawVal === 'string' && !parsedSec) {
      const hrMatch = rawVal.match(/(\d+)\s*h/i);
      const minMatch = rawVal.match(/(\d+)\s*m/i);
      if (hrMatch || minMatch) {
        parsedSec = (hrMatch ? parseInt(hrMatch[1], 10) * 3600 : 0) + (minMatch ? parseInt(minMatch[1], 10) * 60 : 0);
      }
    }

    // 2. Fallback to live probed HLS duration or active video player stream duration
    if (parsedSec <= 10) {
      const liveProbedDur =
        (modalServer === 'server7'
          ? Number(server7Meta?.duration || server1Meta?.duration || server2Meta?.duration)
          : modalServer === 'server6'
          ? Number(server6Meta?.duration || server1Meta?.duration || server2Meta?.duration)
          : modalServer === 'server5'
          ? Number(server5Meta?.duration || server1Meta?.duration || server2Meta?.duration)
          : modalServer === 'server4'
          ? Number(server4Meta?.duration || server1Meta?.duration || server2Meta?.duration)
          : modalServer === 'server3'
          ? Number(server3Meta?.duration || server1Meta?.duration || server2Meta?.duration)
          : modalServer === 'server2'
          ? Number(server2Meta?.duration || server1Meta?.duration)
          : Number(server1Meta?.duration || server2Meta?.duration)) || 0;

      if (isMovie) {
        parsedSec = liveProbedDur || Number(activeStreamDuration) || Number(content.duration) || 0;
      } else {
        if (epIdx === undefined || epIdx === focusedEpisodeIdx) {
          parsedSec = liveProbedDur || Number(activeStreamDuration) || Number(content.duration) || 0;
        } else {
          parsedSec = liveProbedDur || Number(activeStreamDuration) || Number(content.duration) || 0;
        }
      }
    }

    // 3. Final fallback if stream hasn't reported duration yet
    const sec = parsedSec > 10 ? parsedSec : isMovie ? 7100 : 1440;
    const totalSec = Math.round(sec);
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const remSec = totalSec % 60;
    if (hrs > 0) {
      return `${hrs}:${mins.toString().padStart(2, '0')}:${remSec.toString().padStart(2, '0')}`;
    }
    return `${mins}:${remSec.toString().padStart(2, '0')}`;
  };

  return (
    <div className="fixed inset-x-0 bottom-0 top-[min(56.25vw,42vh)] z-50 flex flex-col justify-end overflow-hidden">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: { duration: 0.16 } }}
        exit={{ opacity: 0, transition: { duration: 0.14 } }}
        onClick={onClose}
        className="fixed inset-x-0 bottom-0 top-[min(56.25vw,42vh)] bg-black/65"
        style={{ willChange: 'opacity', transform: 'translateZ(0)' }}
      />
      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0, transition: { type: 'tween', ease: [0.22, 1, 0.36, 1], duration: 0.22 } }}
        exit={{ y: '100%', transition: { type: 'tween', ease: [0.4, 0, 1, 1], duration: 0.16 } }}
        drag="y"
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.45 }}
        onDragEnd={(_e, info) => {
          if (info.offset.y > 85 || info.velocity.y > 260) {
            NativeBridgeService.triggerHaptic('light');
            onClose();
          }
        }}
        onClick={(e) => e.stopPropagation()}
        style={{ willChange: 'transform', transform: 'translate3d(0,0,0)' }}
        className="relative z-10 flex flex-col w-full h-full bg-[#101116] border-t border-white/10 rounded-t-2xl shadow-[0_-12px_40px_rgba(0,0,0,0.9)] overflow-hidden select-none text-left"
      >
        {/* Top Handle & Header Drag Zone: ONLY pulling this handle closes the modal; body scroll is 100% free! */}
        <div
          onPointerDown={(e) => {
            if (!(e.target as HTMLElement).closest('button')) {
              dragControls.start(e);
            }
          }}
          className="shrink-0 touch-none cursor-grab active:cursor-grabbing"
        >
          {/* Swipe-Down Pill Indicator */}
          <div className="w-full flex justify-center pt-2.5 pb-1">
            <div className="w-12 h-1.5 rounded-full bg-white/30" />
          </div>
          {/* TOP HEADER: "Download" on left, "X" on right */}
          <div className="flex items-center justify-between px-4 py-2 shrink-0">
            <h3 className="text-base sm:text-lg font-bold text-white tracking-tight">
              {showSummaryReview ? 'Confirm Download' : 'Download'}
            </h3>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* HLS Mode Requirement Banner if content has no HLS stream */}
        {!isHlsMode && (
          <div className="mx-4 mb-2 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 shrink-0">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
            <div>
              <p className="font-bold text-amber-300">HLS Mode Stream Required</p>
              <p className="text-[11px] text-zinc-300 mt-0.5">
                Offline download is exclusively configured for HLS Mode streams.
              </p>
            </div>
          </div>
        )}

        {/* SUMMARY REVIEW SCREEN (Shown if fallback warnings exist or user confirms queue) */}
        {showSummaryReview ? (
          <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-3.5 scrollbar-thin" style={{ overscrollBehavior: 'contain', touchAction: 'pan-y', WebkitOverflowScrolling: 'touch' }}>
            <div className="p-3.5 rounded-xl bg-[#1a1b22] border border-white/10">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-purple-300 uppercase tracking-wide">
                  Selected Configuration
                </span>
                <span className="text-[11px] font-extrabold text-emerald-400">
                  {totalEstimatedMb > 0
                    ? `Total: ${
                        totalEstimatedMb >= 1000
                          ? `${(totalEstimatedMb / 1024).toFixed(2)} GB`
                          : `${totalEstimatedMb} MB`
                      }`
                    : 'Verified HLS Stream'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 mt-2">
                <span className="px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/30 text-xs font-bold text-sky-300">
                  {selectedLanguage}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs font-bold text-emerald-300">
                  {activeQualityId.toUpperCase()}
                </span>
              </div>
            </div>

            {selectedPlansSummary.fallbackCount > 0 && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/50 flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
                <div className="text-xs text-red-200 leading-relaxed">
                  <span className="font-extrabold text-red-300 block">
                    Quality Notice ({selectedPlansSummary.fallbackCount} Episode
                    {selectedPlansSummary.fallbackCount > 1 ? 's' : ''})
                  </span>
                  Selected quality{' '}
                  <span className="font-extrabold text-white underline">
                    {activeQualityId.toUpperCase()}
                  </span>{' '}
                  was unavailable for the highlighted episode(s), so the best available quality was automatically selected.
                </div>
              </div>
            )}

            <div className="space-y-2">
              {selectedPlansSummary.sorted.map((plan) => {
                const isRedWarning = plan.isFallbackQuality;
                return (
                  <div
                    key={plan.epId || plan.epIndex}
                    className={`flex items-center justify-between gap-2 p-3 rounded-xl border ${
                      isRedWarning
                        ? 'bg-red-950/30 border-red-500/60'
                        : 'bg-[#181920] border-white/10'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-white truncate">
                        S{(selectedSeasonIdx + 1).toString().padStart(2, '0')} E{plan.epNumber.toString().padStart(2, '0')} • {cleanEpisodeTitle(plan.epTitle, plan.epNumber, content.title)}
                      </div>
                      <div className="text-xs text-zinc-400 mt-0.5">
                        {plan.resolvedQuality.toUpperCase()} • {plan.language}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => unselectEpisodeFromConfirmation(plan.epIndex)}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white/5 hover:bg-red-500/20 text-zinc-300 hover:text-red-300 border border-white/10 cursor-pointer shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          /* MAIN DOWNLOAD PANEL MATCHING REFERENCE IMAGE */
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* RESOURCES CARD */}
            <div className="mx-4 mb-2 p-3.5 rounded-xl bg-[#1a1b22] border border-white/5 shrink-0">
              {/* Resources Header */}
              <div className="relative flex items-center gap-2 mb-3">
                <span className="text-[15px] font-bold text-white">Resources</span>
                <span className="text-xs text-zinc-400 truncate">
                  Uploaded by {content.uploader?.name || 'MaxPlay Admin'}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowHelpConfirmTooltip((prev) => !prev);
                  }}
                  className="p-0.5 text-zinc-500 hover:text-purple-400 transition cursor-pointer shrink-0"
                  title="Need help or want to report an issue?"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>

                <AnimatePresence>
                  {showHelpConfirmTooltip && (
                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.95 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.95 }}
                      transition={{ duration: 0.16 }}
                      className="absolute right-0 top-6 z-50 w-64 rounded-xl bg-[#181820] border border-purple-500/40 p-3 shadow-2xl text-left"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <p className="text-xs font-semibold text-white leading-snug">
                        Facing an issue with this video or audio?
                      </p>
                      <p className="text-[11px] text-white/60 mt-0.5">
                        Tap below to open Feedback &amp; Support and report it directly to Admin.
                      </p>
                      <div className="mt-2.5 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowHelpConfirmTooltip(false)}
                          className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-white/70 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowHelpConfirmTooltip(false);
                            onClose();
                            window.dispatchEvent(new CustomEvent('MAXPLAY_OPEN_FEEDBACK_SCREEN'));
                          }}
                          className="px-3 py-1 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-[11px] font-bold text-white shadow-md shadow-purple-600/30 cursor-pointer"
                        >
                          Go to Feedback
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Selector Boxes Row: Language | Season (Series only) | Server */}
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar scrollbar-none">
                {/* 1. Language Selector Box */}
                <button
                  type="button"
                  onClick={() =>
                    setOpenResourceDropdown((prev) => (prev === 'language' ? null : 'language'))
                  }
                  className={`shrink-0 inline-flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer ${
                    openResourceDropdown === 'language'
                      ? 'bg-[#232530] border-[#8B5CF6] text-white'
                      : 'bg-[#14151b] border-white/15 text-zinc-200 hover:border-white/30'
                  }`}
                >
                  <span>{selectedLanguage}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${
                      openResourceDropdown === 'language' ? 'rotate-180 text-white' : ''
                    }`}
                  />
                </button>

                {/* 2. Season Selector Box (Series ONLY, hidden for Movies) */}
                {isSeries && (
                  <button
                    type="button"
                    onClick={() =>
                      setOpenResourceDropdown((prev) => (prev === 'season' ? null : 'season'))
                    }
                    className={`shrink-0 inline-flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer ${
                      openResourceDropdown === 'season'
                        ? 'bg-[#232530] border-[#8B5CF6] text-white'
                        : 'bg-[#14151b] border-white/15 text-zinc-200 hover:border-white/30'
                    }`}
                  >
                    <span>
                      {seasonsData[selectedSeasonIdx]?.title ||
                        `Season ${(selectedSeasonIdx + 1).toString().padStart(2, '0')}`}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${
                        openResourceDropdown === 'season' ? 'rotate-180 text-white' : ''
                      }`}
                    />
                  </button>
                )}

                {/* 3. Active Server Indicator Pill (Clean, Automatic, Non-Dropdown) */}
                <div className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14151b] border border-white/15 text-xs font-semibold text-zinc-300">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span>
                    {modalServer === 'server7'
                      ? 'Server 7'
                      : modalServer === 'server6'
                      ? 'Server 6'
                      : modalServer === 'server5'
                      ? 'Server 5'
                      : modalServer === 'server4'
                      ? 'Server 4'
                      : modalServer === 'server3'
                      ? 'Server 3'
                      : modalServer === 'server2'
                      ? 'Server 2'
                      : 'Server 1'}
                  </span>
                </div>
              </div>

              {/* Inline Expandable Dropdown Options when Language or Season box is clicked */}
              {openResourceDropdown === 'language' && (
                <div className="mt-2.5 pt-2.5 border-t border-white/10 flex flex-wrap gap-1.5 animate-in fade-in duration-150">
                  {availableLanguages.map((lang) => {
                    const isSelected = selectedLanguage.toLowerCase() === lang.toLowerCase();
                    return (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => {
                          setSelectedLanguage(lang);
                          setOpenResourceDropdown(null);
                        }}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                          isSelected
                            ? 'bg-[#8B5CF6]/25 border-[#8B5CF6] text-white'
                            : 'bg-[#14151b] border-white/10 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {lang}
                      </button>
                    );
                  })}
                </div>
              )}

              {openResourceDropdown === 'season' && isSeries && (
                <div className="mt-2.5 pt-2.5 border-t border-white/10 flex flex-wrap gap-1.5 animate-in fade-in duration-150">
                  {seasonsData.map((season, sIdx) => {
                    const isSelected = selectedSeasonIdx === sIdx;
                    return (
                      <button
                        key={season.id || sIdx}
                        type="button"
                        onClick={() => {
                          handleSelectSeason(sIdx);
                          setOpenResourceDropdown(null);
                        }}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                          isSelected
                            ? 'bg-[#8B5CF6]/25 border-[#8B5CF6] text-white'
                            : 'bg-[#14151b] border-white/10 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {season.title || `Season ${(sIdx + 1).toString().padStart(2, '0')}`}
                      </button>
                    );
                  })}
                </div>
              )}



              {/* Subtle Divider */}
              <div className="border-t border-white/10 my-3" />

              {probeError && (
                <div className="mb-2.5 flex items-center justify-between gap-2 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-200">
                  <span className="flex-1 leading-snug">{probeError}</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (primaryUrl) SmartStreamService.clearClientCache(primaryUrl);
                      setProbeError(null);
                      setProbeRetryTick((t) => t + 1);
                    }}
                    className="shrink-0 px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 font-semibold cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              )}

              {/* Quality Pills Row (e.g. 480P, 720P, 1080P) */}
              <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar scrollbar-none">
                {(isSeries
                  ? seriesGlobalQualities
                  : qualityOptions.length > 0
                  ? qualityOptions.map((q) => q.id)
                  : ['480p', '720p', '1080p']
                ).map((qId) => {
                  const isSelected = activeQualityId.toLowerCase() === qId.toLowerCase();
                  const is1080 = qId.toLowerCase().includes('1080');
                  return (
                    <button
                      key={qId}
                      type="button"
                      onClick={() => setSelectedQuality(qId)}
                      className={`min-w-[82px] py-1.5 px-3.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer border ${
                        isSelected
                          ? is1080
                            ? 'bg-[#423321] border-[#f59e0b]/60 text-[#fde68a] shadow-sm'
                            : 'bg-[#2a2438] border-[#A855F7] text-white shadow-sm'
                          : is1080
                          ? 'bg-[#2b241d] border-transparent text-[#e5c185]/80 hover:text-[#fde68a]'
                          : 'bg-[#252630] border-transparent text-zinc-300 hover:text-white'
                      }`}
                    >
                      {is1080 && <Crown className="w-3.5 h-3.5 fill-[#f5bf60] text-[#f5bf60] shrink-0" />}
                      <span>{qId.toUpperCase()}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* SCROLLABLE EPISODE / MOVIE ITEM LIST */}
            <div
              className="flex-1 overflow-y-auto px-4 py-1 divide-y divide-white/[0.04] scrollbar-thin"
              style={{ overscrollBehavior: 'contain', touchAction: 'pan-y', WebkitOverflowScrolling: 'touch' }}
            >
              {isSeries ? (
                episodeResolutionPlans.map((plan) => {
                  const isSelected = selectedEpIndices.has(plan.epIndex);
                  const epObj = currentEpisodes[plan.epIndex];
                  const epRawDur =
                    parseModalDurationSec((epObj as any)?.verifiedDuration) ||
                    epObj?.duration ||
                    (Array.isArray(epObj?.videoLinks) && epObj.videoLinks[0]?.duration) ||
                    (epObj as any)?.runtime;
                  const durationStr = formatEpDuration(epRawDur, plan.epIndex);
                  const fallbackEpDur = Number(epRawDur || content.duration || 1440);
                  const fallbackQ = (plan.resolvedQuality || activeQualityId || '720p').toLowerCase();
                  const fallbackBps = fallbackQ.includes('1080') ? 3600000 : fallbackQ.includes('720') ? 1800000 : fallbackQ.includes('480') ? 750000 : fallbackQ.includes('360') ? 320000 : 160000;
                  const effectiveMb = plan.sizeMb > 0 ? plan.sizeMb : Math.max(15, Math.round((fallbackBps * fallbackEpDur) / (8 * 1024 * 1024)));
                  const sizeStr = effectiveMb >= 1000
                    ? `${(effectiveMb / 1024).toFixed(2)}GB`
                    : `${effectiveMb.toFixed(1)}MB`;

                  return (
                    <button
                      key={plan.epId || plan.epIndex}
                      type="button"
                      onClick={() => toggleEpisode(plan.epIndex)}
                      className="w-full py-3.5 flex items-center gap-3.5 text-left transition cursor-pointer group hover:bg-white/[0.02]"
                    >
                      {/* Left Circular Radio / Checkbox */}
                      <div
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all ${
                          isSelected
                            ? 'border-[#A855F7] bg-[#8B5CF6] text-white shadow-[0_0_8px_rgba(139,92,246,0.5)]'
                            : 'border-zinc-500 bg-transparent group-hover:border-zinc-300'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </div>

                      {/* Episode Code + Title + Size & Duration */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[15px] font-semibold text-white tracking-tight shrink-0">
                            S{(selectedSeasonIdx + 1).toString().padStart(2, '0')} E
                            {plan.epNumber.toString().padStart(2, '0')}
                          </span>
                          {plan.epTitle && (
                            <span className="text-sm font-normal text-zinc-300 truncate" title={plan.epTitle}>
                              • {cleanEpisodeTitle(plan.epTitle, plan.epNumber, content.title)}
                            </span>
                          )}
                          {plan.isFallbackQuality && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0">
                              {plan.resolvedQuality.toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-xs text-zinc-400 mt-0.5 font-normal">
                          <span>{sizeStr}</span>
                          <span className="text-zinc-600">|</span>
                          <span>{durationStr}</span>
                        </div>
                      </div>
                    </button>
                  );
                })
              ) : (
                /* MOVIE MODE: List movie quality rows in the exact same clean style */
                (qualityOptions.length > 0
                  ? qualityOptions
                  : [
                      {
                        id: activeQualityId || '1080p',
                        label: (activeQualityId || '1080p').toUpperCase(),
                        badge: 'Full HD',
                        movieSizeMb: totalEstimatedMb || 850,
                        epSizeMb: 0,
                        bandwidth: 0,
                        url: '',
                        isLive: true,
                        serverSource: modalServer,
                      },
                    ]
                ).map((q) => {
                  const isSelected = activeQualityId.toLowerCase() === q.id.toLowerCase();
                  const movieRawDur =
                    parseModalDurationSec((content as any)?.verifiedDuration) ||
                    (Number(content.duration) > 0 && Number(content.duration) !== 1400 ? Number(content.duration) : 0) ||
                    (activeStreamDuration > 10 ? Math.round(activeStreamDuration) : 0) ||
                    Number(content.duration || 0) ||
                    (Array.isArray((content as any)?.videoLinks) && (content as any).videoLinks[0]?.duration) ||
                    (content as any)?.runtime;
                  const estDurSec = Number(movieRawDur) > 10 ? Number(movieRawDur) : 5400;
                  const mqLower = q.id.toLowerCase();
                  const mEstBps = mqLower.includes('1080') ? 3600000 : mqLower.includes('720') ? 1800000 : mqLower.includes('480') ? 750000 : mqLower.includes('360') ? 320000 : 160000;
                  const effMovieMb = q.movieSizeMb > 0 ? q.movieSizeMb : Math.max(40, Math.round((mEstBps * estDurSec) / (8 * 1024 * 1024)));
                  const sizeStr = effMovieMb >= 1000
                    ? `${(effMovieMb / 1024).toFixed(2)}GB`
                    : `${effMovieMb.toFixed(1)}MB`;
                  const durationStr = formatEpDuration(movieRawDur);

                  return (
                    <button
                      key={`${modalServer}-${q.id}`}
                      type="button"
                      onClick={() => setSelectedQuality(q.id)}
                      className="w-full py-3.5 flex items-center gap-3.5 text-left transition cursor-pointer group hover:bg-white/[0.02]"
                    >
                      <div
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all ${
                          isSelected
                            ? 'border-[#A855F7] bg-[#8B5CF6] text-white shadow-[0_0_8px_rgba(139,92,246,0.5)]'
                            : 'border-zinc-500 bg-transparent group-hover:border-zinc-300'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[15px] font-medium text-white truncate">
                            {content.title} ({q.id.toUpperCase()})
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-xs text-zinc-400 mt-0.5 font-normal">
                          <span>{sizeStr}</span>
                          <span className="text-zinc-600">|</span>
                          <span>{durationStr}</span>
                          <span className="text-zinc-600">|</span>
                          <span>{selectedLanguage}</span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* STICKY BOTTOM BAR: "Select All" on Left + MaxPlay Purple Gradient "Download" Button on Right */}
        <div className="px-4 py-3 border-t border-white/10 bg-[#101116] flex items-center justify-between gap-4 shrink-0">
          {showSummaryReview ? (
            <>
              <button
                type="button"
                onClick={() => setShowSummaryReview(false)}
                className="px-4 py-2.5 rounded-xl bg-white/10 text-xs sm:text-sm font-bold text-white hover:bg-white/15 transition cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={isSeries && selectedPlansSummary.sorted.length === 0}
                onClick={handleStartDownload}
                className="flex-1 max-w-[260px] py-2.5 px-6 rounded-xl bg-gradient-to-r from-[#A855F7] via-[#8B5CF6] to-[#6366F1] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-purple-900/40 hover:opacity-95 active:scale-95 transition cursor-pointer disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                <span>Download</span>
              </button>
            </>
          ) : (
            <>
              {isSeries ? (
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="flex items-center gap-2.5 py-1 text-left cursor-pointer group"
                >
                  <div
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all ${
                      selectedEpIndices.size === currentEpisodes.length && currentEpisodes.length > 0
                        ? 'border-[#A855F7] bg-[#8B5CF6] text-white'
                        : 'border-zinc-500 bg-transparent group-hover:border-zinc-300'
                    }`}
                  >
                    {selectedEpIndices.size === currentEpisodes.length && currentEpisodes.length > 0 && (
                      <Check className="w-3 h-3 stroke-[3]" />
                    )}
                  </div>
                  <span className="text-sm font-medium text-zinc-200 group-hover:text-white">
                    Select All
                  </span>
                </button>
              ) : (
                <div className="flex items-center gap-2 text-xs text-zinc-300 font-medium">
                  <div className="w-5 h-5 rounded-full border-2 border-[#A855F7] bg-[#8B5CF6] text-white flex items-center justify-center">
                    <Check className="w-3 h-3 stroke-[3]" />
                  </div>
                  <span>{activeQualityId.toUpperCase()} Selected</span>
                </div>
              )}

              <button
                type="button"
                disabled={!isHlsMode || (isSeries && selectedEpIndices.size === 0)}
                onClick={() => {
                  if (!isHlsMode) return;
                  if (isMovie) {
                    handleStartDownload();
                  } else if (selectedPlansSummary.fallbackCount > 0) {
                    setShowSummaryReview(true);
                  } else {
                    handleStartDownload();
                  }
                }}
                className={`flex-1 max-w-[240px] sm:max-w-[260px] py-2.5 px-6 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition ${
                  isHlsMode && (!isSeries || selectedEpIndices.size > 0)
                    ? 'bg-gradient-to-r from-[#A855F7] via-[#8B5CF6] to-[#6366F1] text-white shadow-lg shadow-purple-900/40 hover:opacity-95 active:scale-95 cursor-pointer'
                    : 'bg-zinc-800 text-zinc-500 cursor-not-allowed opacity-50'
                }`}
              >
                <Download className="h-4 w-4" />
                <span>
                  Download
                  {isSeries && selectedEpIndices.size > 0 ? ` (${selectedEpIndices.size})` : ''}
                </span>
              </button>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
};
