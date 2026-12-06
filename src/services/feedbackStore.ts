import { addDoc, collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { STORE_USER_DATA, idbGet, idbPutMany } from './contentVault';
import { NativeBridgeService } from './nativeBridgeService';
import type { UserFeedback } from '../types';

const FEEDBACK_SYNC_COOLDOWN_MS = 5 * 60 * 1000;

const feedbackCache = new Map<string, UserFeedback[]>();
const lastFetchMap = new Map<string, number>();
const inFlightMap = new Map<string, Promise<UserFeedback[]>>();
const listeners = new Map<string, Set<(items: UserFeedback[]) => void>>();

function sortFeedbacksDesc(items: UserFeedback[]): UserFeedback[] {
  return [...items].sort((a, b) => {
    const ta = new Date(a.updatedAt || a.createdAt || 0).getTime() || 0;
    const tb = new Date(b.updatedAt || b.createdAt || 0).getTime() || 0;
    return tb - ta;
  });
}

function notifyFeedbackListeners(userId: string) {
  const list = [...(feedbackCache.get(userId) || [])];
  const subs = listeners.get(userId);
  if (!subs) return;
  subs.forEach((cb) => {
    try {
      cb(list);
    } catch (e) {
      console.warn('[FeedbackStore] listener error:', e);
    }
  });
}

export const FeedbackStore = {
  getSnapshot(userId: string): UserFeedback[] {
    return [...(feedbackCache.get(userId) || [])];
  },

  async loadFromVault(userId: string): Promise<UserFeedback[]> {
    if (!userId) return [];
    const existing = feedbackCache.get(userId);
    if (existing) return [...existing];

    try {
      const rec = await idbGet<{ key: string; items?: UserFeedback[]; fetchedAt?: number }>(
        STORE_USER_DATA,
        `feedbacks:${userId}`
      );
      if (rec && Array.isArray(rec.items)) {
        const sorted = sortFeedbacksDesc(rec.items);
        feedbackCache.set(userId, sorted);
        if (typeof rec.fetchedAt === 'number' && !lastFetchMap.has(userId)) {
          lastFetchMap.set(userId, rec.fetchedAt);
        }
        return [...sorted];
      }
    } catch {
      // Fallback
    }
    return [];
  },

  async refreshFeedbacks(userId: string, options?: { force?: boolean }): Promise<UserFeedback[]> {
    if (!userId) return [];
    await this.loadFromVault(userId);

    const lastFetch = lastFetchMap.get(userId) || 0;
    const now = Date.now();
    if (!options?.force && now - lastFetch < FEEDBACK_SYNC_COOLDOWN_MS && feedbackCache.has(userId)) {
      return [...(feedbackCache.get(userId) || [])];
    }

    const active = inFlightMap.get(userId);
    if (active) return active;

    const promise = (async () => {
      try {
        const q = query(
          collection(db, 'feedbacks'),
          where('userId', '==', userId),
          limit(30)
        );
        const snap = await getDocs(q);
        const items = sortFeedbacksDesc(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as any),
          })) as UserFeedback[]
        );

        const ts = Date.now();
        feedbackCache.set(userId, items);
        lastFetchMap.set(userId, ts);
        notifyFeedbackListeners(userId);

        idbPutMany(
          STORE_USER_DATA,
          [{ key: `feedbacks:${userId}`, userId, items, fetchedAt: ts }],
          'key'
        ).catch(() => {});

        return [...items];
      } catch (err) {
        console.warn('[FeedbackStore] refreshFeedbacks warning:', err);
        return [...(feedbackCache.get(userId) || [])];
      } finally {
        inFlightMap.delete(userId);
      }
    })();

    inFlightMap.set(userId, promise);
    return promise;
  },

  subscribeFeedbacks(userId: string, callback: (items: UserFeedback[]) => void): () => void {
    if (!userId) {
      callback([]);
      return () => {};
    }

    let subs = listeners.get(userId);
    if (!subs) {
      subs = new Set();
      listeners.set(userId, subs);
    }
    subs.add(callback);

    const immediate = this.getSnapshot(userId);
    callback(immediate);

    this.loadFromVault(userId).then((vaultItems) => {
      if (vaultItems.length > 0 && immediate.length === 0) {
        notifyFeedbackListeners(userId);
      }
      this.refreshFeedbacks(userId).catch(() => {});
    }).catch(() => {});

    return () => {
      subs?.delete(callback);
    };
  },

  prependSubmittedFeedback(userId: string, feedback: UserFeedback): void {
    if (!userId || !feedback) return;
    const current = feedbackCache.get(userId) || [];
    const next = sortFeedbacksDesc([
      feedback,
      ...current.filter((item) => item.id !== feedback.id),
    ]);
    const ts = Date.now();
    feedbackCache.set(userId, next);
    lastFetchMap.set(userId, ts);
    notifyFeedbackListeners(userId);

    idbPutMany(
      STORE_USER_DATA,
      [{ key: `feedbacks:${userId}`, userId, items: next, fetchedAt: ts }],
      'key'
    ).catch(() => {});
  },
};

