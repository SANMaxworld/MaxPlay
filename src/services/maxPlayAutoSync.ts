import {
  ContentVault,
  SyncManifest,
  computeCatalogIndexDiff,
  isContentUnlisted,
} from './contentVault';
import { ContentItem } from '../types';

export const BASELINE_SYNC_VERSION = '2.6.0';
const AUTO_SYNC_STORAGE_KEY = 'maxplay_auto_sync_list_v1';
const AUTO_SYNC_INTERVAL_MS = 3 * 60 * 1000;

export type SyncAreaKey =
  | 'content'
  | 'heroBanners'
  | 'hot_screens'
  | 'categories'
  | 'search'
  | 'event_banners'
  | 'general'
  | 'update'
  | 'legal'
  | 'messages'
  | 'avatar_presets'
  | 'feedback_reply';

export interface AutoSyncConfigVersions {
  bannersVersion: number;
  categoriesVersion: number;
  rowsVersion: number;
  screensCatsVersion: number;
  searchVersion: number;
  eventsVersion: number;
  generalVersion: number;
  updateVersion: number;
  legalVersion: number;
  messagesVersion: number;
  avatarPresetsVersion: number;
  feedbackReplyVersion: number;
}

export interface AutoSyncCatalogList {
  syncVersion: string;
  updatedAt: string;
  catalogCount: number;
  catalogIndex: Record<string, string>;
  catalogNames: Record<string, string>;
  configVersions: AutoSyncConfigVersions;
}

export interface AutoSyncPlan {
  needsSync: boolean;
  versionChanged: boolean;
  localVersion: string;
  remoteVersion: string;
  addedIds: string[];
  updatedIds: string[];
  deletedIds: string[];
  nameChangedIds: string[];
  changedAreas: SyncAreaKey[];
  summary: string;
}

export interface AutoSyncStatus {
  department: 'MaxPlay Auto Sync';
  syncVersion: string;
  catalogCount: number;
  lastCheckedAt: number;
  lastSyncedAt: number;
  lastSource: 'bundled' | 'firestore-manifest' | 'local-cache' | 'offline';
  lastSummary: string;
  isSyncing: boolean;
  lastError: string | null;
}

const DEFAULT_CONFIG_VERSIONS: AutoSyncConfigVersions = {
  bannersVersion: 0,
  categoriesVersion: 0,
  rowsVersion: 0,
  screensCatsVersion: 0,
  searchVersion: 0,
  eventsVersion: 0,
  generalVersion: 0,
  updateVersion: 0,
  legalVersion: 0,
  messagesVersion: 0,
  avatarPresetsVersion: 0,
  feedbackReplyVersion: 0,
};

/**
 * Parse dotted sync versions such as "2.6.0" or "2.6.0.1" into numeric segments.
 */
export function parseSyncVersion(version?: string | number | null): number[] {
  if (typeof version === 'number' && Number.isFinite(version)) {
    return version <= 0 ? [2, 6, 0] : [2, 6, 0, Math.floor(version)];
  }
  const raw = String(version || '').trim().replace(/^v/i, '');
  if (!raw) return [2, 6, 0];
  const parts = raw
    .split('.')
    .map((p) => {
      const n = Number(p.replace(/[^0-9]/g, ''));
      return Number.isFinite(n) ? n : 0;
    });
  return parts.length > 0 ? parts : [2, 6, 0];
}

/**
 * Compare two dotted sync versions (>0 if a > b, <0 if a < b, 0 if equal).
 */
