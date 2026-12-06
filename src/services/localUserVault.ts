import {
  STORE_USER_DATA,
  idbDeleteKeys,
  idbGet,
  idbPutMany,
} from './contentVault';

export interface LocalWatchHistoryEntry {
  id: string;
  contentId: string;
  title: string;
  type?: string;
  posterUrl?: string;
  thumbnailUrl?: string;
  watchedSeconds: number;
  currentTime: number;
  totalDuration: number;
  percentWatched: number;
  episodeIndex?: number;
  episodeNum?: number;
  currentEpisode?: number;
  totalEpisodes?: number;
  seasonNumber?: number;
  episodeTitle?: string;
  episodeHistory?: Record<string, any>;
  watchedAt: string;
  lastWatched: string;
  [key: string]: any;
}

export interface LocalCommentActivityRef {
  contentId: string;
  commentId: string;
  replyId?: string;
  kind: 'comment' | 'reply' | 'liked_comment' | 'liked_reply';
  updatedAt: string;
}

const MAX_HISTORY_ITEMS = 200;

const myListCache = new Map<string, string[]>();
const myListListeners = new Map<string, Set<(ids: string[]) => void>>();

const historyCache = new Map<string, LocalWatchHistoryEntry[]>();
const historyListeners = new Map<string, Set<(items: LocalWatchHistoryEntry[]) => void>>();

const commentRefCache = new Map<string, LocalCommentActivityRef[]>();

function safeLocalStorageGet(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLocalStorageSet(key: string, val: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, val);
  } catch {
    // Ignore quota errors; IndexedDB holds authoritative copy
  }
}

function safeLocalStorageRemove(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

function parseJsonSafe<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function emitHistoryEvent() {
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('maxplay-local-history-updated'));
    }
  } catch {
    // Ignore in non-DOM tests
  }
}

function notifyMyList(userId: string) {
  const items = [...(myListCache.get(userId) || [])];
  const subs = myListListeners.get(userId);
  if (!subs) return;
  subs.forEach((cb) => {
    try {
      cb(items);
    } catch (e) {
      console.warn('[LocalUserVault] myList listener error:', e);
    }
  });
}

function notifyHistory(userId: string) {
  const items = [...(historyCache.get(userId) || [])];
  const subs = historyListeners.get(userId);
  if (subs) {
    subs.forEach((cb) => {
      try {
        cb(items);
      } catch (e) {
        console.warn('[LocalUserVault] watchHistory listener error:', e);
      }
    });
  }
  emitHistoryEvent();
}

function normalizeHistoryItem(contentId: string, raw: any): LocalWatchHistoryEntry {
  const watchedSeconds = Number(raw?.watchedSeconds ?? raw?.currentTime ?? 0) || 0;
  const currentTime = Number(raw?.currentTime ?? raw?.watchedSeconds ?? 0) || 0;
  const totalDuration = Number(raw?.totalDuration ?? raw?.duration ?? 0) || 0;
  const computedPercent =
    totalDuration > 0 ? Math.min(100, Math.round((currentTime / totalDuration) * 100)) : 0;
  const percentWatched =
    typeof raw?.percentWatched === 'number' && !Number.isNaN(raw.percentWatched)
      ? Math.min(100, Math.max(0, Math.round(raw.percentWatched)))
      : typeof raw?.progressPercent === 'number' && !Number.isNaN(raw.progressPercent)
      ? Math.min(100, Math.max(0, Math.round(raw.progressPercent)))
      : computedPercent;

  const epIdx =
    typeof raw?.episodeIndex === 'number' && !Number.isNaN(raw.episodeIndex)
      ? raw.episodeIndex
      : undefined;
  const epNum =
    Number(
      raw?.episodeNum ??
        raw?.episodeNumber ??
        raw?.currentEpisode ??
        (epIdx !== undefined ? epIdx + 1 : 0)
    ) || undefined;

  const watchedAt = String(raw?.watchedAt || raw?.lastWatched || new Date().toISOString());

  return {
    ...raw,
    id: contentId,
    contentId,
    title: String(raw?.title || raw?.name || 'Untitled'),
    type: raw?.type,
    posterUrl: raw?.posterUrl || raw?.thumbnailUrl || '',
    thumbnailUrl: raw?.thumbnailUrl || raw?.posterUrl || '',
    watchedSeconds,
    currentTime,
    totalDuration,
    percentWatched,
    episodeIndex: epIdx,
    episodeNum: epNum,
    currentEpisode: epNum,
    totalEpisodes: raw?.totalEpisodes ? Number(raw.totalEpisodes) : undefined,
    seasonNumber: raw?.seasonNumber ? Number(raw.seasonNumber) : undefined,
    episodeTitle: raw?.episodeTitle || undefined,
    episodeHistory:
      raw?.episodeHistory && typeof raw.episodeHistory === 'object' ? raw.episodeHistory : undefined,
    watchedAt: String(raw?.watchedAt || raw?.lastWatchedAt || raw?.lastWatched || new Date().toISOString()),
    lastWatched: String(raw?.lastWatched || raw?.lastWatchedAt || raw?.watchedAt || new Date().toISOString()),
    lastWatchedAt: String(raw?.lastWatchedAt || raw?.watchedAt || raw?.lastWatched || new Date().toISOString()),
    duration: Number(raw?.duration ?? raw?.totalDuration ?? 0) || 0,
    seasonIndex: raw?.seasonIndex !== undefined ? Number(raw.seasonIndex) : undefined,
    partIndex: raw?.partIndex !== undefined ? Number(raw.partIndex) : undefined,
    partKey: raw?.partKey || undefined,
    partProgressMap: raw?.partProgressMap || undefined,
    activeLanguage: raw?.activeLanguage || undefined,
    activeQuality: raw?.activeQuality || undefined,
  };
}

