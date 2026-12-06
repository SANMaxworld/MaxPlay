import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  subscribeToContent,
  subscribeToHeroBanners,
  subscribeToCategories,
  subscribeToScreensCategories,
  subscribeToHomeRows,
  isContentUnlisted,
  SAMPLE_CONTENT_ITEMS,
  DEFAULT_HERO_BANNERS,
  DEFAULT_CATEGORIES,
  DEFAULT_SCREENS_ROWS,
  DEFAULT_SCREENS_CATEGORIES
} from '../services/contentService';
import { ContentItem } from '../types';
import { ContentVault } from '../services/contentVault';
import { MaxPlayAutoSync } from '../services/maxPlayAutoSync';

const loadFromCache = <T>(key: string, defaultValue: T): T => {
  if (typeof window === 'undefined') return defaultValue;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return defaultValue;
    const parsed = JSON.parse(raw);
    return parsed !== null && parsed !== undefined ? parsed : defaultValue;
  } catch {
    return defaultValue;
  }
};

const saveToCacheAsync = (key: string, value: any) => {
  if (typeof window === 'undefined') return;
  setTimeout(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }, 0);
};

// Singleton In-Memory Content Store & Shared Listener Pool
// Prevents re-parsing localStorage and opening 5 duplicate Firestore listeners on every screen/tab switch!
interface GlobalContentState {
  contentList: ContentItem[];
  dbHeroBanners: any[];
  categories: any[];
  screensCategories: Record<string, any[]>;
  homeRowsByScreen: Record<string, any[]>;
  loading: boolean;
  initialized: boolean;
}

const initialContentCacheRaw = loadFromCache<ContentItem[]>('maxplay_content_cache', []).filter(
  (c) =>
    !isContentUnlisted(c) &&
    c.id !== 'animesalt-demon-slayer-infinity-castle' &&
    !c.title?.includes('Infinity Castle (AnimeSalt Engine)')
);
const initialVaultSnapshot = ContentVault.getContentSnapshot();
const initialContentCache =
  initialVaultSnapshot.length > 0
    ? initialVaultSnapshot
    : initialContentCacheRaw.length > 0
    ? initialContentCacheRaw
    : SAMPLE_CONTENT_ITEMS.filter((c) => !isContentUnlisted(c));

const initialBannersCacheRaw = loadFromCache<any[]>('maxplay_hero_banners_cache', []);
const initialBannersCache = Array.isArray(initialBannersCacheRaw) ? initialBannersCacheRaw : [];

const initialRowsCacheRaw = loadFromCache<Record<string, any[]>>('maxplay_home_rows_cache', {});
const initialRowsCache = Object.keys(initialRowsCacheRaw).length > 0 ? initialRowsCacheRaw : DEFAULT_SCREENS_ROWS;

const initialScreensCatsCacheRaw = loadFromCache<Record<string, any[]>>('maxplay_screens_categories_cache', {});
const initialScreensCatsCache = Object.keys(initialScreensCatsCacheRaw).length > 0 ? initialScreensCatsCacheRaw : DEFAULT_SCREENS_CATEGORIES;

const initialCatsCacheRaw = loadFromCache<any[]>('maxplay_categories_cache', []);
const initialCatsCache = initialCatsCacheRaw.length > 0 ? initialCatsCacheRaw : DEFAULT_CATEGORIES;

const globalState: GlobalContentState = {
  contentList: initialContentCache,
  dbHeroBanners: initialBannersCache,
  categories: initialCatsCache,
  screensCategories: initialScreensCatsCache,
  homeRowsByScreen: initialRowsCache,
  loading: false,
  initialized: false,
};

const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((listener) => {
    try {
      listener();
    } catch {}
  });
}

function ensureGlobalSubscriptions() {
  if (globalState.initialized || typeof window === 'undefined') return;
  globalState.initialized = true;

  let contentReceived = false;
  let bannersReceived = false;
  let rowsReceived = false;
  let screensCatsReceived = false;

  const checkAllLoaded = () => {
    if (contentReceived || bannersReceived || (rowsReceived && screensCatsReceived)) {
      if (globalState.loading) {
        globalState.loading = false;
        notifySubscribers();
      }
    }
  };

  setTimeout(() => {
    if (globalState.loading) {
      globalState.loading = false;
      notifySubscribers();
    }
  }, 1200);

  // 1. Subscribe to Firestore Home Rows
  subscribeToHomeRows((rowsByScreen) => {
    rowsReceived = true;
    if (rowsByScreen && typeof rowsByScreen === 'object') {
      globalState.homeRowsByScreen = rowsByScreen;
      saveToCacheAsync('maxplay_home_rows_cache', rowsByScreen);
    }
    checkAllLoaded();
    notifySubscribers();
  });

  // 2. Subscribe to Firestore Screens Categories
  subscribeToScreensCategories((cats) => {
    screensCatsReceived = true;
    if (cats && typeof cats === 'object') {
      globalState.screensCategories = cats;
      saveToCacheAsync('maxplay_screens_categories_cache', cats);
    }
    checkAllLoaded();
    notifySubscribers();
  });

  // 3. Subscribe to Firestore Categories
  subscribeToCategories((cats) => {
    if (cats && Array.isArray(cats)) {
      globalState.categories = cats;
      saveToCacheAsync('maxplay_categories_cache', cats);
      notifySubscribers();
    }
  });

  // 0. Initialize MaxPlay Auto Sync Department (Vault + versioned 2.6.0.x diff sync)
  MaxPlayAutoSync.start();

  // 4. Subscribe to Content Vault (IndexedDB-backed, 0 live collection onSnapshot!)
  subscribeToContent((items) => {
    contentReceived = true;
    if (items && Array.isArray(items)) {
      const visibleItems = items.filter((c) => !isContentUnlisted(c));
      globalState.contentList = visibleItems;
      globalState.loading = false;
    }
    checkAllLoaded();
    notifySubscribers();
  });

  // 5. Subscribe to Firestore Hero Banners
  subscribeToHeroBanners((banners) => {
    bannersReceived = true;
    if (banners && Array.isArray(banners)) {
      const valid = banners.filter(
        (b) => b && (b.title || b.imageUrl || b.backdropUrl || b.contentId)
      );
      globalState.dbHeroBanners = valid;
      saveToCacheAsync('maxplay_hero_banners_cache', valid);
      if (valid.length > 0) {
        globalState.loading = false;
      }
    }
    checkAllLoaded();
    notifySubscribers();
  });
}