export function compareSyncVersions(
  a?: string | number | null,
  b?: string | number | null
): number {
  const pa = parseSyncVersion(a);
  const pb = parseSyncVersion(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

/**
 * Bump dotted patch/revision version monotonically: "2.6.0" -> "2.6.0.1" -> "2.6.0.2".
 */
export function bumpSyncVersion(current?: string | null): string {
  const parts = parseSyncVersion(current || BASELINE_SYNC_VERSION);
  if (parts.length < 4) {
    while (parts.length < 3) parts.push(0);
    parts.push(1);
    return parts.join('.');
  }
  parts[parts.length - 1] = (parts[parts.length - 1] || 0) + 1;
  return parts.join('.');
}

function buildCatalogMapsFromItems(items: ContentItem[]): {
  catalogIndex: Record<string, string>;
  catalogNames: Record<string, string>;
} {
  const catalogIndex: Record<string, string> = {};
  const catalogNames: Record<string, string> = {};
  items.forEach((item) => {
    if (!item?.id || isContentUnlisted(item)) return;
    catalogIndex[item.id] = String(item.updatedAt || item.createdAt || '1');
    catalogNames[item.id] = String(item.title || '');
  });
  return { catalogIndex, catalogNames };
}

function loadSavedList(): AutoSyncCatalogList | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(AUTO_SYNC_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.syncVersion === 'string') {
      return {
        syncVersion: parsed.syncVersion || BASELINE_SYNC_VERSION,
        updatedAt: String(parsed.updatedAt || ''),
        catalogCount: Number(parsed.catalogCount || 0),
        catalogIndex: parsed.catalogIndex && typeof parsed.catalogIndex === 'object' ? parsed.catalogIndex : {},
        catalogNames: parsed.catalogNames && typeof parsed.catalogNames === 'object' ? parsed.catalogNames : {},
        configVersions: { ...DEFAULT_CONFIG_VERSIONS, ...(parsed.configVersions || {}) },
      };
    }
  } catch {}
  return null;
}

function saveCatalogList(list: AutoSyncCatalogList): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUTO_SYNC_STORAGE_KEY, JSON.stringify(list));
    }
  } catch {}
}

/**
 * Pure two-list matcher between MaxPlay's locally stored catalog/version list
 * and the remote manifest update list (e.g. 2.6.0 -> 2.6.0.1).
 */
export function computeAutoSyncPlan(
  localList: AutoSyncCatalogList,
  remoteManifest: SyncManifest | null | undefined
): AutoSyncPlan {
  const localVer = localList.syncVersion || BASELINE_SYNC_VERSION;
  const remoteVer = remoteManifest?.syncVersion
    ? String(remoteManifest.syncVersion)
    : remoteManifest?.contentVersion
    ? `${BASELINE_SYNC_VERSION}.${remoteManifest.contentVersion}`
    : localVer;

  const versionChanged = compareSyncVersions(remoteVer, localVer) > 0;
  const remoteIndex =
    remoteManifest?.catalogIndex && typeof remoteManifest.catalogIndex === 'object'
      ? remoteManifest.catalogIndex
      : {};
  const remoteNames =
    remoteManifest?.catalogNames && typeof remoteManifest.catalogNames === 'object'
      ? remoteManifest.catalogNames
      : {};

  let addedIds: string[] = [];
  let updatedIds: string[] = [];
  let deletedIds: string[] = [];

  if (Object.keys(remoteIndex).length > 0) {
    const diff = computeCatalogIndexDiff(localList.catalogIndex, remoteIndex);
    addedIds = diff.addedIds;
    updatedIds = diff.updatedIds;
    deletedIds = diff.deletedIds;
  }

  // Also check deletes explicitly flagged even if partial manifest has no full catalogIndex
  if (remoteManifest?.deletedContentIds && typeof remoteManifest.deletedContentIds === 'object') {
    const delSet = new Set(deletedIds);
    Object.keys(remoteManifest.deletedContentIds).forEach((id) => {
      if (localList.catalogIndex[id] !== undefined && !delSet.has(id)) {
        delSet.add(id);
      }
    });
    deletedIds = Array.from(delSet);
  }

  // Catch renamed items via catalogNames list comparison
  const nameChangedIds: string[] = [];
  const updatedSet = new Set(updatedIds);
  Object.entries(remoteNames).forEach(([id, title]) => {
    if (localList.catalogNames[id] !== undefined && localList.catalogNames[id] !== title) {
      nameChangedIds.push(id);
      if (!updatedSet.has(id) && !addedIds.includes(id)) {
        updatedSet.add(id);
        updatedIds.push(id);
      }
    }
  });

  const changedAreas: SyncAreaKey[] = [];
  if (addedIds.length > 0 || updatedIds.length > 0 || deletedIds.length > 0) {
    changedAreas.push('content');
  }

  const areaChecks: Array<[keyof AutoSyncConfigVersions, SyncAreaKey]> = [
    ['bannersVersion', 'heroBanners'],
    ['rowsVersion', 'hot_screens'],
    ['screensCatsVersion', 'hot_screens'],
    ['categoriesVersion', 'categories'],
    ['searchVersion', 'search'],
    ['eventsVersion', 'event_banners'],
    ['generalVersion', 'general'],
    ['updateVersion', 'update'],
    ['legalVersion', 'legal'],
    ['messagesVersion', 'messages'],
    ['avatarPresetsVersion', 'avatar_presets'],
    ['feedbackReplyVersion', 'feedback_reply'],
  ];

  areaChecks.forEach(([field, area]) => {
    const remoteNum = Number((remoteManifest as any)?.[field] || 0);
    const localNum = Number((localList.configVersions as any)?.[field] || 0);
    if (remoteNum > localNum && !changedAreas.includes(area)) {
      changedAreas.push(area);
    }
  });

  const needsSync =
    versionChanged ||
    addedIds.length > 0 ||
    updatedIds.length > 0 ||
    deletedIds.length > 0 ||
    changedAreas.length > 0;

  const summaryParts: string[] = [];
  if (addedIds.length > 0) summaryParts.push(`+${addedIds.length} new`);
  if (updatedIds.length > 0) summaryParts.push(`~${updatedIds.length} edited`);
  if (deletedIds.length > 0) summaryParts.push(`-${deletedIds.length} deleted`);
  const nonContentAreas = changedAreas.filter((a) => a !== 'content');
  if (nonContentAreas.length > 0) summaryParts.push(nonContentAreas.join(', '));

  return {
    needsSync,
    versionChanged,
    localVersion: localVer,
    remoteVersion: remoteVer,
    addedIds,
    updatedIds,
    deletedIds,
    nameChangedIds,
    changedAreas,
    summary:
      summaryParts.length > 0
        ? `v${localVer} -> v${remoteVer} (${summaryParts.join(' | ')})`
        : `Up to date at v${localVer}`,
  };
}

