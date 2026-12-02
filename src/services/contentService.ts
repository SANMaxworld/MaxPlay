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

// Fast Cache-First & Offline Engine Helpers
let memoryContentCache: ContentItem[] | null = null;

export const getCachedContentFast = (): ContentItem[] => {
  if (memoryContentCache && memoryContentCache.length > 0) {
    return memoryContentCache;
  }
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('maxplay_content_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          memoryContentCache = parsed;
          return parsed;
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

// Listen to all content in real-time
export const subscribeToContent = (callback: (items: ContentItem[]) => void) => {
  let hasEmitted = false;

  // 1. Immediately supply cached items synchronously so UI renders in <5ms without blank delay or quota wait
  const localItems = getCachedContentFast();
  if (localItems && localItems.length > 0) {
    const publicLocal = localItems.filter(
      (c) => !isContentUnlisted(c) && c.id !== 'animesalt-demon-slayer-infinity-castle' && !c.title?.includes('Infinity Castle (AnimeSalt Engine)')
    );
    if (publicLocal.length > 0) {
      callback(publicLocal);
      hasEmitted = true;
    }
  }

  // 2. Fetch server cache in background for any updates or full episode data
  if (typeof window !== 'undefined') {
    fetch('/server_db_cache.json')
      .then((res) => res.json())
      .then((dbData) => {
        if (dbData && Array.isArray(dbData.content) && dbData.content.length > 0) {
          const publicServer = dbData.content.filter(
            (c: any) => !isContentUnlisted(c) && c.id !== 'animesalt-demon-slayer-infinity-castle' && !c.title?.includes('Infinity Castle (AnimeSalt Engine)')
          );
          if (publicServer.length > 0) {
            memoryContentCache = publicServer;
            try {
              localStorage.setItem('maxplay_content_cache', JSON.stringify(publicServer));
            } catch (_) {}
            callback(publicServer);
          }
        }
      })
      .catch(() => {});
  }

  const q = query(collection(db, CONTENT_COLLECTION));
  return onSnapshot(q, (snapshot) => {
    if (snapshot.empty) {
      const fallbackList = getCachedContentFast().filter(
        (c) => !isContentUnlisted(c) && c.id !== 'animesalt-demon-slayer-infinity-castle' && !c.title?.includes('Infinity Castle (AnimeSalt Engine)')
      );
      callback(fallbackList);
      return;
    }
    const list: ContentItem[] = snapshot.docs.map(docSnap => {
      const data = docSnap.data();
      const computedEpisodesList = (data.episodesList && data.episodesList.length > 0)
        ? data.episodesList
        : (data.seasonsData && data.seasonsData.length > 0 ? data.seasonsData.flatMap((s: any) => s.episodes || []) : null);
      const isMovieDoc = data.type === 'movie' || data.uploadMode === 'movie';
      return {
        ...(data as any),
        id: docSnap.id,
        title: data.title || '',
        type: data.type || 'anime',
        description: data.description || '',
        posterUrl: data.posterUrl || '',
        backdropUrl: data.backdropUrl || '',
        rating: data.rating || 9.0,
        year: data.year || 2024,
        country: data.country || 'Japan',
        genres: data.genres || ['Action'],
        mature: data.mature || false,
        duration: typeof data.duration === 'number' && data.duration > 0 ? data.duration : 1400,
        seasons: typeof data.seasons === 'number' ? data.seasons : (Array.isArray(data.seasonsData) && data.seasonsData.length > 0 ? data.seasonsData.length : (isMovieDoc ? 0 : 1)),
        episodes: typeof data.episodes === 'number'
          ? data.episodes
          : (Array.isArray(computedEpisodesList) && computedEpisodesList.length > 0 ? computedEpisodesList.length : (isMovieDoc ? 0 : 12)),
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
        availableLanguages: data.availableLanguages || (Array.isArray(data.languages) ? data.languages : undefined),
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
        languages: Array.isArray(data.languages) && data.languages.length > 0
          ? data.languages
          : (Array.isArray(data.availableLanguages) && data.availableLanguages.length > 0
              ? data.availableLanguages
              : (Array.isArray(data.audioLanguages) && data.audioLanguages.length > 0
                  ? data.audioLanguages
                  : (data.language ? [data.language] : []))),
        createdAt: data.createdAt || new Date().toISOString(),
        homeRows: data.homeRows || [],
        searchHotSection: data.searchHotSection || null,
        searchHotPosition: data.searchHotPosition || 0
      } as ContentItem;
    });

    const publicList = list.filter(
      (c) => !isContentUnlisted(c) && c.id !== 'animesalt-demon-slayer-infinity-castle' && !c.title?.includes('Infinity Castle (AnimeSalt Engine)')
    );

    memoryContentCache = publicList;
    try {
      localStorage.setItem('maxplay_content_cache', JSON.stringify(publicList));
    } catch (_) {}
    syncContentToServerCache(publicList);

    callback(publicList);
  }, (err) => {
    console.warn('[ContentService] Firestore subscription warning (quota or offline), serving cached items:', err?.message || err);
    const fallbackList = getCachedContentFast().filter(
      (c) => !isContentUnlisted(c) && c.id !== 'animesalt-demon-slayer-infinity-castle' && !c.title?.includes('Infinity Castle (AnimeSalt Engine)')
    );
    callback(fallbackList);
  });
};

// Fetch External Partitioned Seasons if present
export const fetchExternalSeasons = async (contentId: string): Promise<SeasonData[] | null> => {
  try {
    const snap = await getDoc(doc(db, 'content_seasons', contentId));
    if (snap.exists() && snap.data()?.seasonsData) {
      return snap.data().seasonsData as SeasonData[];
    }
  } catch (err) {
    console.warn('[ContentService] Error fetching external seasons:', err);
  }
  if (contentId === 'one-piece-egghead') {
    try {
      const res = await fetch('/one_piece_seasons.json');
      if (res.ok) {
        return (await res.json()) as SeasonData[];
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
          return match.seasonsData as SeasonData[];
        }
      }
    }
  } catch (_) {}
  return null;
};

// Fetch Content Detail by ID
export const fetchContentById = async (id: string): Promise<ContentItem | null> => {
  if (id === 'animesalt-demon-slayer-infinity-castle') {
    return null;
  }

  // 1. Check local cache first (saves 100% of Firestore reads!)
  const localList = getCachedContentFast();
  let cachedMatch = localList.find((c) => c.id === id);
  if (cachedMatch) {
    if (isContentUnlisted(cachedMatch)) return null;
    if (cachedMatch.type !== 'movie' && (!cachedMatch.seasonsData || !cachedMatch.seasonsData[0]?.episodes)) {
      try {
        const extSeasons = await fetchExternalSeasons(id);
        if (extSeasons && extSeasons.length > 0) {
          cachedMatch = {
            ...cachedMatch,
            seasonsData: extSeasons,
            episodesList: extSeasons.flatMap((s: any) => s.episodes || [])
          };
        }
      } catch (_) {}
    }
    return cachedMatch;
  }

  // 2. Try Firestore getDoc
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

      return {
        id: docSnap.id,
        ...data,
        seasonsData,
        episodesList
      } as ContentItem;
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

// Subscribe to Comments subcollection
export const subscribeToComments = (contentId: string, callback: (comments: CommentItem[]) => void) => {
  const commentsRef = collection(db, `${CONTENT_COLLECTION}/${contentId}/comments`);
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
      createdAt: new Date().toISOString()
    });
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
      createdAt: new Date().toISOString()
    };

    if (commentSnap.exists()) {
      const data = commentSnap.data();
      const existingReplies = data.replies || [];
      await updateDoc(commentRef, {
        replies: [...existingReplies, newReply]
      });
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
      const replies = (data.replies || []).map((r: any) => {
        if (r.id === replyId) {
          const likedBy: string[] = r.likedBy || [];
          const hasLiked = likedBy.includes(userId);
          const newLikedBy = hasLiked ? likedBy.filter((id: string) => id !== userId) : [...likedBy, userId];
          const newLikes = hasLiked ? Math.max(0, (r.likes || 1) - 1) : (r.likes || 0) + 1;
          return { ...r, likes: newLikes, likedBy: newLikedBy };
        }
        return r;
      });
      await updateDoc(commentRef, { replies });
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

// Subscribe to User MyList
export const subscribeToMyList = (userId: string, callback: (itemIds: string[]) => void) => {
  const ref = collection(db, `myList/${userId}/items`);
  return onSnapshot(ref, (snapshot) => {
    const ids = snapshot.docs.map(docSnap => docSnap.id);
    callback(ids);
  }, (err) => console.warn('MyList listener warning:', err));
};

// Toggle MyList Item
export const toggleMyListItem = async (userId: string, contentId: string, isCurrentlyAdded: boolean) => {
  try {
    const docRef = doc(db, `myList/${userId}/items`, contentId);
    if (isCurrentlyAdded) {
      await deleteDoc(docRef);
    } else {
      await setDoc(docRef, {
        contentId,
        addedAt: new Date().toISOString()
      });
    }
  } catch (err) {
    console.error('Toggle MyList error:', err);
  }
};

export const subscribeToWatchHistory = (userId: string, callback: (items: any[]) => void) => {
  const ref = collection(db, `watchHistory/${userId}/items`);
  const q = query(ref, orderBy('watchedAt', 'desc'));
  return onSnapshot(q, (snapshot) => {
    const items = snapshot.docs.map(docSnap => docSnap.data());
    callback(items);
  }, (err) => {
    console.warn('Watch history listener warning:', err);
    callback([]);
  });
};

// Subscribe to User Watch Progress (Ultra-Resilient Dual Firestore + Master Index)
export const getUserProgress = async (userId: string, contentId: string) => {
  try {
    let progressData: any = null;

    // 1. Parallel Firestore lookup: userProgress AND watchHistory simultaneously!
    let upData: any = null;
    let whData: any = null;

    const [upResult, whResult] = await Promise.allSettled([
      getDoc(doc(db, `userProgress/${userId}/progress`, contentId)),
      getDoc(doc(db, `watchHistory/${userId}/items`, contentId))
    ]);

    if (upResult.status === 'fulfilled' && upResult.value.exists()) {
      upData = upResult.value.data();
    }
    if (whResult.status === 'fulfilled' && whResult.value.exists()) {
      whData = whResult.value.data();
      // Normalize watchHistory fields if needed
      if (whData.episodeIndex === undefined && whData.currentEpisode !== undefined) {
        whData.episodeIndex = Math.max(0, Number(whData.currentEpisode) - 1);
      }
    }

    // Merge smart: if both exist, compare episodeIndex and timestamps
    if (upData && whData) {
      const upEp = upData.episodeIndex ?? 0;
      const whEp = whData.episodeIndex ?? 0;

      if (whEp > upEp) {
        // watchHistory has reached a higher episode (e.g. Episode 27 vs Episode 1)
        progressData = { ...upData, ...whData };
      } else if (upEp > whEp) {
        // userProgress has reached a higher episode
        progressData = { ...whData, ...upData };
      } else {
        // Same episode, choose the one with more recent timestamp
        const upTime = new Date(upData.lastWatchedAt || 0).getTime();
        const whTime = new Date(whData.watchedAt || whData.lastWatchedAt || 0).getTime();
        if (whTime > upTime) {
          progressData = { ...upData, ...whData };
        } else {
          progressData = { ...whData, ...upData };
        }
      }
    } else {
      progressData = upData || whData;
    }

    // 2. Also inspect Local Master Series Index & watchHistory array in localStorage
    try {
      const seriesKey = `maxplay_series_progress_${userId}_${contentId}`;
      const raw = localStorage.getItem(seriesKey) || localStorage.getItem(`maxplay_series_progress_${contentId}`);
      if (raw) {
        const localParsed = JSON.parse(raw);
        if (localParsed) {
          if (!progressData) {
            progressData = localParsed;
          } else {
            const localEp = localParsed.episodeIndex ?? 0;
            const curEp = progressData.episodeIndex ?? 0;
            if (localEp > curEp) {
              progressData = { ...progressData, ...localParsed };
            }
          }
        }
      }
      // Also check maxplay_watch_history in localStorage
      const historyRaw = localStorage.getItem('maxplay_watch_history');
      if (historyRaw) {
        const list = JSON.parse(historyRaw);
        if (Array.isArray(list)) {
          const match = list.find((h: any) => h.contentId === contentId || h.id === contentId);
          if (match) {
            const mEp = match.episodeIndex ?? (match.episodeNum ? match.episodeNum - 1 : 0);
            const curEp = progressData?.episodeIndex ?? 0;
            if (!progressData || mEp > curEp) {
              progressData = { ...(progressData || {}), ...match, episodeIndex: mEp };
            }
          }
        }
      }
    } catch {
      // ignore
    }

    return progressData;
  } catch (err) {
    console.warn('Get user progress error:', err);
    return null;
  }
};

export const saveUserProgress = async (userId: string, contentId: string, progressData: any) => {
  try {
    const timestamp = new Date().toISOString();

    // 1. Always update Local Master Series Index
    try {
      const seriesKey = `maxplay_series_progress_${userId}_${contentId}`;
      const payloadWithTime = {
        ...progressData,
        lastWatchedAt: timestamp
      };
      localStorage.setItem(seriesKey, JSON.stringify(payloadWithTime));
      localStorage.setItem(`maxplay_series_progress_${contentId}`, JSON.stringify(payloadWithTime));
    } catch {
      // ignore
    }

    // 2. Persist to Firestore userProgress
    const ref = doc(db, `userProgress/${userId}/progress`, contentId);
    await setDoc(ref, {
      contentId,
      ...progressData,
      lastWatchedAt: timestamp
    }, { merge: true });

    // 3. Also record in Watch History with rich playback state
    const historyRef = doc(db, `watchHistory/${userId}/items`, contentId);
    await setDoc(historyRef, {
      contentId,
      title: progressData.title || 'Untitled',
      thumbnailUrl: progressData.thumbnailUrl || '',
      watchedSeconds: progressData.currentTime || progressData.watchedSeconds || 0,
      currentTime: progressData.currentTime || progressData.watchedSeconds || 0,
      duration: progressData.duration || 0,
      percentWatched: progressData.percentWatched || 0,
      seasonIndex: progressData.seasonIndex ?? 0,
      episodeIndex: progressData.episodeIndex ?? 0,
      partIndex: progressData.partIndex ?? 0,
      currentEpisode: (progressData.episodeIndex !== undefined ? progressData.episodeIndex + 1 : progressData.currentEpisode) || 1,
      totalEpisodes: progressData.totalEpisodes || 1,
      activeLanguage: progressData.activeLanguage || '',
      activeQuality: progressData.activeQuality || '',
      partKey: progressData.partKey || '',
      partProgressMap: progressData.partProgressMap || {},
      type: progressData.type || 'anime',
      watchedAt: timestamp
    }, { merge: true });
  } catch (err) {
    console.error('Save user progress error:', err);
  }
};

// Subscribe to Messages / Announcements
export const subscribeToAnnouncements = (userId: string | undefined, callback: (msgs: any[]) => void) => {
  const ref = collection(db, MESSAGES_COLLECTION);
  return onSnapshot(ref, (snapshot) => {
    const msgs = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as any));
    const filteredMsgs = msgs.filter(m => !m.targetUserId || m.targetUserId === 'all' || m.targetUserId === userId);
    callback(filteredMsgs);
  }, (err) => console.warn('Messages listener warning:', err));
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
  // 1. Immediately provide cached or default banners
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('maxplay_hero_banners_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          callback(parsed);
        } else {
          callback(DEFAULT_HERO_BANNERS);
        }
      } else {
        callback(DEFAULT_HERO_BANNERS);
      }
    } catch (_) {
      callback(DEFAULT_HERO_BANNERS);
    }
  }

  const ref = collection(db, HERO_BANNERS_COLLECTION);
  return onSnapshot(ref, (snapshot) => {
    if (snapshot.empty) {
      callback(DEFAULT_HERO_BANNERS);
      return;
    }

    const banners = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    const validBanners = banners.filter(
      (b: any) =>
        b &&
        (b.title || b.imageUrl || b.backdropUrl || b.contentId) &&
        b.id !== 'animesalt-demon-slayer-infinity-castle' &&
        !b.title?.includes('Infinity Castle (AnimeSalt Engine)')
    );
    
    if (validBanners.length > 0) {
      try {
        localStorage.setItem('maxplay_hero_banners_cache', JSON.stringify(validBanners));
      } catch (_) {}
      callback(validBanners);
    } else {
      callback(DEFAULT_HERO_BANNERS);
    }
  }, (err) => {
    console.warn('[ContentService] Hero banners listener error (quota or network), serving defaults:', err?.message || err);
    try {
      const saved = localStorage.getItem('maxplay_hero_banners_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return callback(parsed);
        }
      }
    } catch (_) {}
    callback(DEFAULT_HERO_BANNERS);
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
  } catch (err) {
    console.error('Save hero banner error:', err);
  }
};