function sortHistoryDesc(items: LocalWatchHistoryEntry[]): LocalWatchHistoryEntry[] {
  return [...items]
    .sort((a, b) => {
      const ta = new Date(a.watchedAt || a.lastWatched || 0).getTime() || 0;
      const tb = new Date(b.watchedAt || b.lastWatched || 0).getTime() || 0;
      return tb - ta;
    })
    .slice(0, MAX_HISTORY_ITEMS);
}

function seedLegacyLocalStorageHistory(userId: string): LocalWatchHistoryEntry[] {
  if (!userId || typeof localStorage === 'undefined') return [];
  const prefix = `maxplay_progress_${userId}_`;
  const map = new Map<string, LocalWatchHistoryEntry>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const contentId = k.slice(prefix.length);
      if (!contentId) continue;
      const parsed = parseJsonSafe<any>(safeLocalStorageGet(k), null);
      if (!parsed || typeof parsed !== 'object') continue;
      if ((Number(parsed.currentTime || 0) <= 0) && (Number(parsed.percentWatched || 0) <= 0)) continue;
      map.set(contentId, normalizeHistoryItem(contentId, { ...parsed, contentId }));
    }
  } catch {
    // Ignore storage enumeration errors
  }
  return sortHistoryDesc(Array.from(map.values()));
}

