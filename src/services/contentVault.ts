import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import { ContentItem, SeasonData } from '../types';
import defaultCatalog from '../data/defaultCatalog.json';

const DB_NAME = 'MaxPlayContentVaultDB';
const DB_VERSION = 1;

export const STORE_CONTENT = 'content';
export const STORE_SEASONS = 'seasons';
export const STORE_CONFIGS = 'configs';
export const STORE_META = 'meta';
export const STORE_USER_DATA = 'user_data';

const SYNC_MANIFEST_TTL_MS = 5 * 60 * 1000; // Check manifest at most once per 5m unless forced
const LEGACY_BOOTSTRAP_TTL_MS = 30 * 60 * 1000;

export interface SyncManifestChange {
  id: string;
  op: 'upsert' | 'delete';
  rev: number;
  ts: string;
}

export interface SyncManifest {
  contentVersion?: number;
  bannersVersion?: number;
  categoriesVersion?: number;
  rowsVersion?: number;
  screensCatsVersion?: number;
  searchVersion?: number;
  eventsVersion?: number;
  generalVersion?: number;
  updateVersion?: number;
  legalVersion?: number;
  messagesVersion?: number;
  avatarPresetsVersion?: number;
  feedbackReplyVersion?: number;
  lastContentUpdatedAt?: string;
  recentContentChanges?: SyncManifestChange[];
  syncVersion?: string;
  catalogIndex?: Record<string, string>;
  catalogNames?: Record<string, string>;
  changedAreas?: string[];
  lastSyncSummary?: string;
  deletedContentIds?: Record<string, string>;
  deletedMessageIds?: Record<string, string>;
  latestMessage?: {
    id: string;
    title: string;
    body?: string;
    bannerUrl?: string;
    targetType?: string;
    createdAt?: string;
  } | null;
  updatedAt?: string;
}

export interface VaultSyncVersions {
  content: number;
  heroBanners: number;
  categories: number;
  screens_rows: number;
  screens_categories: number;
  search: number;
  event_banners: number;
  general: number;
  update: number;
  legal: number;
  messages: number;
  avatar_presets: number;
  feedback_reply: number;
}

export const SYNC_SCHEMA_VERSION = 2;
export const BUNDLED_GHOST_REVISION = 4;

export interface VaultSyncState {
  key: 'sync_state';
  schemaVersion: number;
  bundledGhostRevision?: number;
  bundledCatalogSignature?: string;
  hasSeededBaseline: boolean;
  hasInitialContentSync: boolean;
  hasInitialConfigsSync: boolean;
  syncedConfigKeys: Record<string, boolean>;
  lastManifestCheckAt: number;
  lastLegacyCheckAt: number;
  lastQuotaErrorAt: number;
  lastContentSyncIso: string;
  lastMessagesSyncIso: string;
  versions: VaultSyncVersions;
}

const DEFAULT_VERSIONS: VaultSyncVersions = {
  content: 0,
  heroBanners: 0,
  categories: 0,
  screens_rows: 0,
  screens_categories: 0,
  search: 0,
  event_banners: 0,
  general: 0,
  update: 0,
  legal: 0,
  messages: 0,
  avatar_presets: 0,
  feedback_reply: 0,
};

const createDefaultSyncState = (): VaultSyncState => ({
  key: 'sync_state',
  schemaVersion: SYNC_SCHEMA_VERSION,
  bundledGhostRevision: 0,
  hasSeededBaseline: false,
  hasInitialContentSync: false,
  hasInitialConfigsSync: false,
  syncedConfigKeys: {},
  lastManifestCheckAt: 0,
  lastLegacyCheckAt: 0,
  lastQuotaErrorAt: 0,
  lastContentSyncIso: '',
  lastMessagesSyncIso: '',
  versions: { ...DEFAULT_VERSIONS },
});

export const migrateVaultSyncState = (storedMeta: any): { state: VaultSyncState; migrated: boolean } => {
  if (storedMeta && typeof storedMeta === 'object' && storedMeta.schemaVersion === SYNC_SCHEMA_VERSION) {
    return {
      migrated: false,
      state: {
        ...createDefaultSyncState(),
        ...storedMeta,
        syncedConfigKeys: { ...(storedMeta.syncedConfigKeys || {}) },
        versions: { ...DEFAULT_VERSIONS, ...(storedMeta.versions || {}) },
      },
    };
  }
  return {
    migrated: Boolean(storedMeta && typeof storedMeta === 'object'),
    state: createDefaultSyncState(),
  };
};

export const shouldSyncVaultConfigKey = (
  state: VaultSyncState,
  key: keyof VaultSyncVersions,
  remoteVer?: number,
  forceConfigSync = false,
  hasInStore = true
): boolean => {
  if (forceConfigSync) return true;
  if (!state.syncedConfigKeys?.[key]) return true;
  if (typeof remoteVer === 'number' && remoteVer > (state.versions[key] || 0)) return true;
  return !hasInStore;
};

function isQuotaError(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || err || '').toLowerCase();
  return code.includes('resource-exhausted') || msg.includes('quota') || msg.includes('resource-exhausted');
}

export const isContentUnlisted = (item: any): boolean => {
  if (!item || typeof item !== 'object') return false;
  if (item.isUnlisted === true) return true;
  const vis = String(item.visibility || item.status || '').trim().toLowerCase();
  return vis === 'unlisted';
};

/**
 * Pure two-list diff between local Vault catalog items and Firestore's sync_manifest.catalogIndex:
 * identifies only added, edited (timestamp mismatch), and deleted IDs so launches need minimal reads.
 */
export const computeCatalogIndexDiff = (
  localItems: Map<string, ContentItem> | Record<string, string>,
  remoteCatalogIndex: Record<string, string>
): { addedIds: string[]; updatedIds: string[]; deletedIds: string[] } => {
  const getLocalStamp = (id: string): string | undefined => {
    if (localItems instanceof Map) {
      const it = localItems.get(id);
      if (!it) return undefined;
      return String((it as any).updatedAt || it.createdAt || '');
    }
    return Object.prototype.hasOwnProperty.call(localItems, id) ? String(localItems[id] || '') : undefined;
  };
  const localKeys = localItems instanceof Map ? Array.from(localItems.keys()) : Object.keys(localItems);

  const addedIds: string[] = [];
  const updatedIds: string[] = [];
  const deletedIds: string[] = [];

  for (const [remoteId, rawRemoteStamp] of Object.entries(remoteCatalogIndex)) {
    if (!remoteId) continue;
    const remoteStamp = String(rawRemoteStamp || '');
    const localStamp = getLocalStamp(remoteId);
    if (localStamp === undefined) {
      addedIds.push(remoteId);
    } else if (remoteStamp && localStamp !== remoteStamp) {
      updatedIds.push(remoteId);
    }
  }

  for (const localId of localKeys) {
    if (!Object.prototype.hasOwnProperty.call(remoteCatalogIndex, localId)) {
      deletedIds.push(localId);
    }
  }

  return { addedIds, updatedIds, deletedIds };
};

const stripFirestoreSentinels = (value: any, depth = 0): any => {
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value
      .filter((entry) => !(entry && typeof entry === 'object' && entry._methodName === 'deleteField'))
      .map((entry) => stripFirestoreSentinels(entry, depth + 1));
  }
  if ((value as any)._methodName === 'deleteField') {
    return undefined;
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v && typeof v === 'object' && (v as any)._methodName === 'deleteField') continue;
    const cleaned = stripFirestoreSentinels(v, depth + 1);
    if (cleaned !== undefined) {
      out[k] = cleaned;
    }
  }
  return out;
};