export const deleteHeroBanner = async (bannerId: string) => {
  try {
    await deleteDoc(doc(db, HERO_BANNERS_COLLECTION, bannerId));
  } catch (err) {
    console.error('Delete hero banner error:', err);
  }
};

// SEARCH SETTINGS ("Everyone is Searching" & "Popular Searches")
export const SETTINGS_COLLECTION = 'settings';

export const subscribeToSearchSettings = (callback: (data: { everyoneSearching: string[]; popularSearches: string[] }) => void) => {
  const ref = doc(db, SETTINGS_COLLECTION, 'search');
  return onSnapshot(ref, (snap) => {
    if (snap.exists()) {
      callback(snap.data() as any);
    } else {
      callback({
        everyoneSearching: [],
        popularSearches: []
      });
    }
  }, (err) => console.warn('Search settings listener error:', err));
};

export const saveSearchSettings = async (data: { everyoneSearching: string[]; popularSearches: string[] }) => {
  try {
    await setDoc(doc(db, SETTINGS_COLLECTION, 'search'), data, { merge: true });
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
    // Try collection group query first
    const commentsQuery = query(collectionGroup(db, 'comments'));
    const snapshot = await getDocs(commentsQuery);
    
    if (!snapshot.empty) {
      snapshot.docs.forEach((docSnap) => {
        const data = docSnap.data() as CommentItem;
        const commentId = docSnap.id;
        const contentId = data.contentId || docSnap.ref.parent.parent?.id || '';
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
    }
  } catch (err) {
    console.warn('CollectionGroup query fallback warning:', err);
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

// Get User Comments (Simple list)
export const getUserComments = async (userId: string) => {
  try {
    const commentsQuery = query(collectionGroup(db, 'comments'), where('userId', '==', userId));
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
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('maxplay_categories_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) callback(parsed);
        else callback(DEFAULT_CATEGORIES);
      } else {
        callback(DEFAULT_CATEGORIES);
      }
    } catch (_) {
      callback(DEFAULT_CATEGORIES);
    }
  }

  const q = doc(db, 'settings', 'categories');
  return onSnapshot(q, (docSnap) => {
    if (docSnap.exists()) {
      const list = docSnap.data().list || [];
      const sorted = list.sort((a: any, b: any) => (a.order || 0) - (b.order || 0));
      try {
        localStorage.setItem('maxplay_categories_cache', JSON.stringify(sorted));
      } catch (_) {}
      callback(sorted.length > 0 ? sorted : DEFAULT_CATEGORIES);
    } else {
      callback(DEFAULT_CATEGORIES);
    }
  }, (err) => {
    console.warn('[ContentService] Categories listener fallback to defaults:', err?.message || err);
    try {
      const saved = localStorage.getItem('maxplay_categories_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return callback(parsed);
      }
    } catch (_) {}
    callback(DEFAULT_CATEGORIES);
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
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('maxplay_home_rows_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') callback(parsed);
        else callback(DEFAULT_SCREENS_ROWS);
      } else {
        callback(DEFAULT_SCREENS_ROWS);
      }
    } catch (_) {
      callback(DEFAULT_SCREENS_ROWS);
    }
  }

  const q = doc(db, 'settings', 'screens_rows');
  return onSnapshot(q, (docSnap) => {
    if (docSnap.exists()) {
      const d = docSnap.data() || {};
      const rows = d.rows && typeof d.rows === 'object' ? d.rows : d;
      try {
        localStorage.setItem('maxplay_home_rows_cache', JSON.stringify(rows));
      } catch (_) {}
      callback(rows);
    } else {
      callback(DEFAULT_SCREENS_ROWS);
    }
  }, (err) => {
    console.warn('[ContentService] Homerows listener fallback to defaults:', err?.message || err);
    try {
      const saved = localStorage.getItem('maxplay_home_rows_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return callback(parsed);
      }
    } catch (_) {}
    callback(DEFAULT_SCREENS_ROWS);
  });
};

export const DEFAULT_SCREENS_CATEGORIES = ((defaultCatalog as any)?.screens_categories && Object.keys((defaultCatalog as any).screens_categories).length > 0) ? (defaultCatalog as any).screens_categories : {
  Trending: ['All', 'Action', 'Sci-Fi', 'Anime', 'Hindi Dubbed'],
  Anime: ['All', 'Action', 'Shounen', 'Demons', 'Ninja', 'Supernatural'],
  TV: ['All', 'Drama', 'Sci-Fi', 'Crime', 'Thriller'],
  Cinema: ['All', 'Action', 'Sci-Fi', 'Drama']
};

export const subscribeToScreensCategories = (callback: (data: any) => void) => {
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('maxplay_screens_categories_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') callback(parsed);
        else callback(DEFAULT_SCREENS_CATEGORIES);
      } else {
        callback(DEFAULT_SCREENS_CATEGORIES);
      }
    } catch (_) {
      callback(DEFAULT_SCREENS_CATEGORIES);
    }
  }

  const q = doc(db, 'settings', 'screens_categories');
  return onSnapshot(q, (docSnap) => {
    if (docSnap.exists()) {
      const d = docSnap.data() || {};
      const cats = d.categories && typeof d.categories === 'object' ? d.categories : d;
      try {
        localStorage.setItem('maxplay_screens_categories_cache', JSON.stringify(cats));
      } catch (_) {}
      callback(cats);
    } else {
      callback(DEFAULT_SCREENS_CATEGORIES);
    }
  }, (err) => {
    console.warn('[ContentService] Screens categories listener fallback to defaults:', err?.message || err);
    try {
      const saved = localStorage.getItem('maxplay_screens_categories_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return callback(parsed);
      }
    } catch (_) {}
    callback(DEFAULT_SCREENS_CATEGORIES);
  });
};
