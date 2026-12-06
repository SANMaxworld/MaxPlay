import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Minimal localStorage polyfill for Node test environment
const memoryStorage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (memoryStorage.has(k) ? memoryStorage.get(k)! : null),
  setItem: (k: string, v: string) => {
    memoryStorage.set(k, String(v));
  },
  removeItem: (k: string) => {
    memoryStorage.delete(k);
  },
  clear: () => {
    memoryStorage.clear();
  },
  key: (idx: number) => Array.from(memoryStorage.keys())[idx] ?? null,
  get length() {
    return memoryStorage.size;
  },
};

import { LocalUserVault } from './localUserVault.ts';
import {
  ContentVault,
  SYNC_SCHEMA_VERSION,
  computeCatalogIndexDiff,
  filterPublicContent,
  isContentUnlisted,
  isValidContentRecord,
  migrateVaultSyncState,
  normalizeContentItem,
  shouldSyncVaultConfigKey,
} from './contentVault.ts';
import {
  bumpSyncVersion,
  compareSyncVersions,
  computeAutoSyncPlan,
  isLocalHttpCacheFallbackAllowed,
} from './maxPlayAutoSync.ts';

describe('MaxPlay Vault & LocalUserVault', () => {
  beforeEach(() => {
    memoryStorage.clear();
    LocalUserVault.clearInMemoryCaches();
  });

  it('LocalUserVault toggles My List items 100% locally and notifies subscribers', async () => {
    const uid = 'test-user-1';
    const seen: string[][] = [];
    const unsub = LocalUserVault.subscribeMyList(uid, (ids) => seen.push(ids));

    assert.deepEqual(LocalUserVault.getMyListSnapshot(uid), []);

    const added = await LocalUserVault.toggleMyListItem(uid, 'solo-leveling-arise', false);
    assert.equal(added, true);
    assert.deepEqual(LocalUserVault.getMyListSnapshot(uid), ['solo-leveling-arise']);

    await LocalUserVault.toggleMyListItem(uid, 'one-piece-egghead', false);
    assert.deepEqual(LocalUserVault.getMyListSnapshot(uid), [
      'one-piece-egghead',
      'solo-leveling-arise',
    ]);

    const removed = await LocalUserVault.toggleMyListItem(uid, 'solo-leveling-arise', true);
    assert.equal(removed, false);
    assert.deepEqual(LocalUserVault.getMyListSnapshot(uid), ['one-piece-egghead']);

    assert.ok(seen.length >= 4);
    unsub();
  });

  it('LocalUserVault saves progress, merges series episode history, sorts history descending, and supports delete/clear', async () => {
    const uid = 'test-user-2';

    await LocalUserVault.saveUserProgress(uid, 'series-a', {
      title: 'Series A',
      type: 'anime',
      currentTime: 300,
      totalDuration: 1200,
      episodeIndex: 0,
      totalEpisodes: 12,
    });

    await new Promise((r) => setTimeout(r, 10));

    await LocalUserVault.saveUserProgress(uid, 'series-a', {
      title: 'Series A',
      type: 'anime',
      currentTime: 600,
      totalDuration: 1200,
      episodeIndex: 1,
      totalEpisodes: 12,
    });

    await new Promise((r) => setTimeout(r, 10));

    await LocalUserVault.saveUserProgress(uid, 'movie-b', {
      title: 'Movie B',
      type: 'movie',
      currentTime: 1800,
      totalDuration: 3600,
    });

    const progSeries = await LocalUserVault.getUserProgress(uid, 'series-a');
    assert.ok(progSeries);
    assert.equal(progSeries.episodeIndex, 1);
    assert.equal(progSeries.percentWatched, 50);
    assert.ok(progSeries.episodeHistory?.ep_0);
    assert.ok(progSeries.episodeHistory?.ep_1);
    assert.equal(progSeries.episodeHistory.ep_0.percentWatched, 25);

    const history = await LocalUserVault.loadWatchHistory(uid);
    assert.equal(history.length, 2);
    assert.equal(history[0].contentId, 'movie-b');
    assert.equal(history[1].contentId, 'series-a');
    assert.equal(history[1].episodeNum, 2);

    await LocalUserVault.deleteWatchHistoryItem(uid, 'movie-b');
    const afterDelete = await LocalUserVault.loadWatchHistory(uid);
    assert.equal(afterDelete.length, 1);
    assert.equal(afterDelete[0].contentId, 'series-a');

    await LocalUserVault.clearWatchHistory(uid);
    assert.equal((await LocalUserVault.loadWatchHistory(uid)).length, 0);
  });

  it('LocalUserVault tracks and removes comment/reply/like activity refs locally', async () => {
    const uid = 'test-user-3';
    await LocalUserVault.recordCommentActivity(uid, {
      contentId: 'c1',
      commentId: 'cm1',
      kind: 'comment',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    await LocalUserVault.recordCommentActivity(uid, {
      contentId: 'c2',
      commentId: 'cm2',
      replyId: 'rp1',
      kind: 'reply',
      updatedAt: '2026-12-01T10:05:00.000Z',
    });

    const refs = await LocalUserVault.getCommentActivityRefs(uid);
    assert.equal(refs.length, 2);

    await LocalUserVault.removeCommentActivityRef(uid, 'c2', 'cm2', 'rp1', 'reply');
    const after = await LocalUserVault.getCommentActivityRefs(uid);
    assert.equal(after.length, 1);
    assert.equal(after[0].commentId, 'cm1');
  });

  it('ContentVault filters unlisted cards, upserts/removes locally, and invalidates cached seasons on updatedAt change', async () => {
    assert.equal(isContentUnlisted({ isUnlisted: true }), true);
    assert.equal(isContentUnlisted({ visibility: 'unlisted' }), true);
    assert.equal(isContentUnlisted({ visibility: 'public' }), false);

    const raw = [
      normalizeContentItem({ id: 'card-1', title: 'Public Card', type: 'movie' }),
      normalizeContentItem({ id: 'card-hidden', title: 'Secret Card', isUnlisted: true }),
    ];
    const filtered = filterPublicContent(raw);
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, 'card-1');

    await ContentVault.upsertLocalContent({
      id: 'delta-test-card',
      title: 'Delta Card',
      type: 'anime',
      description: 'Test',
      posterUrl: '',
      backdropUrl: '',
      rating: 9,
      year: 2026,
      country: 'JP',
      genres: ['Action'],
    });
    assert.ok(ContentVault.getRawContentById('delta-test-card'));

    await ContentVault.saveCachedSeasons(
      'delta-test-card',
      [{ seasonNumber: 1, seasonTitle: 'S1', episodes: [] }],
      '2026-12-01T00:00:00.000Z'
    );
    const hitSame = await ContentVault.getCachedSeasons(
      'delta-test-card',
      '2026-12-01T00:00:00.000Z'
    );
    assert.ok(Array.isArray(hitSame) && hitSame.length === 1);

    const staleMiss = await ContentVault.getCachedSeasons(
      'delta-test-card',
      '2026-12-02T00:00:00.000Z'
    );
    assert.equal(staleMiss, null);

    await ContentVault.removeLocalContent('delta-test-card');
    assert.equal(ContentVault.getRawContentById('delta-test-card'), null);
  });

  it('ContentVault schema v1->v2 migration resets stale v1 sync flags and forces initial cloud sync even when sync_manifest lacks config versions', async () => {
    const legacyV1Meta = {
      key: 'sync_state',
      hasSeededBaseline: true,
      lastManifestCheckAt: 1700000000000,
      versions: {
        content: 2,
        heroBanners: 0,
      },
    };

    const { state: migratedState, migrated } = migrateVaultSyncState(legacyV1Meta);
    assert.equal(migrated, true);
    assert.equal(migratedState.schemaVersion, SYNC_SCHEMA_VERSION);
    assert.equal(migratedState.hasInitialContentSync, false);
    assert.equal(migratedState.hasInitialConfigsSync, false);
    assert.equal(migratedState.versions.content, 0);

    // Even if sync_manifest only has { contentVersion: 2 } and NO bannersVersion/rowsVersion fields,
    // first-launch config sync must still trigger when syncedConfigKeys[key] is missing!
    assert.equal(
      shouldSyncVaultConfigKey(migratedState, 'heroBanners', undefined, false, true),
      true
    );
    assert.equal(
      shouldSyncVaultConfigKey(migratedState, 'screens_rows', undefined, false, true),
      true
    );

    // Once heroBanners has actually been synced cleanly, it skips re-fetching unless remoteVer bumps
    const syncedState = {
      ...migratedState,
      syncedConfigKeys: { heroBanners: true },
      versions: { ...migratedState.versions, heroBanners: 3 },
    };
    assert.equal(shouldSyncVaultConfigKey(syncedState, 'heroBanners', undefined, false, true), false);
    assert.equal(shouldSyncVaultConfigKey(syncedState, 'heroBanners', 3, false, true), false);
    assert.equal(shouldSyncVaultConfigKey(syncedState, 'heroBanners', 4, false, true), true);

    // Confirm user_data in LocalUserVault remains completely intact across v1->v2 ContentVault upgrade
    await LocalUserVault.toggleMyListItem('persist-user', 'keep-this-card', false);
    assert.deepEqual(LocalUserVault.getMyListSnapshot('persist-user'), ['keep-this-card']);
  });

  it('computeCatalogIndexDiff detects added, edited, unchanged, and deleted IDs for zero-scan launch sync', () => {
    const localMap = new Map<string, any>([
      ['unchanged-1', { id: 'unchanged-1', updatedAt: '2026-12-01T10:00:00.000Z' }],
      ['edited-2', { id: 'edited-2', updatedAt: '2026-12-01T10:00:00.000Z' }],
      ['deleted-3', { id: 'deleted-3', updatedAt: '2026-12-01T10:00:00.000Z' }],
    ]);
    const remoteIndex = {
      'unchanged-1': '2026-12-01T10:00:00.000Z',
      'edited-2': '2026-12-04T12:00:00.000Z',
      'added-4': '2026-12-04T12:05:00.000Z',
    };
    const diff = computeCatalogIndexDiff(localMap, remoteIndex);
    assert.deepEqual(diff.addedIds, ['added-4']);
    assert.deepEqual(diff.updatedIds, ['edited-2']);
    assert.deepEqual(diff.deletedIds, ['deleted-3']);
  });

  it('MaxPlay Auto Sync compares and bumps dotted versions 2.6.0 -> 2.6.0.1 -> 2.6.0.2', () => {
    assert.equal(bumpSyncVersion('2.6.0'), '2.6.0.1');
    assert.equal(bumpSyncVersion('2.6.0.1'), '2.6.0.2');
    assert.ok(compareSyncVersions('2.6.0.1', '2.6.0') > 0);
    assert.ok(compareSyncVersions('2.6.0.10', '2.6.0.2') > 0);
    assert.equal(compareSyncVersions('2.6.0', '2.6.0'), 0);
  });

  it('MaxPlay Auto Sync detects content add/rename/edit/delete + hot screens & hero banners without full download', () => {
    const localSnapshot = {
      syncVersion: '2.6.0',
      updatedAt: '2026-12-01T10:00:00.000Z',
      catalogCount: 3,
      catalogIndex: {
        'card-keep': 't1',
        'card-rename': 't1',
        'card-remove': 't1',
      },
      catalogNames: {
        'card-keep': 'Same Title',
        'card-rename': 'Old Title',
        'card-remove': 'Removed Card',
      },
      configVersions: {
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
        feedbackReplyVersion: 1,
      },
    };

    const remoteManifest = {
      syncVersion: '2.6.0.1',
      bannersVersion: 2,
      rowsVersion: 2,
      catalogIndex: {
        'card-keep': 't1',
        'card-rename': 't1',
        'card-added': 't2',
      },
      catalogNames: {
        'card-keep': 'Same Title',
        'card-rename': 'Updated Title',
        'card-added': 'New Trial Movie',
      },
      deletedContentIds: {
        'card-remove': '2026-12-05T10:00:00.000Z',
      },
    };

    const plan = computeAutoSyncPlan(localSnapshot, remoteManifest);
    assert.equal(plan.needsSync, true);
    assert.equal(plan.versionChanged, true);
    assert.deepEqual(plan.addedIds, ['card-added']);
    assert.deepEqual(plan.updatedIds, ['card-rename']);
    assert.deepEqual(plan.nameChangedIds, ['card-rename']);
    assert.deepEqual(plan.deletedIds, ['card-remove']);
    assert.ok(plan.changedAreas.includes('content'));
    assert.ok(plan.changedAreas.includes('heroBanners'));
    assert.ok(plan.changedAreas.includes('hot_screens'));
  });

  it('Hardening: normalizeContentItem strips deleteField sentinels and filterPublicContent drops malformed docs', () => {
    const corrupt = normalizeContentItem('test-probe-write', {
      time: 123456,
      test: true,
      redflixUrl: { _methodName: 'deleteField' },
    });
    assert.equal((corrupt as any).redflixUrl, undefined);
    assert.equal(isValidContentRecord(corrupt), false);
    assert.deepEqual(filterPublicContent([corrupt]), []);

    const valid = normalizeContentItem('valid-1', {
      title: 'Valid Title',
      redflixUrl: { _methodName: 'deleteField' },
      genres: null,
    });
    assert.equal(isValidContentRecord(valid), true);
    assert.equal((valid as any).redflixUrl, undefined);
    assert.deepEqual(valid.genres, ['Action']);
    assert.equal(filterPublicContent([corrupt, valid]).length, 1);
  });

  it('Hardening: Auto Sync local HTTP fallback rejects Android appassets origin and permits localhost/LAN only', () => {
    assert.equal(isLocalHttpCacheFallbackAllowed('appassets.androidplatform.net', 'https:'), false);
    assert.equal(isLocalHttpCacheFallbackAllowed('maxplay.web.app', 'https:'), false);
    assert.equal(isLocalHttpCacheFallbackAllowed('localhost', 'file:'), false);
    assert.equal(isLocalHttpCacheFallbackAllowed('localhost', 'http:'), true);
    assert.equal(isLocalHttpCacheFallbackAllowed('127.0.0.1', 'http:'), true);
    assert.equal(isLocalHttpCacheFallbackAllowed('192.168.1.50', 'http:'), true);
  });
});