export const LocalUserVault = {
  getMyListSnapshot(userId: string): string[] {
    if (!userId) return [];
    const cached = myListCache.get(userId);
    if (cached) return [...cached];
    const ls = parseJsonSafe<string[]>(safeLocalStorageGet(`maxplay_mylist_local_${userId}`), []);
    if (Array.isArray(ls)) {
      myListCache.set(userId, ls);
      return [...ls];
    }
    return [];
  },

  async loadMyList(userId: string): Promise<string[]> {
    if (!userId) return [];
    const key = `myList:${userId}`;
    const lsItems = parseJsonSafe<string[]>(safeLocalStorageGet(`maxplay_mylist_local_${userId}`), []);
    try {
      const rec = await idbGet<{ key: string; items?: string[] }>(STORE_USER_DATA, key);
      if (rec && Array.isArray(rec.items)) {
        const merged = Array.from(new Set([...rec.items, ...(Array.isArray(lsItems) ? lsItems : [])].filter(Boolean)));
        myListCache.set(userId, merged);
        safeLocalStorageSet(`maxplay_mylist_local_${userId}`, JSON.stringify(merged));
        if (merged.length !== rec.items.length) {
          await idbPutMany(STORE_USER_DATA, [{ key, userId, items: merged, updatedAt: new Date().toISOString() }], 'key');
        }
        return [...merged];
      }
    } catch {
      // Fallback to localStorage
    }
    const base = Array.isArray(lsItems) ? lsItems.filter(Boolean) : [];
    myListCache.set(userId, base);
    return [...base];
  },

  subscribeMyList(userId: string, callback: (itemIds: string[]) => void): () => void {
    if (!userId) {
      callback([]);
      return () => {};
    }
    let subs = myListListeners.get(userId);
    if (!subs) {
      subs = new Set();
      myListListeners.set(userId, subs);
    }
    subs.add(callback);

    const immediate = this.getMyListSnapshot(userId);
    callback(immediate);

    this.loadMyList(userId).then((loaded) => {
      if (JSON.stringify(loaded) !== JSON.stringify(immediate)) {
        notifyMyList(userId);
      }
    }).catch(() => {});

    return () => {
      subs?.delete(callback);
    };
  },

  async toggleMyListItem(userId: string, contentId: string, isCurrentlyAdded?: boolean): Promise<boolean> {
    if (!userId || !contentId) return false;
    const current = await this.loadMyList(userId);
    const exists = typeof isCurrentlyAdded === 'boolean' ? isCurrentlyAdded : current.includes(contentId);
    let next: string[];
    if (exists) {
      next = current.filter((id) => id !== contentId);
    } else {
      next = [contentId, ...current.filter((id) => id !== contentId)];
    }

    myListCache.set(userId, next);
    safeLocalStorageSet(`maxplay_mylist_local_${userId}`, JSON.stringify(next));
    notifyMyList(userId);

    try {
      await idbPutMany(
        STORE_USER_DATA,
        [{ key: `myList:${userId}`, userId, items: next, updatedAt: new Date().toISOString() }],
        'key'
      );
    } catch {
      // Non-blocking
    }
    return !exists;
  },

  getWatchHistorySnapshot(userId: string): LocalWatchHistoryEntry[] {
    if (!userId) return [];
    const cached = historyCache.get(userId);
    if (cached) return [...cached];
    const lsRaw = parseJsonSafe<LocalWatchHistoryEntry[]>(
      safeLocalStorageGet(`maxplay_watch_history_local_${userId}`),
      []
    );
    const list =
      Array.isArray(lsRaw) && lsRaw.length > 0
        ? sortHistoryDesc(lsRaw.map((it) => normalizeHistoryItem(it.contentId || it.id, it)))
        : seedLegacyLocalStorageHistory(userId);
    historyCache.set(userId, list);
    return [...list];
  },

  async loadWatchHistory(userId: string): Promise<LocalWatchHistoryEntry[]> {
    if (!userId) return [];
    const key = `watchHistory:${userId}`;
    const lsSnapshot = this.getWatchHistorySnapshot(userId);

    try {
      const rec = await idbGet<{ key: string; items?: any[] }>(STORE_USER_DATA, key);
      if (rec && Array.isArray(rec.items) && rec.items.length > 0) {
        const mergedMap = new Map<string, LocalWatchHistoryEntry>();
        for (const item of rec.items) {
          const cid = String(item?.contentId || item?.id || '');
          if (!cid) continue;
          mergedMap.set(cid, normalizeHistoryItem(cid, item));
        }
        for (const item of lsSnapshot) {
          const cid = String(item.contentId || item.id);
          const existing = mergedMap.get(cid);
          const exTs = existing ? new Date(existing.watchedAt || 0).getTime() : 0;
          const lsTs = new Date(item.watchedAt || 0).getTime();
          if (!existing || lsTs > exTs) {
            mergedMap.set(cid, normalizeHistoryItem(cid, { ...(existing || {}), ...item }));
          }
        }
        const sorted = sortHistoryDesc(Array.from(mergedMap.values()));
        historyCache.set(userId, sorted);
        safeLocalStorageSet(`maxplay_watch_history_local_${userId}`, JSON.stringify(sorted));
        return [...sorted];
      }
    } catch {
      // Fallback
    }

    if (lsSnapshot.length > 0) {
      safeLocalStorageSet(`maxplay_watch_history_local_${userId}`, JSON.stringify(lsSnapshot));
      idbPutMany(
        STORE_USER_DATA,
        [{ key, userId, items: lsSnapshot, updatedAt: new Date().toISOString() }],
        'key'
      ).catch(() => {});
    }
    return [...lsSnapshot];
  },

  subscribeWatchHistory(userId: string, callback: (items: LocalWatchHistoryEntry[]) => void): () => void {
    if (!userId) {
      callback([]);
      return () => {};
    }
    let subs = historyListeners.get(userId);
    if (!subs) {
      subs = new Set();
      historyListeners.set(userId, subs);
    }
    subs.add(callback);

    const immediate = this.getWatchHistorySnapshot(userId);
    callback(immediate);

    this.loadWatchHistory(userId).then((loaded) => {
      if (JSON.stringify(loaded) !== JSON.stringify(immediate)) {
        notifyHistory(userId);
      }
    }).catch(() => {});

    return () => {
      subs?.delete(callback);
    };
  },

  async getUserProgress(userId: string, contentId: string): Promise<any | null> {
    if (!userId || !contentId) return null;

    const progressKey = `progress:${userId}:${contentId}`;
    const seriesKey = `seriesProgress:${userId}:${contentId}`;
    const lsProgressKey = `maxplay_progress_${userId}_${contentId}`;
    const lsSeriesKey = `maxplay_series_progress_${userId}_${contentId}`;

    let idbProg: any = null;
    let idbSeries: any = null;
    try {
      [idbProg, idbSeries] = await Promise.all([
        idbGet<any>(STORE_USER_DATA, progressKey),
        idbGet<any>(STORE_USER_DATA, seriesKey),
      ]);
    } catch {
      // Fallback
    }

    const lsProg = parseJsonSafe<any>(safeLocalStorageGet(lsProgressKey), null);
    const lsSeries = parseJsonSafe<any>(safeLocalStorageGet(lsSeriesKey), null);

    const mergedEpisodeHistory = {
      ...(idbProg?.episodeHistory || {}),
      ...(lsProg?.episodeHistory || {}),
      ...(idbSeries?.episodeHistory || {}),
      ...(lsSeries?.episodeHistory || {}),
    };

    const candidates = [idbProg, lsProg, idbSeries, lsSeries].filter(
      (c) => c && typeof c === 'object'
    );
    if (candidates.length === 0) {
      // Also check legacy maxplay_watch_history array and maxplay_series_progress_{contentId}
      const legacySeries = parseJsonSafe<any>(
        safeLocalStorageGet(`maxplay_series_progress_${contentId}`),
        null
      );
      if (legacySeries && typeof legacySeries === 'object') {
        return {
          ...legacySeries,
          contentId,
          episodeHistory:
            Object.keys(mergedEpisodeHistory).length > 0
              ? mergedEpisodeHistory
              : legacySeries.episodeHistory,
        };
      }
      const historyList = this.getWatchHistorySnapshot(userId);
      const hit = historyList.find((h) => h.contentId === contentId || h.id === contentId);
      return hit || null;
    }

    candidates.sort((a, b) => {
      const epDiff = (b.episodeIndex ?? 0) - (a.episodeIndex ?? 0);
      if (epDiff !== 0) return epDiff;
      const ta = new Date(a.lastWatchedAt || a.lastWatched || a.watchedAt || 0).getTime() || 0;
      const tb = new Date(b.lastWatchedAt || b.lastWatched || b.watchedAt || 0).getTime() || 0;
      return tb - ta;
    });

    const latest = candidates[0];
    return {
      ...latest,
      contentId,
      episodeHistory:
        Object.keys(mergedEpisodeHistory).length > 0 ? mergedEpisodeHistory : latest.episodeHistory,
    };
  },

  async saveUserProgress(userId: string, contentId: string, progressData: any): Promise<any> {
    if (!userId || !contentId || !progressData) return null;

    const timestamp = new Date().toISOString();
    const progressKey = `progress:${userId}:${contentId}`;
    const seriesKey = `seriesProgress:${userId}:${contentId}`;
    const lsProgressKey = `maxplay_progress_${userId}_${contentId}`;
    const lsSeriesKey = `maxplay_series_progress_${userId}_${contentId}`;

    const existingProg = await this.getUserProgress(userId, contentId).catch(() => null);
    const prevSeries = parseJsonSafe<any>(safeLocalStorageGet(lsSeriesKey), null);

    const mergedEpisodeHistory: Record<string, any> = {
      ...(existingProg?.episodeHistory || {}),
      ...(prevSeries?.episodeHistory || {}),
      ...(progressData?.episodeHistory || {}),
    };

    const epIdx = progressData?.episodeIndex;
    const currentTime = Number(progressData?.currentTime ?? progressData?.watchedSeconds ?? 0) || 0;
    const totalDuration = Number(progressData?.totalDuration ?? progressData?.duration ?? 0) || 0;
    const percentWatched =
      typeof progressData?.percentWatched === 'number'
        ? Math.min(100, Math.max(0, Math.round(progressData.percentWatched)))
        : totalDuration > 0
        ? Math.min(100, Math.round((currentTime / totalDuration) * 100))
        : 0;

    if (typeof epIdx === 'number' && epIdx >= 0) {
      mergedEpisodeHistory[`ep_${epIdx}`] = {
        ...(mergedEpisodeHistory[`ep_${epIdx}`] || {}),
        currentTime,
        totalDuration,
        percentWatched,
        episodeIndex: epIdx,
        episodeTitle: progressData?.episodeTitle || mergedEpisodeHistory[`ep_${epIdx}`]?.episodeTitle,
        watchedAt: timestamp,
        lastWatched: timestamp,
      };
    }

    const computedEpNum =
      Number(
        progressData?.episodeNum ??
          progressData?.episodeNumber ??
          progressData?.currentEpisode ??
          (typeof epIdx === 'number' && epIdx >= 0 ? epIdx + 1 : existingProg?.episodeNum ?? 0)
      ) || undefined;

    const entry = normalizeHistoryItem(contentId, {
      ...(existingProg || {}),
      ...progressData,
      contentId,
      id: contentId,
      currentTime,
      watchedSeconds: currentTime,
      totalDuration,
      percentWatched,
      episodeNum: computedEpNum,
      currentEpisode: computedEpNum,
      episodeHistory:
        Object.keys(mergedEpisodeHistory).length > 0 ? mergedEpisodeHistory : undefined,
      watchedAt: timestamp,
      lastWatched: timestamp,
    });

    safeLocalStorageSet(lsProgressKey, JSON.stringify(entry));
    safeLocalStorageSet(lsSeriesKey, JSON.stringify(entry));
    safeLocalStorageSet(`maxplay_series_progress_${contentId}`, JSON.stringify(entry));

    const existingList = await this.loadWatchHistory(userId);
    const nextHistory = sortHistoryDesc([
      entry,
      ...existingList.filter((item) => item.contentId !== contentId && item.id !== contentId),
    ]);

    historyCache.set(userId, nextHistory);
    safeLocalStorageSet(`maxplay_watch_history_local_${userId}`, JSON.stringify(nextHistory));
    notifyHistory(userId);

    try {
      await idbPutMany(
        STORE_USER_DATA,
        [
          { ...entry, key: progressKey, userId },
          { ...entry, key: seriesKey, userId },
          {
            key: `watchHistory:${userId}`,
            userId,
            items: nextHistory,
            updatedAt: timestamp,
          },
        ],
        'key'
      );
    } catch {
      // Non-blocking
    }

    return entry;
  },

  async deleteWatchHistoryItem(userId: string, contentId: string): Promise<void> {
    if (!userId || !contentId) return;
    const current = await this.loadWatchHistory(userId);
    const next = current.filter((item) => item.contentId !== contentId && item.id !== contentId);

    historyCache.set(userId, next);
    safeLocalStorageSet(`maxplay_watch_history_local_${userId}`, JSON.stringify(next));
    safeLocalStorageRemove(`maxplay_progress_${userId}_${contentId}`);
    safeLocalStorageRemove(`maxplay_series_progress_${userId}_${contentId}`);
    safeLocalStorageRemove(`maxplay_progress_${contentId}`);
    notifyHistory(userId);

    try {
      await Promise.all([
        idbPutMany(
          STORE_USER_DATA,
          [{ key: `watchHistory:${userId}`, userId, items: next, updatedAt: new Date().toISOString() }],
          'key'
        ),
        idbDeleteKeys(STORE_USER_DATA, [
          `progress:${userId}:${contentId}`,
          `seriesProgress:${userId}:${contentId}`,
        ]),
      ]);
    } catch {
      // Non-blocking
    }
  },

  async clearWatchHistory(userId: string): Promise<void> {
    if (!userId) return;
    const existing = await this.loadWatchHistory(userId);
    const keysToDelete: string[] = [];

    for (const item of existing) {
      const cid = item.contentId || item.id;
      if (!cid) continue;
      safeLocalStorageRemove(`maxplay_progress_${userId}_${cid}`);
      safeLocalStorageRemove(`maxplay_series_progress_${userId}_${cid}`);
      safeLocalStorageRemove(`maxplay_progress_${cid}`);
      keysToDelete.push(`progress:${userId}:${cid}`, `seriesProgress:${userId}:${cid}`);
    }

    historyCache.set(userId, []);
    safeLocalStorageSet(`maxplay_watch_history_local_${userId}`, '[]');
    notifyHistory(userId);

    try {
      await idbPutMany(
        STORE_USER_DATA,
        [{ key: `watchHistory:${userId}`, userId, items: [], updatedAt: new Date().toISOString() }],
        'key'
      );
      if (keysToDelete.length > 0) {
        await idbDeleteKeys(STORE_USER_DATA, keysToDelete);
      }
    } catch {
      // Non-blocking
    }
  },

  async getCommentActivityRefs(userId: string): Promise<LocalCommentActivityRef[]> {
    if (!userId) return [];
    const cached = commentRefCache.get(userId);
    if (cached) return [...cached];

    const key = `commentRefs:${userId}`;
    const lsRefs = parseJsonSafe<LocalCommentActivityRef[]>(
      safeLocalStorageGet(`maxplay_comment_refs_${userId}`),
      []
    );

    try {
      const rec = await idbGet<{ key: string; items?: LocalCommentActivityRef[] }>(STORE_USER_DATA, key);
      if (rec && Array.isArray(rec.items)) {
        commentRefCache.set(userId, rec.items);
        safeLocalStorageSet(`maxplay_comment_refs_${userId}`, JSON.stringify(rec.items));
        return [...rec.items];
      }
    } catch {
      // Fallback
    }

    const base = Array.isArray(lsRefs) ? lsRefs : [];
    commentRefCache.set(userId, base);
    return [...base];
  },

  async recordCommentActivity(userId: string, ref: LocalCommentActivityRef): Promise<void> {
    if (!userId || !ref?.contentId || !ref?.commentId) return;
    const current = await this.getCommentActivityRefs(userId);
    const dedupeKey = (r: LocalCommentActivityRef) =>
      `${r.kind}:${r.contentId}:${r.commentId}:${r.replyId || ''}`;
    const targetKey = dedupeKey(ref);
    const next = [ref, ...current.filter((r) => dedupeKey(r) !== targetKey)].slice(0, 150);

    commentRefCache.set(userId, next);
    safeLocalStorageSet(`maxplay_comment_refs_${userId}`, JSON.stringify(next));

    try {
      await idbPutMany(
        STORE_USER_DATA,
        [{ key: `commentRefs:${userId}`, userId, items: next, updatedAt: new Date().toISOString() }],
        'key'
      );
    } catch {
      // Non-blocking
    }
  },

  async removeCommentActivityRef(
    userId: string,
    contentId: string,
    commentId: string,
    replyId?: string,
    kind?: LocalCommentActivityRef['kind']
  ): Promise<void> {
    if (!userId || !contentId || !commentId) return;
    const current = await this.getCommentActivityRefs(userId);
    const next = current.filter((r) => {
      if (r.contentId !== contentId || r.commentId !== commentId) return true;
      if (replyId && r.replyId !== replyId) return true;
      if (kind && r.kind !== kind) return true;
      return false;
    });

    commentRefCache.set(userId, next);
    safeLocalStorageSet(`maxplay_comment_refs_${userId}`, JSON.stringify(next));

    try {
      await idbPutMany(
        STORE_USER_DATA,
        [{ key: `commentRefs:${userId}`, userId, items: next, updatedAt: new Date().toISOString() }],
        'key'
      );
    } catch {
      // Non-blocking
    }
  },

  clearInMemoryCaches(): void {
    myListCache.clear();
    historyCache.clear();
    commentRefCache.clear();
  },
};
