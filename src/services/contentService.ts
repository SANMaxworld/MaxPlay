import { 
  collection, 
  doc, 
  getDocs, 
  getDoc, 
  setDoc, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  query, 
  where, 
  orderBy, 
  limit, 
  onSnapshot, 
  serverTimestamp,
  Timestamp, collectionGroup 
} from 'firebase/firestore';
import { db } from './firebase';
import { ContentItem, EpisodeItem, CommentItem, CommentReplyItem, SeasonData } from '../types';
import defaultCatalog from '../data/defaultCatalog.json';
import { ContentVault, bumpSyncManifest, filterPublicContent, isContentUnlisted as vaultIsContentUnlisted } from './contentVault';
import { LocalUserVault } from './localUserVault';

export const CONTENT_COLLECTION = 'content';
export const MESSAGES_COLLECTION = 'messages';
export const USERS_COLLECTION = 'users';

// Fallback sample items
export const SAMPLE_CONTENT_ITEMS: ContentItem[] = ((defaultCatalog as any)?.content || []) as ContentItem[];

// Seed Initial Firestore Content if database is empty
export const seedInitialContentIfEmpty = async () => {
  // Disabled per user request to only show real content from Firebase Firestore and prevent auto-seeding of mock items.
  console.log('Automatic seeding disabled. Using real Firestore data only.');
};

export const isContentUnlisted = (item: any): boolean => {
  if (!item || typeof item !== 'object') return false;
  if (item.isUnlisted === true) return true;
  const vis = String(item.visibility || item.status || '').trim().toLowerCase();
  return vis === 'unlisted';
};

// Fast Cache-First & Offline Engine Helpers (backed by MaxPlay Content Vault)
export const getCachedContentFast = (): ContentItem[] => {
  const vaultItems = ContentVault.getContentSnapshot();
  if (vaultItems && vaultItems.length > 0) {
    return vaultItems;
  }
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('maxplay_content_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return filterPublicContent(parsed);
        }
      }
    } catch (_) {}
  }
  return SAMPLE_CONTENT_ITEMS;
};

export const syncContentToServerCache = async (items: ContentItem[]) => {
  if (typeof window === 'undefined' || !items || items.length === 0) return;
  try {
    fetch('/api/db-cache/content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: items.slice(0, 50) })
    }).catch(() => {});
  } catch (_) {}
};

// Listen to content via MaxPlay Content Vault (IndexedDB + 1-read Delta Sync; 0 live collection onSnapshot!)
export const subscribeToContent = (callback: (items: ContentItem[]) => void) => {
  ContentVault.initialize().catch(() => {});
  return ContentVault.subscribeContent((items) => {
    callback(items && items.length > 0 ? items : SAMPLE_CONTENT_ITEMS);
  });
};

// Fetch External Partitioned Seasons (IndexedDB-cached with updatedAt invalidation -> max 1 getDoc on miss)
export const fetchExternalSeasons = async (contentId: string): Promise<SeasonData[] | null> => {
  const vaultRaw = ContentVault.getRawContentById(contentId);
  const expectedUpdatedAt = vaultRaw ? (vaultRaw as any).updatedAt : undefined;

  const cachedSeasons = await ContentVault.getCachedSeasons(contentId, expectedUpdatedAt).catch(() => null);
  if (cachedSeasons && cachedSeasons.length > 0) {
    return cachedSeasons;
  }

  try {
    const snap = await getDoc(doc(db, 'content_seasons', contentId));
    if (snap.exists() && snap.data()?.seasonsData) {
      const seasonsData = snap.data().seasonsData as SeasonData[];
      ContentVault.saveCachedSeasons(contentId, seasonsData, expectedUpdatedAt).catch(() => {});
      return seasonsData;
    }
  } catch (err) {
    console.warn('[ContentService] Error fetching external seasons:', err);
  }
  if (contentId === 'one-piece-egghead') {
    try {
      const res = await fetch('/one_piece_seasons.json');
      if (res.ok) {
        const seasonsData = (await res.json()) as SeasonData[];
        ContentVault.saveCachedSeasons(contentId, seasonsData, expectedUpdatedAt).catch(() => {});
        return seasonsData;
      }
    } catch (_) {}
  }
  // Fallback to /server_db_cache.json for offline/quota recovery
  try {
    if (typeof window !== 'undefined') {
      const res = await fetch('/server_db_cache.json');
      if (res.ok) {
        const dbData = await res.json();
        const match = (dbData.content || []).find((c: any) => c.id === contentId);
        if (match && match.seasonsData && match.seasonsData.length > 0) {
          ContentVault.saveCachedSeasons(contentId, match.seasonsData as SeasonData[], expectedUpdatedAt).catch(() => {});
          return match.seasonsData as SeasonData[];
        }
      }
    }
  } catch (_) {}
  return null;
};