export const normalizeContentItem = (idOrObj: string | any, maybeData?: any): ContentItem => {
  const rawData =
    typeof idOrObj === 'object' && idOrObj !== null && maybeData === undefined
      ? idOrObj
      : maybeData || {};
  const data = stripFirestoreSentinels(rawData) || {};
  const id =
    typeof idOrObj === 'string'
      ? idOrObj
      : String(data?.id || idOrObj?.id || '');
  const computedEpisodesList =
    Array.isArray(data.episodesList) && data.episodesList.length > 0
      ? data.episodesList
      : Array.isArray(data.seasonsData) && data.seasonsData.length > 0
      ? data.seasonsData.flatMap((s: any) => (Array.isArray(s?.episodes) ? s.episodes : []))
      : null;
  const isMovieDoc = data.type === 'movie' || data.uploadMode === 'movie';
  const normalizedGenres =
    Array.isArray(data.genres) && data.genres.length > 0
      ? data.genres.filter((g: any) => typeof g === 'string' && g.trim().length > 0)
      : ['Action'];

  return {
    ...(data as any),
    id,
    title: typeof data.title === 'string' ? data.title.trim() : '',
    type: data.type || 'anime',
    description: typeof data.description === 'string' ? data.description : '',
    posterUrl: typeof data.posterUrl === 'string' ? data.posterUrl : '',
    backdropUrl: typeof data.backdropUrl === 'string' ? data.backdropUrl : '',
    rating: Number(data.rating) || 9.0,
    year: Number(data.year) || 2024,
    country: typeof data.country === 'string' && data.country ? data.country : 'Japan',
    genres: normalizedGenres.length > 0 ? normalizedGenres : ['Action'],
    mature: Boolean(data.mature),
    duration: typeof data.duration === 'number' && data.duration > 0 ? data.duration : 1400,
    seasons:
      typeof data.seasons === 'number'
        ? data.seasons
        : Array.isArray(data.seasonsData) && data.seasonsData.length > 0
        ? data.seasonsData.length
        : isMovieDoc
        ? 0
        : 1,
    episodes:
      typeof data.episodes === 'number'
        ? data.episodes
        : Array.isArray(computedEpisodesList) && computedEpisodesList.length > 0
        ? computedEpisodesList.length
        : isMovieDoc
        ? 0
        : 12,
    hasExternalSeasons: data.hasExternalSeasons || false,
    seasonsData: data.seasonsData || null,
    episodesList: computedEpisodesList,
    videoUrl: data.videoUrl || null,
    secondaryVideoUrl: data.secondaryVideoUrl || data.secondaryServerUrl || data.secondaryUrl || undefined,
    secondaryServerUrl: data.secondaryServerUrl || data.secondaryVideoUrl || data.secondaryUrl || undefined,
    tertiaryVideoUrl: data.tertiaryVideoUrl || data.tertiaryServerUrl || data.tertiaryUrl || undefined,
    tertiaryServerUrl: data.tertiaryServerUrl || data.tertiaryVideoUrl || data.tertiaryUrl || undefined,
    quaternaryVideoUrl: data.quaternaryVideoUrl || data.quaternaryServerUrl || data.quaternaryUrl || undefined,
    quaternaryServerUrl: data.quaternaryServerUrl || data.quaternaryVideoUrl || data.quaternaryUrl || undefined,
    quinaryVideoUrl: data.quinaryVideoUrl || data.quinaryServerUrl || data.quinaryUrl || undefined,
    quinaryServerUrl: data.quinaryServerUrl || data.quinaryVideoUrl || data.quinaryUrl || undefined,
    videoLinks: data.videoLinks || null,
    movieParts: data.movieParts || undefined,
    uploader: data.uploader || { name: 'MaxPlay Admin', verified: true },
    trending: data.trending || false,
    featured: data.featured || false,
    views: data.views || 0,
    availableLanguages:
      data.availableLanguages || (Array.isArray(data.languages) ? data.languages : undefined),
    audioLanguages: data.audioLanguages || undefined,
    audioTracks: data.audioTracks || undefined,
    verifiedDownloadLanguages: data.verifiedDownloadLanguages || data.downloadAudioTracks || undefined,
    downloadAudioTracks: data.downloadAudioTracks || data.verifiedDownloadLanguages || undefined,
    videoSources: data.videoSources || undefined,
    qualityLinks: data.qualityLinks || undefined,
    secondaryQualityLinks: data.secondaryQualityLinks || data.secondaryServerQualityLinks || undefined,
    secondaryServerQualityLinks: data.secondaryServerQualityLinks || data.secondaryQualityLinks || undefined,
    tertiaryQualityLinks: data.tertiaryQualityLinks || data.tertiaryServerQualityLinks || undefined,
    tertiaryServerQualityLinks: data.tertiaryServerQualityLinks || data.tertiaryQualityLinks || undefined,
    tertiaryVideoSources: data.tertiaryVideoSources || data.redflixVideoSources || undefined,
    tertiaryAudioTracks: data.tertiaryAudioTracks || data.redflixAudioTracks || undefined,
    quaternaryQualityLinks: data.quaternaryQualityLinks || data.quaternaryServerQualityLinks || undefined,
    quaternaryServerQualityLinks: data.quaternaryServerQualityLinks || data.quaternaryQualityLinks || undefined,
    downloadQualities: data.downloadQualities || undefined,
    secondaryDownloadQualities: data.secondaryDownloadQualities || undefined,
    tertiaryDownloadQualities: data.tertiaryDownloadQualities || data.redflixDownloadQualities || undefined,
    quaternaryDownloadQualities: data.quaternaryDownloadQualities || undefined,
    isSmartHls: data.isSmartHls || undefined,
    isAnimeSalt: data.isAnimeSalt || undefined,
    isAnimeWorld: data.isAnimeWorld || undefined,
    animeWorldUrl: data.animeWorldUrl || undefined,
    animeWorldQualityLinks: data.animeWorldQualityLinks || undefined,
    animeWorldAudioTracks: data.animeWorldAudioTracks || undefined,
    isRedFlix: data.isRedFlix || undefined,
    redflixUrl: data.redflixUrl || undefined,
    redflixBaseDomain: data.redflixBaseDomain || undefined,
    redflixSubServer: data.redflixSubServer || undefined,
    redflixQualityLinks: data.redflixQualityLinks || undefined,
    redflixVideoSources: data.redflixVideoSources || data.tertiaryVideoSources || undefined,
    redflixAudioTracks: data.redflixAudioTracks || undefined,
    redflixDownloadQualities: data.redflixDownloadQualities || undefined,
    isToonix: data.isToonix || undefined,
    toonixUrl: data.toonixUrl || undefined,
    toonixBaseDomain: data.toonixBaseDomain || undefined,
    toonixTier: data.toonixTier || undefined,
    toonixQualityLinks: data.toonixQualityLinks || undefined,
    toonixAudioTracks: data.toonixAudioTracks || undefined,
    toonixDownloadQualities: data.toonixDownloadQualities || undefined,
    isGhostFlix: data.isGhostFlix || undefined,
    ghostflixUrl: data.ghostflixUrl || undefined,
    ghostflixBaseDomain: data.ghostflixBaseDomain || undefined,
    ghostflixSubServer: data.ghostflixSubServer || undefined,
    ghostflixQualityLinks: data.ghostflixQualityLinks || undefined,
    ghostflixAudioTracks: data.ghostflixAudioTracks || undefined,
    ghostflixDownloadQualities: data.ghostflixDownloadQualities || undefined,
    ghostflixVideoSources: data.ghostflixVideoSources || undefined,
    quinaryQualityLinks: data.quinaryQualityLinks || data.quinaryServerQualityLinks || undefined,
    quinaryVideoSources: data.quinaryVideoSources || data.ghostflixVideoSources || undefined,
    quinaryAudioTracks: data.quinaryAudioTracks || data.ghostflixAudioTracks || undefined,
    quinaryDownloadQualities: data.quinaryDownloadQualities || data.ghostflixDownloadQualities || undefined,
    skipMarkers: data.skipMarkers || undefined,
    chunks: data.chunks || undefined,
    language: data.language || undefined,
    languages:
      Array.isArray(data.languages) && data.languages.length > 0
        ? data.languages
        : Array.isArray(data.availableLanguages) && data.availableLanguages.length > 0
        ? data.availableLanguages
        : Array.isArray(data.audioLanguages) && data.audioLanguages.length > 0
        ? data.audioLanguages
        : data.language
        ? [data.language]
        : [],
    createdAt: data.createdAt || new Date().toISOString(),
    updatedAt: data.updatedAt || data.createdAt || undefined,
    homeRows: Array.isArray(data.homeRows) ? data.homeRows : [],
    searchHotSection: data.searchHotSection || null,
    searchHotPosition: data.searchHotPosition || 0,
  } as ContentItem;
};

export const isValidContentRecord = (item: any): boolean =>
  Boolean(item && typeof item === 'object' && item.id && typeof item.title === 'string' && item.title.trim().length > 0);

export const filterPublicContent = (items: ContentItem[]): ContentItem[] =>
  items.filter(
    (c) =>
      isValidContentRecord(c) &&
      !isContentUnlisted(c) &&
      c.id !== 'animesalt-demon-slayer-infinity-castle' &&
      !c.title?.includes('Infinity Castle (AnimeSalt Engine)')
  );

// Low-level IndexedDB wrapper with automatic in-memory fallback
let idbPromise: Promise<IDBDatabase | null> | null = null;
const memoryFallbackStores = new Map<string, Map<string, any>>();

const getMemoryStore = (storeName: string) => {
  let map = memoryFallbackStores.get(storeName);
  if (!map) {
    map = new Map<string, any>();
    memoryFallbackStores.set(storeName, map);
  }
  return map;
};

