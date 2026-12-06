import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CustomSongMetadata,
  EqualizerPreset,
  MusicAlbum,
  MusicArtist,
  MusicEqualizerState,
  MusicFolder,
  MusicPlaylist,
  MusicSettingsState,
  MusicSortOption,
  MusicTrack,
  RepeatMode,
  SleepTimerMode,
  VolumeBoostLevel,
} from '../types/music';
import {
  computeLibraryDiscovery,
  computeNextQueueIndex,
  cycleThreeWayPlayMode,
  EQUALIZER_FREQUENCIES,
  filterVisibleLibrarySongs,
  getEqualizerPresetBands,
  groupTracksByAlbum,
  groupTracksByArtist,
  groupTracksByFolder,
  insertPlayNextInQueue,
  parseMetadataFromFilename,
  sortMusicTracks,
  resolveTrackArtwork,
} from '../utils/musicUtils';
import { NativeBridgeService } from '../services/nativeBridgeService';
import {
  canRecoverAudioPlayback,
  hasActiveAudioEffects,
  shouldResumeAudioContext,
} from '../utils/musicPlaybackUtils';
import { auth, db } from '../services/firebase';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { onAuthStateChanged, User } from 'firebase/auth';

const MUSIC_STORAGE_KEYS = {
  FAVORITES: 'maxplay_music_favorites_v1',
  PLAY_STATS: 'maxplay_music_play_stats_v1',
  PLAYLISTS: 'maxplay_music_playlists_v1',
  EXCLUDED_FOLDERS: 'maxplay_music_excluded_folders_v1',
  HIDDEN_SONGS: 'maxplay_music_hidden_songs_v1',
  RECENT_SEARCHES: 'maxplay_music_recent_searches_v1',
  SETTINGS: 'maxplay_music_settings_v1',
  SORT_BY: 'maxplay_music_sort_by_v1',
  LAST_QUEUE_STATE: 'maxplay_music_last_queue_v1',
  EQUALIZER: 'maxplay_music_equalizer_v1',
  CUSTOM_META: 'maxplay_music_custom_meta_v1',
  VOLUME_BOOST: 'maxplay_music_vol_boost_v1',
};

const DEFAULT_EQUALIZER_STATE: MusicEqualizerState = {
  enabled: true,
  preset: 'Flat',
  bands: [0, 0, 0, 0, 0],
  bassLevel: 25,
  immersiveLevel: 20,
};

const DEFAULT_MUSIC_SETTINGS: MusicSettingsState = {
  hideShortClipsUnder30s: true,
  gaplessPlayback: true,
  crossfadeSec: 0,
  resumeOnLaunch: false,
  autoPlayFolder: true,
  rememberPosition: true,
  accentColor: '#8E2DE2',
  artworkRounded: 'rounded',
  showFolderPathInList: false,
  backgroundPlayback: true,
  notificationControls: true,
  lockScreenControls: true,
  headphoneControls: true,
  pauseOnDisconnect: true,
  audioFocusHandling: true,
};

// IndexedDB helper for persisting user-imported local audio files AND custom song metadata/covers
const IDB_NAME = 'maxplay_local_music_vault_v1';
const IDB_STORE = 'audio_files';
const IDB_META_STORE = 'custom_meta';

interface StoredAudioRecord {
  id: string;
  title: string;
  fileName: string;
  artist: string;
  album: string;
  durationSec: number;
  sizeMb: number;
  sizeBytes: number;
  folderName: string;
  folderPath: string;
  format: string;
  mimeType: string;
  dateAdded: number;
  dateModified: number;
  blob: Blob;
}

function openMusicIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(IDB_META_STORE)) {
        db.createObjectStore(IDB_META_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadCustomMetaFromIdb(): Promise<Record<string, CustomSongMetadata>> {
  try {
    const db = await openMusicIdb();
    if (!db.objectStoreNames.contains(IDB_META_STORE)) return {};
    return await new Promise<Record<string, CustomSongMetadata>>((resolve) => {
      const tx = db.transaction(IDB_META_STORE, 'readonly');
      const store = tx.objectStore(IDB_META_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const map: Record<string, CustomSongMetadata> = {};
        for (const item of req.result || []) {
          if (item && item.id && item.meta) {
            map[item.id] = item.meta;
          }
        }
        resolve(map);
      };
      req.onerror = () => resolve({});
    });
  } catch {
    return {};
  }
}

async function saveCustomMetaMapToIdb(metaMap: Record<string, CustomSongMetadata>): Promise<void> {
  try {
    const db = await openMusicIdb();
    if (!db.objectStoreNames.contains(IDB_META_STORE)) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_META_STORE, 'readwrite');
      const store = tx.objectStore(IDB_META_STORE);
      for (const [id, meta] of Object.entries(metaMap)) {
        store.put({ id, meta });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

function normalizeFastAudioPlaybackUrl(url: string): string {
  if (!url) return url;
  if (
    NativeBridgeService.isRunningInKotlinApp() &&
    url.includes('127.0.0.1') &&
    url.includes('/device-audio/')
  ) {
    const after = url.split('/device-audio/')[1];
    if (after) {
      return `https://maxplay.local/device-audio/${after}`;
    }
  }
  return url;
}

async function loadImportedAudioFromIdb(): Promise<MusicTrack[]> {
  try {
    const db = await openMusicIdb();
    return await new Promise<MusicTrack[]>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const records = (req.result || []) as StoredAudioRecord[];
        const tracks: MusicTrack[] = records
          .filter((r) => r && r.blob instanceof Blob)
          .map((r) => ({
            id: r.id,
            title: r.title,
            fileName: r.fileName,
            artist: r.artist,
            album: r.album,
            durationSec: r.durationSec || 0,
            sizeMb: r.sizeMb || 0,
            sizeBytes: r.sizeBytes || r.blob.size,
            folderName: r.folderName || 'Imported Music',
            folderPath: r.folderPath || 'Internal Storage/Music',
            format: r.format || 'MP3',
            mimeType: r.mimeType || 'audio/mpeg',
            dateAdded: r.dateAdded || Date.now(),
            dateModified: r.dateModified || Date.now(),
            playbackUrl: URL.createObjectURL(r.blob),
          }));
        resolve(tracks);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

async function saveImportedAudioToIdb(record: StoredAudioRecord): Promise<void> {
  try {
    const db = await openMusicIdb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

function probeAudioBlobDuration(blobUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const tempAudio = document.createElement('audio');
    tempAudio.preload = 'metadata';
    const cleanup = () => {
      tempAudio.removeAttribute('src');
      tempAudio.load();
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(0);
    }, 3500);
    tempAudio.onloadedmetadata = () => {
      clearTimeout(timer);
      const dur = Number.isFinite(tempAudio.duration) ? Math.round(tempAudio.duration) : 0;
      cleanup();
      resolve(dur);
    };
    tempAudio.onerror = () => {
      clearTimeout(timer);
      cleanup();
      resolve(0);
    };
    tempAudio.src = blobUrl;
  });
}

interface MusicContextValue {
  // Library state
  allRawTracks: MusicTrack[];
  visibleTracks: MusicTrack[];
  sortedTracks: MusicTrack[];
  albums: MusicAlbum[];
  artists: MusicArtist[];
  folders: MusicFolder[];
  playlists: MusicPlaylist[];
  favoriteIds: string[];
  discovery: {
    mostPlayed: MusicTrack[];
    recentlyAdded: MusicTrack[];
    recentlyPlayed: MusicTrack[];
    unplayedSongs: MusicTrack[];
    longestTracks: MusicTrack[];
  };
  isScanningMusic: boolean;
  sortBy: MusicSortOption;
  setSortBy: (opt: MusicSortOption) => void;
  excludedFolders: string[];
  hiddenSongIds: string[];
  recentSearches: string[];
  settings: MusicSettingsState;
  updateSettings: (partial: Partial<MusicSettingsState>) => void;

  // Playback state
  currentTrack: MusicTrack | null;
  queue: MusicTrack[];
  currentIndex: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playbackSpeed: number;
  repeatMode: RepeatMode;
  isShuffle: boolean;
  volumeBoostPct: VolumeBoostLevel;
  setVolumeBoostPct: (pct: VolumeBoostLevel) => void;
  cycleVolumeBoost: () => void;
  isFullScreenPlayerOpen: boolean;
  setIsFullScreenPlayerOpen: (open: boolean) => void;
  isEqualizerOpen: boolean;
  setIsEqualizerOpen: (open: boolean) => void;
  editingSongTrack: MusicTrack | null;
  setEditingSongTrack: (track: MusicTrack | null) => void;
  equalizer: MusicEqualizerState;
  setEqualizerEnabled: (enabled: boolean) => void;
  setEqualizerPreset: (preset: EqualizerPreset) => void;
  setEqualizerBand: (bandIndex: number, dbValue: number) => void;
  setEqualizerBass: (level: number) => void;
  setEqualizerImmersive: (level: number) => void;
  sleepTimerMode: SleepTimerMode;
  sleepTimerRemainingSec: number | null;
  activeQueueSourceLabel: string;

  // Actions
  scanDeviceMusic: (requestPerm?: boolean) => Promise<void>;
  importLocalAudioFiles: (fileList: FileList | File[], customFolderName?: string) => Promise<number>;
  playTrack: (track: MusicTrack, contextQueue?: MusicTrack[], sourceLabel?: string) => void;
  playTrackList: (tracks: MusicTrack[], shuffleStart?: boolean, sourceLabel?: string) => void;
  togglePlayPause: () => void;
  pauseMusic: () => void;
  playNextTrack: () => void;
  playPreviousTrack: () => void;
  seekTo: (seconds: number) => void;
  setPlaybackSpeed: (speed: number) => void;
  setRepeatMode: (mode: RepeatMode) => void;
  cycleRepeatMode: () => void;
  cyclePlayModeThreeWay: () => void;
  toggleShuffle: () => void;
  setSleepTimer: (mode: SleepTimerMode) => void;
  shareTrackFile: (track: MusicTrack) => Promise<boolean>;

  // Queue Management
  playNextInQueue: (track: MusicTrack) => void;
  addToQueueEnd: (track: MusicTrack | MusicTrack[]) => void;
  removeFromQueueIndex: (idx: number) => void;
  moveQueueItem: (fromIdx: number, toIdx: number) => void;
  clearQueue: () => void;
  jumpToQueueIndex: (idx: number) => void;

  // Favorites, Playlists, Metadata & Folders
  toggleFavorite: (trackId: string) => void;
  updateSongMetadata: (trackId: string, meta: CustomSongMetadata) => void;
  clearRecentHistory: () => void;
  createPlaylist: (name: string, initialTrackIds?: string[]) => MusicPlaylist;
  renamePlaylist: (playlistId: string, newName: string) => void;
  deletePlaylist: (playlistId: string) => void;
  addTracksToPlaylist: (playlistId: string, trackIds: string[]) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  reorderPlaylistTrack: (playlistId: string, fromIdx: number, toIdx: number) => void;
  excludeFolder: (folderPath: string) => void;
  includeFolder: (folderPath: string) => void;
  hideSongFromLibrary: (trackId: string) => void;
  restoreAllHiddenSongs: () => void;
  addRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
}

const MusicContext = createContext<MusicContextValue | null>(null);

export const MusicProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [nativeTracks, setNativeTracks] = useState<MusicTrack[]>([]);
  const [importedTracks, setImportedTracks] = useState<MusicTrack[]>([]);
  const [isScanningMusic, setIsScanningMusic] = useState<boolean>(false);

  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(MUSIC_STORAGE_KEYS.FAVORITES);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [playStats, setPlayStats] = useState<
    Record<string, { playCount: number; lastPlayedAt: number }>
  >(() => {
    try {
      const raw = localStorage.getItem(MUSIC_STORAGE_KEYS.PLAY_STATS);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const [playlists, setPlaylists] = useState<MusicPlaylist[]>(() => {
    try {
      const raw = localStorage.getItem(MUSIC_STORAGE_KEYS.PLAYLISTS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [excludedFolders, setExcludedFolders] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(MUSIC_STORAGE_KEYS.EXCLUDED_FOLDERS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [hiddenSongIds, setHiddenSongIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(MUSIC_STORAGE_KEYS.HIDDEN_SONGS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(MUSIC_STORAGE_KEYS.RECENT_SEARCHES);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [settings, setSettings] = useState<MusicSettingsState>(() => {
    try {
      const raw = localStorage.getItem(MUSIC_STORAGE_KEYS.SETTINGS);
      return raw ? { ...DEFAULT_MUSIC_SETTINGS, ...JSON.parse(raw) } : DEFAULT_MUSIC_SETTINGS;
    } catch {
      return DEFAULT_MUSIC_SETTINGS;
    }
  });

  const [sortBy, setSortByState] = useState<MusicSortOption>(() => {
    try {
      return (localStorage.getItem(MUSIC_STORAGE_KEYS.SORT_BY) as MusicSortOption) || 'recently_added';
    } catch {
      return 'recently_added';
    }
  });

  // Playback state
  const [queue, setQueue] = useState<MusicTrack[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [playbackSpeed, setPlaybackSpeedState] = useState<number>(1.0);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('all');
  const [isShuffle, setIsShuffle] = useState<boolean>(false);
  const [volumeBoostPct, setVolumeBoostPctState] = useState<VolumeBoostLevel>(() => {
    try {
      const saved = Number(localStorage.getItem(MUSIC_STORAGE_KEYS.VOLUME_BOOST));
      if (saved === 200 || saved === 300) return saved;
      return 100;
    } catch {
      return 100;
    }
  });

  const setVolumeBoostPct = useCallback((pct: VolumeBoostLevel) => {
    const validLevels: VolumeBoostLevel[] = [100, 125, 150, 175, 200, 250, 300];
    const valid: VolumeBoostLevel = validLevels.includes(pct) ? pct : 100;
    setVolumeBoostPctState(valid);
  }, []);

  const cycleVolumeBoost = useCallback(() => {
    const ladder: VolumeBoostLevel[] = [100, 125, 150, 175, 200, 250, 300];
    setVolumeBoostPctState((prev) => {
      const idx = ladder.indexOf(prev);
      return idx >= 0 && idx < ladder.length - 1 ? ladder[idx + 1] : 100;
    });
  }, []);
  const [isFullScreenPlayerOpen, setIsFullScreenPlayerOpen] = useState<boolean>(false);
  const [isEqualizerOpen, setIsEqualizerOpen] = useState<boolean>(false);
  const [editingSongTrack, setEditingSongTrack] = useState<MusicTrack | null>(null);
  const [sleepTimerMode, setSleepTimerMode] = useState<SleepTimerMode>('off');
  const [sleepTimerRemainingSec, setSleepTimerRemainingSec] = useState<number | null>(null);
  const [activeQueueSourceLabel, setActiveQueueSourceLabel] = useState<string>('Library');
  const lastTimeUpdateMsRef = useRef<number>(0);

  const [equalizer, setEqualizer] = useState<MusicEqualizerState>(() => {
    try {
      const raw = localStorage.getItem(MUSIC_STORAGE_KEYS.EQUALIZER);
      return raw ? { ...DEFAULT_EQUALIZER_STATE, ...JSON.parse(raw) } : DEFAULT_EQUALIZER_STATE;
    } catch {
      return DEFAULT_EQUALIZER_STATE;
    }
  });

  const [customTracksMeta, setCustomTracksMeta] = useState<Record<string, CustomSongMetadata>>(() => {
    try {
      const raw = localStorage.getItem(MUSIC_STORAGE_KEYS.CUSTOM_META);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  // Web Audio API Equaliser Nodes Ref (used only in non-Android-APK Web mode)
  const eqAudioGraphRef = useRef<{
    ctx: AudioContext;
    bands: BiquadFilterNode[];
    bassFilter: BiquadFilterNode;
    immersiveFilter: BiquadFilterNode;
    gainNode: GainNode;
  } | null>(null);

  const isIntendedPlayingRef = useRef<boolean>(false);
  const lastGoodPositionRef = useRef<number>(0);
  const stallRecoveryCountRef = useRef<number>(0);
  const lastNativeFxKeyRef = useRef<string>('');
  const lastCtxResumeAttemptMsRef = useRef<number>(0);

  // Persist user preferences
  useEffect(() => {
    try {
      localStorage.setItem(MUSIC_STORAGE_KEYS.VOLUME_BOOST, String(volumeBoostPct));
    } catch {}
  }, [volumeBoostPct]);

  useEffect(() => {
    try {
      localStorage.setItem(MUSIC_STORAGE_KEYS.EQUALIZER, JSON.stringify(equalizer));
    } catch {}
  }, [equalizer]);

  useEffect(() => {
    try {
      localStorage.setItem(MUSIC_STORAGE_KEYS.CUSTOM_META, JSON.stringify(customTracksMeta));
    } catch {}
    saveCustomMetaMapToIdb(customTracksMeta);
  }, [customTracksMeta]);

  // Hydrate custom song metadata from IndexedDB on mount (survives even if localStorage hit 5MB quota on phone)
  useEffect(() => {
    loadCustomMetaFromIdb().then((idbMeta) => {
      if (idbMeta && Object.keys(idbMeta).length > 0) {
        setCustomTracksMeta((prev) => ({ ...idbMeta, ...prev }));
      }
    });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(MUSIC_STORAGE_KEYS.FAVORITES, JSON.stringify(favoriteIds));
    } catch {}
  }, [favoriteIds]);

  useEffect(() => {
    try {
      localStorage.setItem(MUSIC_STORAGE_KEYS.PLAY_STATS, JSON.stringify(playStats));
    } catch {}
  }, [playStats]);

  useEffect(() => {
    try {
      localStorage.setItem(MUSIC_STORAGE_KEYS.PLAYLISTS, JSON.stringify(playlists));
    } catch {}
  }, [playlists]);

  useEffect(() => {
    try {
      localStorage.setItem(MUSIC_STORAGE_KEYS.EXCLUDED_FOLDERS, JSON.stringify(excludedFolders));
    } catch {}
  }, [excludedFolders]);

  useEffect(() => {
    try {
      localStorage.setItem(MUSIC_STORAGE_KEYS.HIDDEN_SONGS, JSON.stringify(hiddenSongIds));
    } catch {}
  }, [hiddenSongIds]);

  useEffect(() => {
    try {
      localStorage.setItem(MUSIC_STORAGE_KEYS.RECENT_SEARCHES, JSON.stringify(recentSearches));
    } catch {}
  }, [recentSearches]);

  useEffect(() => {
    try {
      localStorage.setItem(MUSIC_STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    } catch {}
  }, [settings]);

  const setSortBy = useCallback((opt: MusicSortOption) => {
    setSortByState(opt);
    try {
      localStorage.setItem(MUSIC_STORAGE_KEYS.SORT_BY, opt);
    } catch {}
  }, []);

  const updateSettings = useCallback((partial: Partial<MusicSettingsState>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
  }, []);

  // Load imported IndexedDB songs and scan Native Android MediaStore on startup
  const scanDeviceMusic = useCallback(async (requestPerm = false) => {
    setIsScanningMusic(true);
    try {
      const idbTracks = await loadImportedAudioFromIdb();
      setImportedTracks(idbTracks);

      const scanned = NativeBridgeService.scanDeviceLocalAudio(requestPerm);
      if (Array.isArray(scanned) && scanned.length > 0) {
        const mapped: MusicTrack[] = scanned.map((item) => ({
          id: item.id,
          mediaId: item.mediaId,
          title: item.title || 'Unknown Track',
          fileName: item.fileName || `${item.title}.mp3`,
          artist: item.artist || 'Unknown Artist',
          album: item.album || 'Unknown Album',
          albumId: item.albumId,
          durationSec: Number(item.durationSec) || 0,
          sizeMb: Number(item.sizeMb) || 0,
          sizeBytes: item.sizeBytes,
          folderName: item.folderName || 'Music',
          folderPath: item.folderPath || `Internal Storage/${item.folderName || 'Music'}`,
          format: item.format || 'MP3',
          mimeType: item.mimeType || 'audio/mpeg',
          dateAdded: Number(item.dateAdded) || Date.now(),
          dateModified: Number(item.dateModified) || Date.now(),
          playbackUrl: normalizeFastAudioPlaybackUrl(item.playbackUrl),
          artworkUrl: item.artworkUrl,
        }));
        setNativeTracks(mapped);
      }
    } finally {
      setIsScanningMusic(false);
    }
  }, []);

  useEffect(() => {
    scanDeviceMusic(false);
  }, [scanDeviceMusic]);

  // Import local audio files from <input type="file" /> or folder picker
  const importLocalAudioFiles = useCallback(
    async (fileList: FileList | File[], customFolderName?: string): Promise<number> => {
      const files = Array.from(fileList || []);
      if (files.length === 0) return 0;
      setIsScanningMusic(true);
      let addedCount = 0;
      const newTracks: MusicTrack[] = [];

      try {
        for (const file of files) {
          const ext = (file.name.split('.').pop() || '').toLowerCase();
          const isAudio =
            file.type.startsWith('audio/') ||
            ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'].includes(ext);
          if (!isAudio) continue;

          const parsedMeta = parseMetadataFromFilename(file.name);
          const relPath = (file as any).webkitRelativePath || '';
          const relFolder = relPath ? relPath.split('/').slice(0, -1).join('/') : '';
          const folderName =
            customFolderName ||
            (relFolder ? relFolder.split('/').pop() || 'Imported Music' : 'Phone Audio');
          const folderPath = relFolder
            ? `Internal Storage/${relFolder}`
            : `Internal Storage/${folderName}`;

          const blobUrl = URL.createObjectURL(file);
          const durSec = await probeAudioBlobDuration(blobUrl);
          const sizeMb = Math.round((file.size / (1024 * 1024)) * 100) / 100;
          const id = `local_aud_${file.name.replace(/[^a-z0-9]/gi, '_')}_${file.size}`;

          const record: StoredAudioRecord = {
            id,
            title: parsedMeta.title,
            fileName: file.name,
            artist: parsedMeta.artist,
            album: folderName !== 'Phone Audio' ? folderName : 'Local Audio',
            durationSec: durSec,
            sizeMb,
            sizeBytes: file.size,
            folderName,
            folderPath,
            format: parsedMeta.format,
            mimeType: file.type || 'audio/mpeg',
            dateAdded: Math.floor(Date.now() / 1000),
            dateModified: Math.floor((file.lastModified || Date.now()) / 1000),
            blob: file,
          };

          await saveImportedAudioToIdb(record);
          newTracks.push({
            id: record.id,
            title: record.title,
            fileName: record.fileName,
            artist: record.artist,
            album: record.album,
            durationSec: record.durationSec,
            sizeMb: record.sizeMb,
            sizeBytes: record.sizeBytes,
            folderName: record.folderName,
            folderPath: record.folderPath,
            format: record.format,
            mimeType: record.mimeType,
            dateAdded: record.dateAdded,
            dateModified: record.dateModified,
            playbackUrl: blobUrl,
          });
          addedCount++;
        }

        if (newTracks.length > 0) {
          setImportedTracks((prev) => {
            const existingMap = new Map(prev.map((t) => [t.id, t]));
            for (const nt of newTracks) {
              existingMap.set(nt.id, nt);
            }
            return Array.from(existingMap.values());
          });
        }
      } finally {
        setIsScanningMusic(false);
      }
      return addedCount;
    },
    []
  );

  // Merge native + imported tracks with user favorites, custom metadata edits & play stats
  const allRawTracks = useMemo(() => {
    const favSet = new Set(favoriteIds);
    const mergedMap = new Map<string, MusicTrack>();
    for (const t of [...nativeTracks, ...importedTracks]) {
      const stats = playStats[t.id];
      const custom =
        customTracksMeta[t.id] ||
        (t.mediaId ? customTracksMeta[`dev_aud_${t.mediaId}`] || customTracksMeta[String(t.mediaId)] : undefined) ||
        (t.fileName ? customTracksMeta[`fn_${t.fileName}`] : undefined);
      mergedMap.set(t.id, {
        ...t,
        playbackUrl: normalizeFastAudioPlaybackUrl(t.playbackUrl),
        title: custom?.title?.trim() || t.title,
        artist: custom?.artist?.trim() || t.artist,
        album: custom?.album?.trim() || t.album,
        artworkUrl: custom?.artworkUrl || t.artworkUrl,
        lyrics: custom?.lyrics !== undefined ? custom.lyrics : t.lyrics,
        isFavorite: favSet.has(t.id),
        playCount: stats?.playCount || 0,
        lastPlayedAt: stats?.lastPlayedAt || 0,
      });
    }
    return Array.from(mergedMap.values());
  }, [nativeTracks, importedTracks, favoriteIds, playStats, customTracksMeta]);

  const visibleTracks = useMemo(
    () =>
      filterVisibleLibrarySongs(
        allRawTracks,
        excludedFolders,
        hiddenSongIds,
        settings.hideShortClipsUnder30s
      ),
    [allRawTracks, excludedFolders, hiddenSongIds, settings.hideShortClipsUnder30s]
  );

  const sortedTracks = useMemo(
    () => sortMusicTracks(visibleTracks, sortBy),
    [visibleTracks, sortBy]
  );

  const albums = useMemo(() => groupTracksByAlbum(visibleTracks), [visibleTracks]);
  const artists = useMemo(() => groupTracksByArtist(visibleTracks), [visibleTracks]);
  const folders = useMemo(
    () => groupTracksByFolder(allRawTracks, excludedFolders, hiddenSongIds),
    [allRawTracks, excludedFolders, hiddenSongIds]
  );
  const discovery = useMemo(() => computeLibraryDiscovery(visibleTracks), [visibleTracks]);

  // =========================================================================
  // FIREBASE PER-USER MUSIC CLOUD SYNC (Favorites, Playlists, Custom Banners & Equalizer)
  // Auto-scans and matches library tracks by title/filename when user logs in!
  // =========================================================================
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const cloudDataRef = useRef<any>(null);
  const isSyncingFromCloudRef = useRef<boolean>(false);
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Helper: clean & normalize track title / filename for robust cross-device matching
  const normalizeTrackSignature = useCallback((str?: string): string => {
    if (!str) return '';
    return str
      .toLowerCase()
      .replace(/\.(mp3|m4a|wav|aac|flac|ogg|opus|wma|webm)$/i, '')
      .replace(/^[0-9\s\-._]+/, '') // strip leading track numbers e.g. "01 - Song"
      .replace(/[_\-+.]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }, []);

  const findMatchingTrackInLibrary = useCallback((
    sig: { title?: string; fileName?: string; artist?: string },
    tracks: MusicTrack[]
  ): MusicTrack | undefined => {
    const sTitle = normalizeTrackSignature(sig.title);
    const sFile = normalizeTrackSignature(sig.fileName);
    const sArtist = normalizeTrackSignature(sig.artist);

    if (!sTitle && !sFile) return undefined;

    // 1. Direct match on normalized title or filename
    for (const t of tracks) {
      const tTitle = normalizeTrackSignature(t.title);
      const tFile = normalizeTrackSignature(t.fileName);
      if ((sTitle && tTitle && sTitle === tTitle) || (sFile && tFile && sFile === tFile)) {
        return t;
      }
      if (sTitle && tFile && sTitle === tFile) return t;
      if (sFile && tTitle && sFile === tTitle) return t;
    }

    // 2. Title + Artist combined match
    if (sTitle && sArtist) {
      const sFull = `${sTitle} ${sArtist}`;
      for (const t of tracks) {
        const tFull = `${normalizeTrackSignature(t.title)} ${normalizeTrackSignature(t.artist)}`;
        if (tFull === sFull) return t;
      }
    }

    // 3. Substring match for tracks with slight filename variations
    if (sTitle.length >= 4) {
      for (const t of tracks) {
        const tTitle = normalizeTrackSignature(t.title);
        const tFile = normalizeTrackSignature(t.fileName);
        if (tTitle.includes(sTitle) || sTitle.includes(tTitle) || tFile.includes(sTitle)) {
          return t;
        }
      }
    }

    return undefined;
  }, [normalizeTrackSignature]);

  // 1. Auth state listener
  useEffect(() => {
    if (!auth) return;
    const unsub = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });
    return () => unsub();
  }, []);

  // 2. Fetch cloud data ONCE per uid, and only re-match in memory when library tracks update
  useEffect(() => {
    if (!currentUser || !db) return;
    let isCancelled = false;

    const fetchAndMergeCloudMusic = async () => {
      try {
        const uidTag = currentUser.uid;
        if ((cloudDataRef as any).fetchedForUid !== uidTag) {
          let cloudDoc = await getDoc(doc(db, 'users', uidTag, 'music_cloud', 'profile')).catch(() => null);
          if (!cloudDoc || !cloudDoc.exists()) {
            // Fallback to top-level user doc musicCloudData
            const userDoc = await getDoc(doc(db, 'users', uidTag)).catch(() => null);
            if (userDoc && userDoc.exists() && userDoc.data().musicCloudData) {
              cloudDataRef.current = userDoc.data().musicCloudData;
            }
          } else {
            cloudDataRef.current = cloudDoc.data();
          }
          (cloudDataRef as any).fetchedForUid = uidTag;
        }

        const cloud = cloudDataRef.current;
        if (!cloud || isCancelled) return;

        isSyncingFromCloudRef.current = true;
        const restoredMetaBatch: Record<string, CustomSongMetadata> = {};

        // A. Match and restore Favorites
        if (Array.isArray(cloud.favoriteSongs) && cloud.favoriteSongs.length > 0) {
          const matchedFavIds: string[] = [];
          for (const s of cloud.favoriteSongs) {
            const matched = findMatchingTrackInLibrary(s, allRawTracks);
            if (matched) {
              if (!matchedFavIds.includes(matched.id)) {
                matchedFavIds.push(matched.id);
              }
              // Restore custom artwork banner if set by user
              if (s.customArtworkUrl || s.customTitle || s.customArtist) {
                const itemMeta: CustomSongMetadata = {
                  ...(s.customArtworkUrl ? { artworkUrl: s.customArtworkUrl } : {}),
                  ...(s.customTitle ? { title: s.customTitle } : {}),
                  ...(s.customArtist ? { artist: s.customArtist } : {}),
                };
                restoredMetaBatch[matched.id] = { ...(restoredMetaBatch[matched.id] || {}), ...itemMeta };
                if (matched.fileName) restoredMetaBatch[`fn_${matched.fileName}`] = itemMeta;
                if (matched.mediaId) restoredMetaBatch[`dev_aud_${matched.mediaId}`] = itemMeta;
              }
            }
          }
          if (matchedFavIds.length > 0) {
            setFavoriteIds((prev) => Array.from(new Set([...matchedFavIds, ...prev])));
          }
        }

        // B. Match and restore Playlists & populate matched songs
        if (Array.isArray(cloud.playlists) && cloud.playlists.length > 0) {
          setPlaylists((prevPlaylists) => {
            const nextList = [...prevPlaylists];
            for (const cp of cloud.playlists) {
              const matchedTrackIds: string[] = [];
              if (Array.isArray(cp.songs)) {
                for (const s of cp.songs) {
                  const matched = findMatchingTrackInLibrary(s, allRawTracks);
                  if (matched) {
                    if (!matchedTrackIds.includes(matched.id)) {
                      matchedTrackIds.push(matched.id);
                    }
                    // Restore custom song banner or title
                    if (s.customArtworkUrl || s.customTitle || s.customArtist) {
                      const itemMeta: CustomSongMetadata = {
                        ...(s.customArtworkUrl ? { artworkUrl: s.customArtworkUrl } : {}),
                        ...(s.customTitle ? { title: s.customTitle } : {}),
                        ...(s.customArtist ? { artist: s.customArtist } : {}),
                      };
                      restoredMetaBatch[matched.id] = { ...(restoredMetaBatch[matched.id] || {}), ...itemMeta };
                      if (matched.fileName) restoredMetaBatch[`fn_${matched.fileName}`] = itemMeta;
                      if (matched.mediaId) restoredMetaBatch[`dev_aud_${matched.mediaId}`] = itemMeta;
                    }
                  }
                }
              }

              const existingIdx = nextList.findIndex(
                (p) =>
                  String(p?.name || '').trim().toLowerCase() === String(cp?.name || '').trim().toLowerCase() ||
                  (p?.id && p.id === cp?.id)
              );
              if (existingIdx !== -1) {
                const prevTracks = Array.isArray(nextList[existingIdx].trackIds) ? nextList[existingIdx].trackIds : [];
                const mergedTracks = Array.from(new Set([...prevTracks, ...matchedTrackIds]));
                nextList[existingIdx] = {
                  ...nextList[existingIdx],
                  trackIds: mergedTracks,
                  updatedAt: Math.max(nextList[existingIdx].updatedAt || 0, cp.updatedAt || 0),
                };
              } else {
                nextList.push({
                  id: cp.id || `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  name: cp.name || 'My Playlist',
                  trackIds: matchedTrackIds,
                  createdAt: cp.createdAt || Date.now(),
                  updatedAt: cp.updatedAt || Date.now(),
                });
              }
            }
            return nextList;
          });
        }

        // C. Restore custom artwork banners from cloud customTracksMeta map
        if (cloud.customTracksMeta && typeof cloud.customTracksMeta === 'object') {
          Object.assign(restoredMetaBatch, cloud.customTracksMeta);
        }

        if (Object.keys(restoredMetaBatch).length > 0) {
          setCustomTracksMeta((prev) => {
            const merged = { ...prev, ...restoredMetaBatch };
            try {
              localStorage.setItem(MUSIC_STORAGE_KEYS.CUSTOM_META, JSON.stringify(merged));
              saveCustomMetaMapToIdb(merged);
            } catch {}
            return merged;
          });
        }

        // D. Restore Equalizer & Volume Boost if saved
        if (cloud.equalizer && typeof cloud.equalizer === 'object') {
          setEqualizer((prev) => ({ ...prev, ...cloud.equalizer }));
        }
        if (cloud.volumeBoostPct) {
          const validLevels: VolumeBoostLevel[] = [100, 125, 150, 175, 200, 250, 300];
          const valid: VolumeBoostLevel = validLevels.includes(cloud.volumeBoostPct) ? cloud.volumeBoostPct : 100;
          setVolumeBoostPctState(valid);
        }

        setTimeout(() => {
          isSyncingFromCloudRef.current = false;
        }, 800);
      } catch (err) {
        console.warn('[MusicCloudSync] Error restoring cloud data:', err);
        isSyncingFromCloudRef.current = false;
      }
    };

    fetchAndMergeCloudMusic();

    return () => {
      isCancelled = true;
    };
  }, [currentUser?.uid, allRawTracks.length, findMatchingTrackInLibrary]);

  // 3. Debounced cloud backup whenever user modifies favorites, playlists, custom banners, or equalizer
  useEffect(() => {
    if (!currentUser || !db || isSyncingFromCloudRef.current) return;

    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    syncTimeoutRef.current = setTimeout(async () => {
      try {
        const trackLookup = new Map<string, MusicTrack>();
        allRawTracks.forEach((t) => trackLookup.set(t.id, t));

        // Format favorites with metadata signatures and custom banners
        const favSongsPayload = favoriteIds
          .map((id) => trackLookup.get(id))
          .filter(Boolean)
          .map((t) => {
            const track = t!;
            const custom = customTracksMeta[track.id] ||
              (track.mediaId ? customTracksMeta[`dev_aud_${track.mediaId}`] : undefined) ||
              (track.fileName ? customTracksMeta[`fn_${track.fileName}`] : undefined);
            return {
              title: track.title,
              fileName: track.fileName || undefined,
              artist: track.artist !== 'Unknown Artist' ? track.artist : undefined,
              durationSec: track.durationSec || undefined,
              customArtworkUrl: custom?.artworkUrl || (track.artworkUrl && !track.artworkUrl.startsWith('blob:') ? track.artworkUrl : undefined),
              customTitle: custom?.title || undefined,
              customArtist: custom?.artist || undefined,
            };
          });

        // Format playlists with full song metadata signatures and custom banners
        const playlistsPayload = playlists.map((pl) => ({
          id: pl.id,
          name: pl.name,
          createdAt: pl.createdAt,
          updatedAt: pl.updatedAt,
          songs: pl.trackIds
            .map((id) => trackLookup.get(id))
            .filter(Boolean)
            .map((t) => {
              const track = t!;
              const custom = customTracksMeta[track.id] ||
                (track.mediaId ? customTracksMeta[`dev_aud_${track.mediaId}`] : undefined) ||
                (track.fileName ? customTracksMeta[`fn_${track.fileName}`] : undefined);
              return {
                title: track.title,
                fileName: track.fileName || undefined,
                artist: track.artist !== 'Unknown Artist' ? track.artist : undefined,
                durationSec: track.durationSec || undefined,
                customArtworkUrl: custom?.artworkUrl || (track.artworkUrl && !track.artworkUrl.startsWith('blob:') ? track.artworkUrl : undefined),
                customTitle: custom?.title || undefined,
                customArtist: custom?.artist || undefined,
              };
            }),
        }));

        const cloudPayload = {
          favoriteSongs: favSongsPayload,
          playlists: playlistsPayload,
          customTracksMeta,
          equalizer,
          volumeBoostPct,
          updatedAt: new Date().toISOString(),
        };

        // Dual-write: subcollection profile + top-level user doc musicCloudData
        await setDoc(doc(db, 'users', currentUser.uid, 'music_cloud', 'profile'), cloudPayload, { merge: true }).catch(() => {});
        await setDoc(doc(db, 'users', currentUser.uid), { musicCloudData: cloudPayload }, { merge: true }).catch(() => {});
      } catch (err) {
        console.warn('[MusicCloudSync] Save error:', err);
      }
    }, 1500);

    return () => {
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    };
  }, [currentUser?.uid, favoriteIds, playlists, equalizer, volumeBoostPct, customTracksMeta]);


  // Keep currentTrack enriched with latest favorite/stats flags
  const currentTrack = useMemo(() => {
    const raw = queue[currentIndex] || null;
    if (!raw) return null;
    return allRawTracks.find((t) => t.id === raw.id) || raw;
  }, [queue, currentIndex, allRawTracks]);

  // Initialize hidden <audio> element once with stall/error recovery & AudioContext resume safeguards
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const audio = new Audio();
    audio.preload = 'auto';
    audio.muted = false;
    audio.volume = 1.0;
    audioRef.current = audio;

    const resumeWebAudioIfNeeded = () => {
      const ctx = eqAudioGraphRef.current?.ctx;
      if (!ctx || !shouldResumeAudioContext(ctx.state, isIntendedPlayingRef.current)) return;
      const now = performance.now();
      if (now - lastCtxResumeAttemptMsRef.current < 400) return;
      lastCtxResumeAttemptMsRef.current = now;
      ctx.resume().catch(() => {});
    };

    let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleMidSongRecovery = () => {
      if (
        !canRecoverAudioPlayback(isIntendedPlayingRef.current, stallRecoveryCountRef.current, 2) ||
        !audio.currentSrc ||
        audio.ended
      ) {
        return;
      }
      stallRecoveryCountRef.current += 1;
      if (recoveryTimer) clearTimeout(recoveryTimer);
      recoveryTimer = setTimeout(() => {
        if (!isIntendedPlayingRef.current || !audio.currentSrc || audio.ended) return;
        try {
          audio.muted = false;
          audio.volume = 1.0;
          if (audio.error || audio.readyState === 0) {
            audio.load();
            const resumeAt = lastGoodPositionRef.current;
            if (resumeAt > 0.25) {
              try { audio.currentTime = resumeAt; } catch {}
            }
          }
          audio.play().catch(() => {});
        } catch {}
      }, 2500);
    };

    // Throttle timeupdate state updates to ~250ms so scrolling MusicHomeScreen stays at a locked 60fps
    const onTimeUpdate = () => {
      const cur = audio.currentTime || 0;
      if (cur > 0) {
        lastGoodPositionRef.current = cur;
      }
      resumeWebAudioIfNeeded();
      const now = performance.now();
      if (now - lastTimeUpdateMsRef.current >= 250 || cur < 0.3) {
        lastTimeUpdateMsRef.current = now;
        setCurrentTime(cur);
      }
    };
    const onLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onPlay = () => {
      isIntendedPlayingRef.current = true;
      audio.muted = false;
      audio.volume = 1.0;
      resumeWebAudioIfNeeded();
      setIsPlaying(true);
      // Pause any playing video when music starts
      try {
        document.querySelectorAll('video').forEach((v) => {
          if (!v.paused) v.pause();
        });
      } catch {}
    };
    const onPlaying = () => {
      stallRecoveryCountRef.current = 0;
      audio.muted = false;
      audio.volume = 1.0;
      resumeWebAudioIfNeeded();
    };
    const onPause = () => {
      setIsPlaying(false);
    };
    const onWaiting = () => {
      if (isIntendedPlayingRef.current) {
        resumeWebAudioIfNeeded();
        if (audio.paused && !audio.ended && audio.currentSrc) {
          audio.play().catch(() => {});
        }
      }
    };
    const onStalled = () => {
      if (isIntendedPlayingRef.current && !audio.ended) {
        resumeWebAudioIfNeeded();
        scheduleMidSongRecovery();
      }
    };
    const onAudioError = () => {
      scheduleMidSongRecovery();
    };
    const handleVisibilityOrFocus = () => {
      if (!isIntendedPlayingRef.current) return;
      resumeWebAudioIfNeeded();
      if (audio.paused && !audio.ended && audio.currentSrc) {
        audio.play().catch(() => {});
      }
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('stalled', onStalled);
    audio.addEventListener('error', onAudioError);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    // Pause music automatically whenever a video starts playing in MaxPlay
    const handleVideoPlaying = () => {
      isIntendedPlayingRef.current = false;
      if (!audio.paused) {
        audio.pause();
      }
    };
    window.addEventListener('MAXPLAY_VIDEO_PLAYING', handleVideoPlaying);

    return () => {
      if (recoveryTimer) clearTimeout(recoveryTimer);
      isIntendedPlayingRef.current = false;
      audio.pause();
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('stalled', onStalled);
      audio.removeEventListener('error', onAudioError);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('MAXPLAY_VIDEO_PLAYING', handleVideoPlaying);
    };
  }, []);

  const recordTrackPlayed = useCallback((trackId: string) => {
    setPlayStats((prev) => {
      const existing = prev[trackId] || { playCount: 0, lastPlayedAt: 0 };
      return {
        ...prev,
        [trackId]: {
          playCount: existing.playCount + 1,
          lastPlayedAt: Date.now(),
        },
      };
    });
  }, []);

  const loadAndPlayTrackAtIndex = useCallback(
    (targetQueue: MusicTrack[], idx: number, autoStart = true) => {
      const track = targetQueue[idx];
      const audio = audioRef.current;
      if (!track || !audio) return;

      const fastUrl = normalizeFastAudioPlaybackUrl(track.playbackUrl);
      lastGoodPositionRef.current = 0;
      stallRecoveryCountRef.current = 0;
      audio.muted = false;
      audio.volume = 1.0;
      if (audio.src !== fastUrl) {
        audio.src = fastUrl;
      }
      audio.playbackRate = playbackSpeed;
      try {
        audio.currentTime = 0;
      } catch {}

      if (autoStart) {
        isIntendedPlayingRef.current = true;
        setIsPlaying(true);
        if (eqAudioGraphRef.current?.ctx && eqAudioGraphRef.current.ctx.state !== 'running') {
          eqAudioGraphRef.current.ctx.resume().catch(() => {});
        }
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              setIsPlaying(true);
              setTimeout(() => recordTrackPlayed(track.id), 60);
            })
            .catch(() => {
              // Retry once after 30ms if WebView decoder was switching sources
              setTimeout(() => {
                audio
                  .play()
                  .then(() => {
                    setIsPlaying(true);
                    recordTrackPlayed(track.id);
                  })
                  .catch(() => {
                    isIntendedPlayingRef.current = false;
                    setIsPlaying(false);
                  });
              }, 30);
            });
        }
      } else {
        isIntendedPlayingRef.current = false;
      }

      setCurrentIndex(idx);
      setCurrentTime(0);
      setDuration(track.durationSec || 0);
    },
    [playbackSpeed, recordTrackPlayed]
  );

  // Handle track ended (respecting Sleep Timer 'end_of_song', RepeatMode, and Shuffle)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onEnded = () => {
      if (sleepTimerMode === 'end_of_song') {
        isIntendedPlayingRef.current = false;
        setSleepTimerMode('off');
        setSleepTimerRemainingSec(null);
        setIsPlaying(false);
        return;
      }
      const nextIdx = computeNextQueueIndex(currentIndex, queue.length, repeatMode, isShuffle);
      if (nextIdx >= 0 && nextIdx < queue.length) {
        loadAndPlayTrackAtIndex(queue, nextIdx, true);
      } else {
        isIntendedPlayingRef.current = false;
        setIsPlaying(false);
      }
    };
    audio.addEventListener('ended', onEnded);
    return () => audio.removeEventListener('ended', onEnded);
  }, [currentIndex, queue, repeatMode, isShuffle, sleepTimerMode, loadAndPlayTrackAtIndex]);

  // Sleep Timer countdown effect
  useEffect(() => {
    if (sleepTimerMode === 'off' || sleepTimerMode === 'end_of_song') {
      if (sleepTimerMode === 'off') setSleepTimerRemainingSec(null);
      return;
    }
    const interval = setInterval(() => {
      setSleepTimerRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          isIntendedPlayingRef.current = false;
          audioRef.current?.pause();
          setIsPlaying(false);
          setSleepTimerMode('off');
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [sleepTimerMode]);

  const setSleepTimer = useCallback((mode: SleepTimerMode) => {
    setSleepTimerMode(mode);
    if (mode === 'off' || mode === 'end_of_song') {
      setSleepTimerRemainingSec(null);
    } else {
      const mins = parseInt(mode, 10) || 15;
      setSleepTimerRemainingSec(mins * 60);
    }
  }, []);

  const playTrack = useCallback(
    (track: MusicTrack, contextQueue?: MusicTrack[], sourceLabel = 'Library') => {
      const targetQueue = contextQueue && contextQueue.length > 0 ? contextQueue : sortedTracks;
      const foundIdx = targetQueue.findIndex((t) => t.id === track.id);
      const finalQueue = foundIdx >= 0 ? targetQueue : [track, ...targetQueue];
      const finalIdx = foundIdx >= 0 ? foundIdx : 0;
      setQueue(finalQueue);
      setActiveQueueSourceLabel(sourceLabel);
      loadAndPlayTrackAtIndex(finalQueue, finalIdx, true);
    },
    [sortedTracks, loadAndPlayTrackAtIndex]
  );

  const playTrackList = useCallback(
    (tracks: MusicTrack[], shuffleStart = false, sourceLabel = 'Library') => {
      if (!tracks || tracks.length === 0) return;
      setIsShuffle(shuffleStart);
      setQueue(tracks);
      setActiveQueueSourceLabel(sourceLabel);
      const startIdx = shuffleStart ? Math.floor(Math.random() * tracks.length) : 0;
      loadAndPlayTrackAtIndex(tracks, startIdx, true);
    },
    [loadAndPlayTrackAtIndex]
  );

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    if (audio.paused) {
      isIntendedPlayingRef.current = true;
      audio.muted = false;
      audio.volume = 1.0;
      if (eqAudioGraphRef.current?.ctx && eqAudioGraphRef.current.ctx.state !== 'running') {
        eqAudioGraphRef.current.ctx.resume().catch(() => {});
      }
      audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => {
          isIntendedPlayingRef.current = false;
        });
    } else {
      isIntendedPlayingRef.current = false;
      audio.pause();
      setIsPlaying(false);
    }
  }, [currentTrack]);

  const pauseMusic = useCallback(() => {
    isIntendedPlayingRef.current = false;
    audioRef.current?.pause();
    setIsPlaying(false);
  }, []);

  const playNextTrack = useCallback(() => {
    if (queue.length === 0) return;
    const nextIdx = computeNextQueueIndex(
      currentIndex,
      queue.length,
      repeatMode === 'one' ? 'all' : repeatMode === 'off' ? 'all' : repeatMode,
      isShuffle
    );
    if (nextIdx >= 0) {
      loadAndPlayTrackAtIndex(queue, nextIdx, true);
    }
  }, [queue, currentIndex, repeatMode, isShuffle, loadAndPlayTrackAtIndex]);

  const playPreviousTrack = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || queue.length === 0) return;
    if (audio.currentTime > 3.5) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const prevIdx = currentIndex > 0 ? currentIndex - 1 : queue.length - 1;
    loadAndPlayTrackAtIndex(queue, prevIdx, true);
  }, [queue, currentIndex, loadAndPlayTrackAtIndex]);

  const seekTo = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const clamped = Math.max(0, Math.min(duration || audio.duration || 0, seconds));
    try {
      lastGoodPositionRef.current = clamped;
      lastTimeUpdateMsRef.current = performance.now();
      audio.currentTime = clamped;
      setCurrentTime(clamped);
    } catch {}
  }, [duration]);

  const setPlaybackSpeed = useCallback((speed: number) => {
    const clamped = Math.max(0.5, Math.min(2.5, speed));
    setPlaybackSpeedState(clamped);
    if (audioRef.current) {
      audioRef.current.playbackRate = clamped;
    }
  }, []);

  const cycleRepeatMode = useCallback(() => {
    setRepeatMode((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  }, []);

  // 1-Button 3-Mode Cycle: Repeat All -> Repeat One -> Shuffle (Random) -> Repeat All
  const cyclePlayModeThreeWay = useCallback(() => {
    const next = cycleThreeWayPlayMode(repeatMode, isShuffle);
    setRepeatMode(next.repeatMode);
    setIsShuffle(next.isShuffle);
  }, [repeatMode, isShuffle]);

  const toggleShuffle = useCallback(() => {
    setIsShuffle((prev) => !prev);
  }, []);

  // Share the actual audio file (via Android Intent.ACTION_SEND EXTRA_STREAM or Web Share API files)
  const shareTrackFile = useCallback(async (track: MusicTrack): Promise<boolean> => {
    if (!track) return false;
    return await NativeBridgeService.shareAudioFileNative({
      id: track.id,
      mediaId: track.mediaId,
      playbackUrl: track.playbackUrl,
      title: track.title,
      artist: track.artist,
      fileName: track.fileName,
      mimeType: track.mimeType,
    });
  }, []);

  const resumeOrPlayCurrent = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack || !audio.paused) return;
    isIntendedPlayingRef.current = true;
    audio.muted = false;
    audio.volume = 1.0;
    if (eqAudioGraphRef.current?.ctx && eqAudioGraphRef.current.ctx.state !== 'running') {
      eqAudioGraphRef.current.ctx.resume().catch(() => {});
    }
    audio
      .play()
      .then(() => setIsPlaying(true))
      .catch(() => {
        isIntendedPlayingRef.current = false;
      });
  }, [currentTrack]);

  // Sync Web MediaSession API + Native Android Notification Shade & Lock-Screen Media Widget
  useEffect(() => {
    if (!currentTrack) {
      NativeBridgeService.cancelMusicNotificationNative();
      return;
    }

    const currentPlayModeLabel = isShuffle
      ? 'shuffle'
      : repeatMode === 'one'
      ? 'repeat_one'
      : 'repeat_all';

    const resolvedArt = resolveTrackArtwork(currentTrack);

    if (settings.notificationControls || settings.lockScreenControls) {
      NativeBridgeService.updateMusicNotificationNative({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album,
        isPlaying,
        artworkUrl: resolvedArt,
        durationSec: duration || currentTrack.durationSec || 0,
        positionSec: currentTime || 0,
        isFavorite: Boolean(currentTrack.isFavorite),
        playMode: currentPlayModeLabel,
      });
    }

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album,
          artwork: [
            { src: resolvedArt, sizes: '96x96', type: 'image/jpeg' },
            { src: resolvedArt, sizes: '256x256', type: 'image/jpeg' },
            { src: resolvedArt, sizes: '512x512', type: 'image/jpeg' },
          ],
        });
        navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
        navigator.mediaSession.setActionHandler('play', () => resumeOrPlayCurrent());
        navigator.mediaSession.setActionHandler('pause', () => pauseMusic());
        navigator.mediaSession.setActionHandler('previoustrack', () => playPreviousTrack());
        navigator.mediaSession.setActionHandler('nexttrack', () => playNextTrack());
        navigator.mediaSession.setActionHandler('seekto', (details) => {
          if (typeof details.seekTime === 'number') {
            seekTo(details.seekTime);
          }
        });
      } catch {}
    }
  }, [
    currentTrack,
    isPlaying,
    duration,
    repeatMode,
    isShuffle,
    settings.notificationControls,
    settings.lockScreenControls,
    resumeOrPlayCurrent,
    pauseMusic,
    playPreviousTrack,
    playNextTrack,
    seekTo,
  ]);

  // Listen to Native Android Notification Shade & Lock-Screen Media Button events
  useEffect(() => {
    const handleNativeMediaAction = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail || !detail.action) return;
      const act = String(detail.action);
      if (act === 'toggle') {
        togglePlayPause();
      } else if (act === 'play') {
        resumeOrPlayCurrent();
      } else if (act === 'pause') {
        pauseMusic();
      } else if (act === 'next') {
        playNextTrack();
      } else if (act === 'prev') {
        playPreviousTrack();
      } else if (act === 'repeat_cycle') {
        cyclePlayModeThreeWay();
      } else if (act === 'fav_toggle') {
        if (currentTrack) {
          setFavoriteIds((prev) =>
            prev.includes(currentTrack.id)
              ? prev.filter((id) => id !== currentTrack.id)
              : [currentTrack.id, ...prev]
          );
        }
      } else if (act === 'seek' && typeof detail.seekTime === 'number' && detail.seekTime >= 0) {
        seekTo(detail.seekTime);
      }
    };
    window.addEventListener('MAXPLAY_NATIVE_MEDIA_ACTION', handleNativeMediaAction);
    return () => {
      window.removeEventListener('MAXPLAY_NATIVE_MEDIA_ACTION', handleNativeMediaAction);
    };
  }, [togglePlayPause, resumeOrPlayCurrent, pauseMusic, playNextTrack, playPreviousTrack, cyclePlayModeThreeWay, currentTrack, seekTo]);

  // Apply 5-Band Equaliser + Bass + Immersive Audio + Volume Boost:
  // - Inside Native Android APK: use Android hardware Equalizer, BassBoost & LoudnessEnhancer (NEVER call createMediaElementSource which silences WebView <audio>!)
  // - Inside Web Browser: use Web Audio API BiquadFilterNode + GainNode
  const ensureEqualizerGraph = useCallback(() => {
    if (typeof window === 'undefined' || !audioRef.current) return null;
    // CRITICAL: Inside the Android APK, NEVER attach createMediaElementSource to <audio> because
    // Android WebView silences MediaElementAudioSourceNode on custom virtual-host streams (maxplay.local).
    if (NativeBridgeService.isRunningInKotlinApp()) {
      return null;
    }
    if (eqAudioGraphRef.current) {
      if (eqAudioGraphRef.current.ctx.state !== 'running') {
        eqAudioGraphRef.current.ctx.resume().catch(() => {});
      }
      return eqAudioGraphRef.current;
    }
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx: AudioContext = new AudioCtx();
      const source = ctx.createMediaElementSource(audioRef.current);

      const bands = EQUALIZER_FREQUENCIES.map((freq) => {
        const filter = ctx.createBiquadFilter();
        filter.type = 'peaking';
        filter.frequency.value = freq;
        filter.Q.value = 1.4;
        filter.gain.value = 0;
        return filter;
      });

      const bassFilter = ctx.createBiquadFilter();
      bassFilter.type = 'lowshelf';
      bassFilter.frequency.value = 95;
      bassFilter.gain.value = 0;

      const immersiveFilter = ctx.createBiquadFilter();
      immersiveFilter.type = 'highshelf';
      immersiveFilter.frequency.value = 6500;
      immersiveFilter.gain.value = 0;

      const gainNode = ctx.createGain();
      gainNode.gain.value = 1.0;

      let prevNode: AudioNode = source;
      for (const b of bands) {
        prevNode.connect(b);
        prevNode = b;
      }
      prevNode.connect(bassFilter);
      bassFilter.connect(immersiveFilter);
      immersiveFilter.connect(gainNode);
      gainNode.connect(ctx.destination);

      // Keep AudioContext running cleanly if browser suspends/interrupts mid-song
      ctx.addEventListener('statechange', () => {
        if (shouldResumeAudioContext(ctx.state, isIntendedPlayingRef.current)) {
          ctx.resume().catch(() => {});
        }
      });

      eqAudioGraphRef.current = { ctx, bands, bassFilter, immersiveFilter, gainNode };
      return eqAudioGraphRef.current;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    // Always keep HTML5 <audio> unmuted and at full base volume so sound never cuts out
    if (audioRef.current) {
      audioRef.current.muted = false;
      audioRef.current.volume = 1.0;
    }

    const effectsActive = hasActiveAudioEffects(equalizer, volumeBoostPct);

    // 1. Native Android hardware Equalizer + BassBoost + LoudnessEnhancer (deduplicated so play/pause never churns AudioFlinger)
    if (NativeBridgeService.isRunningInKotlinApp()) {
      const fxKey = JSON.stringify({
        enabled: equalizer.enabled,
        bands: equalizer.bands,
        bassLevel: equalizer.bassLevel,
        immersiveLevel: equalizer.immersiveLevel,
        volumeBoostPct,
      });
      if (fxKey !== lastNativeFxKeyRef.current) {
        lastNativeFxKeyRef.current = fxKey;
        NativeBridgeService.applyNativeAudioEffects({
          enabled: equalizer.enabled,
          bands: equalizer.bands,
          bassLevel: equalizer.bassLevel,
          immersiveLevel: equalizer.immersiveLevel,
          volumeBoostPct,
        });
      }
      return;
    }

    // 2. Web Audio API graph in standard browser (only create lazily when effects actually modify audio!)
    if (effectsActive) {
      ensureEqualizerGraph();
    }
    const graph = eqAudioGraphRef.current;
    if (!graph) return;
    if (graph.ctx.state !== 'running' && isIntendedPlayingRef.current) {
      graph.ctx.resume().catch(() => {});
    }
    const active = equalizer.enabled;
    graph.bands.forEach((filter, idx) => {
      filter.gain.value = active ? equalizer.bands[idx] || 0 : 0;
    });
    graph.bassFilter.gain.value = active ? (equalizer.bassLevel / 100) * 10 : 0;
    graph.immersiveFilter.gain.value = active ? (equalizer.immersiveLevel / 100) * 8 : 0;
    graph.gainNode.gain.value = Math.max(1, (volumeBoostPct || 100) / 100);
  }, [equalizer, volumeBoostPct, ensureEqualizerGraph]);

  const setEqualizerEnabled = useCallback((enabled: boolean) => {
    setEqualizer((prev) => ({ ...prev, enabled }));
  }, []);

  const setEqualizerPreset = useCallback((preset: EqualizerPreset) => {
    setEqualizer((prev) => ({
      ...prev,
      preset,
      bands: getEqualizerPresetBands(preset, prev.bands),
    }));
  }, []);

  const setEqualizerBand = useCallback((bandIndex: number, dbValue: number) => {
    const clamped = Math.max(-12, Math.min(12, Math.round(dbValue)));
    setEqualizer((prev) => {
      const nextBands = [...prev.bands] as [number, number, number, number, number];
      if (bandIndex >= 0 && bandIndex < 5) {
        nextBands[bandIndex] = clamped;
      }
      return {
        ...prev,
        preset: 'Custom',
        bands: nextBands,
      };
    });
  }, []);

  const setEqualizerBass = useCallback((level: number) => {
    setEqualizer((prev) => ({
      ...prev,
      bassLevel: Math.max(0, Math.min(100, Math.round(level))),
    }));
  }, []);

  const setEqualizerImmersive = useCallback((level: number) => {
    setEqualizer((prev) => ({
      ...prev,
      immersiveLevel: Math.max(0, Math.min(100, Math.round(level))),
    }));
  }, []);

  // Queue operations
  const playNextInQueue = useCallback(
    (track: MusicTrack) => {
      if (queue.length === 0) {
        playTrack(track, [track], 'Queue');
        return;
      }
      const res = insertPlayNextInQueue(queue, currentIndex, track);
      setQueue(res.queue);
      setCurrentIndex(res.nextCurrentIndex);
    },
    [queue, currentIndex, playTrack]
  );

  const addToQueueEnd = useCallback(
    (trackOrTracks: MusicTrack | MusicTrack[]) => {
      const list = Array.isArray(trackOrTracks) ? trackOrTracks : [trackOrTracks];
      if (list.length === 0) return;
      if (queue.length === 0) {
        playTrackList(list, false, 'Queue');
        return;
      }
      setQueue((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const toAdd = list.filter((t) => !existingIds.has(t.id));
        return [...prev, ...toAdd];
      });
    },
    [queue.length, playTrackList]
  );

  const removeFromQueueIndex = useCallback(
    (idx: number) => {
      if (idx < 0 || idx >= queue.length) return;
      if (queue.length === 1) {
        isIntendedPlayingRef.current = false;
        audioRef.current?.pause();
        setQueue([]);
        setCurrentIndex(-1);
        setIsPlaying(false);
        return;
      }
      const nextQueue = queue.filter((_, i) => i !== idx);
      setQueue(nextQueue);
      if (idx < currentIndex) {
        setCurrentIndex((prev) => Math.max(0, prev - 1));
      } else if (idx === currentIndex) {
        const targetIdx = Math.min(idx, nextQueue.length - 1);
        loadAndPlayTrackAtIndex(nextQueue, targetIdx, isPlaying);
      }
    },
    [queue, currentIndex, isPlaying, loadAndPlayTrackAtIndex]
  );

  const moveQueueItem = useCallback(
    (fromIdx: number, toIdx: number) => {
      if (
        fromIdx < 0 ||
        toIdx < 0 ||
        fromIdx >= queue.length ||
        toIdx >= queue.length ||
        fromIdx === toIdx
      ) {
        return;
      }
      const copy = [...queue];
      const currentId = copy[currentIndex]?.id;
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      setQueue(copy);
      if (currentId) {
        const newCurIdx = copy.findIndex((t) => t.id === currentId);
        if (newCurIdx !== -1) setCurrentIndex(newCurIdx);
      }
    },
    [queue, currentIndex]
  );

  const clearQueue = useCallback(() => {
    isIntendedPlayingRef.current = false;
    audioRef.current?.pause();
    setQueue([]);
    setCurrentIndex(-1);
    setIsPlaying(false);
    setCurrentTime(0);
  }, []);

  const jumpToQueueIndex = useCallback(
    (idx: number) => {
      if (idx >= 0 && idx < queue.length) {
        loadAndPlayTrackAtIndex(queue, idx, true);
      }
    },
    [queue, loadAndPlayTrackAtIndex]
  );

  // Favorites, Playlists, Custom Metadata & Folders
  const toggleFavorite = useCallback((trackId: string) => {
    setFavoriteIds((prev) =>
      prev.includes(trackId) ? prev.filter((id) => id !== trackId) : [trackId, ...prev]
    );
  }, []);

  const updateSongMetadata = useCallback(
    (trackId: string, meta: CustomSongMetadata) => {
      const matchedTrack = [...nativeTracks, ...importedTracks].find(
        (t) => t.id === trackId || (t.mediaId && `dev_aud_${t.mediaId}` === trackId)
      );
      setCustomTracksMeta((prev) => {
        const existing =
          prev[trackId] ||
          (matchedTrack?.mediaId ? prev[`dev_aud_${matchedTrack.mediaId}`] : undefined) ||
          (matchedTrack?.fileName ? prev[`fn_${matchedTrack.fileName}`] : undefined) ||
          {};
        const merged: CustomSongMetadata = {
          ...existing,
          ...meta,
        };
        const next: Record<string, CustomSongMetadata> = {
          ...prev,
          [trackId]: merged,
        };
        if (matchedTrack?.mediaId) {
          next[`dev_aud_${matchedTrack.mediaId}`] = merged;
          next[String(matchedTrack.mediaId)] = merged;
        }
        if (matchedTrack?.fileName) {
          next[`fn_${matchedTrack.fileName}`] = merged;
        }
        saveCustomMetaMapToIdb(next);
        return next;
      });
    },
    [nativeTracks, importedTracks]
  );

  // Expose hardware back button handler for Music modals (Edit song info -> Equalizer -> FullScreenMusicPlayer)
  useEffect(() => {
    const handleMusicBack = (): boolean => {
      if (editingSongTrack) {
        setEditingSongTrack(null);
        return true;
      }
      if (isEqualizerOpen) {
        setIsEqualizerOpen(false);
        return true;
      }
      if (isFullScreenPlayerOpen) {
        setIsFullScreenPlayerOpen(false);
        return true;
      }
      return false;
    };
    (window as any).__handleMusicModalBack = handleMusicBack;
    return () => {
      if ((window as any).__handleMusicModalBack === handleMusicBack) {
        delete (window as any).__handleMusicModalBack;
      }
    };
  }, [editingSongTrack, isEqualizerOpen, isFullScreenPlayerOpen]);

  const clearRecentHistory = useCallback(() => {
    setPlayStats((prev) => {
      const next: Record<string, { playCount: number; lastPlayedAt: number }> = {};
      for (const k of Object.keys(prev)) {
        const entry = prev[k];
        next[k] = { playCount: entry?.playCount || 0, lastPlayedAt: 0 };
      }
      return next;
    });
  }, []);

  const createPlaylist = useCallback(
    (name: string, initialTrackIds: string[] = []): MusicPlaylist => {
      const cleanName = name.trim() || 'My Playlist';
      const now = Date.now();
      const newPl: MusicPlaylist = {
        id: `pl_${now}_${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        trackIds: Array.from(new Set(initialTrackIds)),
        createdAt: now,
        updatedAt: now,
      };
      setPlaylists((prev) => [newPl, ...prev]);
      return newPl;
    },
    []
  );

  const renamePlaylist = useCallback((playlistId: string, newName: string) => {
    const clean = newName.trim();
    if (!clean) return;
    setPlaylists((prev) =>
      prev.map((pl) => (pl.id === playlistId ? { ...pl, name: clean, updatedAt: Date.now() } : pl))
    );
  }, []);

  const deletePlaylist = useCallback((playlistId: string) => {
    setPlaylists((prev) => prev.filter((pl) => pl.id !== playlistId));
  }, []);

  const addTracksToPlaylist = useCallback((playlistId: string, trackIds: string[]) => {
    setPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const merged = Array.from(new Set([...pl.trackIds, ...trackIds]));
        return { ...pl, trackIds: merged, updatedAt: Date.now() };
      })
    );
  }, []);

  const removeTrackFromPlaylist = useCallback((playlistId: string, trackId: string) => {
    setPlaylists((prev) =>
      prev.map((pl) =>
        pl.id === playlistId
          ? {
              ...pl,
              trackIds: pl.trackIds.filter((id) => id !== trackId),
              updatedAt: Date.now(),
            }
          : pl
      )
    );
  }, []);

  const reorderPlaylistTrack = useCallback(
    (playlistId: string, fromIdx: number, toIdx: number) => {
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          if (
            fromIdx < 0 ||
            toIdx < 0 ||
            fromIdx >= pl.trackIds.length ||
            toIdx >= pl.trackIds.length
          ) {
            return pl;
          }
          const copy = [...pl.trackIds];
          const [moved] = copy.splice(fromIdx, 1);
          copy.splice(toIdx, 0, moved);
          return { ...pl, trackIds: copy, updatedAt: Date.now() };
        })
      );
    },
    []
  );

  const excludeFolder = useCallback((folderPath: string) => {
    setExcludedFolders((prev) =>
      prev.some((p) => p.toLowerCase() === folderPath.toLowerCase())
        ? prev
        : [...prev, folderPath]
    );
  }, []);

  const includeFolder = useCallback((folderPath: string) => {
    setExcludedFolders((prev) =>
      prev.filter((p) => p.toLowerCase() !== folderPath.toLowerCase())
    );
  }, []);

  const hideSongFromLibrary = useCallback((trackId: string) => {
    setHiddenSongIds((prev) => (prev.includes(trackId) ? prev : [...prev, trackId]));
  }, []);

  const restoreAllHiddenSongs = useCallback(() => {
    setHiddenSongIds([]);
  }, []);

  const addRecentSearch = useCallback((query: string) => {
    const clean = query.trim();
    if (!clean) return;
    setRecentSearches((prev) => [clean, ...prev.filter((q) => q.toLowerCase() !== clean.toLowerCase())].slice(0, 12));
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
  }, []);

  const value: MusicContextValue = {
    allRawTracks,
    visibleTracks,
    sortedTracks,
    albums,
    artists,
    folders,
    playlists,
    favoriteIds,
    discovery,
    isScanningMusic,
    sortBy,
    setSortBy,
    excludedFolders,
    hiddenSongIds,
    recentSearches,
    settings,
    updateSettings,
    currentTrack,
    queue,
    currentIndex,
    isPlaying,
    currentTime,
    duration,
    playbackSpeed,
    repeatMode,
    isShuffle,
    volumeBoostPct,
    setVolumeBoostPct,
    cycleVolumeBoost,
    isFullScreenPlayerOpen,
    setIsFullScreenPlayerOpen,
    isEqualizerOpen,
    setIsEqualizerOpen,
    editingSongTrack,
    setEditingSongTrack,
    equalizer,
    setEqualizerEnabled,
    setEqualizerPreset,
    setEqualizerBand,
    setEqualizerBass,
    setEqualizerImmersive,
    sleepTimerMode,
    sleepTimerRemainingSec,
    activeQueueSourceLabel,
    scanDeviceMusic,
    importLocalAudioFiles,
    playTrack,
    playTrackList,
    togglePlayPause,
    pauseMusic,
    playNextTrack,
    playPreviousTrack,
    seekTo,
    setPlaybackSpeed,
    setRepeatMode,
    cycleRepeatMode,
    cyclePlayModeThreeWay,
    toggleShuffle,
    setSleepTimer,
    shareTrackFile,
    playNextInQueue,
    addToQueueEnd,
    removeFromQueueIndex,
    moveQueueItem,
    clearQueue,
    jumpToQueueIndex,
    toggleFavorite,
    updateSongMetadata,
    clearRecentHistory,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    addTracksToPlaylist,
    removeTrackFromPlaylist,
    reorderPlaylistTrack,
    excludeFolder,
    includeFolder,
    hideSongFromLibrary,
    restoreAllHiddenSongs,
    addRecentSearch,
    clearRecentSearches,
  };

  return <MusicContext.Provider value={value}>{children}</MusicContext.Provider>;
};

export function useMusic(): MusicContextValue {
  const ctx = useContext(MusicContext);
  if (!ctx) {
    throw new Error('useMusic must be used within a MusicProvider');
  }
  return ctx;
}