export function useContent() {
  ensureGlobalSubscriptions();

  const [, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onUpdate = () => setTick((t) => t + 1);
    subscribers.add(onUpdate);
    return () => {
      subscribers.delete(onUpdate);
    };
  }, []);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      await MaxPlayAutoSync.syncNow('manual');
    } catch (e: any) {
      setError(e?.message || null);
    }
  }, []);

  const contentList = globalState.contentList;
  const dbHeroBanners = globalState.dbHeroBanners;
  const categories = globalState.categories;
  const screensCategories = globalState.screensCategories;
  const homeRowsByScreen = globalState.homeRowsByScreen;
  const loading = globalState.loading;

  const { heroBanner, trending, cinema, forYou } = useMemo(() => {
    const customHeroSlides: ContentItem[] = dbHeroBanners
      .filter((b) => {
        if (!b || isContentUnlisted(b)) return false;
        if (!(b.title || b.imageUrl || b.backdropUrl || b.contentId)) return false;
        // Hide banner if it explicitly links to a content item that has been Unlisted / hidden
        if (b.contentId && contentList.length > 0 && !contentList.some((c) => c.id === b.contentId)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .map((b, i) => {
        const targetByContentId = b.contentId ? contentList.find((c) => c.id === b.contentId) : null;
        const targetById = b.id ? contentList.find((c) => c.id === b.id) : null;
        const targetByTitle = b.title
          ? contentList.find((c) => c.title && c.title.toLowerCase() === b.title.toLowerCase())
          : null;
        const target = targetByContentId || targetById || targetByTitle;

        const rawImg = b.imageUrl || b.backdropUrl || target?.backdropUrl || target?.posterUrl || '';
        const bannerImg =
          rawImg && rawImg.trim() !== '' ? rawImg : target?.backdropUrl || target?.posterUrl || '';
        const slideId = b.contentId || target?.id || b.id || `hero-slide-${i + 1}`;

        return {
          id: slideId,
          screenCategory: b.category || target?.category || 'Trending',
          title: b.title && b.title.trim() !== '' ? b.title : target?.title || 'Featured Content',
          type: (b.type || target?.type || 'movie') as any,
          description: b.subtitle && b.subtitle.trim() !== '' ? b.subtitle : target?.description || '',
          posterUrl: target?.posterUrl || target?.backdropUrl || b.imageUrl || bannerImg,
          backdropUrl: bannerImg,
          fadeColor: b.fadeColor || '',
          rating: target?.rating || 9.8,
          year: target?.year || 2025,
          country: target?.country || 'India',
          genres: target?.genres && target.genres.length > 0 ? target.genres : ['Trending'],
          featured: true,
          trending: true,
          videoUrl: target?.videoUrl || '',
          videoLinks: target?.videoLinks || [],
          seasonsData: target?.seasonsData,
          episodesList: target?.episodesList,
        };
      })
      .filter((slide) => slide.backdropUrl || slide.posterUrl);

    let finalHeroBanner: ContentItem[] = [];
    if (customHeroSlides.length > 0) {
      finalHeroBanner = customHeroSlides;
    } else if (contentList.length > 0) {
      const featuredItems = contentList
        .filter((c) => c.featured || c.trending || c.backdropUrl)
        .slice(0, 5);
      finalHeroBanner = featuredItems.length > 0 ? featuredItems : contentList.slice(0, 5);
    }

    return {
      heroBanner: finalHeroBanner,
      trending: contentList.filter((item) => !!item.trending).slice(0, 10),
      cinema: contentList.filter((item) => item.type === 'movie' || item.type === 'tv').slice(0, 10),
      forYou: contentList.slice().reverse(),
    };
  }, [contentList, dbHeroBanners]);

  return {
    categories,
    screensCategories,
    homeRowsByScreen,
    contentList,
    heroBanner,
    trending,
    cinema,
    forYou,
    loading,
    error,
    refresh,
  };
}