// Fetch Content Detail by ID (Vault-first -> 0 Firestore reads if cached)
export const fetchContentById = async (id: string): Promise<ContentItem | null> => {
  if (id === 'animesalt-demon-slayer-infinity-castle') {
    return null;
  }

  await ContentVault.initialize().catch(() => {});

  // 1. Check ContentVault raw store first (saves 100% of Firestore reads!)
  let cachedMatch = ContentVault.getRawContentById(id) || getCachedContentFast().find((c) => c.id === id);
  if (cachedMatch) {
    if (vaultIsContentUnlisted(cachedMatch) || isContentUnlisted(cachedMatch)) return null;
    if (cachedMatch.type !== 'movie' && (!cachedMatch.seasonsData || !cachedMatch.seasonsData[0]?.episodes)) {
      try {
        const extSeasons = await fetchExternalSeasons(id);
        if (extSeasons && extSeasons.length > 0) {
          cachedMatch = {
            ...cachedMatch,
            seasonsData: extSeasons,
            episodesList: extSeasons.flatMap((s: any) => s.episodes || [])
          };
          ContentVault.upsertLocalContent(cachedMatch).catch(() => {});
        }
      } catch (_) {}
    }
    return cachedMatch;
  }

  // 2. Fallback: Fetch single doc from Firestore if not in Vault yet, then save to Vault
  try {
    const docSnap = await getDoc(doc(db, CONTENT_COLLECTION, id));
    if (docSnap.exists()) {
      const data = docSnap.data();
      if (isContentUnlisted(data)) {
        return null;
      }
      let seasonsData = data.seasonsData || null;
      if (data.hasExternalSeasons) {
        const extSeasons = await fetchExternalSeasons(id);
        if (extSeasons && extSeasons.length > 0) {
          seasonsData = extSeasons;
        }
      }
      const episodesList = (data.episodesList && data.episodesList.length > 0)
        ? data.episodesList
        : (seasonsData && seasonsData.length > 0 ? seasonsData.flatMap((s: any) => s.episodes || []) : null);

      const hydrated = {
        id: docSnap.id,
        ...data,
        seasonsData,
        episodesList
      } as ContentItem;
      ContentVault.upsertLocalContent(hydrated).catch(() => {});
      return hydrated;
    }
  } catch (err) {
    console.warn('[ContentService] Fetch content by ID warning (quota or offline):', err);
  }

  // 3. Fallback to server cache
  try {
    const res = await fetch('/server_db_cache.json');
    if (res.ok) {
      const dbData = await res.json();
      const serverMatch = (dbData.content || []).find((c: any) => c.id === id);
      if (serverMatch && !isContentUnlisted(serverMatch)) {
        return serverMatch;
      }
    }
  } catch (_) {}

  return null;
};

// Subscribe to Episodes subcollection (Resilient Dual Firestore + Offline DB Cache)
export const subscribeToEpisodes = (contentId: string, callback: (episodes: EpisodeItem[]) => void) => {
  const epRef = collection(db, `${CONTENT_COLLECTION}/${contentId}/episodes`);
  return onSnapshot(epRef, (snapshot) => {
    if (!snapshot.empty) {
      const eps: EpisodeItem[] = snapshot.docs.map(docSnap => ({
        id: docSnap.id,
        ...docSnap.data()
      } as EpisodeItem));
      callback(eps);
    } else {
      fetchContentById(contentId).then(content => {
        const eps = (content?.episodesList && content.episodesList.length > 0)
          ? content.episodesList
          : (content?.seasonsData ? content.seasonsData.flatMap((s: any) => s.episodes || []) : []);
        callback(eps as EpisodeItem[]);
      }).catch(() => callback([]));
    }
  }, async (err) => {
    console.warn('Episodes listener warning (quota or offline), falling back to cached episodes:', err?.message || err);
    try {
      const content = await fetchContentById(contentId);
      if (content) {
        const eps = (content.episodesList && content.episodesList.length > 0)
          ? content.episodesList
          : (content.seasonsData ? content.seasonsData.flatMap((s: any) => s.episodes || []) : []);
        if (eps && eps.length > 0) {
          callback(eps as EpisodeItem[]);
          return;
        }
      }
    } catch (_) {}
    callback([]);
  });
};

// Subscribe to Comments subcollection (bounded to latest 40 comments)
export const subscribeToComments = (contentId: string, callback: (comments: CommentItem[]) => void) => {
  const commentsRef = query(
    collection(db, `${CONTENT_COLLECTION}/${contentId}/comments`),
    orderBy('createdAt', 'desc'),
    limit(40)
  );
  return onSnapshot(commentsRef, (snapshot) => {
    if (!snapshot.empty) {
      const comments: CommentItem[] = snapshot.docs.map(docSnap => ({
        id: docSnap.id,
        contentId,
        ...docSnap.data()
      } as CommentItem));
      // Sort by createdAt desc
      comments.sort((a, b) => {
        const timeA = new Date(a.createdAt || 0).getTime();
        const timeB = new Date(b.createdAt || 0).getTime();
        return timeB - timeA;
      });
      callback(comments);
    } else {
      callback([]);
    }
  }, (err) => {
    console.warn('Comments listener warning:', err);
    callback([]);
  });
};