export interface PlaybackIssueReportInput {
  title?: string;
  contentId?: string;
  server?: string;
  quality?: string;
  language?: string;
  streamUrl?: string;
  exactError: string;
  user?: {
    uid?: string;
    displayName?: string | null;
    email?: string | null;
    photoURL?: string | null;
    role?: string;
    isPremium?: boolean;
  } | null;
}

export async function submitPlaybackIssueReport(
  input: PlaybackIssueReportInput
): Promise<{ ok: boolean; savedLocally: boolean; reportId?: string }> {
  const nowIso = new Date().toISOString();
  const isNativeApk = NativeBridgeService.isRunningInKotlinApp();
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'Unknown';
  const cleanUrl = (input.streamUrl || '').slice(0, 260);
  const detailsText = [
    `[Playback Glitch Report]`,
    `Title: ${input.title || 'Unknown'}`,
    input.contentId ? `Content ID: ${input.contentId}` : null,
    `Server: ${input.server || 'server1'}`,
    `Quality: ${input.quality || 'auto'} • Language: ${input.language || 'Original'}`,
    `Platform: ${isNativeApk ? 'Android Kotlin APK' : 'Web Browser'}`,
    `Exact Error: ${input.exactError}`,
    cleanUrl ? `Stream Source: ${cleanUrl}` : null,
    `Time: ${nowIso}`,
  ]
    .filter(Boolean)
    .join('\n');

  const payload: Omit<UserFeedback, 'id'> = {
    userId: input.user?.uid || `anonymous_${Date.now()}`,
    userName: input.user?.displayName || input.user?.email?.split('@')[0] || 'Viewer',
    userEmail: input.user?.email || 'no-email@maxplay.app',
    userAvatar: input.user?.photoURL || '',
    userRole: input.user?.role || 'user',
    isVip: Boolean(input.user?.isPremium),
    category: 'playback',
    categoryLabel: '🎬 Video Playback (Auto Glitch Report)',
    customTopic: `Playback Error • ${input.server || 'server1'}`,
    details: detailsText,
    screenshots: [],
    appVersion: isNativeApk ? 'MaxPlay v2.6.0 (Android APK)' : 'MaxPlay v2.6.0 (Web)',
    deviceInfo: `${isNativeApk ? 'Android APK' : 'Web'} • ${ua.slice(0, 120)}`,
    browser: isNativeApk ? 'Android WebView' : 'Web Browser',
    os: isNativeApk ? 'Android' : 'Web',
    status: 'pending',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  try {
    const docRef = await addDoc(collection(db, 'feedbacks'), payload);
    if (input.user?.uid) {
      FeedbackStore.prependSubmittedFeedback(input.user.uid, {
        id: docRef.id,
        ...payload,
      });
    }
    return { ok: true, savedLocally: false, reportId: docRef.id };
  } catch (err) {
    console.warn('[FeedbackStore] Playback report Firestore fallback to local queue:', err);
    try {
      const key = 'maxplay_pending_playback_reports';
      const existingRaw = localStorage.getItem(key);
      const existing = existingRaw ? JSON.parse(existingRaw) : [];
      const localId = `local_rep_${Date.now()}`;
      const next = [{ id: localId, ...payload }, ...(Array.isArray(existing) ? existing : [])].slice(0, 25);
      localStorage.setItem(key, JSON.stringify(next));
      return { ok: true, savedLocally: true, reportId: localId };
    } catch {
      return { ok: false, savedLocally: false };
    }
  }
}