let started = false;
let inFlightPromise: Promise<AutoSyncStatus> | null = null;
let periodicTimer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<(status: AutoSyncStatus) => void>();

let currentStatus: AutoSyncStatus = {
  department: 'MaxPlay Auto Sync',
  syncVersion: BASELINE_SYNC_VERSION,
  catalogCount: 0,
  lastCheckedAt: 0,
  lastSyncedAt: 0,
  lastSource: 'bundled',
  lastSummary: `Initialized at v${BASELINE_SYNC_VERSION}`,
  isSyncing: false,
  lastError: null,
};

function emitStatus(): void {
  const snapshot = { ...currentStatus };
  listeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {}
  });
}

function snapshotCurrentCatalogList(manifest?: SyncManifest | null): AutoSyncCatalogList {
  const items = ContentVault.getContentSnapshot();
  const { catalogIndex, catalogNames } = buildCatalogMapsFromItems(items);
  const saved = loadSavedList();
  const manifestVer =
    manifest?.syncVersion ||
    (manifest?.contentVersion ? `${BASELINE_SYNC_VERSION}.${manifest.contentVersion}` : undefined);
  const nextVer =
    manifestVer && compareSyncVersions(manifestVer, saved?.syncVersion || BASELINE_SYNC_VERSION) >= 0
      ? String(manifestVer)
      : saved?.syncVersion || BASELINE_SYNC_VERSION;

  const nextList: AutoSyncCatalogList = {
    syncVersion: nextVer,
    updatedAt: new Date().toISOString(),
    catalogCount: Object.keys(catalogIndex).length,
    catalogIndex,
    catalogNames,
    configVersions: {
      bannersVersion: Number(manifest?.bannersVersion ?? saved?.configVersions.bannersVersion ?? 0),
      categoriesVersion: Number(manifest?.categoriesVersion ?? saved?.configVersions.categoriesVersion ?? 0),
      rowsVersion: Number(manifest?.rowsVersion ?? saved?.configVersions.rowsVersion ?? 0),
      screensCatsVersion: Number(manifest?.screensCatsVersion ?? saved?.configVersions.screensCatsVersion ?? 0),
      searchVersion: Number(manifest?.searchVersion ?? saved?.configVersions.searchVersion ?? 0),
      eventsVersion: Number(manifest?.eventsVersion ?? saved?.configVersions.eventsVersion ?? 0),
      generalVersion: Number(manifest?.generalVersion ?? saved?.configVersions.generalVersion ?? 0),
      updateVersion: Number(manifest?.updateVersion ?? saved?.configVersions.updateVersion ?? 0),
      legalVersion: Number(manifest?.legalVersion ?? saved?.configVersions.legalVersion ?? 0),
      messagesVersion: Number(manifest?.messagesVersion ?? saved?.configVersions.messagesVersion ?? 0),
      avatarPresetsVersion: Number(manifest?.avatarPresetsVersion ?? saved?.configVersions.avatarPresetsVersion ?? 0),
      feedbackReplyVersion: Number(manifest?.feedbackReplyVersion ?? saved?.configVersions.feedbackReplyVersion ?? 0),
    },
  };
  saveCatalogList(nextList);
  return nextList;
}