export const openVaultDb = (): Promise<IDBDatabase | null> => {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (!idbPromise) {
    idbPromise = new Promise((resolve) => {
      try {
        const req = window.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const dbInst = req.result;
          if (!dbInst.objectStoreNames.contains(STORE_CONTENT)) {
            dbInst.createObjectStore(STORE_CONTENT, { keyPath: 'id' });
          }
          if (!dbInst.objectStoreNames.contains(STORE_SEASONS)) {
            dbInst.createObjectStore(STORE_SEASONS, { keyPath: 'contentId' });
          }
          if (!dbInst.objectStoreNames.contains(STORE_CONFIGS)) {
            dbInst.createObjectStore(STORE_CONFIGS, { keyPath: 'key' });
          }
          if (!dbInst.objectStoreNames.contains(STORE_META)) {
            dbInst.createObjectStore(STORE_META, { keyPath: 'key' });
          }
          if (!dbInst.objectStoreNames.contains(STORE_USER_DATA)) {
            dbInst.createObjectStore(STORE_USER_DATA, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return idbPromise;
};

export async function idbGet<T = any>(storeName: string, key: string): Promise<T | null> {
  const memVal = getMemoryStore(storeName).get(key);
  if (memVal !== undefined) return memVal as T;

  const dbInst = await openVaultDb();
  if (!dbInst) return null;

  return new Promise((resolve) => {
    try {
      const tx = dbInst.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(key);
      req.onsuccess = () => {
        const res = req.result ?? null;
        if (res !== null) getMemoryStore(storeName).set(key, res);
        resolve(res as T | null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbGetAll<T = any>(storeName: string): Promise<T[]> {
  const dbInst = await openVaultDb();
  if (!dbInst) {
    return Array.from(getMemoryStore(storeName).values()) as T[];
  }
  return new Promise((resolve) => {
    try {
      const tx = dbInst.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as T[]) : [];
        resolve(rows);
      };
      req.onerror = () => resolve(Array.from(getMemoryStore(storeName).values()) as T[]);
    } catch {
      resolve(Array.from(getMemoryStore(storeName).values()) as T[]);
    }
  });
}

export async function idbPutMany(storeName: string, items: any[], keyField?: string): Promise<void> {
  if (!Array.isArray(items) || items.length === 0) return;
  const mem = getMemoryStore(storeName);
  items.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const k = keyField ? item[keyField] : item.id ?? item.key ?? item.contentId;
    if (k) mem.set(String(k), item);
  });

  const dbInst = await openVaultDb();
  if (!dbInst) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = dbInst.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      items.forEach((item) => {
        if (item && typeof item === 'object') {
          try {
            store.put(item);
          } catch {}
        }
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function idbDeleteKeys(storeName: string, keys: string[]): Promise<void> {
  if (!Array.isArray(keys) || keys.length === 0) return;
  const mem = getMemoryStore(storeName);
  keys.forEach((k) => mem.delete(String(k)));

  const dbInst = await openVaultDb();
  if (!dbInst) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = dbInst.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      keys.forEach((k) => {
        try {
          store.delete(String(k));
        } catch {}
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export type VaultConfigKey =
  | 'heroBanners'
  | 'categories'
  | 'screens_rows'
  | 'screens_categories'
  | 'search'
  | 'event_banners'
  | 'general'
  | 'update'
  | 'legal'
  | 'messages'
  | 'avatar_presets'
  | 'feedback_reply_version';

const CONFIG_LS_KEYS: Partial<Record<VaultConfigKey, string>> = {
  heroBanners: 'maxplay_hero_banners_cache',
  categories: 'maxplay_categories_cache',
  screens_rows: 'maxplay_home_rows_cache',
  screens_categories: 'maxplay_screens_categories_cache',
  search: 'maxplay_search_config_cache',
  event_banners: 'maxplay_cached_event_banner',
  avatar_presets: 'maxplay_avatar_presets_cache',
};

const sampleCatalogItems: ContentItem[] = filterPublicContent(
  (((defaultCatalog as any)?.content || []) as ContentItem[]).map((c) => normalizeContentItem(c.id, c))
);
const sampleCatalogIdSet = new Set<string>(sampleCatalogItems.map((c) => c.id));

// In-memory reactive Content Vault state
let rawContentMap = new Map<string, ContentItem>();
let cachedPublicContent: ContentItem[] = sampleCatalogItems;
const configStore = new Map<VaultConfigKey, any>();
let syncState: VaultSyncState = createDefaultSyncState();

export type VaultSyncOutcome = 'idle' | 'synced' | 'cached_ttl' | 'in_flight' | 'quota' | 'offline' | 'legacy';
let lastSyncOutcome: VaultSyncOutcome = 'idle';

let bootstrapPromise: Promise<void> | null = null;
let syncInFlightPromise: Promise<void> | null = null;
let hasCheckedLaunchManifest = false;

const contentListeners = new Set<(items: ContentItem[]) => void>();
const configListeners = new Map<VaultConfigKey, Set<(val: any) => void>>();
const manifestListeners = new Set<(manifest: SyncManifest) => void>();

const loadLsJson = <T>(key: string): T | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

const saveLsJson = (key: string, val: any) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
};

// Seed lightweight default configs immediately from localStorage / bundled defaults
const initConfigFromLsSync = () => {
  if (typeof window === 'undefined') return;
  (Object.keys(CONFIG_LS_KEYS) as VaultConfigKey[]).forEach((k) => {
    if (!configStore.has(k)) {
      const lsKey = CONFIG_LS_KEYS[k];
      if (lsKey) {
        const parsed = loadLsJson(lsKey);
        if (parsed !== null && parsed !== undefined) {
          configStore.set(k, parsed);
        }
      }
    }
  });
  if (!configStore.has('general')) {
    const g = loadLsJson('maxplay_vault_cfg_general');
    if (g) configStore.set('general', g);
  }
  if (!configStore.has('update')) {
    const u = loadLsJson('maxplay_vault_cfg_update');
    if (u) configStore.set('update', u);
  }
  if (!configStore.has('messages')) {
    const m = loadLsJson('maxplay_vault_cfg_messages');
    if (Array.isArray(m)) configStore.set('messages', m);
  }
};

initConfigFromLsSync();

function rebuildPublicContentAndNotify() {
  const all = Array.from(rawContentMap.values());
  const nextPublic = filterPublicContent(all);
  // Keep original newest-first or createdAt order when all items come from Vault
  nextPublic.sort((a: any, b: any) => {
    const tA = new Date(a.createdAt || 0).getTime() || 0;
    const tB = new Date(b.createdAt || 0).getTime() || 0;
    return tB - tA;
  });
  if (nextPublic.length > 0 || rawContentMap.size > 0) {
    cachedPublicContent = nextPublic;
  }
  contentListeners.forEach((cb) => {
    try {
      cb(cachedPublicContent);
    } catch {}
  });
}

function setConfigInMemoryAndEmit(key: VaultConfigKey, value: any) {
  configStore.set(key, value);
  const lsKey = CONFIG_LS_KEYS[key];
  if (lsKey) {
    saveLsJson(lsKey, value);
  } else if (key === 'general' || key === 'update' || key === 'messages') {
    saveLsJson(`maxplay_vault_cfg_${key}`, value);
  }
  // Keep RotatingSearchPlaceholder key aligned cleanly
  if (key === 'search' && value) {
    let tags: string[] = [];
    if (Array.isArray(value.everyoneSearching)) {
      tags = value.everyoneSearching.flatMap((it: any) =>
        typeof it === 'string' ? it.split(',').map((s: string) => s.trim()).filter(Boolean) : []
      );
    }
    if (tags.length === 0 && Array.isArray(value.popularSearches)) {
      tags = value.popularSearches.flatMap((it: any) =>
        typeof it === 'string' ? it.split(',').map((s: string) => s.trim()).filter(Boolean) : []
      );
    }
    if (tags.length > 0) saveLsJson('maxplay_search_tags_cache', tags);
  }

  const set = configListeners.get(key);
  if (set) {
    set.forEach((cb) => {
      try {
        cb(value);
      } catch {}
    });
  }
}

const DELETED_IDS_LS_KEY = 'maxplay_vault_deleted_ids_v1';

const loadPersistedDeletedIds = (): Set<string> => {
  const saved = loadLsJson<Record<string, string>>(DELETED_IDS_LS_KEY);
  return saved && typeof saved === 'object' ? new Set(Object.keys(saved)) : new Set<string>();
};

const recordPersistedDeletedIds = (ids: string[]) => {
  if (!Array.isArray(ids) || ids.length === 0) return;
  const saved = loadLsJson<Record<string, string>>(DELETED_IDS_LS_KEY) || {};
  const ts = new Date().toISOString();
  let changed = false;
  ids.forEach((id) => {
    const clean = String(id || '').trim();
    if (clean && !saved[clean]) {
      saved[clean] = ts;
      changed = true;
    }
  });
  if (changed) {
    saveLsJson(DELETED_IDS_LS_KEY, saved);
  }
};

async function persistSyncState() {
  await idbPutMany(STORE_META, [syncState], 'key');
  saveLsJson('maxplay_vault_sync_meta', syncState);
}

const computeMaxTimestampIso = (items: ContentItem[], fallbackIso = ''): string => {
  let maxMs = fallbackIso ? new Date(fallbackIso).getTime() || 0 : 0;
  let maxIso = fallbackIso;
  for (const item of items) {
    const candidate = (item as any).updatedAt || item.createdAt;
    if (!candidate) continue;
    const ms = new Date(candidate).getTime() || 0;
    if (ms > maxMs) {
      maxMs = ms;
      maxIso = candidate;
    }
  }
  return maxIso;
};

async function seedVaultFromServerDbCache(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    let res = await fetch('./server_db_cache.json', { cache: 'no-store' }).catch(() => null);
    if (!res || !res.ok) {
      res = await fetch('/server_db_cache.json', { cache: 'no-store' }).catch(() => null);
    }
    if (!res || !res.ok) return false;
    const dbData = await res.json();
    if (!dbData || !Array.isArray(dbData.content) || dbData.content.length === 0) return false;

    const normalized = dbData.content
      .filter((c: any) => c && c.id)
      .map((c: any) => normalizeContentItem(c.id, c));

    normalized.forEach((item: ContentItem) => rawContentMap.set(item.id, item));
    await idbPutMany(STORE_CONTENT, normalized, 'id');

    const seasonRecords = normalized
      .filter((item: ContentItem) => Array.isArray(item.seasonsData) && item.seasonsData.length > 0)
      .map((item: ContentItem) => ({
        contentId: item.id,
        seasonsData: item.seasonsData as SeasonData[],
        updatedAt: String((item as any).updatedAt || item.createdAt || new Date().toISOString()),
      }));
    if (seasonRecords.length > 0) {
      await idbPutMany(STORE_SEASONS, seasonRecords, 'contentId').catch(() => {});
    }

    const maxItemIso = computeMaxTimestampIso(normalized, '');
    const cacheTs = maxItemIso || dbData.updatedAt || '';
    syncState.hasSeededBaseline = true;
    syncState.bundledCatalogSignature = String(dbData.snapshotUpdatedAt || dbData.updatedAt || `${normalized.length}`);
    if (dbData.catalogIndex && typeof dbData.catalogIndex === 'object' && Object.keys(dbData.catalogIndex).length > 0) {
      syncState.hasInitialContentSync = true;
      if (!syncState.versions.content && typeof dbData.contentVersion === 'number') {
        syncState.versions.content = dbData.contentVersion;
      }
    }
    if (!syncState.lastContentSyncIso || (cacheTs && cacheTs > syncState.lastContentSyncIso)) {
      syncState.lastContentSyncIso = cacheTs;
    }

    await persistSyncState();
    rebuildPublicContentAndNotify();
    return true;
  } catch {
    return false;
  }
}

async function reconcileBundledGhostCardsFromCache(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    let res = await fetch('./server_db_cache.json', { cache: 'no-store' }).catch(() => null);
    if (!res || !res.ok) {
      res = await fetch('/server_db_cache.json', { cache: 'no-store' }).catch(() => null);
    }
    if (!res || !res.ok) return;
    const dbData = await res.json();
    if (!dbData || !Array.isArray(dbData.content)) return;

    const bundledSig = String(dbData.snapshotUpdatedAt || dbData.updatedAt || `${dbData.content.length}`);
    if (
      (syncState.bundledGhostRevision || 0) >= BUNDLED_GHOST_REVISION &&
      syncState.bundledCatalogSignature === bundledSig
    ) {
      return;
    }

    const persistedDeleted = loadPersistedDeletedIds();
    const removeIds = new Set<string>(
      Array.isArray(dbData.deprecatedContentIds)
        ? dbData.deprecatedContentIds.map((x: any) => String(x || '').trim()).filter(Boolean)
        : []
    );
    persistedDeleted.forEach((delId) => removeIds.add(delId));
    if (dbData.deletedContentIds && typeof dbData.deletedContentIds === 'object') {
      Object.keys(dbData.deletedContentIds).forEach((delId) => {
        if (delId) removeIds.add(String(delId));
      });
    }
    for (const [id, item] of rawContentMap.entries()) {
      const t = String(item?.title || '').toLowerCase();
      if (
        !isValidContentRecord(item) ||
        (t.includes('super-dimension') && t.includes('storm called my bride') && id !== 'ghost-crayon-shinchan-super-dimension-bride') ||
        id === 'content-1796215062128'
      ) {
        removeIds.add(id);
      }
    }

    if (removeIds.size > 0) {
      const rmArr = Array.from(removeIds);
      rmArr.forEach((id) => rawContentMap.delete(id));
      await Promise.all([
        idbDeleteKeys(STORE_CONTENT, rmArr).catch(() => {}),
        idbDeleteKeys(STORE_SEASONS, rmArr).catch(() => {}),
      ]);
      try {
        const lsRaw = localStorage.getItem('maxplay_content_cache');
        if (lsRaw) {
          const parsedLs = JSON.parse(lsRaw);
          if (Array.isArray(parsedLs)) {
            const filtered = parsedLs.filter((x: any) => x && !removeIds.has(String(x.id || '')));
            localStorage.setItem('maxplay_content_cache', JSON.stringify(filtered));
          }
        }
      } catch {}
    }

    const toUpsert: ContentItem[] = [];
    for (const rawItem of dbData.content) {
      if (!rawItem || !rawItem.id) continue;
      const itemId = String(rawItem.id);
      if (removeIds.has(itemId)) continue;
      const normalizedItem = normalizeContentItem(itemId, rawItem);
      if (!isValidContentRecord(normalizedItem)) continue;
      const isGhost = normalizedItem.isGhostCard === true || itemId.startsWith('ghost-');
      const existing = rawContentMap.get(itemId);
      const incomingStamp = String(rawItem.updatedAt || rawItem.createdAt || '');
      const localStamp = existing ? String((existing as any).updatedAt || existing.createdAt || '') : '';
      if (!existing || isGhost || (incomingStamp && incomingStamp > localStamp)) {
        toUpsert.push(normalizedItem);
      }
    }

    if (toUpsert.length > 0) {
      toUpsert.forEach((item) => rawContentMap.set(item.id, item));
      await idbPutMany(STORE_CONTENT, toUpsert, 'id').catch(() => {});

      const seasonRecords = toUpsert
        .filter((item) => Array.isArray(item.seasonsData) && item.seasonsData.length > 0)
        .map((item) => ({
          contentId: item.id,
          seasonsData: item.seasonsData as SeasonData[],
          updatedAt: String((item as any).updatedAt || new Date().toISOString()),
        }));
      if (seasonRecords.length > 0) {
        await idbPutMany(STORE_SEASONS, seasonRecords, 'contentId').catch(() => {});
      }
    }

    syncState.bundledGhostRevision = BUNDLED_GHOST_REVISION;
    syncState.bundledCatalogSignature = bundledSig;
    if (dbData.catalogIndex && typeof dbData.catalogIndex === 'object' && Object.keys(dbData.catalogIndex).length > 0) {
      syncState.hasInitialContentSync = true;
    }
    await persistSyncState();
    rebuildPublicContentAndNotify();
  } catch {}
}

async function fetchDocSafe(col: string, docId: string): Promise<any | null> {
  try {
    const snap = await getDoc(doc(db, col, docId));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch {
    return null;
  }
}

async function fetchDocChecked(
  col: string,
  docId: string
): Promise<{ ok: boolean; data: any | null; quotaExceeded?: boolean }> {
  try {
    const snap = await getDoc(doc(db, col, docId));
    return {
      ok: true,
      data: snap.exists() ? { id: snap.id, ...snap.data() } : null,
    };
  } catch (err: any) {
    return {
      ok: false,
      data: null,
      quotaExceeded: isQuotaError(err),
    };
  }
}

async function syncConfigsFromManifest(
  manifest: SyncManifest,
  forceConfigSync: boolean
): Promise<{ anyQuotaError: boolean; anyAuthError: boolean }> {
  const jobs: Array<Promise<void>> = [];
  const configWrites: Array<{ key: string; value: any }> = [];
  let anyQuotaError = false;
  let anyAuthError = false;

  const need = (key: keyof VaultSyncVersions & VaultConfigKey, remoteVer?: number) =>
    shouldSyncVaultConfigKey(syncState, key, remoteVer, forceConfigSync, configStore.has(key));

  const markError = (err: any) => {
    if (isQuotaError(err)) {
      anyQuotaError = true;
      syncState.lastQuotaErrorAt = Date.now();
    } else {
      const code = String(err?.code || '').toLowerCase();
      if (code.includes('permission-denied')) anyAuthError = true;
    }
  };

  if (need('heroBanners', manifest.bannersVersion)) {
    jobs.push(
      (async () => {
        try {
          const snap = await getDocs(collection(db, 'heroBanners'));
          const banners = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter(
              (b: any) =>
                b &&
                (b.title || b.imageUrl || b.backdropUrl || b.contentId) &&
                b.id !== 'animesalt-demon-slayer-infinity-castle' &&
                !b.title?.includes('Infinity Castle (AnimeSalt Engine)')
            );
          setConfigInMemoryAndEmit('heroBanners', banners);
          configWrites.push({ key: 'heroBanners', value: banners });
          syncState.syncedConfigKeys.heroBanners = true;
          if (typeof manifest.bannersVersion === 'number') {
            syncState.versions.heroBanners = manifest.bannersVersion;
          }
        } catch (err) {
          markError(err);
        }
      })()
    );
  }

  if (need('categories', manifest.categoriesVersion)) {
    jobs.push(
      (async () => {
        const res = await fetchDocChecked('settings', 'categories');
        if (!res.ok) {
          if (res.quotaExceeded) { anyQuotaError = true; syncState.lastQuotaErrorAt = Date.now(); }
          return;
        }
        if (res.data && Array.isArray(res.data.list)) {
          const sorted = [...res.data.list].sort((a: any, b: any) => (a.order || 0) - (b.order || 0));
          setConfigInMemoryAndEmit('categories', sorted);
          configWrites.push({ key: 'categories', value: sorted });
        }
        syncState.syncedConfigKeys.categories = true;
        if (typeof manifest.categoriesVersion === 'number') {
          syncState.versions.categories = manifest.categoriesVersion;
        }
      })()
    );
  }

  if (need('screens_rows', manifest.rowsVersion)) {
    jobs.push(
      (async () => {
        const res = await fetchDocChecked('settings', 'screens_rows');
        if (!res.ok) {
          if (res.quotaExceeded) { anyQuotaError = true; syncState.lastQuotaErrorAt = Date.now(); }
          return;
        }
        if (res.data) {
          const rows = res.data.rows && typeof res.data.rows === 'object' ? res.data.rows : res.data;
          setConfigInMemoryAndEmit('screens_rows', rows);
          configWrites.push({ key: 'screens_rows', value: rows });
        }
        syncState.syncedConfigKeys.screens_rows = true;
        if (typeof manifest.rowsVersion === 'number') {
          syncState.versions.screens_rows = manifest.rowsVersion;
        }
      })()
    );
  }

  if (need('screens_categories', manifest.screensCatsVersion)) {
    jobs.push(
      (async () => {
        const res = await fetchDocChecked('settings', 'screens_categories');
        if (!res.ok) {
          if (res.quotaExceeded) { anyQuotaError = true; syncState.lastQuotaErrorAt = Date.now(); }
          return;
        }
        if (res.data) {
          const cats = res.data.categories && typeof res.data.categories === 'object' ? res.data.categories : res.data;
          setConfigInMemoryAndEmit('screens_categories', cats);
          configWrites.push({ key: 'screens_categories', value: cats });
        }
        syncState.syncedConfigKeys.screens_categories = true;
        if (typeof manifest.screensCatsVersion === 'number') {
          syncState.versions.screens_categories = manifest.screensCatsVersion;
        }
      })()
    );
  }

  if (need('search', manifest.searchVersion)) {
    jobs.push(
      (async () => {
        const res = await fetchDocChecked('settings', 'search');
        if (!res.ok) {
          if (res.quotaExceeded) { anyQuotaError = true; syncState.lastQuotaErrorAt = Date.now(); }
          return;
        }
        if (res.data) {
          setConfigInMemoryAndEmit('search', res.data);
          configWrites.push({ key: 'search', value: res.data });
        }
        syncState.syncedConfigKeys.search = true;
        if (typeof manifest.searchVersion === 'number') {
          syncState.versions.search = manifest.searchVersion;
        }
      })()
    );
  }

  if (need('general', manifest.generalVersion)) {
    jobs.push(
      (async () => {
        const res = await fetchDocChecked('settings', 'general');
        if (!res.ok) {
          if (res.quotaExceeded) { anyQuotaError = true; syncState.lastQuotaErrorAt = Date.now(); }
          return;
        }
        if (res.data) {
          setConfigInMemoryAndEmit('general', res.data);
          configWrites.push({ key: 'general', value: res.data });
        }
        syncState.syncedConfigKeys.general = true;
        if (typeof manifest.generalVersion === 'number') {
          syncState.versions.general = manifest.generalVersion;
        }
      })()
    );
  }

  if (need('update', manifest.updateVersion)) {
    jobs.push(
      (async () => {
        const res = await fetchDocChecked('settings', 'update');
        if (!res.ok) {
          if (res.quotaExceeded) { anyQuotaError = true; syncState.lastQuotaErrorAt = Date.now(); }
          return;
        }
        if (res.data) {
          setConfigInMemoryAndEmit('update', res.data);
          configWrites.push({ key: 'update', value: res.data });
        }
        syncState.syncedConfigKeys.update = true;
        if (typeof manifest.updateVersion === 'number') {
          syncState.versions.update = manifest.updateVersion;
        }
      })()
    );
  }

  if (need('legal', manifest.legalVersion)) {
    jobs.push(
      (async () => {
        const res = await fetchDocChecked('settings', 'legal');
        if (!res.ok) {
          if (res.quotaExceeded) { anyQuotaError = true; syncState.lastQuotaErrorAt = Date.now(); }
          return;
        }
        if (res.data) {
          setConfigInMemoryAndEmit('legal', res.data);
          configWrites.push({ key: 'legal', value: res.data });
        }
        syncState.syncedConfigKeys.legal = true;
        if (typeof manifest.legalVersion === 'number') {
          syncState.versions.legal = manifest.legalVersion;
        }
      })()
    );
  }

  if (need('event_banners', manifest.eventsVersion)) {
    jobs.push(
      (async () => {
        const res = await fetchDocChecked('settings', 'event_banners');
        if (!res.ok) {
          if (res.quotaExceeded) { anyQuotaError = true; syncState.lastQuotaErrorAt = Date.now(); }
          return;
        }
        const d = res.data;
        let resolvedBanner: any = null;
        if (d) {
          const activeBanner =
            d.activeBanner ||
            (d.active ? d : null) ||
            (Array.isArray(d.banners) ? d.banners.find((b: any) => b.active) : null);
          if (activeBanner && activeBanner.imageUrl && activeBanner.targetUrl && activeBanner.active !== false) {
            resolvedBanner = {
              id: activeBanner.id || 'primary_event',
              title: activeBanner.title || 'Featured Event',
              imageUrl: activeBanner.imageUrl,
              targetUrl: activeBanner.targetUrl,
              themeColor: activeBanner.themeColor || activeBanner.color || '#8B5CF6',
              screenBanners:
                activeBanner.screenBanners && typeof activeBanner.screenBanners === 'object'
                  ? activeBanner.screenBanners
                  : undefined,
            };
          }
        }
        if (!resolvedBanner) {
          try {
            const snap = await getDocs(
              query(collection(db, 'event_banners'), where('active', '==', true), limit(1))
            );
            if (!snap.empty) {
              const firstDoc = snap.docs[0].data();
              if (firstDoc.imageUrl && firstDoc.targetUrl) {
                resolvedBanner = {
                  id: snap.docs[0].id,
                  title: firstDoc.title || 'Featured Event',
                  imageUrl: firstDoc.imageUrl,
                  targetUrl: firstDoc.targetUrl,
                  themeColor: firstDoc.themeColor || firstDoc.color || '#8B5CF6',
                  screenBanners:
                    firstDoc.screenBanners && typeof firstDoc.screenBanners === 'object'
                      ? firstDoc.screenBanners
                      : undefined,
                };
              }
            }
          } catch {}
        }
        setConfigInMemoryAndEmit('event_banners', resolvedBanner);
        configWrites.push({ key: 'event_banners', value: resolvedBanner });
        syncState.syncedConfigKeys.event_banners = true;
        if (typeof manifest.eventsVersion === 'number') {
          syncState.versions.event_banners = manifest.eventsVersion;
        }
      })()
    );
  }

  if (need('messages', manifest.messagesVersion)) {
    jobs.push(
      (async () => {
        try {
          const existingMsgs: any[] = Array.isArray(configStore.get('messages'))
            ? [...configStore.get('messages')]
            : [];
          const msgMap = new Map<string, any>();
          existingMsgs.forEach((m) => {
            if (m && m.id) msgMap.set(m.id, m);
          });

          if (manifest.deletedMessageIds && typeof manifest.deletedMessageIds === 'object') {
            Object.keys(manifest.deletedMessageIds).forEach((delId) => msgMap.delete(delId));
          }

          let fetchedSnap;
          if (syncState.lastMessagesSyncIso && !forceConfigSync && syncState.syncedConfigKeys.messages && msgMap.size > 0) {
            fetchedSnap = await getDocs(
              query(
                collection(db, 'messages'),
                where('createdAt', '>', syncState.lastMessagesSyncIso),
                orderBy('createdAt', 'desc'),
                limit(30)
              )
            ).catch(() => null);
          }
          if (!fetchedSnap) {
            fetchedSnap = await getDocs(
              query(collection(db, 'messages'), orderBy('createdAt', 'desc'), limit(40))
            ).catch(async () => await getDocs(collection(db, 'messages')));
          }

          let maxMsgIso = syncState.lastMessagesSyncIso || '';
          if (fetchedSnap && !fetchedSnap.empty) {
            fetchedSnap.docs.forEach((d) => {
              const data = { id: d.id, ...d.data() } as any;
              msgMap.set(d.id, data);
              if (data.createdAt && (!maxMsgIso || data.createdAt > maxMsgIso)) {
                maxMsgIso = data.createdAt;
              }
            });
          }

          const mergedMsgs = Array.from(msgMap.values())
            .filter((m) => !(manifest.deletedMessageIds && manifest.deletedMessageIds[m.id]))
            .sort(
              (a, b) =>
                (new Date(b.createdAt || b.date || 0).getTime() || 0) -
                (new Date(a.createdAt || a.date || 0).getTime() || 0)
            )
            .slice(0, 60);

          setConfigInMemoryAndEmit('messages', mergedMsgs);
          configWrites.push({ key: 'messages', value: mergedMsgs });
          syncState.syncedConfigKeys.messages = true;
          if (maxMsgIso) syncState.lastMessagesSyncIso = maxMsgIso;
          if (typeof manifest.messagesVersion === 'number') {
            syncState.versions.messages = manifest.messagesVersion;
          }
        } catch (err) {
          markError(err);
        }
      })()
    );
  }

  if (
    forceConfigSync ||
    !syncState.syncedConfigKeys.avatar_presets ||
    (typeof manifest.avatarPresetsVersion === 'number' &&
      manifest.avatarPresetsVersion > syncState.versions.avatar_presets)
  ) {
    jobs.push(
      (async () => {
        const res = await fetchDocChecked('settings', 'avatar_presets');
        if (!res.ok) {
          if (res.quotaExceeded) { anyQuotaError = true; syncState.lastQuotaErrorAt = Date.now(); }
          return;
        }
        if (res.data && Array.isArray(res.data.groups)) {
          setConfigInMemoryAndEmit('avatar_presets', res.data.groups);
          configWrites.push({ key: 'avatar_presets', value: res.data.groups });
        }
        syncState.syncedConfigKeys.avatar_presets = true;
        if (typeof manifest.avatarPresetsVersion === 'number') {
          syncState.versions.avatar_presets = manifest.avatarPresetsVersion;
        }
      })()
    );
  }

  await Promise.all(jobs);

  if (typeof manifest.feedbackReplyVersion === 'number') {
    syncState.versions.feedback_reply = manifest.feedbackReplyVersion;
    setConfigInMemoryAndEmit('feedback_reply_version', manifest.feedbackReplyVersion);
  }

  const coreKeys = ['heroBanners', 'categories', 'screens_rows', 'screens_categories', 'general', 'update'];
  syncState.hasInitialConfigsSync = coreKeys.every((k) => Boolean(syncState.syncedConfigKeys[k]));

  if (configWrites.length > 0) {
    await idbPutMany(STORE_CONFIGS, configWrites, 'key');
  }

  return { anyQuotaError, anyAuthError };
}

async function syncContentFromManifest(
  manifest: SyncManifest,
  force: boolean
): Promise<{ ok: boolean; quotaExceeded?: boolean; permissionDenied?: boolean }> {
  // 1. Always apply any deletions recorded in manifest (0 extra reads!)
  const explicitDeletedSet = new Set<string>(
    manifest.deletedContentIds && typeof manifest.deletedContentIds === 'object'
      ? Object.keys(manifest.deletedContentIds).map((k) => String(k || '').trim()).filter(Boolean)
      : []
  );
  if (explicitDeletedSet.size > 0) {
    recordPersistedDeletedIds(Array.from(explicitDeletedSet));
    const deletedKeys = Array.from(explicitDeletedSet).filter((id) => rawContentMap.has(id));
    if (deletedKeys.length > 0) {
      deletedKeys.forEach((id) => rawContentMap.delete(id));
      await idbDeleteKeys(STORE_CONTENT, deletedKeys);
      rebuildPublicContentAndNotify();
    }
  }

  const remoteContentVer = typeof manifest.contentVersion === 'number' ? manifest.contentVersion : 0;
  const remoteCatalogCount =
    manifest.catalogIndex && typeof manifest.catalogIndex === 'object' ? Object.keys(manifest.catalogIndex).length : 0;
  const hasRemoteCatalogIndex = Boolean(remoteCatalogCount > 0);
  const needsInitialSync = (!hasRemoteCatalogIndex && !syncState.hasInitialContentSync) || rawContentMap.size === 0;
  const isBehind = force || needsInitialSync || hasRemoteCatalogIndex || remoteContentVer > syncState.versions.content;
  if (!isBehind) return { ok: true };

  const upserts: ContentItem[] = [];
  const deletes: string[] = [];
  let handledViaRecentLog = false;
  let syncSucceeded = false;

  // 2A. Authoritative Two-List Manifest Diff (Zero full-collection scans on launch!)
  if (hasRemoteCatalogIndex && !force) {
    const diff = computeCatalogIndexDiff(rawContentMap, manifest.catalogIndex!);
    const suspiciousPartialManifest = remoteCatalogCount < 50 && diff.deletedIds.length > 20;
    const nonGhostDeletes = suspiciousPartialManifest
      ? []
      : diff.deletedIds.filter((id) => {
          if (explicitDeletedSet.has(id)) return true;
          const localItem = rawContentMap.get(id) as any;
          const isProtectedLocal =
            localItem?.isGhostCard === true || id.startsWith('ghost-') || sampleCatalogIdSet.has(id);
          return !isProtectedLocal;
        });
    nonGhostDeletes.forEach((id) => deletes.push(id));

    const toFetchIds = Array.from(new Set([...diff.addedIds, ...diff.updatedIds])).filter(
      (id) => id && !explicitDeletedSet.has(id)
    );
    if (toFetchIds.length === 0) {
      handledViaRecentLog = true;
      syncState.hasInitialContentSync = true;
      syncSucceeded = true;
    } else if (toFetchIds.length <= 150) {
      handledViaRecentLog = true;
      let fetchFailed = false;
      const chunkSize = 25;
      for (let i = 0; i < toFetchIds.length; i += chunkSize) {
        const chunk = toFetchIds.slice(i, i + chunkSize);
        const docsFetched = await Promise.all(
          chunk.map(async (id) => {
            try {
              const snap = await getDoc(doc(db, 'content', id));
              if (!snap.exists()) {
                deletes.push(id);
                return null;
              }
              const normalized = normalizeContentItem(snap.id, snap.data());
              return isValidContentRecord(normalized) ? normalized : null;
            } catch (err) {
              fetchFailed = true;
              if (isQuotaError(err)) syncState.lastQuotaErrorAt = Date.now();
              return null;
            }
          })
        );
        docsFetched.forEach((d) => {
          if (d) upserts.push(d);
        });
      }
      syncState.hasInitialContentSync = true;
      syncSucceeded = !fetchFailed;
    }
  }

  // 2B. Fallback Full Bootstrap (when catalogIndex absent or >150 deltas queued)
  if (!handledViaRecentLog && (needsInitialSync || force || (hasRemoteCatalogIndex && !syncSucceeded))) {
    try {
      const snap = await getDocs(collection(db, 'content'));
      const liveIds = new Set<string>();
      snap.docs.forEach((d) => {
        if (explicitDeletedSet.has(d.id)) return;
        const normalized = normalizeContentItem(d.id, d.data());
        if (!isValidContentRecord(normalized)) return;
        liveIds.add(d.id);
        upserts.push(normalized);
      });
      Array.from(rawContentMap.keys()).forEach((existingId) => {
        const localItem = rawContentMap.get(existingId) as any;
        const isProtectedLocal =
          (localItem?.isGhostCard === true || existingId.startsWith('ghost-') || sampleCatalogIdSet.has(existingId)) &&
          !explicitDeletedSet.has(existingId);
        if (!liveIds.has(existingId) && !isProtectedLocal) {
          deletes.push(existingId);
        }
      });
      syncState.hasInitialContentSync = true;
      syncSucceeded = true;
    } catch (err: any) {
      if (isQuotaError(err)) {
        syncState.lastQuotaErrorAt = Date.now();
        return { ok: false, quotaExceeded: true };
      }
      const code = String(err?.code || '').toLowerCase();
      return { ok: false, permissionDenied: code.includes('permission-denied') };
    }
  } else if (
    !handledViaRecentLog &&
    syncState.versions.content > 0 &&
    Array.isArray(manifest.recentContentChanges) &&
    manifest.recentContentChanges.length > 0
  ) {
    // 3. Precision Change-Log Sync: If manifest lists every revision between local and remote (<= 20 items)
    const sorted = [...manifest.recentContentChanges].sort((a, b) => a.rev - b.rev);
    const minRev = sorted[0]?.rev || Infinity;
    const missed = sorted.filter((c) => c.rev > syncState.versions.content);
    if (minRev <= syncState.versions.content + 1 && missed.length <= 20) {
      handledViaRecentLog = true;
      const toFetch = new Set<string>();
      for (const ch of missed) {
        if (ch.op === 'delete') {
          toFetch.delete(ch.id);
          deletes.push(ch.id);
        } else {
          toFetch.add(ch.id);
        }
      }
      if (toFetch.size > 0) {
        let fetchFailed = false;
        const docsFetched = await Promise.all(
          Array.from(toFetch).map(async (id) => {
            try {
              const snap = await getDoc(doc(db, 'content', id));
              if (!snap.exists()) {
                deletes.push(id);
                return null;
              }
              return normalizeContentItem(snap.id, snap.data());
            } catch (err) {
              fetchFailed = true;
              if (isQuotaError(err)) syncState.lastQuotaErrorAt = Date.now();
              return null;
            }
          })
        );
        docsFetched.forEach((d) => {
          if (d) upserts.push(d);
        });
        syncSucceeded = !fetchFailed;
      } else {
        syncSucceeded = true;
      }
    }
  }

  // 4. Fallback Timestamp Delta Query (only docs added or modified since lastContentSyncIso)
  if (!needsInitialSync && !force && !handledViaRecentLog) {
    const syncIso = syncState.lastContentSyncIso;
    if (rawContentMap.size > 0 && syncIso) {
      const mergedDocs = new Map<string, ContentItem>();
      try {
        const [updSnap, creSnap] = await Promise.all([
          getDocs(query(collection(db, 'content'), where('updatedAt', '>', syncIso))),
          getDocs(query(collection(db, 'content'), where('createdAt', '>', syncIso))),
        ]);
        updSnap.docs.forEach((d) => {
          mergedDocs.set(d.id, normalizeContentItem(d.id, d.data()));
        });
        creSnap.docs.forEach((d) => {
          if (!mergedDocs.has(d.id)) {
            mergedDocs.set(d.id, normalizeContentItem(d.id, d.data()));
          }
        });
        syncSucceeded = true;
      } catch (err: any) {
        if (isQuotaError(err)) {
          syncState.lastQuotaErrorAt = Date.now();
          return { ok: false, quotaExceeded: true };
        }
        return { ok: false };
      }

      if (Array.isArray(manifest.recentContentChanges)) {
        const extraIds = manifest.recentContentChanges
          .filter((c) => c.op === 'upsert' && c.id && !mergedDocs.has(c.id))
          .slice(-15)
          .map((c) => c.id);
        if (extraIds.length > 0 && extraIds.length <= 15) {
          const extraFetched = await Promise.all(
            extraIds.map(async (id) => {
              try {
                const snap = await getDoc(doc(db, 'content', id));
                return snap.exists() ? normalizeContentItem(snap.id, snap.data()) : null;
              } catch {
                return null;
              }
            })
          );
          extraFetched.forEach((item) => {
            if (item) mergedDocs.set(item.id, item);
          });
        }
      }

      mergedDocs.forEach((item) => upserts.push(item));
    }
  }

  if (deletes.length > 0) {
    deletes.forEach((id) => rawContentMap.delete(id));
    await idbDeleteKeys(STORE_CONTENT, deletes);
  }
  if (upserts.length > 0) {
    upserts.forEach((item) => rawContentMap.set(item.id, item));
    await idbPutMany(STORE_CONTENT, upserts, 'id');
  }

  if (syncSucceeded) {
    const maxIso = computeMaxTimestampIso(upserts, syncState.lastContentSyncIso);
    if (maxIso) syncState.lastContentSyncIso = maxIso;
    if (remoteContentVer > 0) {
      syncState.versions.content = remoteContentVer;
    }
  }

  if (deletes.length > 0 || upserts.length > 0) {
    rebuildPublicContentAndNotify();
  }

  return { ok: syncSucceeded };
}

async function legacyBootstrapSyncIfNeeded(force: boolean): Promise<void> {
  const now = Date.now();
  if (!force && syncState.lastLegacyCheckAt > 0 && now - syncState.lastLegacyCheckAt < LEGACY_BOOTSTRAP_TTL_MS && rawContentMap.size > 0) {
    return;
  }
  syncState.lastLegacyCheckAt = now;

  // Fetch core configs once cleanly + delta content
  await syncConfigsFromManifest(
    {
      bannersVersion: 1,
      categoriesVersion: 1,
      rowsVersion: 1,
      screensCatsVersion: 1,
      searchVersion: 1,
      eventsVersion: 1,
      generalVersion: 1,
      updateVersion: 1,
      legalVersion: 1,
      messagesVersion: 1,
      avatarPresetsVersion: 1,
    },
    force
  );

  await syncContentFromManifest(
    {
      contentVersion: Math.max(1, syncState.versions.content + 1),
    },
    force
  );
  await persistSyncState();
}

export const ContentVault = {
  async initialize(): Promise<void> {
    if (bootstrapPromise) return bootstrapPromise;

    bootstrapPromise = (async () => {
      try {
        const [storedMeta, storedContent, storedConfigs] = await Promise.all([
          idbGet<VaultSyncState>(STORE_META, 'sync_state'),
          idbGetAll<ContentItem>(STORE_CONTENT),
          idbGetAll<{ key: VaultConfigKey; value: any }>(STORE_CONFIGS),
        ]);

        if (storedMeta && typeof storedMeta === 'object') {
          const { state, migrated } = migrateVaultSyncState(storedMeta);
          syncState = state;
          if (migrated) {
            // Upgrade schema v1 -> v2: re-sync live configs & catalog once cleanly without clearing user_data
            saveLsJson('maxplay_vault_sync_meta', syncState);
            idbPutMany(STORE_META, [syncState], 'key').catch(() => {});
          }
        } else {
          const lsMeta = loadLsJson<VaultSyncState>('maxplay_vault_sync_meta');
          if (lsMeta && typeof lsMeta === 'object') {
            syncState = migrateVaultSyncState(lsMeta).state;
          }
        }

        if (Array.isArray(storedConfigs)) {
          storedConfigs.forEach((entry) => {
            if (entry && entry.key) {
              // Ignore legacy seeded dummy heroBanners if config wasn't synced under schema v2
              if (
                syncState.schemaVersion === SYNC_SCHEMA_VERSION &&
                !syncState.syncedConfigKeys?.[entry.key] &&
                ['heroBanners', 'categories', 'screens_rows', 'screens_categories', 'search'].includes(entry.key)
              ) {
                return;
              }
              setConfigInMemoryAndEmit(entry.key, entry.value);
            }
          });
        }

        if (Array.isArray(storedContent) && storedContent.length > 0) {
          storedContent.forEach((item) => {
            if (item && item.id) {
              rawContentMap.set(item.id, normalizeContentItem(item.id, item));
            }
          });
          rebuildPublicContentAndNotify();
          await reconcileBundledGhostCardsFromCache();
        } else {
          // Brand new install: hydrate emergency baseline from local ./server_db_cache.json (0 Firestore reads!)
          const seeded = await seedVaultFromServerDbCache();
          if (seeded) {
            await reconcileBundledGhostCardsFromCache();
          } else if (sampleCatalogItems.length > 0) {
            sampleCatalogItems.forEach((item) => rawContentMap.set(item.id, item));
            rebuildPublicContentAndNotify();
          }
        }
      } catch (err) {
        console.warn('[ContentVault] Initialize note:', err);
      }
    })();

    return bootstrapPromise;
  },

  async onAuthStateReady(isAuthenticated: boolean): Promise<void> {
    if (!isAuthenticated) return;
    await this.initialize();
    if (!syncState.hasInitialContentSync || !syncState.hasInitialConfigsSync) {
      const now = Date.now();
      if (syncState.lastQuotaErrorAt > 0 && now - syncState.lastQuotaErrorAt < 2 * 60 * 1000) {
        return;
      }
      syncState.lastManifestCheckAt = 0;
      await this.syncWithCloudManifest({ force: false }).catch(() => {});
    }
  },

  async syncWithCloudManifest(options?: { force?: boolean }): Promise<SyncManifest | null> {
    const force = Boolean(options?.force);
    await this.initialize();

    const now = Date.now();
    if (!force && syncState.lastQuotaErrorAt > 0 && now - syncState.lastQuotaErrorAt < 2 * 60 * 1000) {
      lastSyncOutcome = 'quota';
      return null;
    }

    // Check settings/sync_manifest (1 read) on EVERY cold app launch unless already checked this session
    if (
      !force &&
      hasCheckedLaunchManifest &&
      syncState.lastManifestCheckAt > 0 &&
      now - syncState.lastManifestCheckAt < SYNC_MANIFEST_TTL_MS &&
      syncState.hasInitialContentSync &&
      syncState.hasInitialConfigsSync &&
      rawContentMap.size > 0
    ) {
      lastSyncOutcome = 'cached_ttl';
      return null;
    }

    if (syncInFlightPromise) {
      lastSyncOutcome = 'in_flight';
      await syncInFlightPromise;
      return null;
    }

    let latestManifest: SyncManifest | null = null;

    syncInFlightPromise = (async () => {
      try {
        const snap = await getDoc(doc(db, 'settings', 'sync_manifest'));

        if (!snap.exists()) {
          await legacyBootstrapSyncIfNeeded(force);
          syncState.lastManifestCheckAt = Date.now();
          await persistSyncState();
          lastSyncOutcome = 'legacy';
          return;
        }

        const manifest = snap.data() as SyncManifest;
        latestManifest = manifest;

        const [cfgRes, contentRes] = await Promise.all([
          syncConfigsFromManifest(manifest, force),
          syncContentFromManifest(manifest, force),
        ]);

        if (!cfgRes.anyQuotaError && !contentRes.quotaExceeded && !cfgRes.anyAuthError && !contentRes.permissionDenied) {
          syncState.lastManifestCheckAt = Date.now();
          hasCheckedLaunchManifest = true;
          lastSyncOutcome = 'synced';
        } else if (cfgRes.anyQuotaError || contentRes.quotaExceeded) {
          lastSyncOutcome = 'quota';
        } else {
          lastSyncOutcome = 'offline';
        }

        await persistSyncState();

        manifestListeners.forEach((cb) => {
          try {
            cb(manifest);
          } catch {}
        });
      } catch (err) {
        if (isQuotaError(err)) {
          syncState.lastQuotaErrorAt = Date.now();
          lastSyncOutcome = 'quota';
          await persistSyncState().catch(() => {});
        } else {
          lastSyncOutcome = 'offline';
        }
        console.warn('[ContentVault] Cloud manifest sync warning (offline or quota):', err);
      } finally {
        syncInFlightPromise = null;
      }
    })();

    await syncInFlightPromise;
    return latestManifest;
  },

  getLastSyncOutcome(): VaultSyncOutcome {
    return lastSyncOutcome;
  },

  getContentSnapshot(): ContentItem[] {
    return cachedPublicContent;
  },

  getRawContentById(id: string): ContentItem | null {
    return rawContentMap.get(id) || cachedPublicContent.find((c) => c.id === id) || null;
  },

  subscribeContent(cb: (items: ContentItem[]) => void): () => void {
    contentListeners.add(cb);
    cb(cachedPublicContent);
    this.initialize().then(() => {
      this.syncWithCloudManifest({ force: false }).catch(() => {});
    });
    return () => {
      contentListeners.delete(cb);
    };
  },

  getConfig<T = any>(key: VaultConfigKey, fallback: T): T {
    if (configStore.has(key)) {
      const val = configStore.get(key);
      return (val !== undefined ? val : fallback) as T;
    }
    return fallback;
  },

  subscribeConfig<T = any>(
    key: VaultConfigKey,
    fallback: T,
    cb: (val: T) => void
  ): () => void {
    let set = configListeners.get(key);
    if (!set) {
      set = new Set();
      configListeners.set(key, set);
    }
    set.add(cb);
    cb(this.getConfig(key, fallback));
    this.initialize().then(() => {
      this.syncWithCloudManifest({ force: false }).catch(() => {});
    });
    return () => {
      set?.delete(cb);
    };
  },

  subscribeManifest(cb: (manifest: SyncManifest) => void): () => void {
    manifestListeners.add(cb);
    return () => {
      manifestListeners.delete(cb);
    };
  },

  getSyncState(): VaultSyncState {
    return syncState;
  },

  async upsertLocalContent(item: ContentItem): Promise<void> {
    await this.initialize();
    const normalized = normalizeContentItem(item.id, item);
    rawContentMap.set(normalized.id, normalized);
    await idbPutMany(STORE_CONTENT, [normalized], 'id');
    rebuildPublicContentAndNotify();
  },

  async removeLocalContent(contentId: string): Promise<void> {
    await this.initialize();
    rawContentMap.delete(contentId);
    await idbDeleteKeys(STORE_CONTENT, [contentId]);
    rebuildPublicContentAndNotify();
  },

  async getCachedSeasons(contentId: string, expectedUpdatedAt?: string): Promise<SeasonData[] | null> {
    await this.initialize();
    const record = await idbGet<{ contentId: string; seasonsData: SeasonData[]; updatedAt?: string }>(
      STORE_SEASONS,
      contentId
    );
    if (!record || !Array.isArray(record.seasonsData) || record.seasonsData.length === 0) {
      return null;
    }
    if (expectedUpdatedAt && record.updatedAt && expectedUpdatedAt > record.updatedAt) {
      return null;
    }
    return record.seasonsData;
  },

  async saveCachedSeasons(contentId: string, seasonsData: SeasonData[], updatedAt?: string): Promise<void> {
    await this.initialize();
    await idbPutMany(
      STORE_SEASONS,
      [{ contentId, seasonsData, updatedAt: updatedAt || new Date().toISOString() }],
      'contentId'
    );
  },

  async fetchDocCached<T = any>(col: string, docId: string, vaultKey?: VaultConfigKey): Promise<T | null> {
    await this.initialize();
    if (vaultKey && configStore.has(vaultKey)) {
      return configStore.get(vaultKey) as T;
    }
    const fetched = await fetchDocSafe(col, docId);
    if (fetched && vaultKey) {
      setConfigInMemoryAndEmit(vaultKey, fetched);
      await idbPutMany(STORE_CONFIGS, [{ key: vaultKey, value: fetched }], 'key');
    }
    return fetched as T | null;
  },

  async applyLocalCacheSnapshot(cache: any, manifest?: SyncManifest | null): Promise<void> {
    await this.initialize();
    if (!cache || typeof cache !== 'object') return;

    const persistedDeleted = loadPersistedDeletedIds();
    if (cache.deletedContentIds && typeof cache.deletedContentIds === 'object') {
      Object.keys(cache.deletedContentIds).forEach((id) => {
        if (id) persistedDeleted.add(String(id));
      });
    }

    const remoteItems: ContentItem[] = Array.isArray(cache.content)
      ? cache.content
          .filter((c: any) => c && c.id && !persistedDeleted.has(String(c.id)))
          .map((c: any) => normalizeContentItem(String(c.id), c))
          .filter((c: ContentItem) => isValidContentRecord(c))
      : [];

    if (remoteItems.length > 0) {
      const remoteById = new Map<string, ContentItem>();
      const remoteIndex: Record<string, string> = {};
      remoteItems.forEach((item) => {
        remoteById.set(item.id, item);
        remoteIndex[item.id] = String(item.updatedAt || item.createdAt || '1');
      });

      const diff = computeCatalogIndexDiff(rawContentMap, remoteIndex);
      const toUpsert: ContentItem[] = [...diff.addedIds, ...diff.updatedIds]
        .map((id) => remoteById.get(id))
        .filter((x): x is ContentItem => Boolean(x));

      const deletedIds = new Set<string>(
        diff.deletedIds.filter((id) => {
          if (persistedDeleted.has(id)) return true;
          const localItem = rawContentMap.get(id) as any;
          return !(localItem?.isGhostCard === true || id.startsWith('ghost-') || sampleCatalogIdSet.has(id));
        })
      );
      persistedDeleted.forEach((id) => {
        if (!remoteById.has(id) && rawContentMap.has(id)) {
          deletedIds.add(id);
        }
      });

      const rmList = Array.from(deletedIds);
      if (rmList.length > 0) {
        rmList.forEach((id) => rawContentMap.delete(id));
        await idbDeleteKeys(STORE_CONTENT, rmList).catch(() => {});
      }
      if (toUpsert.length > 0) {
        toUpsert.forEach((item) => rawContentMap.set(item.id, item));
        await idbPutMany(STORE_CONTENT, toUpsert, 'id').catch(() => {});
      }
      if (rmList.length > 0 || toUpsert.length > 0) {
        rebuildPublicContentAndNotify();
      }
    }

    const configWrites: Array<{ key: string; value: any }> = [];
    const syncConfig = (key: VaultConfigKey, val: any) => {
      if (val === undefined || val === null) return;
      setConfigInMemoryAndEmit(key, val);
      configWrites.push({ key, value: val });
    };
    if (Array.isArray(cache.heroBanners)) syncConfig('heroBanners', cache.heroBanners);
    if (Array.isArray(cache.categories)) syncConfig('categories', cache.categories);
    if (cache.screens_rows && typeof cache.screens_rows === 'object') syncConfig('screens_rows', cache.screens_rows);
    if (cache.screens_categories && typeof cache.screens_categories === 'object') {
      syncConfig('screens_categories', cache.screens_categories);
    }
    if (cache.search && typeof cache.search === 'object') syncConfig('search', cache.search);
    if (cache.event_banners && typeof cache.event_banners === 'object') {
      syncConfig('event_banners', cache.event_banners);
    }
    if (configWrites.length > 0) {
      await idbPutMany(STORE_CONFIGS, configWrites, 'key').catch(() => {});
    }
    if (manifest) {
      manifestListeners.forEach((cb) => {
        try {
          cb(manifest);
        } catch {}
      });
    }
  },
};

function bumpManifestVersionString(current?: string): string {
  const raw = String(current || '2.6.0').trim().replace(/^v/i, '');
  const parts = raw.split('.').map((n) => Number(n.replace(/[^0-9]/g, '')) || 0);
  if (parts.length < 4) {
    while (parts.length < 3) parts.push(0);
    parts.push(1);
    return parts.join('.');
  }
  parts[parts.length - 1] += 1;
  return parts.join('.');
}

export async function bumpSyncManifest(params: {
  bumpContent?: { id: string; op: 'upsert' | 'delete'; stamp?: string; title?: string };
  bumpFields?: Array<
    | 'bannersVersion'
    | 'categoriesVersion'
    | 'rowsVersion'
    | 'screensCatsVersion'
    | 'searchVersion'
    | 'eventsVersion'
    | 'generalVersion'
    | 'updateVersion'
    | 'legalVersion'
    | 'messagesVersion'
    | 'avatarPresetsVersion'
    | 'feedbackReplyVersion'
  >;
  latestMessage?: SyncManifest['latestMessage'];
  deletedMessageId?: string;
}): Promise<void> {
  try {
    const manifestRef = doc(db, 'settings', 'sync_manifest');
    const snap = await getDoc(manifestRef).catch(() => null);
    const current: SyncManifest = snap && snap.exists() ? (snap.data() as SyncManifest) : {};
    const nowIso = new Date().toISOString();
    const next: SyncManifest = {
      ...current,
      syncVersion: bumpManifestVersionString(current.syncVersion),
      updatedAt: nowIso,
    };

    if (params.bumpContent) {
      const nextRev = (Number(current.contentVersion) || 0) + 1;
      next.contentVersion = nextRev;
      next.lastContentUpdatedAt = nowIso;
      const changes = Array.isArray(current.recentContentChanges)
        ? [...current.recentContentChanges]
        : [];
      changes.push({
        id: params.bumpContent.id,
        op: params.bumpContent.op,
        rev: nextRev,
        ts: nowIso,
      });
      next.recentContentChanges = changes.slice(-100);

      const deletedMap = { ...(current.deletedContentIds || {}) };
      if (params.bumpContent.op === 'delete') {
        deletedMap[params.bumpContent.id] = nowIso;
      } else {
        delete deletedMap[params.bumpContent.id];
      }
      const deletedEntries = Object.entries(deletedMap).slice(-200);
      next.deletedContentIds = Object.fromEntries(deletedEntries);

      if (current.catalogIndex && typeof current.catalogIndex === 'object') {
        const idxMap = { ...current.catalogIndex };
        const nameMap = { ...(current.catalogNames || {}) };
        if (params.bumpContent.op === 'delete') {
          delete idxMap[params.bumpContent.id];
          delete nameMap[params.bumpContent.id];
        } else {
          idxMap[params.bumpContent.id] = params.bumpContent.stamp || nowIso;
          if (params.bumpContent.title) {
            nameMap[params.bumpContent.id] = params.bumpContent.title;
          }
        }
        next.catalogIndex = idxMap;
        next.catalogNames = nameMap;
      }
    }

    if (Array.isArray(params.bumpFields)) {
      params.bumpFields.forEach((field) => {
        (next as any)[field] = (Number((current as any)[field]) || 0) + 1;
      });
    }

    if (params.latestMessage !== undefined) {
      next.latestMessage = params.latestMessage;
    }

    if (params.deletedMessageId) {
      const delMsgMap = { ...(current.deletedMessageIds || {}), [params.deletedMessageId]: nowIso };
      next.deletedMessageIds = Object.fromEntries(Object.entries(delMsgMap).slice(-100));
    }

    await setDoc(manifestRef, next, { merge: true });
  } catch (err) {
    console.warn('[ContentVault] bumpSyncManifest warning:', err);
  }
}