// Add Comment
export const addCommentToContent = async (contentId: string, user: { uid: string; displayName: string; photoURL?: string }, text: string) => {
  try {
    const commentsRef = collection(db, `${CONTENT_COLLECTION}/${contentId}/comments`);
    const now = new Date().toISOString();
    const docRef = await addDoc(commentsRef, {
      contentId,
      userId: user.uid,
      username: user.displayName || 'MaxPlay User',
      avatarUrl: user.photoURL || '',
      text,
      time: 'Just now',
      likes: 0,
      likedBy: [],
      replies: [],
      createdAt: now
    });
    LocalUserVault.recordCommentActivity(user.uid, {
      contentId,
      commentId: docRef.id,
      kind: 'comment',
      updatedAt: now
    }).catch(() => {});
    return docRef.id;
  } catch (err) {
    console.error('Error adding comment:', err);
    throw err;
  }
};

// Add Reply to Comment
export const addReplyToComment = async (
  contentId: string,
  commentId: string,
  user: { uid: string; displayName: string; photoURL?: string },
  text: string,
  replyToUsername?: string
) => {
  try {
    const commentRef = doc(db, `${CONTENT_COLLECTION}/${contentId}/comments`, commentId);
    const commentSnap = await getDoc(commentRef);
    const now = new Date().toISOString();
    const newReply = {
      id: `reply-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      commentId,
      userId: user.uid,
      username: user.displayName || 'MaxPlay User',
      avatarUrl: user.photoURL || '',
      replyToUsername: replyToUsername || undefined,
      text,
      time: 'Just now',
      likes: 0,
      likedBy: [],
      createdAt: now
    };

    if (commentSnap.exists()) {
      const data = commentSnap.data();
      const existingReplies = data.replies || [];
      await updateDoc(commentRef, {
        replies: [...existingReplies, newReply]
      });
      LocalUserVault.recordCommentActivity(user.uid, {
        contentId,
        commentId,
        replyId: newReply.id,
        kind: 'reply',
        updatedAt: now
      }).catch(() => {});
    }
    return newReply;
  } catch (err) {
    console.error('Error adding reply:', err);
    throw err;
  }
};

// Toggle Comment Like
export const toggleCommentLike = async (contentId: string, commentId: string, userId: string) => {
  try {
    const commentRef = doc(db, `${CONTENT_COLLECTION}/${contentId}/comments`, commentId);
    const snap = await getDoc(commentRef);
    if (snap.exists()) {
      const data = snap.data();
      const likedBy: string[] = data.likedBy || [];
      const hasLiked = likedBy.includes(userId);
      const newLikedBy = hasLiked ? likedBy.filter((id: string) => id !== userId) : [...likedBy, userId];
      const newLikes = hasLiked ? Math.max(0, (data.likes || 1) - 1) : (data.likes || 0) + 1;
      await updateDoc(commentRef, {
        likes: newLikes,
        likedBy: newLikedBy
      });
      if (hasLiked) {
        LocalUserVault.removeCommentActivityRef(userId, contentId, commentId, undefined, 'liked_comment').catch(() => {});
      } else {
        LocalUserVault.recordCommentActivity(userId, {
          contentId,
          commentId,
          kind: 'liked_comment',
          updatedAt: new Date().toISOString()
        }).catch(() => {});
      }
      return { likes: newLikes, isLiked: !hasLiked };
    }
  } catch (err) {
    console.error('Error toggling comment like:', err);
  }
  return null;
};

// Toggle Reply Like
export const toggleReplyLike = async (contentId: string, commentId: string, replyId: string, userId: string) => {
  try {
    const commentRef = doc(db, `${CONTENT_COLLECTION}/${contentId}/comments`, commentId);
    const snap = await getDoc(commentRef);
    if (snap.exists()) {
      const data = snap.data();
      let nowLiked = false;
      const replies = (data.replies || []).map((r: any) => {
        if (r.id === replyId) {
          const likedBy: string[] = r.likedBy || [];
          const hasLiked = likedBy.includes(userId);
          nowLiked = !hasLiked;
          const newLikedBy = hasLiked ? likedBy.filter((id: string) => id !== userId) : [...likedBy, userId];
          const newLikes = hasLiked ? Math.max(0, (r.likes || 1) - 1) : (r.likes || 0) + 1;
          return { ...r, likes: newLikes, likedBy: newLikedBy };
        }
        return r;
      });
      await updateDoc(commentRef, { replies });
      if (nowLiked) {
        LocalUserVault.recordCommentActivity(userId, {
          contentId,
          commentId,
          replyId,
          kind: 'liked_reply',
          updatedAt: new Date().toISOString()
        }).catch(() => {});
      } else {
        LocalUserVault.removeCommentActivityRef(userId, contentId, commentId, replyId, 'liked_reply').catch(() => {});
      }
    }
  } catch (err) {
    console.error('Error toggling reply like:', err);
  }
};

// REPORTS & MODERATION
export const REPORTS_COLLECTION = 'reports';

// Submit Comment Report
export const submitCommentReport = async (reportData: {
  commentId: string;
  replyId?: string;
  commentText: string;
  commentAuthorId: string;
  commentAuthorName: string;
  commentAuthorAvatar?: string;
  contentId: string;
  contentTitle: string;
  contentPosterUrl?: string;
  contentType?: string;
  reportedByUserId: string;
  reportedByUserName: string;
  reportedByUserEmail?: string;
  category: string;
  reasonText?: string;
  details?: string;
}) => {
  try {
    const reportsRef = collection(db, REPORTS_COLLECTION);
    
    // Remove undefined values to avoid Firestore addDoc error
    const cleanData = Object.fromEntries(
      Object.entries(reportData).filter(([_, v]) => v !== undefined)
    );

    const docRef = await addDoc(reportsRef, {
      ...cleanData,
      status: 'pending',
      createdAt: new Date().toISOString()
    });
    return docRef.id;
  } catch (err) {
    console.error('Error submitting comment report:', err);
    throw err;
  }
};

// Delete Comment (or Reply) from Content
export const removeCommentFromContent = async (contentId: string, commentId: string, replyId?: string) => {
  try {
    const commentRef = doc(db, `${CONTENT_COLLECTION}/${contentId}/comments`, commentId);
    if (replyId) {
      const snap = await getDoc(commentRef);
      if (snap.exists()) {
        const data = snap.data();
        const replies = (data.replies || []).filter((r: any) => r.id !== replyId);
        await updateDoc(commentRef, { replies });
      }
    } else {
      await deleteDoc(commentRef);
    }
  } catch (err) {
    console.error('Error deleting comment:', err);
    throw err;
  }
};

// Update Report Status
export const updateReportStatus = async (reportId: string, status: 'resolved' | 'dismissed', adminNotes?: string) => {
  try {
    const reportRef = doc(db, REPORTS_COLLECTION, reportId);
    await updateDoc(reportRef, {
      status,
      adminNotes: adminNotes || '',
      resolvedAt: new Date().toISOString()
    });
  } catch (err) {
    console.error('Error updating report status:', err);
    throw err;
  }
};

// Subscribe to User MyList (100% Local Phone Storage via LocalUserVault - 0 Firestore reads/writes)
export const subscribeToMyList = (userId: string, callback: (itemIds: string[]) => void) => {
  return LocalUserVault.subscribeMyList(userId, callback);
};

// Toggle MyList Item (100% Local Phone Storage via LocalUserVault - 0 Firestore reads/writes)
export const toggleMyListItem = async (userId: string, contentId: string, isCurrentlyAdded: boolean) => {
  await LocalUserVault.toggleMyListItem(userId, contentId, isCurrentlyAdded);
};

// Subscribe to User Watch History (100% Local Phone Storage via LocalUserVault - 0 Firestore reads/writes)
export const subscribeToWatchHistory = (userId: string, callback: (items: any[]) => void) => {
  return LocalUserVault.subscribeWatchHistory(userId, callback);
};

export const deleteWatchHistoryItem = async (userId: string, contentId: string) => {
  await LocalUserVault.deleteWatchHistoryItem(userId, contentId);
};

export const clearWatchHistory = async (userId: string) => {
  await LocalUserVault.clearWatchHistory(userId);
};

// Get User Watch Progress (100% Local Phone Storage via LocalUserVault - 0 Firestore reads)
export const getUserProgress = async (userId: string, contentId: string) => {
  return LocalUserVault.getUserProgress(userId, contentId);
};

// Save User Watch Progress (100% Local Phone Storage via LocalUserVault - 0 Firestore writes)
export const saveUserProgress = async (userId: string, contentId: string, progressData: any) => {
  return LocalUserVault.saveUserProgress(userId, contentId, progressData);
};

// Subscribe to Messages / Announcements via ContentVault (0 live onSnapshot listeners)
export const subscribeToAnnouncements = (userId: string | undefined, callback: (msgs: any[]) => void) => {
  return ContentVault.subscribeConfig<any[]>('messages', [], (msgs) => {
    const safeList = Array.isArray(msgs) ? msgs : [];
    const filteredMsgs = safeList.filter(
      (m) => !m?.targetUserId || m.targetUserId === 'all' || m.targetUserId === userId
    );
    callback(filteredMsgs);
  });
};

// HERO BANNERS (Realtime Firestore)
export const HERO_BANNERS_COLLECTION = 'heroBanners';

export const DEFAULT_HERO_BANNERS = ((defaultCatalog as any)?.heroBanners && (defaultCatalog as any).heroBanners.length > 0) ? (defaultCatalog as any).heroBanners : [
  {
    id: 'banner-one-piece',
    title: 'One Piece: Egghead Arc',
    subtitle: 'The Straw Hats arrive at the Island of the Future!',
    imageUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=1200',
    backdropUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=1200',
    contentId: 'one-piece-egghead',
    order: 1,
    category: 'Trending'
  },
  {
    id: 'banner-redflix',
    title: 'fffffff (Server 3 HD)',
    subtitle: '16 Discrete Audio Tracks • Dual Stream HLS',
    imageUrl: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=1200',
    backdropUrl: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=1200',
    contentId: 'fffffff',
    order: 2,
    category: 'Trending'
  },
  {
    id: 'banner-avatar',
    title: 'Avatar: The Way of Water',
    subtitle: 'Return to Pandora in breathtaking Ultra HD',
    imageUrl: 'https://images.unsplash.com/photo-1618331835717-801e976710b2?w=1200',
    backdropUrl: 'https://images.unsplash.com/photo-1618331835717-801e976710b2?w=1200',
    contentId: 'avatar-way-of-water',
    order: 3,
    category: 'Trending'
  },
  {
    id: 'banner-dune',
    title: 'Dune: Part Two',
    subtitle: 'Long live the fighters. The saga continues.',
    imageUrl: 'https://images.unsplash.com/photo-1546143977-96a9ce8b4d8d?w=1200',
    backdropUrl: 'https://images.unsplash.com/photo-1546143977-96a9ce8b4d8d?w=1200',
    contentId: 'dune-part-two',
    order: 4,
    category: 'Trending'
  },
  {
    id: 'banner-demon-slayer',
    title: 'Demon Slayer: Hashira Training',
    subtitle: 'To Defeat Muzan Kibutsuji • Server 1 Live',
    imageUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=1200',
    backdropUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=1200',
    contentId: 'demon-slayer-infinity-castle',
    order: 5,
    category: 'Anime'
  }
];

export const subscribeToHeroBanners = (callback: (banners: any[]) => void) => {
  return ContentVault.subscribeConfig<any[]>('heroBanners', [], (banners) => {
    const safeBanners = Array.isArray(banners) ? banners : [];
    const validBanners = safeBanners.filter(
      (b: any) =>
        b &&
        (b.title || b.imageUrl || b.backdropUrl || b.contentId) &&
        b.id !== 'animesalt-demon-slayer-infinity-castle' &&
        !b.title?.includes('Infinity Castle (AnimeSalt Engine)')
    );
    callback(validBanners);
  });
};

export const saveHeroBanner = async (banner: any) => {
  if (!banner) return;
  try {
    const bannerId = banner.id || `banner-${Date.now()}`;
    const cleanData = {
      id: bannerId,
      title: banner.title?.trim() || 'Featured Content',
      subtitle: banner.subtitle?.trim() || '',
      imageUrl: banner.imageUrl?.trim() || banner.backdropUrl?.trim() || 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=1200',
      fadeColor: banner.fadeColor?.trim() || '',
      contentId: banner.contentId || '',
      order: Number(banner.order) || 1,
      updatedAt: new Date().toISOString()
    };
    await setDoc(doc(db, HERO_BANNERS_COLLECTION, bannerId), cleanData, { merge: true });
    await bumpSyncManifest({ bumpFields: ['bannersVersion'] });
  } catch (err) {
    console.error('Save hero banner error:', err);
  }
};

export const deleteHeroBanner = async (bannerId: string) => {
  try {
    await deleteDoc(doc(db, HERO_BANNERS_COLLECTION, bannerId));
    await bumpSyncManifest({ bumpFields: ['bannersVersion'] });
  } catch (err) {
    console.error('Delete hero banner error:', err);
  }
};

// SEARCH SETTINGS ("Everyone is Searching" & "Popular Searches")
export const SETTINGS_COLLECTION = 'settings';

export const subscribeToSearchSettings = (callback: (data: { everyoneSearching: string[]; popularSearches: string[] }) => void) => {
  return ContentVault.subscribeConfig<{ everyoneSearching: string[]; popularSearches: string[] }>(
    'search',
    { everyoneSearching: [], popularSearches: [] },
    callback
  );
};

export const saveSearchSettings = async (data: { everyoneSearching: string[]; popularSearches: string[] }) => {
  try {
    await setDoc(doc(db, SETTINGS_COLLECTION, 'search'), data, { merge: true });
    await bumpSyncManifest({ bumpFields: ['searchVersion'] });
  } catch (err) {
    console.error('Save search settings error:', err);
  }
};

// USER SETTINGS
export const subscribeToUserSettings = (userId: string, callback: (settings: any) => void) => {
  const ref = doc(db, `users/${userId}/preferences`, 'config');
  return onSnapshot(ref, (snap) => {
    if (snap.exists()) {
      callback(snap.data());
    } else {
      callback({
        darkMode: true,
        autoPlayNext: true,
        wifiOnlyDownloads: false,
        notificationsEnabled: true,
        subtitleLanguage: 'Hindi / English',
        videoQuality: 'Auto (1080p)',
        hardwareAcceleration: true
      });
    }
  }, (err) => console.warn('User settings listener error:', err));
};

export const saveUserSettings = async (userId: string, settings: any) => {
  try {
    const ref = doc(db, `users/${userId}/preferences`, 'config');
    await setDoc(ref, settings, { merge: true });
  } catch (err) {
    console.error('Save user settings error:', err);
  }
};

// SAVE CONTENT WITH EPISODES (Admin API)
export const saveContentWithEpisodes = async (contentItem: ContentItem, episodeList: EpisodeItem[]) => {
  try {
    const contentId = contentItem.id || `content-${Date.now()}`;
    const docData = {
      ...contentItem,
      id: contentId,
      updatedAt: new Date().toISOString()
    };

    await setDoc(doc(db, CONTENT_COLLECTION, contentId), docData, { merge: true });

    // Save episodes subcollection
    if (episodeList && episodeList.length > 0) {
      for (const ep of episodeList) {
        const epId = ep.id || `ep-${ep.episodeNumber || 1}`;
        await setDoc(doc(db, `${CONTENT_COLLECTION}/${contentId}/episodes`, epId), {
          ...ep,
          id: epId
        }, { merge: true });
      }
    }
    await ContentVault.upsertLocalContent(docData as ContentItem).catch(() => {});
    await bumpSyncManifest({ bumpContent: { id: contentId, op: 'upsert', stamp: docData.updatedAt } });
    return contentId;
  } catch (err) {
    console.error('Save content with episodes error:', err);
    throw err;
  }
};

// DELETE CONTENT ITEM
export const deleteContentItem = async (contentId: string) => {
  try {
    await deleteDoc(doc(db, CONTENT_COLLECTION, contentId));
    await ContentVault.removeLocalContent(contentId).catch(() => {});
    await bumpSyncManifest({ bumpContent: { id: contentId, op: 'delete' } });
  } catch (err) {
    console.error('Delete content item error:', err);
    throw err;
  }
};


// DELETE COMMENT FROM CONTENT
export const deleteCommentFromContent = async (contentId: string, commentId: string, userId?: string) => {
  try {
    const commentRef = doc(db, `${CONTENT_COLLECTION}/${contentId}/comments`, commentId);
    if (!userId) {
      await deleteDoc(commentRef);
      return true;
    }
    const snap = await getDoc(commentRef);
    if (snap.exists()) {
      const data = snap.data();
      // Allow delete if userId matches or demo session
      if (data.userId === userId || !data.userId || data.userId.startsWith('user-') || userId.startsWith('user-')) {
        await deleteDoc(commentRef);
        LocalUserVault.removeCommentActivityRef(userId, contentId, commentId).catch(() => {});
        return true;
      }
    }
    return false;
  } catch (err) {
    console.error('Error deleting comment from content:', err);
    throw err;
  }
};

// DELETE REPLY FROM COMMENT
export const deleteReplyFromComment = async (contentId: string, commentId: string, replyId: string, userId: string) => {
  try {
    const commentRef = doc(db, `${CONTENT_COLLECTION}/${contentId}/comments`, commentId);
    const snap = await getDoc(commentRef);
    if (snap.exists()) {
      const data = snap.data();
      const replies = data.replies || [];
      const updatedReplies = replies.filter((r: any) => {
        if (r.id === replyId) {
          // If this is the reply to delete, ensure authorization
          return !(r.userId === userId || !r.userId || r.userId.startsWith('user-') || userId.startsWith('user-'));
        }
        return true;
      });
      await updateDoc(commentRef, { replies: updatedReplies });
      LocalUserVault.removeCommentActivityRef(userId, contentId, commentId, replyId, 'reply').catch(() => {});
      return true;
    }
    return false;
  } catch (err) {
    console.error('Error deleting reply from comment:', err);
    throw err;
  }
};

// GET USER ALL COMMENTS, REPLIES & LIKES ACTIVITY
export interface UserCommentsFullActivity {
  myComments: {
    comment: CommentItem;
    content?: ContentItem;
  }[];
  myReplies: {
    reply: CommentReplyItem;
    parentCommentId: string;
    parentUsername: string;
    parentText: string;
    content?: ContentItem;
  }[];
  myLikes: {
    item: {
      id: string;
      text: string;
      username: string;
      avatarUrl?: string;
      likes: number;
      time: string;
      createdAt?: string;
      replyToUsername?: string;
    };
    type: 'comment' | 'reply';
    contentId: string;
    commentId: string;
    replyId?: string;
    content?: ContentItem;
  }[];
}

export const getUserAllCommentsAndActivity = async (
  userId: string,
  allContents: ContentItem[] = []
): Promise<UserCommentsFullActivity> => {
  const result: UserCommentsFullActivity = {
    myComments: [],
    myReplies: [],
    myLikes: [],
  };

  const contentMap = new Map<string, ContentItem>();
  allContents.forEach((c) => {
    contentMap.set(c.id, c);
  });
  SAMPLE_CONTENT_ITEMS.forEach((c) => {
    if (!contentMap.has(c.id)) contentMap.set(c.id, c);
  });

  try {
    // Bounded user-scoped query (eliminates unfiltered collectionGroup full-database scan!)
    const seenDocKeys = new Set<string>();
    const docSnaps: { id: string; contentId: string; data: CommentItem }[] = [];

    try {
      const myCommentsQuery = query(
        collectionGroup(db, 'comments'),
        where('userId', '==', userId),
        limit(50)
      );
      const mySnap = await getDocs(myCommentsQuery);
      mySnap.docs.forEach((docSnap) => {
        const data = docSnap.data() as CommentItem;
        const contentId = data.contentId || docSnap.ref.parent.parent?.id || '';
        const key = `${contentId}::${docSnap.id}`;
        if (!seenDocKeys.has(key)) {
          seenDocKeys.add(key);
          docSnaps.push({ id: docSnap.id, contentId, data });
        }
      });
    } catch (qErr) {
      console.warn('[ContentService] Filtered user comments query warning:', qErr);
    }

    // Also inspect LocalUserVault comment activity refs (replies & likes tracked locally on phone)
    try {
      const localRefs = await LocalUserVault.getCommentActivityRefs(userId);
      const uniqueTargets = new Map<string, { contentId: string; commentId: string }>();
      for (const r of localRefs) {
        if (!r.contentId || !r.commentId) continue;
        const key = `${r.contentId}::${r.commentId}`;
        if (!seenDocKeys.has(key) && !uniqueTargets.has(key)) {
          uniqueTargets.set(key, { contentId: r.contentId, commentId: r.commentId });
        }
        if (uniqueTargets.size >= 25) break;
      }

      if (uniqueTargets.size > 0) {
        const fetched = await Promise.allSettled(
          Array.from(uniqueTargets.values()).map((t) =>
            getDoc(doc(db, `${CONTENT_COLLECTION}/${t.contentId}/comments`, t.commentId))
          )
        );
        fetched.forEach((res) => {
          if (res.status === 'fulfilled' && res.value.exists()) {
            const snap = res.value;
            const data = snap.data() as CommentItem;
            const contentId = data.contentId || snap.ref.parent.parent?.id || '';
            const key = `${contentId}::${snap.id}`;
            if (!seenDocKeys.has(key)) {
              seenDocKeys.add(key);
              docSnaps.push({ id: snap.id, contentId, data });
            }
          }
        });
      }
    } catch (refErr) {
      console.warn('[ContentService] Local comment activity fetch warning:', refErr);
    }

    docSnaps.forEach(({ id: commentId, contentId, data }) => {
      const content = contentMap.get(contentId);

      const commentObj: CommentItem = {
        ...data,
        id: commentId,
        contentId,
      };

      // 1. My Comments
      if (data.userId === userId) {
        result.myComments.push({
          comment: commentObj,
          content,
        });
      }

      // 2. My Replies
      if (data.replies && Array.isArray(data.replies)) {
        data.replies.forEach((reply: CommentReplyItem) => {
          if (reply.userId === userId) {
            result.myReplies.push({
              reply: {
                ...reply,
                contentId,
                commentId,
              },
              parentCommentId: commentId,
              parentUsername: data.username,
              parentText: data.text,
              content,
            });
          }
        });
      }

      // 3. My Likes (Comments I liked)
      const likedBy = data.likedBy || [];
      if (likedBy.includes(userId)) {
        result.myLikes.push({
          item: {
            id: commentId,
            text: data.text,
            username: data.username,
            avatarUrl: data.avatarUrl,
            likes: data.likes || 0,
            time: data.time || 'Recently',
            createdAt: data.createdAt,
          },
          type: 'comment',
          contentId,
          commentId,
          content,
        });
      }

      // My Likes (Replies I liked)
      if (data.replies && Array.isArray(data.replies)) {
        data.replies.forEach((reply: CommentReplyItem) => {
          const rLikedBy = reply.likedBy || [];
          if (rLikedBy.includes(userId)) {
            result.myLikes.push({
              item: {
                id: reply.id,
                text: reply.text,
                username: reply.username,
                avatarUrl: reply.avatarUrl,
                likes: reply.likes || 0,
                time: reply.time || 'Recently',
                createdAt: reply.createdAt,
                replyToUsername: reply.replyToUsername,
              },
              type: 'reply',
              contentId,
              commentId,
              replyId: reply.id,
              content,
            });
          }
        });
      }
    });
  } catch (err) {
    console.warn('Bounded comments activity warning:', err);
  }

  // Sort all sections by date descending
  result.myComments.sort((a, b) => {
    const tA = new Date(a.comment.createdAt || 0).getTime();
    const tB = new Date(b.comment.createdAt || 0).getTime();
    return tB - tA;
  });

  result.myReplies.sort((a, b) => {
    const tA = new Date(a.reply.createdAt || 0).getTime();
    const tB = new Date(b.reply.createdAt || 0).getTime();
    return tB - tA;
  });

  result.myLikes.sort((a, b) => {
    const tA = new Date(a.item.createdAt || 0).getTime();
    const tB = new Date(b.item.createdAt || 0).getTime();
    return tB - tA;
  });

  return result;
};

// Get User Comments (Simple bounded list)
export const getUserComments = async (userId: string) => {
  try {
    const commentsQuery = query(collectionGroup(db, 'comments'), where('userId', '==', userId), limit(50));
    const snapshot = await getDocs(commentsQuery);
    const docs = snapshot.docs.map(doc => ({
      id: doc.id,
      contentId: doc.ref.parent.parent?.id,
      ...doc.data()
    }));
    return docs.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (err) {
    console.error('Error fetching user comments:', err);
    return [];
  }
};


export const DEFAULT_CATEGORIES = ((defaultCatalog as any)?.categories && (defaultCatalog as any).categories.length > 0) ? (defaultCatalog as any).categories : [
  { id: 'cat-all', name: 'All', image: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=300', order: 1 },
  { id: 'cat-anime', name: 'Anime', image: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=300', order: 2 },
  { id: 'cat-movies', name: 'Movies', image: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=300', order: 3 },
  { id: 'cat-series', name: 'Web Series', image: 'https://images.unsplash.com/photo-1574375927938-d5a98e8ffe85?w=300', order: 4 },
  { id: 'cat-action', name: 'Action', image: 'https://images.unsplash.com/photo-1546143977-96a9ce8b4d8d?w=300', order: 5 },
  { id: 'cat-hindi', name: 'Hindi Dubbed', image: 'https://images.unsplash.com/photo-1580477651163-f222687c4767?w=300', order: 6 }
];

export const subscribeToCategories = (callback: (data: any[]) => void) => {
  return ContentVault.subscribeConfig<any[]>('categories', DEFAULT_CATEGORIES, (list) => {
    const safeList = Array.isArray(list) && list.length > 0 ? [...list] : [...DEFAULT_CATEGORIES];
    safeList.sort((a: any, b: any) => (a.order || 0) - (b.order || 0));
    callback(safeList);
  });
};

export const DEFAULT_SCREENS_ROWS = ((defaultCatalog as any)?.screens_rows && Object.keys((defaultCatalog as any).screens_rows).length > 0) ? (defaultCatalog as any).screens_rows : {
  __tabsList: ['Trending', 'Anime', 'TV', 'Cinema', 'Short TV'],
  Trending: [
    { id: 'trending-cw', title: 'Continue Watching', order: 1, style: 'continue_watching', icon: 'PlayCircle', mode: 'tag', tagFilter: 'Trending', contentIds: [] },
    { id: 'row-trending', title: '🔥 Trending Now', order: 2, style: 'default', mode: 'manual', contentIds: ['one-piece-egghead', 'fffffff', 'avatar-way-of-water', 'dune-part-two', 'demon-slayer-infinity-castle'] },
    { id: 'row-cinema', title: '🎬 MaxPlay Blockbusters', order: 3, style: 'default', mode: 'manual', contentIds: ['fffffff', 'avatar-way-of-water', 'dune-part-two', 'chainsaw-man-reze'] },
    { id: 'row-foryou', title: '✨ Recommended For You', order: 4, style: 'default', mode: 'manual', contentIds: ['stranger-things-s5', 'breaking-bad-remastered', 'solo-leveling-arise'] }
  ],
  Anime: [
    { id: 'anime-cw', title: 'Continue Watching', order: 1, style: 'continue_watching', icon: 'PlayCircle', mode: 'tag', tagFilter: 'Anime', contentIds: [] },
    { id: 'row-anime', title: '⛩️ Anime Simulcasts & Hub', order: 2, style: 'default', mode: 'manual', contentIds: ['one-piece-egghead', 'demon-slayer-infinity-castle', 'solo-leveling-arise', 'naruto-shippuden-classic', 'jujutsu-kaisen-s3'] }
  ],
  TV: [
    { id: 'tv-cw', title: 'Continue Watching', order: 1, style: 'continue_watching', icon: 'PlayCircle', mode: 'tag', tagFilter: 'TV', contentIds: [] },
    { id: 'tv-popular', title: 'Popular Series', order: 2, style: 'default', mode: 'manual', contentIds: ['stranger-things-s5', 'breaking-bad-remastered'] }
  ],
  Cinema: [
    { id: 'cinema-blockbusters', title: 'Hollywood & World Cinema', order: 1, style: 'default', mode: 'manual', contentIds: ['fffffff', 'avatar-way-of-water', 'dune-part-two', 'chainsaw-man-reze'] }
  ]
};

export const subscribeToHomeRows = (callback: (data: any) => void) => {
  return ContentVault.subscribeConfig<any>('screens_rows', DEFAULT_SCREENS_ROWS, (rows) => {
    callback(rows && typeof rows === 'object' && Object.keys(rows).length > 0 ? rows : DEFAULT_SCREENS_ROWS);
  });
};

export const DEFAULT_SCREENS_CATEGORIES = ((defaultCatalog as any)?.screens_categories && Object.keys((defaultCatalog as any).screens_categories).length > 0) ? (defaultCatalog as any).screens_categories : {
  Trending: ['All', 'Action', 'Sci-Fi', 'Anime', 'Hindi Dubbed'],
  Anime: ['All', 'Action', 'Shounen', 'Demons', 'Ninja', 'Supernatural'],
  TV: ['All', 'Drama', 'Sci-Fi', 'Crime', 'Thriller'],
  Cinema: ['All', 'Action', 'Sci-Fi', 'Drama']
};

export const subscribeToScreensCategories = (callback: (data: any) => void) => {
  return ContentVault.subscribeConfig<any>('screens_categories', DEFAULT_SCREENS_CATEGORIES, (cats) => {
    callback(cats && typeof cats === 'object' && Object.keys(cats).length > 0 ? cats : DEFAULT_SCREENS_CATEGORIES);
  });
};