export function isLocalHttpCacheFallbackAllowed(hostname: string, protocol: string): boolean {
  const proto = String(protocol || '').toLowerCase();
  const host = String(hostname || '').toLowerCase();
  if (!proto.startsWith('http')) return false;
  if (!host) return false;
  // Never run bundled asset fallback inside Android WebView (https://appassets.androidplatform.net) or production origins
  if (host === 'appassets.androidplatform.net' || host.endsWith('.androidplatform.net') || host === 'capacitor') {
    return false;
  }
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('192.168.') ||
    host.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

async function tryHttpLocalCacheFallback(): Promise<SyncManifest | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
  const proto = String(window.location?.protocol || '');
  const host = String(window.location?.hostname || '');
  if (!isLocalHttpCacheFallbackAllowed(host, proto)) return null;

  try {
    const res = await fetch('/server_db_cache.json', { cache: 'no-store' });
    if (!res.ok) return null;
    const cache = await res.json();
    if (!cache || typeof cache !== 'object') return null;

    const cacheSyncManifest: SyncManifest =
      cache.syncManifest && typeof cache.syncManifest === 'object' ? { ...cache.syncManifest } : {};
    const items: ContentItem[] = Array.isArray(cache.content) ? cache.content : [];
    if (!cacheSyncManifest.catalogIndex && items.length > 0) {
      const idx: Record<string, string> = {};
      const names: Record<string, string> = {};
      items.forEach((it: any) => {
        if (it?.id && !isContentUnlisted(it)) {
          idx[String(it.id)] = String(it.updatedAt || it.createdAt || '1');
          names[String(it.id)] = String(it.title || '');
        }
      });
      cacheSyncManifest.catalogIndex = idx;
      cacheSyncManifest.catalogNames = names;
    }
    if (!cacheSyncManifest.syncVersion) {
      cacheSyncManifest.syncVersion = cache.syncVersion || BASELINE_SYNC_VERSION;
    }

    const localList = loadSavedList() || snapshotCurrentCatalogList(null);
    // Never overwrite a newer live local snapshot with an older static server_db_cache.json file
    if (
      localList.catalogCount > 0 &&
      compareSyncVersions(cacheSyncManifest.syncVersion || BASELINE_SYNC_VERSION, localList.syncVersion) < 0
    ) {
      return null;
    }
    const plan = computeAutoSyncPlan(localList, cacheSyncManifest);
    if (plan.needsSync) {
      await ContentVault.applyLocalCacheSnapshot(cache, cacheSyncManifest);
      snapshotCurrentCatalogList(cacheSyncManifest);
    }
    return cacheSyncManifest;
  } catch {
    return null;
  }
}

export const MaxPlayAutoSync = {
  start(): void {
    if (started) return;
    started = true;

    const saved = loadSavedList();
    if (saved) {
      currentStatus = {
        ...currentStatus,
        syncVersion: saved.syncVersion,
        catalogCount: saved.catalogCount,
      };
    }

    ContentVault.subscribeManifest((manifest) => {
      const list = snapshotCurrentCatalogList(manifest);
      currentStatus = {
        ...currentStatus,
        syncVersion: list.syncVersion,
        catalogCount: list.catalogCount,
        lastSyncedAt: Date.now(),
        lastSource: 'firestore-manifest',
        lastSummary: manifest.lastSyncSummary || `Synced v${list.syncVersion} (${list.catalogCount} items)`,
      };
      emitStatus();
    });

    this.syncNow('launch').catch(() => {});

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this.syncNow('foreground').catch(() => {});
        }
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.syncNow('online').catch(() => {});
      });
    }

    if (!periodicTimer) {
      periodicTimer = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          this.syncNow('periodic').catch(() => {});
        }
      }, AUTO_SYNC_INTERVAL_MS);
    }
  },

  async syncNow(reason: 'launch' | 'foreground' | 'online' | 'periodic' | 'manual' = 'launch'): Promise<AutoSyncStatus> {
    if (inFlightPromise) return inFlightPromise;

    inFlightPromise = (async () => {
      currentStatus = { ...currentStatus, isSyncing: true, lastError: null };
      emitStatus();

      try {
        await ContentVault.initialize();
        const beforeList = loadSavedList() || snapshotCurrentCatalogList(null);
        const manifest = await ContentVault.syncWithCloudManifest({ force: reason === 'manual' });
        if (manifest) {
          const plan = computeAutoSyncPlan(beforeList, manifest);
          const afterList = snapshotCurrentCatalogList(manifest);
          currentStatus = {
            ...currentStatus,
            isSyncing: false,
            syncVersion: afterList.syncVersion,
            catalogCount: afterList.catalogCount,
            lastCheckedAt: Date.now(),
            lastSyncedAt: Date.now(),
            lastSource: 'firestore-manifest',
            lastSummary: plan.summary,
            lastError: null,
          };
          emitStatus();
          return { ...currentStatus };
        }

        // If cloud check was skipped solely because TTL cache is fresh or in-flight, keep live vault state untouched!
        const outcome = ContentVault.getLastSyncOutcome();
        if (outcome === 'cached_ttl' || outcome === 'in_flight') {
          const afterList = snapshotCurrentCatalogList(null);
          currentStatus = {
            ...currentStatus,
            isSyncing: false,
            syncVersion: afterList.syncVersion,
            catalogCount: afterList.catalogCount,
            lastCheckedAt: Date.now(),
            lastSource: 'firestore-manifest',
            lastSummary: `Cloud cache active at v${afterList.syncVersion}`,
            lastError: null,
          };
          emitStatus();
          return { ...currentStatus };
        }

        // Firestore unavailable or quota-limited -> try local dev HTTP server_db_cache.json delta ONLY on LAN/localhost
        const cacheManifest = await tryHttpLocalCacheFallback();
        const afterList = snapshotCurrentCatalogList(cacheManifest);
        currentStatus = {
          ...currentStatus,
          isSyncing: false,
          syncVersion: afterList.syncVersion,
          catalogCount: afterList.catalogCount,
          lastCheckedAt: Date.now(),
          lastSyncedAt: cacheManifest ? Date.now() : currentStatus.lastSyncedAt,
          lastSource: cacheManifest ? 'local-cache' : 'bundled',
          lastSummary: cacheManifest
            ? `Synced via local cache v${afterList.syncVersion}`
            : `Local vault active at v${afterList.syncVersion}`,
          lastError: null,
        };
        emitStatus();
        return { ...currentStatus };
      } catch (err: any) {
        currentStatus = {
          ...currentStatus,
          isSyncing: false,
          lastCheckedAt: Date.now(),
          lastError: err?.message || 'Sync error',
        };
        emitStatus();
        return { ...currentStatus };
      } finally {
        inFlightPromise = null;
      }
    })();

    return inFlightPromise;
  },

  getStatus(): AutoSyncStatus {
    return { ...currentStatus };
  },

  getLocalCatalogList(): AutoSyncCatalogList | null {
    return loadSavedList();
  },

  subscribe(cb: (status: AutoSyncStatus) => void): () => void {
    listeners.add(cb);
    cb({ ...currentStatus });
    return () => {
      listeners.delete(cb);
    };
  },
};
